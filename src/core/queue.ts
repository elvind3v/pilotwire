import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

// Local inbox queue (decision 13): messages that arrive while Pilotwire is not
// ready are kept, never lost and NEVER run by themselves. After a restart the
// core shows them as a list and the user presses Execute or Skip.
//
// Only resolve() changes an item, and the core calls it only after an
// approval-answer from an allowlisted user.

export type QueueStatus = "pending" | "executed" | "skipped";

export interface QueueItem {
  id: string;
  dedupeKey: string; // e.g. "telegram:853070331"; the same key is stored once
  projectId: string;
  userId: string;
  text: string; // stored exactly as first received; later edits are ignored (decision 43)
  receivedAt: string; // ISO time
  status: QueueStatus;
}

export interface NewQueueItem {
  dedupeKey: string;
  projectId: string;
  userId: string;
  text: string;
}

export const MAX_PENDING = 100;

export class InboxQueue {
  #file: string;
  #now: () => number;
  #items: QueueItem[] = [];
  #nextId = 1;
  #chain: Promise<unknown> = Promise.resolve();

  constructor(file: string, now: () => number = Date.now) {
    this.#file = file;
    this.#now = now;
  }

  // Fail closed: an unreadable queue file stops startup instead of being
  // treated as empty, so queued messages are never silently dropped.
  async open(): Promise<void> {
    await mkdir(path.dirname(this.#file), { recursive: true });
    let text: string;
    try {
      text = await readFile(this.#file, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
      throw e;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error("Queue file is corrupted. It was not changed; fix or move it by hand.");
    }
    if (!Array.isArray(parsed)) throw new Error("Queue file has an unexpected format.");
    this.#items = parsed as QueueItem[];
    this.#nextId = this.#items.reduce((max, i) => Math.max(max, Number(i.id.slice(1)) || 0), 0) + 1;
  }

  // Returns the stored item. Same dedupeKey again returns the first copy unchanged.
  enqueue(input: NewQueueItem): Promise<QueueItem> {
    return this.#run(async () => {
      const existing = this.#items.find((i) => i.dedupeKey === input.dedupeKey);
      if (existing) return existing;
      if (this.pending().length >= MAX_PENDING) {
        throw new Error(`Queue is full (${MAX_PENDING} pending messages). Resolve some first.`);
      }
      const item: QueueItem = {
        id: `q${this.#nextId++}`,
        dedupeKey: input.dedupeKey,
        projectId: input.projectId,
        userId: input.userId,
        text: input.text,
        receivedAt: new Date(this.#now()).toISOString(),
        status: "pending",
      };
      this.#items.push(item);
      await this.#save();
      return item;
    });
  }

  // Oldest first.
  pending(projectId?: string): QueueItem[] {
    return this.#items.filter((i) => i.status === "pending" && (!projectId || i.projectId === projectId));
  }

  get(id: string): QueueItem | undefined {
    return this.#items.find((i) => i.id === id);
  }

  // Each pending item can be resolved exactly once.
  resolve(id: string, status: "executed" | "skipped"): Promise<QueueItem> {
    return this.#run(async () => {
      const item = this.#items.find((i) => i.id === id);
      if (!item) throw new Error(`Unknown queue item: ${id}`);
      if (item.status !== "pending") throw new Error(`Queue item ${id} is already ${item.status}`);
      item.status = status;
      await this.#save();
      return item;
    });
  }

  #run<T>(job: () => Promise<T>): Promise<T> {
    const result = this.#chain.then(job);
    this.#chain = result.catch(() => undefined);
    return result;
  }

  async #save(): Promise<void> {
    const tmp = `${this.#file}.tmp`;
    await writeFile(tmp, JSON.stringify(this.#items, null, 2), { mode: 0o600 });
    await rename(tmp, this.#file);
  }
}
