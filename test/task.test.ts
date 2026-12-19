import { test } from "node:test";
import assert from "node:assert/strict";
import { canTransition, isTerminal, stateAfterEvent, transition } from "../src/core/task.ts";

test("normal path: queued -> starting -> running -> completed", () => {
  let s = transition("queued", "starting");
  s = transition(s, "running");
  s = transition(s, "completed");
  assert.equal(s, "completed");
});

test("approval path: running -> waiting-for-approval -> running", () => {
  let s = transition("running", "waiting-for-approval");
  s = transition(s, "running");
  assert.equal(s, "running");
});

test("invalid changes are rejected", () => {
  assert.throws(() => transition("queued", "completed"));
  assert.throws(() => transition("waiting-for-approval", "completed"));
  assert.equal(canTransition("running", "queued"), false);
});

test("terminal states cannot change", () => {
  for (const t of ["completed", "failed", "cancelled"] as const) {
    assert.equal(isTerminal(t), true);
    assert.throws(() => transition(t, "running"));
  }
});

test("events map to states", () => {
  assert.equal(stateAfterEvent("starting", { type: "started", sessionId: "s" }), "running");
  assert.equal(
    stateAfterEvent("running", {
      type: "approval-request",
      approvalId: "a",
      operation: { kind: "delete", target: "x" },
    }),
    "waiting-for-approval",
  );
  assert.equal(
    stateAfterEvent("waiting-for-approval", {
      type: "approval-resolved",
      approvalId: "a",
      decision: "approve",
    }),
    "running",
  );
  assert.equal(stateAfterEvent("running", { type: "progress", text: "x" }), "running");
});
