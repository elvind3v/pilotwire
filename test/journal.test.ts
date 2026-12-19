import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Journal } from "../src/core/journal.ts";
import { Redactor } from "../src/core/redact.ts";

async function setup(now: () => number = Date.now) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "pw-journal-"));
  const file = path.join(dir, "journal.jsonl");
  const journal = new Journal(file, new Redactor(), now);
  await journal.open();
  return { dir, file, journal, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

test("records form a verified chain", async () => {
  const { journal, cleanup } = await setup();
  const a = await journal.append("task-started", "p1", "Started task");
  const b = await journal.append("task-finished", "p1", "Finished task");
  assert.equal(a.seq, 1);
  assert.equal(b.seq, 2);
  assert.equal(b.prevHash, a.hash);
  assert.deepEqual(await journal.verify(), { ok: true, count: 2 });
  await cleanup();
});

test("editing a record is detected", async () => {
  const { file, journal, cleanup } = await setup();
  await journal.append("system", "p1", "one");
  await journal.append("system", "p1", "two");
  await journal.append("system", "p1", "three");
  const text = await readFile(file, "utf8");
  await writeFile(file, text.replace('"two"', '"TWO"'));
  const result = await journal.verify();
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.brokenAtSeq, 2);
  await cleanup();
});

test("removing a record in the middle is detected", async () => {
  const { file, journal, cleanup } = await setup();
  for (const t of ["one", "two", "three"]) await journal.append("system", "p1", t);
  const lines = (await readFile(file, "utf8")).split("\n").filter(Boolean);
  await writeFile(file, `${lines[0]}\n${lines[2]}\n`);
  const result = await journal.verify();
  assert.equal(result.ok, false);
  await cleanup();
});

test("a garbage line is reported, not a crash", async () => {
  const { file, journal, cleanup } = await setup();
  await journal.append("system", "p1", "one");
  await writeFile(file, `${await readFile(file, "utf8")}not json\n`);
  const result = await journal.verify();
  assert.equal(result.ok, false);
  await cleanup();
});

test("reopening continues the same chain", async () => {
  const { file, journal, cleanup } = await setup();
  await journal.append("system", "p1", "one");
  await journal.append("system", "p1", "two");
  const again = new Journal(file, new Redactor());
  await again.open();
  const third = await again.append("system", "p1", "three");
  assert.equal(third.seq, 3);
  assert.deepEqual(await again.verify(), { ok: true, count: 3 });
  await cleanup();
});

test("secrets are masked and text is short", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "pw-journal-"));
  const redactor = new Redactor();
  redactor.addValues(["my-very-secret-value"]);
  const journal = new Journal(path.join(dir, "j.jsonl"), redactor);
  await journal.open();
  const r = await journal.append("system", "p1", `used my-very-secret-value ${"x".repeat(500)}`);
  assert.equal(r.text.includes("my-very-secret-value"), false);
  assert.ok(r.text.length <= 200);
  await rm(dir, { recursive: true, force: true });
});

test("readRecent filters by project and limits", async () => {
  const { journal, cleanup } = await setup();
  await journal.append("system", "a", "a1");
  await journal.append("system", "b", "b1");
  await journal.append("system", "a", "a2");
  await journal.append("system", "a", "a3");
  const recent = await journal.readRecent(2, "a");
  assert.deepEqual(recent.map((r) => r.text), ["a2", "a3"]);
  await cleanup();
});

test("prune removes records older than 90 days and keeps the chain valid", async () => {
  let now = Date.parse("2026-01-01T00:00:00Z");
  const { journal, cleanup } = await setup(() => now);
  await journal.append("system", "p1", "old 1");
  await journal.append("system", "p1", "old 2");
  now += 100 * 24 * 60 * 60 * 1000;
  await journal.append("system", "p1", "new 1");
  await journal.append("system", "p1", "new 2");
  assert.equal(await journal.prune(90), 2);
  assert.deepEqual((await journal.readRecent(10)).map((r) => r.text), ["new 1", "new 2"]);
  assert.deepEqual(await journal.verify(), { ok: true, count: 2 });
  const next = await journal.append("system", "p1", "new 3");
  assert.equal(next.seq, 5);
  assert.deepEqual(await journal.verify(), { ok: true, count: 3 });
  await cleanup();
});

test("parallel appends keep numbers unique and the chain valid", async () => {
  const { journal, cleanup } = await setup();
  const records = await Promise.all(
    Array.from({ length: 25 }, (_, i) => journal.append("system", "p1", `event ${i}`)),
  );
  assert.equal(new Set(records.map((r) => r.seq)).size, 25);
  assert.deepEqual(await journal.verify(), { ok: true, count: 25 });
  await cleanup();
});
