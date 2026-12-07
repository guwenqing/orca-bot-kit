# orca-native-bots
Tier: 1 · Status: open

## Owner's words and dialog

- 2026-12-07 the owner's words, snapshot origin/2026-12-07-owner-words.md

## Organized requirement

<!-- R1 from:2026-12-07-owner-words.md -->

### R1 The fleet moves to Orca's own bots, and the kit becomes their add-on

The owner's fleet MUST move from the kit's bots (an Orca folder project for each bot, a tab for each session) to Orca's own bots, in one move with no pilot, and only once a complete add-on gives every obk feature and scenario that Orca's bots lack, the same way or another way; the kit MUST become that add-on.

A new bot MAY cost the owner one press of Orca's Create, and the kit's trim of Claude's system prompt MAY be lost. Orca MUST NOT manage the repos that bots work on, and the add-on MUST NOT manage them either: the start prompt of every bot chat, worker and scheduled job MUST name the folder where it clones and works, outside the fleet repo. The kit's layer for temporary sessions MUST NOT be kept for the move; it MAY come back only for what live checks show that Orca's bots cannot do. Until the move, obk MUST keep working as it does now, and it MUST stay installed after the move as the way back.
