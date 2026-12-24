import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { FakeAgent } from "../src/adapters/agents/fake.ts";
import { FakeMessenger } from "../src/adapters/messengers/fake.ts";
import { Journal } from "../src/core/journal.ts";
import { Orchestrator } from "../src/core/orchestrator.ts";
import type { Project } from "../src/core/orchestrator.ts";
import { InboxQueue } from "../src/core/queue.ts";
import { Redactor } from "../src/core/redact.ts";
import type { PreflightResult } from "../src/core/types.ts";

const NOW = Date.parse("2026-12-24T10:00:00Z");
const OWNER = "42";

async function setup(opts: { preflight?: PreflightResult; prefill?: boolean } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "pw-orch-"));
  const redactor = new Redactor();
  const journal = new Journal(path.join(dir, "journal.jsonl"), redactor);
  await journal.open();
  const queue = new InboxQueue(path.join(dir, "queue.json"));
  await queue.open();
  const messenger = new FakeMessenger();
  const project: Project = {
    id: "p1",
    ownerUserId: OWNER,
    dir: path.join(dir, "project"),
    agentId: "fake",
    trust: "trusted",
    protectedBranches: ["main"],
  };
  if (opts.prefill) {
    await queue.enqueue({ dedupeKey: "telegram:1", projectId: "p1", userId: OWNER, text: "old task" });
  }
  const orch = new Orchestrator({
    projects: [project],
    agents: [new FakeAgent(opts.preflight)],
    messenger,
    queue,
    journal,
    redactor,
    homeDir: path.join(dir, "home"),
    now: () => NOW,
  });
  await orch.start();
  const text = (t: string, extra: { userId?: string; sentAt?: number; key?: string; projectId?: string } = {}) =>
    messenger.emit({
      type: "text",
      projectId: extra.projectId ?? "p1",
      userId: extra.userId ?? OWNER,
      text: t,
      dedupeKey: extra.key ?? `telegram:${Math.random()}`,
      sentAt: extra.sentAt ?? NOW,
    });
  return { dir, orch, messenger, journal, queue, text, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

async function until(check: () => boolean, ms = 2000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("Timed out waiting for the condition");
    await new Promise((r) => setTimeout(r, 5));
  }
}

const quiet = (ms = 80) => new Promise((r) => setTimeout(r, ms));
const journalText = async (j: Journal) => (await j.readRecent(100)).map((r) => `${r.type}: ${r.text}`).join("\n");

test("full flow: task, approval by button, summary, finish", async () => {
  const s = await setup();
  s.text("please clean up [approve]");
  await until(() => s.messenger.approvals.length === 1);
  const ask = s.messenger.approvals[0];
  assert.deepEqual(ask.operation, { kind: "delete", target: "build/tmp" });

  s.messenger.emit({ type: "approval-answer", projectId: "p1", userId: OWNER, approvalId: ask.approvalId, decision: "approve" });
  await until(() => s.messenger.allText().includes("Task finished."));

  const said = s.messenger.allText();
  assert.ok(said.includes("Task started."));
  assert.ok(said.includes("Fake task finished."));
  assert.equal(said.includes("Working on the task"), false); // progress is not forwarded
  const log = await journalText(s.journal);
  assert.ok(log.includes("task-started"));
  assert.ok(log.includes("Approved by button"));
  assert.ok(log.includes("task-finished: Task completed"));
  assert.equal((await s.journal.verify()).ok, true);
  await s.cleanup();
});

test("strangers are ignored and never answered", async () => {
  const s = await setup();
  s.text("do something", { userId: "999" });
  s.text("do something", { projectId: "unknown" });
  await quiet();
  assert.equal(s.messenger.texts.length, 0);
  const log = await journalText(s.journal);
  assert.ok(log.includes("security"));
  assert.equal(log.includes("task-started"), false);
  await s.cleanup();
});

test("an old message is queued and offered, never run", async () => {
  const s = await setup();
  s.text("old job", { sentAt: NOW - 5 * 60_000, key: "telegram:7" });
  await until(() => s.messenger.offers.length === 1);
  assert.equal(s.queue.pending().length, 1);
  assert.equal(s.messenger.texts.length, 0); // nothing started
  // the same message again does not create a second offer
  s.text("old job", { sentAt: NOW - 5 * 60_000, key: "telegram:7" });
  await quiet();
  assert.equal(s.messenger.offers.length, 1);
  assert.equal(s.queue.pending().length, 1);
  await s.cleanup();
});

