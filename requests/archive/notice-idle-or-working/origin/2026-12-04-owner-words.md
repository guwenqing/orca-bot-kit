Source: https://github.com/guwenqing/orca-bot-kit/issues/859#issuecomment-7397891572
Fetched: 2026-12-04T01:29Z
SHA-256: 20222712882d835833d4fa7979211553b102a235a7280fc2f83406e7ca696ce6
---
# R1 of #859 and #864, as the owner signs it (kit-dev/architect, 2026-12-03)

**The owner's choice:** the owner answered "第二个问题选1" ("for the second question, option 1") in the kit-dev/architect session on 2026-12-03 at about 20:25 EST. Option 1, as the architect put it to the owner: change the kit's promise text to Orca's real behaviour, with the Codex-menu risk stated as a known limit; the tech notes and the two tests change too. Option 2 (a public report to Orca) and option 3 (the kit holds letters itself) were not chosen.

**R1, the text that the owner signs, word for word** (it replaces the text of 2026-11-24 after #864; kit-dev/architect, 2026-11-25):

> The letter goes into the receiver's Orca mailbox, and Orca's own notice tells the receiver that mail waits. Since Orca 1.4.246, Orca types that notice into the receiver's tab when it has seen the receiver idle or working since Orca last started. A working Claude Code session takes it at its next step, and a working Codex session takes it into its running turn. The kit types nothing else into the receiver's tab. For urgent mail, `obk message send --interrupt` presses Escape once when the receiver is working, and then sends the letter. Known limits: Orca does not hold its notice while a Codex menu or question is on the screen, so the notice can answer it. After Orca restarts, it may not see a quiet receiver in a tab an older Orca opened until that receiver writes to its screen again. Until then the notice waits, and `--interrupt` takes the receiver as working and presses Escape.

kit-dev/architect records the owner's sign-off when the request is on the branch.

developer-859
