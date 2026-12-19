import { test } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { decide } from "../src/core/policy.ts";
import type { PolicyContext } from "../src/core/policy.ts";
import type { Operation } from "../src/core/types.ts";

const base = path.resolve(os.tmpdir(), "pw-policy-test");
const projectDir = path.join(base, "project");
const homeDir = path.join(base, "home");

const trusted: PolicyContext = { projectDir, homeDir, trust: "trusted", protectedBranches: ["main", "master"] };
const untrusted: PolicyContext = { ...trusted, trust: "untrusted" };

const act = (op: Operation, ctx = trusted) => decide(op, ctx).action;

test("read and write inside the project are allowed", () => {
  assert.equal(act({ kind: "read", target: "src/app.ts" }), "allow");
  assert.equal(act({ kind: "write", target: "src/app.ts" }), "allow");
  assert.equal(act({ kind: "write", target: path.join(projectDir, "README.md") }), "allow");
});

test("delete: inside needs a button, outside needs a second factor", () => {
  assert.equal(act({ kind: "delete", target: "build/tmp" }), "ask");
  assert.equal(act({ kind: "delete", target: path.join(base, "other", "file.txt") }), "ask-strong");
});

test("path traversal does not escape the project", () => {
  assert.equal(act({ kind: "delete", target: "../outside.txt" }), "ask-strong");
  assert.equal(act({ kind: "write", target: "src/../../outside.txt" }), "ask-strong");
  assert.equal(act({ kind: "write", target: "src/../ok.txt" }), "allow");
});

test("a sibling folder with the same prefix is outside", () => {
  assert.equal(act({ kind: "write", target: path.join(base, "project-evil", "x.txt") }), "ask-strong");
});

test(".env files are denied, examples are fine", () => {
  assert.equal(act({ kind: "read", target: ".env" }), "deny");
  assert.equal(act({ kind: "read", target: "config/.env.local" }), "deny");
  assert.equal(act({ kind: "write", target: ".env.production" }), "deny");
  assert.equal(act({ kind: "read", target: ".env.example" }), "allow");
});

test("secret locations in the home folder are denied", () => {
  for (const d of [".ssh", ".aws", ".pilotwire", ".gnupg"]) {
    assert.equal(act({ kind: "read", target: path.join(homeDir, d, "x") }), "deny", d);
  }
  assert.equal(act({ kind: "read", target: path.join(homeDir, ".config", "google-chrome", "Default") }), "deny");
});

test("agent global config: readable by policy, never writable", () => {
  assert.equal(act({ kind: "write", target: path.join(homeDir, ".claude", "settings.json") }), "deny");
  assert.equal(act({ kind: "delete", target: path.join(homeDir, ".codex", "config.toml") }), "deny");
  assert.equal(act({ kind: "read", target: path.join(homeDir, ".codex", "config.toml") }), "ask"); // outside project
});

test("project agent config and git hooks need approval", () => {
  assert.equal(act({ kind: "write", target: ".git/hooks/pre-commit" }), "ask");
  assert.equal(act({ kind: "write", target: ".claude/settings.json" }), "ask");
  assert.equal(act({ kind: "write", target: ".mcp.json" }), "ask");
  assert.equal(act({ kind: "config-edit", target: "git hook" }), "ask");
});

test("install and unknown commands need a button", () => {
  assert.equal(act({ kind: "install", target: "left-pad" }), "ask");
  assert.equal(act({ kind: "command", target: "make build" }), "ask");
  assert.equal(act({ kind: "other", target: "?" }), "ask");
});

test("git push: feature branch asks, protected or unknown branch is critical", () => {
  assert.equal(act({ kind: "git-push", target: "origin", branch: "pilotwire/task-1" }), "ask");
  assert.equal(act({ kind: "git-push", target: "origin", branch: "main" }), "ask-strong");
  assert.equal(act({ kind: "git-push", target: "origin" }), "ask-strong");
});

test("critical operations need a second factor", () => {
  assert.equal(act({ kind: "deploy", target: "production" }), "ask-strong");
  assert.equal(act({ kind: "privileged", target: "sudo apt install x" }), "ask-strong");
  assert.equal(act({ kind: "policy-change", target: "trust level" }), "ask-strong");
});

test("untrusted project: read-only, no network, no push, commands asked", () => {
  assert.equal(act({ kind: "read", target: "src/app.ts" }, untrusted), "allow");
  assert.equal(act({ kind: "write", target: "src/app.ts" }, untrusted), "deny");
  assert.equal(act({ kind: "delete", target: "build/tmp" }, untrusted), "deny");
  assert.equal(act({ kind: "install", target: "x" }, untrusted), "deny");
  assert.equal(act({ kind: "git-push", target: "origin", branch: "feature" }, untrusted), "deny");
  assert.equal(act({ kind: "deploy", target: "production" }, untrusted), "deny");
  assert.equal(act({ kind: "command", target: "ls" }, untrusted), "ask");
});

test("every decision explains itself", () => {
  const d = decide({ kind: "delete", target: "build/tmp" }, trusted);
  assert.ok(d.reason.length > 0);
});
