import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeAgent } from "../src/adapters/agents/fake.ts";
import type { AgentEvent } from "../src/core/types.ts";

const req = (prompt: string) => ({ projectDir: "/tmp/project", prompt });

async function collect(events: AsyncIterable<AgentEvent>): Promise<AgentEvent[]> {
  const out: AgentEvent[] = [];
  for await (const e of events) out.push(e);
  return out;
}

// Returns the next event, or "none" if nothing arrives within ms.
async function nextOrNone(it: AsyncIterator<AgentEvent>, ms: number) {
  return Promise.race([
    it.next(),
    new Promise<"none">((resolve) => setTimeout(() => resolve("none"), ms)),
  ]);
}

test("default task: started, progress, summary, completed", async () => {
  const run = new FakeAgent().run(req("do something"));
  const types = (await collect(run.events)).map((e) => e.type);
  assert.deepEqual(types, ["started", "progress", "summary", "completed"]);
});

test("failure is reported", async () => {
  const run = new FakeAgent().run(req("[fail]"));
  const events = await collect(run.events);
  assert.deepEqual(events.map((e) => e.type), ["started", "failed"]);
});

test("approval waits and never decides by itself", async () => {
  const run = new FakeAgent().run(req("[approve]"));
  const it = run.events[Symbol.asyncIterator]();
  await it.next(); // started
  await it.next(); // progress
  const request = await it.next();
  assert.equal((request.value as AgentEvent).type, "approval-request");
  // Nothing more may arrive without a decision.
  assert.equal(await nextOrNone(it, 150), "none");
});

test("approve continues the task", async () => {
  const run = new FakeAgent().run(req("[approve]"));
  const it = run.events[Symbol.asyncIterator]();
  await it.next();
  await it.next();
  const request = (await it.next()).value as Extract<AgentEvent, { type: "approval-request" }>;
  assert.deepEqual(request.operation, { kind: "delete", target: "build/tmp" });
  run.decide(request.approvalId, "approve");
  const rest: AgentEvent[] = [];
  for (let r = await it.next(); !r.done; r = await it.next()) rest.push(r.value);
  assert.deepEqual(rest.map((e) => e.type), ["approval-resolved", "progress", "summary", "completed"]);
  assert.equal((rest[1] as { text: string }).text, "Deleted build/tmp");
});

test("reject skips the action", async () => {
  const run = new FakeAgent().run(req("[approve]"));
  const it = run.events[Symbol.asyncIterator]();
  await it.next();
  await it.next();
  const request = (await it.next()).value as Extract<AgentEvent, { type: "approval-request" }>;
  run.decide(request.approvalId, "reject");
  const rest: AgentEvent[] = [];
  for (let r = await it.next(); !r.done; r = await it.next()) rest.push(r.value);
  assert.equal((rest[1] as { text: string }).text, "Skipped the deletion");
  assert.equal(rest.at(-1)?.type, "completed");
});

test("approvals are single-use and ids must be known", async () => {
  const run = new FakeAgent().run(req("[approve]"));
  const it = run.events[Symbol.asyncIterator]();
  await it.next();
  await it.next();
  const request = (await it.next()).value as Extract<AgentEvent, { type: "approval-request" }>;
  assert.throws(() => run.decide("wrong-id", "approve"));
  run.decide(request.approvalId, "reject");
  assert.throws(() => run.decide(request.approvalId, "approve")); // second answer
});

test("cancel while waiting for approval ends with cancelled", async () => {
  const run = new FakeAgent().run(req("[approve]"));
  const it = run.events[Symbol.asyncIterator]();
  await it.next();
  await it.next();
  const request = (await it.next()).value as Extract<AgentEvent, { type: "approval-request" }>;
  await run.cancel();
  const rest: AgentEvent[] = [];
  for (let r = await it.next(); !r.done; r = await it.next()) rest.push(r.value);
  assert.deepEqual(rest.map((e) => e.type), ["approval-resolved", "cancelled"]);
  assert.throws(() => run.decide(request.approvalId, "approve")); // too late
});

test("cancel stops a slow task", async () => {
  const run = new FakeAgent().run(req("[slow]"));
  const it = run.events[Symbol.asyncIterator]();
  await it.next();
  await it.next();
  await run.cancel();
  const last = await it.next();
  assert.equal((last.value as AgentEvent).type, "cancelled");
  assert.equal((await it.next()).done, true);
});

test("preflight can fail closed", async () => {
  const agent = new FakeAgent({ ok: false, reason: "sandbox not active" });
  assert.deepEqual(await agent.preflight(), { ok: false, reason: "sandbox not active" });
});
