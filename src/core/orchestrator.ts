import type { AgentAdapter, AgentRun } from "./agent.ts";
import type { Journal, JournalType } from "./journal.ts";
import type { InboundEvent, MessengerAdapter } from "./messenger.ts";
import { decide as policyDecide } from "./policy.ts";
import type { Trust } from "./policy.ts";
import type { InboxQueue } from "./queue.ts";
import { prepareOutgoing } from "./redact.ts";
import type { Redactor } from "./redact.ts";
import { stateAfterEvent } from "./task.ts";
import { EN } from "./texts.ts";
import type { Texts } from "./texts.ts";
import type { AgentEvent, ApprovalDecision, Operation, TaskState } from "./types.ts";

// The orchestrator connects everything: messenger, queue, policy, agent,
// journal. It contains the rules of the product; the adapters contain none.

export interface Project {
  id: string;
  ownerUserId: string; // the only user who may give tasks (decision 9)
  dir: string; // absolute path
  agentId: string;
  trust: Trust;
  protectedBranches: string[];
}

export interface OrchestratorDeps {
  projects: Project[];
  agents: AgentAdapter[];
  messenger: MessengerAdapter;
  queue: InboxQueue;
  journal: Journal;
  redactor: Redactor;
  homeDir: string;
  now?: () => number;
  staleAfterMs?: number; // older messages are queued, not run (decision 13)
  texts?: Texts;
}

type PendingTier = "ask" | "ask-strong";

interface ProjectState {
  busy: boolean; // true from the moment a task is accepted until it ends
  run?: AgentRun;
  taskState: TaskState | "idle";
  pending: Map<string, { tier: PendingTier; operation: Operation }>;
}

export class Orchestrator {
  #d: OrchestratorDeps;
  #projects = new Map<string, Project>();
  #agents = new Map<string, AgentAdapter>();
  #state = new Map<string, ProjectState>();
  #now: () => number;
  #staleAfterMs: number;
  #t: Texts;
  #jobs = new Set<Promise<unknown>>();

  constructor(deps: OrchestratorDeps) {
    this.#d = deps;
    this.#now = deps.now ?? Date.now;
    this.#staleAfterMs = deps.staleAfterMs ?? 60_000;
    this.#t = deps.texts ?? EN;
    for (const p of deps.projects) {
      this.#projects.set(p.id, p);
      this.#state.set(p.id, { busy: false, taskState: "idle", pending: new Map() });
    }
    for (const a of deps.agents) this.#agents.set(a.id, a);
  }

  async start(): Promise<void> {
    this.#d.messenger.onInbound((e) => {
      const job = this.#handle(e).catch((err) => this.#log("system", "", `Internal error: ${String(err)}`));
      this.#jobs.add(job);
      void job.finally(() => this.#jobs.delete(job));
    });
    await this.#d.messenger.start();
    await this.#log("system", "", "Pilotwire started");
    // Messages that waited while we were offline: show them, run nothing.
    for (const item of this.#d.queue.pending()) {
      if (!this.#projects.has(item.projectId)) continue;
      await this.#d.messenger.sendQueueOffer(item.projectId, item.id, this.#safe(item.text));
    }
  }

