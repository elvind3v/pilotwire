import type { ApprovalDecision, Operation } from "./types.ts";

// What a messenger (Telegram now, others later) tells the core.
// The messenger adapter must already have dropped everything that is not a
// private-chat message or button tap (decision 43). The core checks the user
// again, so a messenger bug alone cannot let a stranger in.
export type InboundEvent =
  | {
      type: "text";
      projectId: string;
      userId: string;
      text: string;
      dedupeKey: string; // e.g. "telegram:<update_id>"
      sentAt: number; // when the user sent it (ms since epoch), used to spot old messages
    }
  | { type: "approval-answer"; projectId: string; userId: string; approvalId: string; decision: ApprovalDecision }
  | { type: "queue-answer"; projectId: string; userId: string; itemId: string; decision: "execute" | "skip" };

export interface MessengerAdapter {
  readonly id: string;
  // Plain text only: no links, no previews (decision 44).
  sendText(projectId: string, text: string, options?: { silent?: boolean }): Promise<void>;
  // Approvals always make a sound, even in night mode (decision 30).
  sendApproval(projectId: string, approvalId: string, operation: Operation): Promise<void>;
  // A message that arrived while Pilotwire was not ready: shown with Execute / Skip.
  sendQueueOffer(projectId: string, itemId: string, preview: string): Promise<void>;
  onInbound(handler: (event: InboundEvent) => void): void;
  start(): Promise<void>;
  stop(): Promise<void>;
}
