import type { ApprovalDecision, Operation } from "./types.ts";

// What a messenger (Telegram now, others later) tells the core.
// The messenger adapter must already have dropped everything that is not a
// private-chat message or button tap from an allowlisted user (decision 43).
export type InboundEvent =
  | { type: "text"; projectId: string; userId: string; text: string }
  | { type: "approval-answer"; projectId: string; userId: string; approvalId: string; decision: ApprovalDecision };

export interface MessengerAdapter {
  readonly id: string;
  // Plain text only: no links, no previews (decision 44).
  sendText(projectId: string, text: string, options?: { silent?: boolean }): Promise<void>;
  // Approvals always make a sound, even in night mode (decision 30).
  sendApproval(projectId: string, approvalId: string, operation: Operation): Promise<void>;
  onInbound(handler: (event: InboundEvent) => void): void;
  start(): Promise<void>;
  stop(): Promise<void>;
}
