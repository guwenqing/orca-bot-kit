# moved-bot-orca-road
Tier: 1 · Status: concluded

## Owner's words and dialog

- 2026-12-10 the owner's words, snapshot origin/2026-12-10-owner-words.md

## Organized requirement

<!-- R1 from:2026-12-10-owner-words.md -->

### R1 A bot that Orca's own bot serves gets Orca's road

In obk, a bot whose bot.yaml has a `moved:` map (since, by, reason) is served by Orca's own bot. For such a bot, `obk message to` answers with Orca's road `orca orchestration send --to bot:<bot>`, and `obk message send` posts there, with no check of its tabs or mailboxes. `obk health` takes the key as known. obk never writes the key.
Signed off: 2026-12-10 owner, origin/2026-12-10-signoff.md

## Outcome

Concluded 2026-12-11 with al conclude, on the working tree at 44573a5.

- R1 A bot that Orca's own bot serves gets Orca's road, version 1, signed in S1:
  - KIT-57 rule: in docs/prd/prd.md, serves it
- Not known: whether the code, tests and documents do what the paragraphs say; whether the work has ended: the tool does not take a merged task or a reconciled spec as evidence of that.
