# agy-through-orca
Tier: 1 · Status: open

## Owner's words and dialog

- 2026-12-03 the owner's words, snapshot origin/2026-12-03-owner-words.md

## Organized requirement

<!-- R1 from:2026-12-03-owner-words.md -->

### R1 A bot, a session or a temporary session can run on agy, and only Orca starts and runs it

The kit MUST take Antigravity CLI (agy) as a harness, as it takes Claude Code, Codex and Pi: `obk init`, `obk bot create`, `obk session add`, `obk session change` and `obk temp make` MUST take `--harness agy`, and a role's option in `temp_roles` MAY name the harness agy. Each takes a model and an effort.

The kit MUST NOT run agy or any agy command, MUST NOT read or write a file, a setting, a hook or a conversation record of agy's, and MUST NOT call an interface of agy's. It MUST NOT type into an agy session's tab. The kit MUST start, stop, watch and write to an agy session only through Orca's public command line, and keep in its book what Orca reports. A test MUST fail when a file of the kit runs agy or names a folder of agy's.

`obk up`, `obk restart`, `obk unpause`, `obk pause`, `obk retire`, `obk temp retire`, fleet mail and `obk health` MUST work for an agy session as far as Orca's public road carries them. Where the road does not carry a thing that a Claude Code session has, the kit MUST NOT work around it, and it MUST say so plainly in its answer to the user and in its docs. As Orca's command line stands (1.4.287), this means:
- The kit cannot ask Orca to resume a named agy conversation. So `obk restart` and `obk unpause` of an agy session start a new conversation with its start prompt, and say so. Orca may reopen an agy session by itself when it reopens the workspace.
- The kit cannot set or see what an agy session may do without asking: Orca starts agy with the user's own settings for Antigravity in Orca. So the kit MUST count every agy session as `dangerously-skip`, as it counts every Pi session. It MUST refuse `--approval auto` and `--approval ask` for agy and say why, MUST write `approval: dangerously-skip` for an agy session, and MUST refuse to move a session to agy, or to make an agy temporary session, where that widens an approval the user did not allow.
- The kit does not do these on agy, and says so where a user tries them: `obk session clear` and `obk session compact`, `obk temp answer` and `obk temp trust-hooks`, `obk message send --interrupt`, permission rules, hooks, extra launch arguments, a context window, and Remote Control. The kit builds the bot's rules and links its skills as for every bot. The docs say, from a live run, whether an agy session reads them.

Sessions on Claude Code, Codex and Pi MUST NOT change.
