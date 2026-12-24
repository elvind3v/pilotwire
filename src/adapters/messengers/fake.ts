import type { InboundEvent, MessengerAdapter } from "../../core/messenger.ts";
import type { Operation } from "../../core/types.ts";

// A fake messenger for tests. It records everything the core sends and lets a
// test play the user by calling emit().
export class FakeMessenger implements MessengerAdapter {
  readonly id = "fake";
  texts: Array<{ projectId: string; text: string; silent: boolean }> = [];
  approvals: Array<{ projectId: string; approvalId: string; operation: Operation }> = [];
  offers: Array<{ projectId: string; itemId: string; preview: string }> = [];
  started = false;
  #handler: ((event: InboundEvent) => void) | undefined;

  async sendText(projectId: string, text: string, options?: { silent?: boolean }): Promise<void> {
    this.texts.push({ projectId, text, silent: options?.silent === true });
  }

  async sendApproval(projectId: string, approvalId: string, operation: Operation): Promise<void> {
    this.approvals.push({ projectId, approvalId, operation });
  }

  async sendQueueOffer(projectId: string, itemId: string, preview: string): Promise<void> {
    this.offers.push({ projectId, itemId, preview });
  }

  onInbound(handler: (event: InboundEvent) => void): void {
    this.#handler = handler;
  }

  async start(): Promise<void> {
    this.started = true;
  }

  async stop(): Promise<void> {
    this.started = false;
  }

  emit(event: InboundEvent): void {
    if (!this.#handler) throw new Error("Nobody is listening");
    this.#handler(event);
  }

  allText(): string {
    return this.texts.map((t) => t.text).join("\n");
  }
}
