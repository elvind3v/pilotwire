# Pilotwire

> Control your AI coding agents from your phone. Privacy first.

Pilotwire is a small local program that connects **Telegram** to **AI coding
agents** (Codex and Claude Code first) running on your own computer. Each
project gets its own Telegram chat. You send tasks, follow progress, and
approve risky actions from anywhere.

**Status: Phase 0 — design only. No runnable code yet.** See
[PROGRESS.md](PROGRESS.md).

## How it works

- One local process on your computer. It only makes **outbound** connections
  (Telegram long polling). No public port, no server, no cloud.
- Your computer must be on and online.
- Each project = one Telegram bot/chat (created through Telegram managed bots,
  with one confirmation tap from you).
- You see **summaries only**, never raw code or terminal output (optional
  content-free mode shows status only).
- Risky actions wait for your approval. They are never auto-approved, and an
  unanswered approval waits forever.

## Principles

1. Privacy and security first.
2. Local only; no telemetry.
3. Agents and messengers are plug-in adapters; adding one must not require
   rewriting the core.
4. Keep it simple.

## First release scope

Telegram, Windows + macOS, agents: Codex and Claude Code (plus a Fake agent
for tests). Antigravity, ACP, other messengers, teams, Linux: later.

## Documentation

- [Concept](docs/concept.md)
- [Threat model](docs/threat-model.md)
- [Decisions](docs/decisions.md)
- [Roadmap](docs/roadmap.md)
- [Agent compatibility](docs/compatibility.md)

## License

[MIT](LICENSE)