  async stop(): Promise<void> {
    await this.#d.messenger.stop();
    await Promise.allSettled([...this.#jobs]);
  }

  // Approval given on the computer itself (local CLI). The only way to approve
  // a critical (tier 2) operation until the second factor exists (decision 38).
  decideLocally(projectId: string, approvalId: string, decision: ApprovalDecision): void {
    const state = this.#state.get(projectId);
    const pending = state?.pending.get(approvalId);
    if (!state?.run || !pending) throw new Error(`No pending approval: ${approvalId}`);
    this.#resolveApproval(projectId, state, approvalId, decision, "on the computer");
  }

  // ---------- inbound ----------

  async #handle(e: InboundEvent): Promise<void> {
    const project = this.#projects.get(e.projectId);
    if (!project || e.userId !== project.ownerUserId) {
      // Never answer strangers. Just note it.
      await this.#log("security", e.projectId, "Rejected an event from an unknown user or project");
      return;
    }
    switch (e.type) {
      case "text":
        return this.#onText(project, e);
      case "approval-answer":
        return this.#onApprovalAnswer(project, e.approvalId, e.decision);
      case "queue-answer":
        return this.#onQueueAnswer(project, e.itemId, e.decision);
    }
  }

  async #onText(project: Project, e: Extract<InboundEvent, { type: "text" }>): Promise<void> {
    const text = e.text.trim();
    if (text.startsWith("/")) return this.#onCommand(project, text);

    if (this.#now() - e.sentAt > this.#staleAfterMs) {
      const wasPending = this.#d.queue.pending().some((i) => i.dedupeKey === e.dedupeKey);
      const item = await this.#d.queue.enqueue({
        dedupeKey: e.dedupeKey,
        projectId: project.id,
        userId: e.userId,
        text,
      });
      if (wasPending || item.status !== "pending") return; // seen before
      await this.#log("message-queued", project.id, `Old message queued: ${text}`);
      await this.#d.messenger.sendQueueOffer(project.id, item.id, this.#safe(text));
      return;
    }
    await this.#startTask(project, text);
  }

  async #onCommand(project: Project, text: string): Promise<void> {
    const state = this.#state.get(project.id)!;
    const command = text.split(/\s+/)[0].toLowerCase();
    if (command === "/status") {
      await this.#send(
        project.id,
        this.#t.status({
          project: project.id,
          agent: project.agentId,
          state: state.taskState,
          approvals: state.pending.size,
          queued: this.#d.queue.pending(project.id).length,
        }),
      );
    } else if (command === "/stop") {
      if (!state.run) return this.#send(project.id, this.#t.nothingRunning);
      await state.run.cancel(); // the event loop reports "stopped"
    } else {
      await this.#send(project.id, this.#t.unknownCommand);
    }
  }

  async #onApprovalAnswer(project: Project, approvalId: string, decision: ApprovalDecision): Promise<void> {
    const state = this.#state.get(project.id)!;
    const pending = state.pending.get(approvalId);
    if (!state.run || !pending) {
      await this.#log("security", project.id, `Answer for an unknown approval: ${approvalId}`);
      return;
    }
    if (pending.tier === "ask-strong") {
      // A button tap is not enough for critical operations.
      await this.#log("security", project.id, `Button answer refused for critical approval ${approvalId}`);
      await this.#send(project.id, this.#t.needsComputer(this.#describe(pending.operation)));
      return;
    }
    this.#resolveApproval(project.id, state, approvalId, decision, "by button");
  }

  async #onQueueAnswer(project: Project, itemId: string, decision: "execute" | "skip"): Promise<void> {
    const item = this.#d.queue.get(itemId);
    if (!item || item.projectId !== project.id || item.status !== "pending") {
      await this.#log("security", project.id, `Answer for an unknown queue item: ${itemId}`);
      return;
    }
    if (decision === "skip") {
      await this.#d.queue.resolve(itemId, "skipped");
      await this.#log("message-queued", project.id, `Skipped queued message ${itemId}`);
      await this.#send(project.id, this.#t.skipped);
      return;
    }
    if (this.#state.get(project.id)!.busy) {
      await this.#send(project.id, this.#t.busy); // stays pending
      return;
    }
    await this.#d.queue.resolve(itemId, "executed");
    await this.#log("message-queued", project.id, `Executing queued message ${itemId}`);
    await this.#startTask(project, item.text);
  }

  // ---------- tasks ----------

  async #startTask(project: Project, prompt: string): Promise<void> {
    const state = this.#state.get(project.id)!;
    if (state.busy) return this.#send(project.id, this.#t.busy);
    state.busy = true; // one agent per project at a time (decision 14)
    state.taskState = "starting";

    const agent = this.#agents.get(project.agentId);
    const check = agent ? await agent.preflight() : ({ ok: false, reason: "agent not installed" } as const);
    if (!agent || !check.ok) {
      state.busy = false;
      state.taskState = "idle";
      const reason = check.ok ? "agent not installed" : check.reason;
      await this.#log("security", project.id, `Agent did not start: ${reason}`);
      return this.#send(project.id, this.#t.agentUnavailable(reason));
    }

    const run = agent.run({ projectDir: project.dir, prompt });
    state.run = run;
    await this.#log("task-started", project.id, `Task: ${prompt}`);
    void this.#consume(project, state, run).catch((err) => this.#log("system", project.id, `Run error: ${String(err)}`));
  }

  async #consume(project: Project, state: ProjectState, run: AgentRun): Promise<void> {
    let outcome = "ended";
    try {
      for await (const event of run.events) {
        try {
          state.taskState = stateAfterEvent(state.taskState as TaskState, event);
        } catch {
          await this.#log("security", project.id, `Unexpected agent event order: ${event.type}`);
          await run.cancel();
          continue;
        }
        await this.#onAgentEvent(project, state, run, event);
        if (event.type === "completed" || event.type === "failed" || event.type === "cancelled") {
          outcome = event.type;
        }
      }
    } finally {
      state.run = undefined;
      state.busy = false;
      state.taskState = "idle";
      state.pending.clear();
      await this.#log("task-finished", project.id, `Task ${outcome}`);
    }
  }

  async #onAgentEvent(project: Project, state: ProjectState, run: AgentRun, event: AgentEvent): Promise<void> {
    switch (event.type) {
      case "started":
        return this.#send(project.id, this.#t.started);
      case "summary":
        return this.#send(project.id, event.text);
      case "completed":
        return this.#send(project.id, this.#t.finished);
      case "failed":
        return this.#send(project.id, this.#t.failed(event.reason));
      case "cancelled":
        return this.#send(project.id, this.#t.stopped);
      case "approval-request":
        return this.#onApprovalRequest(project, state, run, event.approvalId, event.operation);
      default:
        return; // progress and approval-resolved are not forwarded (summaries only, decision 11)
    }
  }

  async #onApprovalRequest(
    project: Project,
    state: ProjectState,
    run: AgentRun,
    approvalId: string,
    operation: Operation,
  ): Promise<void> {
    const verdict = policyDecide(operation, {
      projectDir: project.dir,
      homeDir: this.#d.homeDir,
      trust: project.trust,
      protectedBranches: project.protectedBranches,
    });
    const what = this.#describe(operation);

    if (verdict.action === "allow") {
      run.decide(approvalId, "approve");
      await this.#log("approval", project.id, `Allowed by policy: ${what}`);
    } else if (verdict.action === "deny") {
      run.decide(approvalId, "reject");
      await this.#log("security", project.id, `Denied by policy: ${what} (${verdict.reason})`);
      await this.#send(project.id, this.#t.blocked(verdict.reason));
    } else if (verdict.action === "ask") {
      state.pending.set(approvalId, { tier: "ask", operation });
      await this.#log("approval", project.id, `Approval requested: ${what}`);
      // The operation shown is the one Pilotwire derived, with a cleaned target (decision 44).
      await this.#d.messenger.sendApproval(project.id, approvalId, { ...operation, target: this.#safe(operation.target) });
    } else {
      state.pending.set(approvalId, { tier: "ask-strong", operation });
      await this.#log("approval", project.id, `Critical approval requested: ${what}`);
      await this.#send(project.id, this.#t.needsComputer(what));
    }
  }

  #resolveApproval(
    projectId: string,
    state: ProjectState,
    approvalId: string,
    decision: ApprovalDecision,
    via: string,
  ): void {
    const pending = state.pending.get(approvalId)!;
    state.pending.delete(approvalId); // single-use
    state.run!.decide(approvalId, decision);
    const note = `${decision === "approve" ? "Approved" : "Rejected"} ${via}: ${this.#describe(pending.operation)}`;
    const job = this.#log("approval", projectId, note).catch(() => undefined);
    this.#jobs.add(job);
    void job.finally(() => this.#jobs.delete(job));
  }

  // ---------- helpers ----------

  #describe(op: Operation): string {
    return `${op.kind} ${op.target}`;
  }

  #safe(text: string): string {
    return prepareOutgoing(text, this.#d.redactor);
  }

  #send(projectId: string, text: string): Promise<void> {
    return this.#d.messenger.sendText(projectId, this.#safe(text));
  }

  async #log(type: JournalType, projectId: string, text: string): Promise<void> {
    await this.#d.journal.append(type, projectId, text);
  }
}
