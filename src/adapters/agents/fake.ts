import type { AgentAdapter, AgentRun } from "../../core/agent.ts";
import type {
  AgentEvent,
  ApprovalDecision,
  Operation,
  PreflightResult,
  RunRequest,
} from "../../core/types.ts";

// A fake agent for tests. Behaviour is chosen by keywords in the prompt:
//   [approve]   asks for approval to delete a file, then continues or skips
//   [critical]  asks to deploy to production (needs a second factor)
//   [forbidden] asks to read .env (policy denies it)
//   [fail]     fails right after starting
//   [slow]     runs until it is cancelled
//   (default)  progress, summary, completed
// It touches no files and runs no commands.

// Minimal async queue so events can be pushed from anywhere.
class EventQueue implements AsyncIterable<AgentEvent> {
  #items: AgentEvent[] = [];
  #waiting: Array<(r: IteratorResult<AgentEvent>) => void> = [];
  #closed = false;

  push(event: AgentEvent): void {
    if (this.#closed) return;
    const waiter = this.#waiting.shift();
    if (waiter) waiter({ value: event, done: false });
    else this.#items.push(event);
  }

  close(): void {
    this.#closed = true;
    for (const w of this.#waiting.splice(0)) w({ value: undefined, done: true });
  }

  [Symbol.asyncIterator](): AsyncIterator<AgentEvent> {
    return {
      next: () => {
        const item = this.#items.shift();
        if (item) return Promise.resolve({ value: item, done: false });
        if (this.#closed) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve) => this.#waiting.push(resolve));
      },
    };
  }
}

export class FakeAgent implements AgentAdapter {
  readonly id = "fake";
  readonly capabilities = { remoteApproval: true, resume: false, sandboxEnforced: true };
  #counter = 0;
  #preflight: PreflightResult;

  constructor(preflight: PreflightResult = { ok: true }) {
    this.#preflight = preflight;
  }

  async preflight(): Promise<PreflightResult> {
    return this.#preflight;
  }

  run(request: RunRequest): AgentRun {
    const runNo = ++this.#counter;
    const queue = new EventQueue();
    const pending = new Map<string, (d: ApprovalDecision | "cancelled") => void>();
    const answered = new Set<string>();
    let cancelled = false;
    let cancelWake: (() => void) | undefined;
    let approvalNo = 0;

    const finish = (event: AgentEvent) => {
      queue.push(event);
      queue.close();
    };

    const script = async () => {
      queue.push({ type: "started", sessionId: request.sessionId ?? `fake-${runNo}` });
      await Promise.resolve();
      if (cancelled) return;

      if (request.prompt.includes("[fail]")) {
        return finish({ type: "failed", reason: "Simulated failure" });
      }

      queue.push({ type: "progress", text: "Working on the task" });

      if (request.prompt.includes("[slow]")) {
        await new Promise<void>((resolve) => {
          cancelWake = resolve;
        });
        return; // cancel() already pushed the terminal event
      }

      const operation: Operation | undefined = request.prompt.includes("[approve]")
        ? { kind: "delete", target: "build/tmp" }
        : request.prompt.includes("[critical]")
          ? { kind: "deploy", target: "production" }
          : request.prompt.includes("[forbidden]")
            ? { kind: "read", target: ".env" }
            : undefined;

      if (operation) {
        const approvalId = `ap-${runNo}-${++approvalNo}`;
        const decisionPromise = new Promise<ApprovalDecision | "cancelled">((resolve) => {
          pending.set(approvalId, resolve);
        });
        queue.push({ type: "approval-request", approvalId, operation });
        // Waits as long as it takes. Never decides on its own (decision 8).
        const decision = await decisionPromise;
        if (decision === "cancelled") return;
        const isDelete = operation.kind === "delete";
        queue.push({
          type: "progress",
          text:
            decision === "approve"
              ? isDelete ? "Deleted build/tmp" : `Done: ${operation.kind}`
              : isDelete ? "Skipped the deletion" : `Skipped: ${operation.kind}`,
        });
      }

      queue.push({ type: "summary", text: "Fake task finished." });
      finish({ type: "completed" });
    };

    void script();

    return {
      events: queue,
      decide(approvalId, decision) {
        const resolve = pending.get(approvalId);
        if (!resolve || answered.has(approvalId)) {
          throw new Error(`Unknown or already answered approval: ${approvalId}`);
        }
        answered.add(approvalId);
        pending.delete(approvalId);
        queue.push({ type: "approval-resolved", approvalId, decision });
        resolve(decision);
      },
      async cancel() {
        if (cancelled) return;
        cancelled = true;
        for (const [id, resolve] of pending) {
          answered.add(id);
          queue.push({ type: "approval-resolved", approvalId: id, decision: "cancelled" });
          resolve("cancelled");
        }
        pending.clear();
        cancelWake?.();
        finish({ type: "cancelled" });
      },
    };
  }
}
