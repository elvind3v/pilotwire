# Security Policy

Privacy and security are the first rule of this project.

## Status

Pilotwire is in **Phase 0 (design only)**. There is no runnable code yet.
The threat model is in [docs/threat-model.md](docs/threat-model.md). It has
**not** been reviewed by an independent security professional. Do not use any
future pre-release build for sensitive projects until that review happens.

## Reporting a vulnerability

Please do not open a public issue for security problems.
Use GitHub's private "Report a vulnerability" feature on this repository
(Security tab). If it is not enabled, contact the maintainer through the
email on their GitHub profile.

## Core guarantees (design invariants)

1. Only allowlisted Telegram IDs, in private chat, can create tasks.
2. Every approval is single-use and bound to one exact operation.
3. Policy cannot be changed by the agent, the repository, or chat messages.
4. Tokens never appear in logs or in Telegram.
5. Fail closed: if a safety check cannot run, the agent does not start.
6. No telemetry of any kind.
