import type {
  AgentCapabilities,
  AgentEvent,
  ApprovalDecision,
  PreflightResult,
  RunRequest,
} from "./types.ts";

// One running task. Created by AgentAdapter.run().
export interface AgentRun {
  // Ends after a terminal event (completed, failed or cancelled).
  events: AsyncIterable<AgentEvent>;
  // Answer a pending approval. Each approvalId can be answered exactly once;
  // an unknown or already answered id throws (decision: single-use approvals).
  decide(approvalId: string, decision: ApprovalDecision): void;
  // Stop the task. Changes made so far are kept (decision 17).
  cancel(): Promise<void>;
}

// Every agent (Fake, Codex, Claude Code, ...) implements this.
export interface AgentAdapter {
  readonly id: string;
  readonly capabilities: AgentCapabilities;
  // Fail-closed safety check run before any task (decision 41).
  // If it returns ok:false the core must not start the agent.
  preflight(): Promise<PreflightResult>;
  run(request: RunRequest): AgentRun;
}