test("Execute runs the queued message once, Skip does not run it", async () => {
  const s = await setup();
  s.text("job one", { sentAt: NOW - 5 * 60_000, key: "telegram:1" });
  s.text("job two", { sentAt: NOW - 5 * 60_000, key: "telegram:2" });
  await until(() => s.messenger.offers.length === 2);
  const [one, two] = s.messenger.offers;

  s.messenger.emit({ type: "queue-answer", projectId: "p1", userId: OWNER, itemId: two.itemId, decision: "skip" });
  await until(() => s.messenger.allText().includes("Skipped."));
  assert.equal(s.messenger.allText().includes("Task started."), false);

  s.messenger.emit({ type: "queue-answer", projectId: "p1", userId: OWNER, itemId: one.itemId, decision: "execute" });
  await until(() => s.messenger.allText().includes("Task finished."));
  assert.equal(s.queue.pending().length, 0);

  // answering again changes nothing
  const before = s.messenger.texts.length;
  s.messenger.emit({ type: "queue-answer", projectId: "p1", userId: OWNER, itemId: one.itemId, decision: "execute" });
  await quiet();
  assert.equal(s.messenger.texts.length, before);
  await s.cleanup();
});

test("messages waiting from before the start are offered, not run", async () => {
  const s = await setup({ prefill: true });
  assert.equal(s.messenger.offers.length, 1);
  assert.equal(s.messenger.offers[0].preview, "old task");
  assert.equal(s.messenger.texts.length, 0);
  await s.cleanup();
});

test("a second task while one is waiting gets 'busy'", async () => {
  const s = await setup();
  s.text("first [approve]");
  await until(() => s.messenger.approvals.length === 1);
  s.text("second");
  await until(() => s.messenger.allText().includes("busy"));
  assert.equal(s.messenger.allText().split("Task started.").length - 1, 1);
  await s.cleanup();
});

test("a failed safety check means the agent never starts", async () => {
  const s = await setup({ preflight: { ok: false, reason: "sandbox not active" } });
  s.text("do it");
  await until(() => s.messenger.allText().includes("cannot start"));
  assert.ok(s.messenger.allText().includes("sandbox not active"));
  assert.equal(s.messenger.allText().includes("Task started."), false);
  assert.ok((await journalText(s.journal)).includes("Agent did not start"));
  await s.cleanup();
});

test("critical operations cannot be approved by a button, only on the computer", async () => {
  const s = await setup();
  s.text("ship it [critical]");
  await until(() => s.messenger.allText().includes("only be approved on your computer"));
  assert.equal(s.messenger.approvals.length, 0); // no button was offered

  // a forged button answer is refused
  s.messenger.emit({ type: "approval-answer", projectId: "p1", userId: OWNER, approvalId: "ap-1-1", decision: "approve" });
  await quiet();
  assert.equal(s.messenger.allText().includes("Task finished."), false);
  assert.ok((await journalText(s.journal)).includes("Button answer refused"));

  s.orch.decideLocally("p1", "ap-1-1", "approve");
  await until(() => s.messenger.allText().includes("Task finished."));
  assert.ok((await journalText(s.journal)).includes("Approved on the computer"));
  await s.cleanup();
});

test("forbidden operations are rejected by policy without asking", async () => {
  const s = await setup();
  s.text("read secrets [forbidden]");
  await until(() => s.messenger.allText().includes("Task finished."));
  assert.equal(s.messenger.approvals.length, 0);
  assert.ok(s.messenger.allText().includes("Blocked by policy"));
  assert.ok((await journalText(s.journal)).includes("Denied by policy"));
  await s.cleanup();
});

test("/stop cancels a waiting task and old approvals stop working", async () => {
  const s = await setup();
  s.text("work [approve]");
  await until(() => s.messenger.approvals.length === 1);
  const id = s.messenger.approvals[0].approvalId;
  s.text("/stop");
  await until(() => s.messenger.allText().includes("Task stopped."));
  s.messenger.emit({ type: "approval-answer", projectId: "p1", userId: OWNER, approvalId: id, decision: "approve" });
  await quiet();
  assert.ok((await journalText(s.journal)).includes("unknown approval"));
  // a new task can start again
  s.text("again");
  await until(() => s.messenger.allText().includes("Task finished."));
  await s.cleanup();
});

test("approval answers from another user are ignored", async () => {
  const s = await setup();
  s.text("work [approve]");
  await until(() => s.messenger.approvals.length === 1);
  s.messenger.emit({
    type: "approval-answer",
    projectId: "p1",
    userId: "999",
    approvalId: s.messenger.approvals[0].approvalId,
    decision: "approve",
  });
  await quiet();
  assert.equal(s.messenger.allText().includes("Task finished."), false);
  await s.cleanup();
});

test("/status reports the state", async () => {
  const s = await setup();
  s.text("/status");
  await until(() => s.messenger.allText().includes("State: idle"));
  s.text("work [approve]");
  await until(() => s.messenger.approvals.length === 1);
  s.text("/status");
  await until(() => s.messenger.allText().includes("State: waiting-for-approval"));
  assert.ok(s.messenger.allText().includes("Pending approvals: 1"));
  await s.cleanup();
});

test("unknown commands get a short help text", async () => {
  const s = await setup();
  s.text("/nope");
  await until(() => s.messenger.allText().includes("Unknown command"));
  await s.cleanup();
});
