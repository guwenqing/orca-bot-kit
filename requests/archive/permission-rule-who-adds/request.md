# permission-rule-who-adds
Tier: 1 · Status: concluded

## Owner's words and dialog

- 2026-12-11 the owner's words, snapshot origin/2026-12-11-owner-words.md

## Organized requirement

<!-- R1 from:2026-12-11-owner-words.md -->

### R1 Bot Father adds a rule for the kit's own commands, and decides the rest

A bot's further permission rules are written through `obk permission allow`. Bot Father, the fleet's manager, MAY add a rule for one of the kit's own commands with no ask to the user. Bot Father decides any other rule, and MUST ask the user first when it is not sure. Narrow and exact only: a rule that lets a bot run any command, a program with any arguments, or any file stays the user's to add by hand. An approval still widens only after the user's yes, through `obk permission approval`. No bot grants a rule or an approval to itself, and no bot edits one into or out of a settings file by hand. The kit's rule unit `limits` says the same, and cites no owner words that no source holds.
Signed off: 2026-12-11 owner, origin/2026-12-11-signoff.md

## Outcome

Concluded 2026-12-11 with al conclude, on the working tree at c64ebd7.

- R1 Bot Father adds a rule for the kit's own commands, and decides the rest, version 1, signed in S1:
  - KIT-26 rule: in docs/prd/prd.md, serves it
  - ADR-66: decides it (accepted)
- Not known: whether the code, tests and documents do what the paragraphs say; whether the work has ended: the tool does not take a merged task or a reconciled spec as evidence of that.
