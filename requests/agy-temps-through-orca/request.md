# agy-temps-through-orca
Tier: 1 · Status: open

## Owner's words and dialog

- 2026-12-03 the owner's words, snapshot origin/2026-12-03-owner-words.md

## Organized requirement

<!-- R1 from:2026-12-03-owner-words.md -->

### R1 A temporary session can run on agy, and only Orca starts and runs it

A temporary session MAY run on Antigravity CLI (agy). `obk temp make` MUST take `--harness agy`, and a role's option in `temp_roles` MAY name the harness agy. Each takes a model and an effort, as the other harnesses do.

The kit MUST NOT run agy or any agy command, MUST NOT read or write a file, a setting, a hook or a conversation record of agy's, and MUST NOT call an interface of agy's. The kit MUST start, stop and talk to an agy session only through Orca's public command line. Today that is Orca's supervised worker: the kit asks Orca to start an Antigravity worker in the bot's folder, with the session's model, its effort and its task, and to keep it open until it is retired. A test MUST fail when a file of the kit runs agy or names a folder of agy's.

The book MUST record an agy session as a temporary session of its maker, as for the other harnesses, with what Orca reports for it. `obk temp retire` MUST stop it through Orca. A letter from the agy session to its maker, and a letter from the fleet to the agy session, MUST go through Orca's mail, as far as Orca's worker carries it.

The kit cannot set or see what an agy session may do without asking: Orca starts agy with the user's own settings for Antigravity in Orca. So the kit MUST count every agy session as `dangerously-skip`, as it counts every Pi session. It MUST refuse `--approval auto` and `--approval ask` for agy, and say why. It MUST refuse an agy session to a maker whose own approval is narrower, unless the user allowed `dangerously-skip` for the bot's temporary sessions with `obk permission approval --temps`.

Only temporary sessions run on agy. `obk init`, `obk bot create`, `obk session add` and `obk session change` MUST refuse the harness agy, and say that an agy session runs only as a temporary session that Orca starts. The kit MUST NOT start an agy session again: `obk up`, `obk restart` and `obk unpause` MUST say that Orca runs it, and that the user retires it and makes a new one. `obk health` MUST give no false finding for an agy session: it names the session as one that Orca runs, and checks no file of agy's.

What the kit does not do on agy MUST be said in the docs, and in the kit's words where a user tries it: resume a conversation, a long-lived session, permission rules, hooks, skills, `obk session clear` and `obk session compact`, `obk temp answer` and `obk temp trust-hooks`, extra launch arguments, a context window, and a temporary session that an agy session makes. Sessions on Claude Code, Codex and Pi MUST NOT change.
