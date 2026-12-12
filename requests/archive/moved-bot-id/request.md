# moved-bot-id
Tier: 1 · Status: concluded

## Owner's words and dialog

- 2026-12-12 the owner's words, snapshot origin/2026-12-12-owner-words.md

## Organized requirement

<!-- R1 from:2026-12-12-owner-words.md -->

### R1 obk names a moved bot's Orca bot by its id

In obk, for a bot whose bot.yaml has `moved:`, `obk message to` and `obk message send` MUST name Orca's bot by its id, not by the bot's name in the fleet: the road is `orca orchestration send --to bot:<id>`, and the chats are read with `orca bot chats --bot <id> --json`. The id is the `id` in `~/.orca/bots/<bot>/bot.json`, the folder Orca keeps for the bot, whatever display name the bot has in Orca. When that file is not there or gives no id, both commands MUST use the bot's name in the fleet, as before. obk only reads that file. It does not write to Orca's bot folders, and it does not make or rename an Orca bot.
Signed off: 2026-12-12 owner, origin/2026-12-12-signoff.md

## Outcome

Concluded 2026-12-12 with al conclude, on the working tree at 4011f32.

- R1 obk names a moved bot's Orca bot by its id, version 1, signed in S1:
  - KIT-57 rule: in docs/prd/prd.md, serves it
- Not known: whether the code, tests and documents do what the paragraphs say; whether the work has ended: the tool does not take a merged task or a reconciled spec as evidence of that.
