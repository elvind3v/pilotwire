# Progress

This file is the project's memory. Update it at the end of every work session.

## Current phase

**Phase 0 — Docs and repo skeleton** (done when the repo is pushed to GitHub)

## Done

- [x] Concept v2 approved
- [x] Threat model approved (decisions 38–49)
- [x] Roadmap approved (TypeScript, Node 22)
- [x] Compatibility table written
- [x] Repo skeleton created
- [x] Go/No-go #1: GO (2026-12-18). Chat opens automatically, no Start tap needed.
- [ ] Not verified: silent delivery on device, 24h update retention, bot count limit

## Next

- [x] Owner: GitHub name "pilotwire" is available (npm/PyPI/domain: check before release)
- [x] Owner: push the repo to GitHub
- [ ] Phase 1: Spike (Fake agent + real Telegram), then **Go/No-go #1**
  - [ ] Create the manager bot in BotFather and enable Bot Management Mode

## Open risks


- Bot count limit unknown
- Claude `defer` decision undocumented
- Hook/MCP wait timeout unknown
- Windows sandbox and sleep behavior unverified
- Vendor ToS may change (Claude, Antigravity)
- Name availability unverified
- Telegram account takeover only partly mitigated
- Prompt injection cannot be fully solved
