# Roadmap

## Technology

TypeScript on Node 22+. Reasons: agent ecosystems and examples are Node-based,
subprocess and JSON-RPC handling is easy, minimal dependencies, simple to
read. Install: `npm install -g pilotwire`, then `pilotwire init`.
Revisit after the spike if a blocking problem appears (Go is the alternative).

## Phases

### Phase 0 — Docs and repo skeleton
README, LICENSE (MIT), PROGRESS.md, `docs/`, directory structure.
Gate: docs approved, repo pushed.

### Phase 1 — Spike (Fake agent + real Telegram)
- Create a bot through the manager bot and obtain its token
- Long polling
- Does a new bot chat open automatically, or need one "Start" tap?
- `disable_notification`
- 24-hour update retention
- Button (callback) flow

Acceptance: one fake-agent task is given from Telegram, approved with a
button, and a summary returns.

**Go/No-go #1.** Go if managed-bot creation works (one Start tap accepted).
No-go: fall back to manual BotFather creation with a guided flow; decisions 3
and 4 are revisited.

### Phase 2 — Core MVP (with Fake agent)
Project registry, session manager, task states, approval broker, policy
engine, redaction, local queue, hash-chained journal, commands, i18n (en, az),
`pilotwire lock/unpair/stop`.

Acceptance: automated tests pass for every invariant (allowlist, single-use
approval, policy immutability, no token in logs, fail-closed). Offline
messages are not executed; Execute/Skip list appears after restart.

### Phase 3 — Codex adapter
`codex exec --json` for work, `codex app-server` for remote approvals.
Acceptance: with a free ChatGPT account, a real task runs and an approval
reaches Telegram.

**Go/No-go #2.** Go if the approval flow works for real. No-go (app-server
unstable behind `experimentalApi`): ship Codex read/plan-only, or defer it.

### Phase 4 — Claude Code adapter
`claude -p` with `stream-json`, PreToolUse hook for approvals, fail-closed
sandbox check. Test via a small API credit or an outside tester. Windows is
blocked until the sandbox is verified.

### Phase 5+
Antigravity, ACP, WhatsApp and other messengers, team IDs, Linux, cloud.

## Risk register

| Risk | Handling |
|---|---|
| New bot chat does not open automatically | Spike; Go/No-go #1 |
| Bot count limit unknown | Spike; clear error and guidance |
| Claude `defer` undocumented | Alternative: `--permission-prompt-tool` (MCP) |
| Hook/MCP wait timeout unknown | Measure in Phase 4 |
| Windows sandbox, sleep | Decision 41; power-setting guide |
| Vendor ToS changes | Re-check before release; API-key path |
| Name unverified | Owner checks; fallback Kitelink |
| Account takeover | TOTP and tiers; partial only |
| Prompt injection | Sandbox, fail-closed; cannot be fully solved |
| Real-agent tests not possible in the author's cloud environment | Fake-agent tests first; real checks on the owner's computer |
