# agy-through-orca
Tier: 1 · Status: open

## Owner's words and dialog

- 2026-12-03 the owner's words, snapshot origin/2026-12-03-owner-words.md

## Organized requirement

<!-- R1 from:2026-12-03-owner-words.md -->

### R1 A bot, a session or a temporary session can run on agy, and only Orca starts and runs it

The kit MUST take Antigravity CLI (agy) as a harness, as it takes Claude Code, Codex and Pi: `obk init`, `obk bot create`, `obk session add`, `obk session change` and `obk temp make` MUST take `--harness agy`, and a role's option in `temp_roles` MAY name the harness agy. Each takes a model and an effort.

The kit MUST NOT run agy or any agy command, MUST NOT read or write a file, a setting, a hook or a conversation record of agy's, and MUST NOT call an interface of agy's. A test MUST fail when a file of the kit runs agy or names a folder of agy's. Through Orca's public command line, the kit MAY do for an agy session what it does for a session on another harness: ask Orca to start it in a tab with its model, its effort and its start prompt, close its tab, read its tab, type into its tab, and bind and read its mailbox. The book MUST hold the session's tab and the session that Orca reports for it.

`obk up`, `obk restart`, `obk pause`, `obk unpause`, `obk retire`, `obk temp make`, `obk temp retire`, fleet mail and `obk health` MUST work for an agy session through Orca's public command line. Where Orca's command line cannot do a thing that the kit does for a Claude Code session, the kit MUST NOT work around it, and it MUST say so plainly in its answer to the user and in its docs. With Orca 1.4.287 that is:
- Orca cannot resume a named agy conversation for the kit. So `obk restart` and `obk unpause` of an agy session start a new conversation with its start prompt, and say so. The book keeps the old session in its history.
- Orca starts agy with `--dangerously-skip-permissions` (seen live), and the kit cannot set another level. So the kit MUST count every agy session as `dangerously-skip`, as it counts every Pi session. It MUST refuse `--approval auto` and `--approval ask` for agy and say why, MUST write `approval: dangerously-skip` for an agy session, and MUST refuse to move a session to agy, or to make an agy temporary session, where that widens an approval the user did not allow.
- Orca takes no extra launch arguments and no context window for agy. The kit MUST refuse both for an agy session, and an effort with no model, and say why.
- The kit types no launch line into an agy session's tab, so it cannot make the session's mailbox before the session starts. An agy session MUST get its mailbox at its first `obk message check` or `obk message send` in its own tab, and until then a letter to it MUST be refused with a plain reason. A live run in the real Orca MUST show this before the merge; if it does not, this point is changed with the owner before the merge.

The kit writes the bot's rules and links its skills as for every bot. An agy session started in its bot's folder read that folder's `AGENTS.md` (seen live). `obk session clear`, `obk session compact`, `obk temp answer` and `obk message send --interrupt` MUST work for an agy session as they do on the other harnesses, by typing into its tab through Orca. A live run in the real Orca MUST check each before the merge. What fails there MUST be said plainly in the kit's words and its docs, and this text is changed with the owner before the merge. Sessions on Claude Code, Codex and Pi MUST NOT change.
