# orca-native-bots-v4
Tier: 1 · Status: concluded

## Owner's words and dialog

- 2026-12-08 the owner's words, snapshot origin/2026-12-08-owner-words.md

## Organized requirement

<!-- R1 from:2026-12-08-owner-words.md replaces:orca-native-bots/R1 -->

### R1 The kit is built again as add-ons to Orca's own bots, and the bots move to them one at a time

The kit MUST first be built again, in a new repo and from the start, to give every obk feature and scenario that Orca's own bots lack, the same way or another way that fits Orca. The new kit MUST depend directly on Orca's own bots, and it SHOULD give the missing parts as several plugin-like add-ons, split where the parts differ. When its tests pass and nothing is wrong, the owner's bots MUST move to Orca's own bots one at a time, and each bot MUST keep running on obk as it does now until it moves. After the last bot moves, the old kit is taken down, and the take-down MUST have the owner's yes at that time.

One bot MAY handle one epic that touches many repos. Orca MUST NOT manage the repos that bots work on, and the add-ons MUST NOT manage them either: the start prompt of every bot chat, worker and scheduled job MUST name the folder where it clones and works, outside the fleet repo. The kit MUST NOT make an Orca project for each repo, and it MUST NOT make one for an epic while the bot-folder way passes the live checks. A bot whose work fails those checks MUST stay on obk until it can move with one Create press and no other step; the owner decides at that time whether its epic project may let Orca hold the epic's repos. A bot's existing checkout MAY stay where it is. A new bot MAY cost the owner one press of Orca's Create and no other step, and its permission MAY stay as Orca sets it. The kit's trim of Claude's system prompt MAY be lost.

Each bot's way of working MUST stay with the bot: its rules and skills MUST be generated from the owner's layer into the bot's own folder, and no file at user level or above all bots MAY carry them. The bot chat and its workers MUST get the same rules, for every agent the kit supports, from files that each agent reads by itself, not from rules text that the bot copies into a prompt; scheduled jobs SHOULD get them the same way. The new kit MUST NOT carry the kit's layer for temporary sessions; that layer MAY come back only for what live checks show that Orca's bots cannot do.
Signed off: 2026-12-08 owner, origin/2026-12-08-signoff.md

## Outcome

Concluded 2026-12-08 with al conclude, on the working tree at 0c56493.

- R1 The kit is built again as add-ons to Orca's own bots, and the bots move to them one at a time, version 1, signed in S1:
  - KIT-22 rule: in docs/prd/prd.md, serves it
  - ADR-65: decides it (accepted)
- Not known: whether the code, tests and documents do what the paragraphs say; whether the work has ended: the tool does not take a merged task or a reconciled spec as evidence of that.
