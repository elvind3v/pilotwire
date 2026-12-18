# Decisions

| # | Decision |
|---|---|
| 1 | Build a Telegram ↔ agent bridge (not just a skill repo) |
| 2 | Local only; computer must be on (cloud later) |
| 3 | One bot per project via Telegram managed bots |
| 4 | User confirms each new project bot with one tap |
| 5 | Pilotwire starts the agent invisibly; no attaching to an open terminal |
| 6 | Extensible adapters for agents and messengers |
| 7 | Approvals wait indefinitely; reminder after 1h, then every 3h; never auto-decided |
| 8 | Approval only for dangerous operations (delete, package install, git push, unknown terminal commands); always for delete, deploy, production, secrets, privileged commands |
| 9 | Single user via one-time pairing code; ID allowlist; privacy and security first |
| 10 | Team IDs added later |
| 11 | Telegram gets summary only; secrets masked |
| 12 | The agent writes the summary (no extra model call) |
| 13 | Offline messages are not lost and not executed; list with Execute/Skip after restart |
| 14 | One bot per project; `/agent`, `/new`, `/sessions`; label like `[Claude · Session 3]`; one agent per project at a time |
| 15 | Agent confined to the project directory (guarantee is agent-dependent) |
| 16 | Notifications: start, finish, major milestones, plus `/status` |
| 17 | `/stop` keeps changes and lists changed files |
| 18 | Windows and macOS first; Linux later |
| 19 | Per-task branch/worktree; push needs approval; merge never automatic |
| 20 | Warn and wait on uncommitted changes |
| 21 | Tokens in the OS keychain |
| 22 | Text-only inbound for now |
| 23 | Reply in the user's language; fixed texts in language files (en, az) and `/language` |
| 24 | Local journal, short records, 90 days, `/history` |
| 25 | No telemetry at all |
| 26 | Long-task prompt after 1 hour; no auto-stop |
| 27 | Auto-start on boot with "Pilotwire started" message |
| 28 | Night mode (default off, 23:00–08:00): only approvals audible |
| 29 | MIT license |
| 30 | Name: Pilotwire (ControlAI dropped: name taken). Fallback: Kitelink |
| 31 | Build from scratch, not a fork of existing projects |
| 32 | First release: Codex and Claude Code adapters only (plus Fake); Antigravity and ACP later |
| 33 | Test with fake agents first, then real agents |
| 34 | Concept v2 approved |
| 35 | Technology: TypeScript on Node 22+ (revisit after the spike if needed) |
| 36 | Install: `npm install -g pilotwire`, then `pilotwire init` |
| 37 | Roadmap and compatibility table approved |
| 38–49 | Security hardening, see [threat-model.md](threat-model.md) |

Note: numbering here is the repository's canonical numbering. It was
renumbered from the earlier chat discussion; the content is the same.
