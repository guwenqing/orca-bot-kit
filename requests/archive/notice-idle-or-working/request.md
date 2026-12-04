# notice-idle-or-working
Tier: 1 · Status: concluded

## Owner's words and dialog

- 2026-12-04 the owner's words, snapshot origin/2026-12-04-owner-words.md

## Organized requirement

<!-- R1 from:2026-12-04-owner-words.md -->

### R1 Orca's notice comes when Orca has seen the receiver idle or working

The letter goes into the receiver's Orca mailbox, and Orca's own notice tells the receiver that mail waits. Since Orca 1.4.246, Orca types that notice into the receiver's tab when it has seen the receiver idle or working since Orca last started. A working Claude Code session takes it at its next step, and a working Codex session takes it into its running turn. The kit types nothing else into the receiver's tab. For urgent mail, `obk message send --interrupt` presses Escape once when the receiver is working, and then sends the letter. Known limits: Orca does not hold its notice while a Codex menu or question is on the screen, so the notice can answer it. After Orca restarts, it may not see a quiet receiver in a tab an older Orca opened until that receiver writes to its screen again. Until then the notice waits, and `--interrupt` takes the receiver as working and presses Escape.
Signed off: 2026-12-04 owner, origin/2026-12-04-signoff.md

## Outcome

Concluded 2026-12-04 with al conclude, on the working tree at 60b0d7c.

- R1 Orca's notice comes when Orca has seen the receiver idle or working, version 1, signed in S1:
  - KIT-36 rule: in docs/prd/prd.md, serves it
  - ADR-63: decides it (accepted)
- Not known: whether the code, tests and documents do what the paragraphs say; whether the work has ended: the tool does not take a merged task or a reconciled spec as evidence of that.
