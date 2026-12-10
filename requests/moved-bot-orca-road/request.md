# moved-bot-orca-road
Tier: 1 · Status: open

## Owner's words and dialog

- 2026-12-10 the owner's words, snapshot origin/2026-12-10-owner-words.md

## Organized requirement

<!-- R1 from:2026-12-10-owner-words.md -->

### R1 A bot that Orca's own bot serves gets Orca's road

In obk, a bot whose bot.yaml has a `moved:` map (since, by, reason) is served by Orca's own bot. For such a bot, `obk message to` answers with Orca's road `orca orchestration send --to bot:<bot>`, and `obk message send` posts there, with no check of its tabs or mailboxes. `obk health` takes the key as known. obk never writes the key.
Signed off: 2026-12-10 owner, origin/2026-12-10-signoff.md
