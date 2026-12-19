import type { AgentEvent, TaskState } from "./types.ts";

// Allowed task state changes. Anything not listed is rejected.
const ALLOWED: Record<TaskState, readonly TaskState[]> = {
  queued: ["starting", "cancelled"],
  starting: ["running", "failed", "cancelled"],
  running: ["waiting-for-approval", "completed", "failed", "cancelled"],
  "waiting-for-approval": ["running", "failed", "cancelled"],
  completed: [],
  failed: [],
  cancelled: [],
};

export function isTerminal(state: TaskState): boolean {
  return ALLOWED[state].length === 0;
}

export function canTransition(from: TaskState, to: TaskState): boolean {
  return ALLOWED[from].includes(to);
}

export function transition(from: TaskState, to: TaskState): TaskState {
  if (!canTransition(from, to)) {
    throw new Error(`Invalid task state change: ${from} -> ${to}`);
  }
  return to;
}

// Task state after an agent event. Events that do not change state return the
// same state.
export function stateAfterEvent(state: TaskState, event: AgentEvent): TaskState {
  switch (event.type) {
    case "started":
      return transition(state, "running");
    case "approval-request":
      return transition(state, "waiting-for-approval");
    case "approval-resolved":
      return event.decision === "cancelled" ? state : transition(state, "running");
    case "completed":
      return transition(state, "completed");
    case "failed":
      return transition(state, "failed");
    case "cancelled":
      return transition(state, "cancelled");
    default:
      return state;
  }
}
