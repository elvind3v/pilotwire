# Agent compatibility

Status: **Docs** = read from official documentation only, never run live.
**Verified** = passed a real test. Nothing is Verified yet.

| Capability | Fake | Codex | Claude Code |
|---|---|---|---|
| Headless run | Own (Phase 2) | `codex exec` (Docs) | `claude -p` (Docs) |
| Structured stream | Own | `--json` JSONL (Docs) | `--output-format stream-json` (Docs) |
| Resume session | Own | `exec resume` (Docs) | `--resume <id>` (Docs) |
| Remote approval | Own | `codex app-server` JSON-RPC; some methods behind `experimentalApi` (Docs) | PreToolUse hook or `--permission-prompt-tool`; `defer` undocumented (Docs) |
| Approvals in plain exec | — | None; needs app-server | Via hook |
| Sandbox | Simulated | OS-level; workspace-write default, network off (Docs) | OS-level; falls back to unsandboxed if it cannot start (Docs) |
| Windows | Yes | Native sandbox; Windows 11 recommended (Docs) | Sandbox unverified; blocked (decision 41) |
| macOS | Yes | Docs | Docs |

## Confinement policy

| Agent | Guarantee | Pilotwire policy |
|---|---|---|
| Fake | Full (test) | Simulated |
| Codex | Enforced by OS | Refuses settings weaker than the trust level |
| Claude Code | Permission rules block built-in tools only, not bash subprocesses (`Read(./.env)` blocked, `cat .env` not) | Refuses to start without an active sandbox, unless explicit local CLI consent |

## Accounts and test path

| Agent | Requires | Test path |
|---|---|---|
| Fake | Nothing | Anywhere |
| Codex | Free ChatGPT account (small limits, possible phone verification) | Phase 3, owner's computer |
| Claude Code | Pro/Max/Team/Enterprise or Console API key (free plan not enough) | Small API credit or outside tester, Phase 4 |

Anthropic's subscription and third-party terms changed several times in 2026.
Re-check before release; an API key avoids most ambiguity.

## Later candidates

- **Antigravity (`agy`)**: risky. Pipe/non-TTY bugs, approvals only via hooks
  (hook becomes the only gate), reports of account blocks.
- **ACP registry**: one adapter for many agents; later phase.
