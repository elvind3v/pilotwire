# Concept v2

## Goal

Let a user control AI coding agents on their own computer from Telegram:
give tasks, follow progress, approve risky actions, from anywhere.

## Architecture

A single local process, outbound-only (Telegram long polling), no public port.

- **Core**: project registry, session manager, task states, approval broker,
  policy engine, redactor, local queue, journal, i18n files.
- **Messenger adapter**: Telegram in v1. Others (e.g. WhatsApp) later.
- **Agent adapters**: declare their capabilities. Fake, Codex, Claude Code in v1.

Adding a messenger or an agent must not require rewriting the core.

Hierarchy: Project → Agent → Session → Task.
Task states: queued, starting, running, waiting-for-approval, completed,
failed, cancelled.

## Telegram model

- One bot per project, created through Telegram managed bots (user confirms
  with one tap). Chat names appear like normal contacts.
- Agent and session are chosen with commands (`/agent`, `/new`, `/sessions`).
  Messages are labelled like `[Claude · Session 3]`.
- One agent per project at a time (lock).
- Only the paired user, in private chat, can give tasks.

## Behaviour

- **Summaries only** go to Telegram; the agent writes the summary itself
  (no extra model call). Secrets are masked.
- **Notifications**: start, finish, major milestones, plus `/status`.
- **Approvals**: only for dangerous operations. They wait indefinitely, remind
  after 1 hour then every 3 hours, and are never auto-decided.
- **Offline**: messages are not lost and not executed. After restart they are
  shown as a list with Execute / Skip.
- **/stop** keeps changes and lists changed files.
- **Git**: per-task branch/worktree; push needs approval; merge is never
  automatic; warn and wait on uncommitted changes.
- **Language**: replies follow the user's language; fixed texts come from
  language files (en, az) and `/language`.
- **Night mode** (default off, 23:00–08:00): only approvals are audible.
- **Long tasks**: prompt after 1 hour, never auto-stop.
- **Auto-start** on boot with a "Pilotwire started" message.
- **Journal**: local, short records, 90 days, `/history`.
- **No telemetry.**

## Platforms

Windows and macOS first. Linux later. The computer must stay on (cloud
hosting is a possible later phase).

## Out of scope for the first release

Voice, images, files, cost tracking, cron/webhooks, cloud, other messengers,
team members, Linux, Antigravity, ACP, attaching to an open terminal.
