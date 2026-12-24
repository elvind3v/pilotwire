// Fixed texts the core sends. English now; en and az language files come later
// (decision 25). The core takes a Texts object, so swapping languages needs no
// change in the core.

export interface Texts {
  started: string;
  finished: string;
  stopped: string;
  busy: string;
  nothingRunning: string;
  unknownCommand: string;
  skipped: string;
  failed(reason: string): string;
  blocked(reason: string): string;
  agentUnavailable(reason: string): string;
  needsComputer(description: string): string;
  status(info: { project: string; agent: string; state: string; approvals: number; queued: number }): string;
}

export const EN: Texts = {
  started: "Task started.",
  finished: "Task finished.",
  stopped: "Task stopped. Changes made so far are kept.",
  busy: "The agent is busy with another task. Use /stop to cancel it.",
  nothingRunning: "Nothing is running.",
  unknownCommand: "Unknown command. Available: /status, /stop",
  skipped: "Skipped.",
  failed: (reason) => `Task failed: ${reason}`,
  blocked: (reason) => `Blocked by policy: ${reason}`,
  agentUnavailable: (reason) => `The agent cannot start: ${reason}`,
  needsComputer: (description) =>
    `Critical operation: ${description}\nThis can only be approved on your computer.`,
  status: (i) =>
    `Project: ${i.project}\nAgent: ${i.agent}\nState: ${i.state}\nPending approvals: ${i.approvals}\nQueued messages: ${i.queued}`,
};
