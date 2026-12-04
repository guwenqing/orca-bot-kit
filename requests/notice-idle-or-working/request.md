# notice-idle-or-working
Tier: 1 · Status: open

## Owner's words and dialog

- 2026-12-04 the owner's words, snapshot origin/2026-12-04-owner-words.md

## Organized requirement

<!-- R1 from:2026-12-04-owner-words.md -->

### R1 Orca's notice comes when Orca has seen the receiver idle or working

The letter goes into the receiver's Orca mailbox, and Orca's own notice tells the receiver that mail waits. Since Orca 1.4.246, Orca types that notice into the receiver's tab when it has seen the receiver idle or working since Orca last started. A working Claude Code session takes it at its next step, and a working Codex session takes it into its running turn. The kit types nothing else into the receiver's tab. For urgent mail, `obk message send --interrupt` presses Escape once when the receiver is working, and then sends the letter. Known limits: Orca does not hold its notice while a Codex menu or question is on the screen, so the notice can answer it. After Orca restarts, it may not see a quiet receiver in a tab an older Orca opened until that receiver writes to its screen again. Until then the notice waits, and `--interrupt` takes the receiver as working and presses Escape.
Signed off: 2026-12-04 owner, origin/2026-12-04-signoff.md
