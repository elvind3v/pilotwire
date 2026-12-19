import path from "node:path";
import type { Operation } from "./types.ts";

// Policy engine (decisions 8, 38, 40, 42, 45).
// It decides what happens to an operation. The agent, the repository and chat
// messages can never change these rules: they live in code and in CLI settings.
//
// NOTE: paths are compared as text after path.resolve. Resolving symlinks
// (fs.realpath) is the adapter's job before it builds the Operation.

export type Trust = "trusted" | "untrusted";

export interface PolicyContext {
  projectDir: string;
  homeDir: string;
  trust: Trust;
  protectedBranches: readonly string[]; // e.g. ["main", "master"]
}

export type PolicyDecision =
  | { action: "allow"; reason: string } // tier 0
  | { action: "ask"; reason: string } // tier 1: approve with a button
  | { action: "ask-strong"; reason: string } // tier 2: needs a second factor
  | { action: "deny"; reason: string }; // never allowed

// Folders inside the user's home that the agent may never touch (decision 42).
const FORBIDDEN_HOME_DIRS = [
  ".ssh",
  ".aws",
  ".gnupg",
  ".pilotwire",
  ".config/gcloud",
  ".config/google-chrome",
  ".config/chromium",
  ".mozilla",
  "AppData/Local/Google/Chrome",
  "AppData/Roaming/Mozilla",
  "Library/Application Support/Google/Chrome",
  "Library/Application Support/Firefox",
];

// Agent global config: readable, but write-protected (decision 45).
const PROTECTED_HOME_DIRS = [".claude", ".codex"];

// Files inside a project whose edits need approval (decision 45).
const CONFIG_PATHS = [".git/hooks", ".git/config", ".claude", ".codex", ".mcp.json"];

const ENV_EXAMPLES = new Set([".env.example", ".env.sample", ".env.template"]);

function isInside(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  if (rel === "") return true;
  if (path.isAbsolute(rel)) return false; // another drive on Windows
  return rel.split(path.sep)[0] !== "..";
}

function insideAny(base: string, subdirs: readonly string[], target: string): boolean {
  return subdirs.some((d) => isInside(path.resolve(base, ...d.split("/")), target));
}

function isEnvFile(target: string): boolean {
  const name = path.basename(target).toLowerCase();
  return (name === ".env" || name.startsWith(".env.")) && !ENV_EXAMPLES.has(name);
}

export function decide(op: Operation, ctx: PolicyContext): PolicyDecision {
  const untrusted = ctx.trust === "untrusted";

  switch (op.kind) {
    case "read":
    case "write":
    case "delete": {
      const target = path.resolve(ctx.projectDir, op.target);
      if (isEnvFile(target)) return { action: "deny", reason: "Access to .env files is not allowed" };
      if (insideAny(ctx.homeDir, FORBIDDEN_HOME_DIRS, target)) {
        return { action: "deny", reason: "This location holds secrets or Pilotwire's own data" };
      }
      if (op.kind !== "read" && insideAny(ctx.homeDir, PROTECTED_HOME_DIRS, target)) {
        return { action: "deny", reason: "Agent global configuration is write-protected" };
      }
      const inside = isInside(path.resolve(ctx.projectDir), target);
      if (op.kind === "read") {
        return inside
          ? { action: "allow", reason: "Read inside the project" }
          : { action: "ask", reason: "Read outside the project" };
      }
      if (untrusted) return { action: "deny", reason: "Untrusted project is read-only" };
      if (op.kind === "delete") {
        return inside
          ? { action: "ask", reason: "Delete inside the project" }
          : { action: "ask-strong", reason: "Delete outside the project" };
      }
      // write
      if (!inside) return { action: "ask-strong", reason: "Write outside the project" };
      if (insideAny(path.resolve(ctx.projectDir), CONFIG_PATHS, target)) {
        return { action: "ask", reason: "Edit of agent configuration or git hooks" };
      }
      return { action: "allow", reason: "Write inside the project" };
    }

    case "install":
      return untrusted
        ? { action: "deny", reason: "Untrusted project has no network access" }
        : { action: "ask", reason: "Package install" };

    case "git-push": {
      if (untrusted) return { action: "deny", reason: "Untrusted project cannot push" };
      const isProtected = op.branch === undefined || ctx.protectedBranches.includes(op.branch);
      return isProtected
        ? { action: "ask-strong", reason: "Push to a protected or unknown branch" }
        : { action: "ask", reason: "Git push" };
    }

    case "command":
      return { action: "ask", reason: "Terminal command" };

    case "config-edit":
      return untrusted
        ? { action: "deny", reason: "Untrusted project is read-only" }
        : { action: "ask", reason: "Edit of agent configuration or git hooks" };

    case "deploy":
      return untrusted
        ? { action: "deny", reason: "Untrusted project cannot deploy" }
        : { action: "ask-strong", reason: "Deploy or production change" };

    case "privileged":
      return { action: "ask-strong", reason: "Privileged command" };

    case "policy-change":
      return { action: "ask-strong", reason: "Policy change" };

    default:
      return { action: "ask", reason: "Unknown operation" };
  }
}
