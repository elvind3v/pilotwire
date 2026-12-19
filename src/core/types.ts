// Core types shared by the core and all adapters.
// Rule: adapters depend on these types; the core never depends on an adapter.

export type TaskState =
  | "queued"
  | "starting"
  | "running"
  | "waiting-for-approval"
  | "completed"
  | "failed"
  | "cancelled";

export type ApprovalDecision = "approve" | "reject";

// The operation an approval is about. It is built by Pilotwire/the adapter from
// structured data, never copied from free text written by the agent (decision 44).
export interface Operation {
  kind:
    | "read"
    | "write"
    | "delete"
    | "install"
    | "git-push"
    | "command"
    | "deploy"
    | "privileged"
    | "policy-change"
    | "config-edit"
    | "other";
  target: string; // a file path for read/write/delete, otherwise a short description
  branch?: string; // for git-push; a missing branch is treated as protected
}

export type AgentEvent =
  | { type: "started"; sessionId: string }
  | { type: "progress"; text: string }
  | { type: "approval-request"; approvalId: string; operation: Operation }
  | { type: "approval-resolved"; approvalId: string; decision: ApprovalDecision | "cancelled" }
  | { type: "summary"; text: string }
  | { type: "completed" }
  | { type: "failed"; reason: string }
  | { type: "cancelled" };

export interface AgentCapabilities {
  remoteApproval: boolean; // can pause and ask for approval
  resume: boolean; // can continue an earlier session
  sandboxEnforced: boolean; // the OS enforces confinement (decision 41)
}

export type PreflightResult = { ok: true } | { ok: false; reason: string };

export interface RunRequest {
  projectDir: string;
  prompt: string;
  sessionId?: string;
}
