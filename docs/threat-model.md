# Threat model

**Not reviewed by an independent security professional.** Review before any
public release.

## Invariants

1. Only allowlisted Telegram IDs, in private chat, create tasks.
2. Approvals are single-use and bound to one exact operation.
3. Policy cannot be changed by the agent, the repo, or chat messages.
4. No token in logs or Telegram.
5. Fail closed.

## Approval tiers (decision 38)

- **Tier 0**: normal sandboxed work, no prompt.
- **Tier 1**: dangerous operation, approve with a button.
- **Tier 2**: critical (push to protected branch, delete outside project,
  secrets, deploy/production, privileged commands, policy changes). Needs a
  TOTP code (5 failures → 15-minute lockout) or "approve only on computer".

## Hardening measures (decisions 39–49)

- **39** Adding projects, directory permissions, pairing and token operations
  happen only through the local CLI, never Telegram.
- **40** Projects are trusted or untrusted. Untrusted: plan/read-only, network
  off, every command approved, no push.
- **41** Fail-closed sandbox. The Claude adapter refuses to start if the
  sandbox is inactive, unless the local CLI gives explicit consent. Claude on
  Windows stays blocked until the sandbox is verified. Codex refuses settings
  weaker than the trust level.
- **42** Layered secret masking (value-based from `.env` files plus patterns).
  The agent is barred from `~/.ssh`, `~/.aws`, browser profiles, `.env`, and
  Pilotwire's own directory.
- **43** Only private chat plus allowlisted ID. Groups, channels, forwards and
  "via bot" messages are never tasks. Edits to queued messages do not change
  tasks.
- **44** Summaries are plain text: links disabled, previews off, control
  characters stripped. Approval shows only the operation Pilotwire derived
  itself. Agent explanations are labelled as written by the agent.
- **45** Policy is passed by CLI arguments. Edits to agent config files and
  git hooks need approval. `~/.pilotwire` and agent global config are
  write-protected.
- **46** The manager token is in memory only during `pilotwire add`.
  `pilotwire rotate` exists. Telegram identity is re-confirmed every 30 days
  with TOTP.
- **47** `pilotwire lock` and `unpair`. Hash-chained journal. Refuses to run
  as admin/root.
- **48** Optional content-free mode (only status goes to Telegram).
- **49** Minimal dependencies, lockfile, signed releases, no auto-update,
  pinned agent CLI versions; unknown versions warn or block.

Extras: Telegram cloud password / 2FA advice, local kill switch
(`pilotwire stop`, Telegram `/stop all`), real-operation display.

## Known residual risks

- Telegram account takeover: partly mitigated (TOTP for critical operations).
- Prompt injection cannot be fully solved.
- Telegram bot chats are not end-to-end encrypted.
- Claude permission rules only block built-in tools, not bash subprocesses.
