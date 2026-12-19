import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { InboxQueue, MAX_PENDING } from "../src/core/queue.ts";

async function setup() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "pw-queue-"));
  const file = path.join(dir, "queue.json");
  const queue = new InboxQueue(file);
  await queue.open();
  return { dir, file, queue, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

const msg = (n: number, text = `task ${n}`, projectId = "p1") => ({
  dedupeKey: `telegram:${n}`,
  projectId,
  userId: "42",
  text,
});

test("messages are stored as pending and nothing runs them", async () => {
  const { queue, cleanup } = await setup();
  const item = await queue.enqueue(msg(1));
  assert.equal(item.status, "pending");
  assert.deepEqual(queue.pending().map((i) => i.id), [item.id]);
  await cleanup();
});

test("queued messages survive a restart", async () => {
  const { file, queue, cleanup } = await setup();
  await queue.enqueue(msg(1));
  await queue.enqueue(msg(2));
  const again = new InboxQueue(file);
  await again.open();
  assert.deepEqual(again.pending().map((i) => i.text), ["task 1", "task 2"]);
  const third = await again.enqueue(msg(3));
  assert.equal(third.id, "q3"); // ids keep counting
  await cleanup();
});

test("the same message is stored once, and a later edit is ignored", async () => {
  const { queue, cleanup } = await setup();
  const first = await queue.enqueue(msg(1, "original text"));
  const again = await queue.enqueue(msg(1, "EDITED text"));
  assert.equal(again.id, first.id);
  assert.equal(queue.pending().length, 1);
  assert.equal(queue.get(first.id)?.text, "original text");
  await cleanup();
});

test("resolve works once per item", async () => {
  const { queue, cleanup } = await setup();
  const item = await queue.enqueue(msg(1));
  const done = await queue.resolve(item.id, "executed");
  assert.equal(done.status, "executed");
  assert.equal(queue.pending().length, 0);
  await assert.rejects(queue.resolve(item.id, "skipped"));
  await assert.rejects(queue.resolve("nope", "skipped"));
  await cleanup();
});

test("resolved state is saved to disk", async () => {
  const { file, queue, cleanup } = await setup();
  const item = await queue.enqueue(msg(1));
  await queue.resolve(item.id, "skipped");
  const again = new InboxQueue(file);
  await again.open();
  assert.equal(again.pending().length, 0);
  assert.equal(again.get(item.id)?.status, "skipped");
  await cleanup();
});

test("pending can be listed per project", async () => {
  const { queue, cleanup } = await setup();
  await queue.enqueue(msg(1, "a", "p1"));
  await queue.enqueue(msg(2, "b", "p2"));
  assert.deepEqual(queue.pending("p2").map((i) => i.text), ["b"]);
  await cleanup();
});

test("the queue has a size limit", async () => {
  const { queue, cleanup } = await setup();
  for (let i = 1; i <= MAX_PENDING; i++) await queue.enqueue(msg(i));
  await assert.rejects(queue.enqueue(msg(MAX_PENDING + 1)), /full/);
  await cleanup();
});

test("a corrupted queue file stops startup and is left untouched", async () => {
  const { file, cleanup } = await setup();
  await writeFile(file, "{ not valid json");
  const broken = new InboxQueue(file);
  await assert.rejects(broken.open(), /corrupted/);
  assert.equal(await readFile(file, "utf8"), "{ not valid json");
  await cleanup();
});

test("parallel enqueues get unique ids", async () => {
  const { queue, cleanup } = await setup();
  const items = await Promise.all(Array.from({ length: 20 }, (_, i) => queue.enqueue(msg(i + 1))));
  assert.equal(new Set(items.map((i) => i.id)).size, 20);
  await cleanup();
});
