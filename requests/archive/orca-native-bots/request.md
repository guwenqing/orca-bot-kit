# orca-native-bots
Tier: 1 · Status: concluded

## Owner's words and dialog

- 2026-12-07 the owner's words, snapshot origin/2026-12-07-owner-words.md
- 2026-12-07 evening, the owner's words that correct the reading of the move, snapshot origin/2026-12-08-github-com-guwenqing-orca-bot-kit-issues-900-issue.md

## Organized requirement

<!-- R1 from:2026-12-07-owner-words.md,2026-12-08-github-com-guwenqing-orca-bot-kit-issues-900-issue.md -->

### R1 The kit is built again as add-ons to Orca's own bots, and the bots move to them one at a time

The kit MUST first be built again, in a new repo and from the start, to give every obk feature and scenario that Orca's own bots lack, the same way or another way. The new kit MUST depend directly on Orca's own bots, and it SHOULD give the missing parts as plugin-like add-ons, several where the parts differ. When its tests pass and nothing is wrong, the owner's bots MUST move to Orca's own bots one at a time, and each bot MUST keep running on obk as it does now until it moves. After the last bot moves, the old kit is taken down, and the take-down MUST have the owner's yes at that time.

A new bot MAY cost the owner one press of Orca's Create, and the kit's trim of Claude's system prompt MAY be lost. Orca MUST NOT manage the repos that bots work on, and the add-ons MUST NOT manage them either: the start prompt of every bot chat, worker and scheduled job MUST name the folder where it clones and works, outside the fleet repo. The new kit MUST NOT carry the kit's layer for temporary sessions; that layer MAY come back only for what live checks show that Orca's bots cannot do.
Signed off: 2026-12-08 owner, origin/2026-12-08-signoff.md

## Outcome

Concluded 2026-12-08 with al conclude, on the working tree at 6d7ca7e.

- R1 The kit is built again as add-ons to Orca's own bots, and the bots move to them one at a time, version 3, signed in S1:
  - KIT-22 rule: in docs/prd/prd.md, serves it
  - ADR-64: decides it (accepted)
- Not known: whether the code, tests and documents do what the paragraphs say; whether the work has ended: the tool does not take a merged task or a reconciled spec as evidence of that.
