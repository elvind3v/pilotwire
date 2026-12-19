import { createHash } from "node:crypto";
import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { Redactor, truncate } from "./redact.ts";

// Local journal (decisions 26 and 47): short records, 90 days, hash-chained.
// Each record contains the hash of the previous one, so editing or removing a
// record in the middle is detected by verify().
//
// Limits (honest): if someone deletes the END of the file, or rewrites the
// whole chain, verify() cannot tell without an outside copy of the last hash.

export type JournalType =
  | "task-started"
  | "task-finished"
  | "approval"
  | "message-queued"
  | "security"
  | "system";

export interface JournalRecord {
  seq: number;
  ts: string; // ISO time
  type: JournalType;
  projectId: string;
  text: string; // short, already masked
  prevHash: string;
  hash: string;
}

export type VerifyResult = { ok: true; count: number } | { ok: false; brokenAtSeq: number; reason: string };

const GENESIS = "0".repeat(64);
const MAX_TEXT = 200;
const DAY_MS = 24 * 60 * 60 * 1000;

function hashOf(r: Omit<JournalRecord, "hash">): string {
  // Fixed key order keeps the hash stable.
  const body = JSON.stringify({
    seq: r.seq,
    ts: r.ts,
    type: r.type,
    projectId: r.projectId,
    text: r.text,
    prevHash: r.prevHash,
  });
  return createHash("sha256").update(body).digest("hex");
}

export class Journal {
  #file: string;
  #redactor: Redactor;
  #now: () => number;
  #seq = 0;
  #lastHash = GENESIS;
  #chain: Promise<unknown> = Promise.resolve();

  constructor(file: string, redactor: Redactor, now: () => number = Date.now) {
    this.#file = file;
    this.#redactor = redactor;
    this.#now = now;
  }

  // Loads the end of an existing journal so new records continue the chain.
  async open(): Promise<void> {
    await mkdir(path.dirname(this.#file), { recursive: true });
    const records = await this.#readAll();
    const last = records.at(-1);
    if (last) {
      this.#seq = last.seq;
      this.#lastHash = last.hash;
    }
  }

  append(type: JournalType, projectId: string, text: string): Promise<JournalRecord> {
    // One write at a time, so numbers and hashes never clash.
    const job = this.#chain.then(async () => {
      const short = truncate(this.#redactor.redact(text).replace(/\s+/g, " ").trim(), MAX_TEXT);
      const partial = {
        seq: this.#seq + 1,
        ts: new Date(this.#now()).toISOString(),
        type,
        projectId,
        text: short,
        prevHash: this.#lastHash,
      };
      const record: JournalRecord = { ...partial, hash: hashOf(partial) };
      await appendFile(this.#file, `${JSON.stringify(record)}\n`, { mode: 0o600 });
      this.#seq = record.seq;
      this.#lastHash = record.hash;
      return record;
    });
    this.#chain = job.catch(() => undefined);
    return job;
  }

  // Newest last. Used by /history.
  async readRecent(limit: number, projectId?: string): Promise<JournalRecord[]> {
    const all = await this.#readAll();
    const filtered = projectId ? all.filter((r) => r.projectId === projectId) : all;
    return filtered.slice(-limit);
  }

  async verify(): Promise<VerifyResult> {
    let lines: string[];
    try {
      lines = await this.#lines();
    } catch {
      return { ok: false, brokenAtSeq: 0, reason: "Cannot read the journal" };
    }
    let prev: JournalRecord | undefined;
    let count = 0;
    for (const line of lines) {
      let r: JournalRecord;
      try {
        r = JSON.parse(line) as JournalRecord;
      } catch {
        return { ok: false, brokenAtSeq: (prev?.seq ?? 0) + 1, reason: "Unreadable record" };
      }
      if (prev) {
        if (r.seq !== prev.seq + 1) return { ok: false, brokenAtSeq: r.seq, reason: "Missing record" };
        if (r.prevHash !== prev.hash) return { ok: false, brokenAtSeq: r.seq, reason: "Chain link broken" };
      }
      // The first record's prevHash is trusted: it may point to pruned records.
      const { hash, ...rest } = r;
      if (hashOf(rest) !== hash) return { ok: false, brokenAtSeq: r.seq, reason: "Record was changed" };
      prev = r;
      count++;
    }
    return { ok: true, count };
  }

  // Removes records older than maxAgeDays (default 90). The chain stays valid.
  async prune(maxAgeDays = 90): Promise<number> {
    const job = this.#chain.then(async () => {
      const cutoff = this.#now() - maxAgeDays * DAY_MS;
      const all = await this.#readAll();
      const keep = all.filter((r) => Date.parse(r.ts) >= cutoff);
      if (keep.length === all.length) return 0;
      const tmp = `${this.#file}.tmp`;
      await writeFile(tmp, keep.map((r) => `${JSON.stringify(r)}\n`).join(""), { mode: 0o600 });
      await rename(tmp, this.#file);
      return all.length - keep.length;
    });
    this.#chain = job.catch(() => undefined);
    return job;
  }

  async #lines(): Promise<string[]> {
    try {
      const text = await readFile(this.#file, "utf8");
      return text.split("\n").filter((l) => l.trim() !== "");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw e;
    }
  }

  async #readAll(): Promise<JournalRecord[]> {
    const lines = await this.#lines();
    return lines.map((l) => {
      try {
        return JSON.parse(l) as JournalRecord;
      } catch {
        throw new Error("Journal is corrupted. Run the verify command.");
      }
    });
  }
}
