<!-- KIT-1 note -->

# [PRD-1] Bot Kit on Orca — design PRD

<!-- KIT-2 note -->

Date: 2026-09-19. Status: draft for owner review.

<!-- KIT-3 note -->

This PRD replaces the Codex-desktop plan (Request #9, Epic #11 and its children).
The old content has been removed from the tree, the process tooling included; git history has it if intent needs checking.
Decisions with lasting consequences are in [`docs/prd/adr/`](adr/).

<!-- KIT-4 definition -->

Every item is marked:

- **[decided]** — the owner said so in the design session.
- **[decided — blanket]** — covered by a blanket acceptance ("the round 1 you are right", "THE REST IS OK"), not by a specific statement.
- **[proposed]** — the assistant's proposal; the owner has not confirmed it. Strike or change freely.

<!-- KIT-5 definition -->

Sections 3 and 4 describe the outcome; the tags in sections 5 to 8 govern what is decided.

<!-- KIT-6 scope -->

This PRD says what is wanted and where the limits are. It does not say how to build it: names of commands, files, flags and fields are the builder's to choose, and facts about Orca and the harnesses live in `tech-notes.md`.

<!-- KIT-7 note -->

## [PRD-2] 1. Problem

<!-- KIT-8 purpose -->

A person wants a small fleet of long-lived role bots on their own computer:
a manager, developers, reviewers, a personal helper.
Each bot keeps its identity, rules, skills and sessions across restarts.
The person manages everything by talking to an LLM, not by editing files.

<!-- KIT-9 rationale -->

The first attempt used Codex desktop projects as the host.
It failed on host limits (permissions, project visibility, manual steps) and on heavy process.
The owner already runs a similar setup on Orca elsewhere. This product is the Orca version.

<!-- KIT-10 note -->

## [PRD-3] 2. Who it is for

<!-- KIT-11 scope -->

- The owner first, but the kit is not only for the owner. [decided]
- People who are not programmers should be able to run it through Bot Father. [decided, from Request #9]

<!-- KIT-12 note -->

## [PRD-4] 3. What the user can do

<!-- KIT-13 purpose -->

1. Install the kit with npm, run one init, and get Bot Father running in Orca.
2. Ask Bot Father to create, change, pause or retire bots and sessions.
3. Give each bot its own rules (`AGENTS.md`) and its own set of skills.
4. Use skills from the kit, from their own folder, from an online repo at a pinned version, or from anywhere on disk.
5. Run several sessions per bot, on Claude Code, Codex or Pi, each with its own model, effort, context, approval level and start prompt.
6. Restart the computer, or kill a tab, and get every session back with its history.
7. `/clear` a session and keep a record of the old session id.
8. Let sessions and bots message each other without disturbing normal work.
9. Get a daily grooming report: how the bots are doing, what to improve, and what it costs.
10. Give code-writing bots a working methodology: TDD with a separate test author, mutation testing, a separate reviewer, debugging, architecture.

<!-- KIT-14 note -->

## [PRD-5] 4. How we will know it works

<!-- KIT-15 rule -->

Each line is a check a developer can run. Issues turn these into acceptance tests.

1. After installing the kit and `obk init`, an Orca project "Bot Father" exists with a daily session tab and an ops tab; the bots folder is a git repo and contains no kit code.
2. `obk` creates a bot on Claude Code and a bot on Codex; each starts at its bot home and reads its `AGENTS.md`.
3. A session created with a start prompt receives it once; after `/clear` it receives it again automatically.
4. After `/clear`, the book holds the new session id and the old id is in that session's history.
5. After a tab is closed (or a reboot), bringing the fleet up restores the session with its conversation.
6. A skill added or changed through the kit is usable in a running session without a restart.
7. A skill from an online repo is cloned outside the bots repo at the pinned ref and linked into the bot, for both harnesses.
8. A bot's `AGENTS.md` is rebuilt from kit rules + user rules + bot overrides; text outside the managed region survives; a hand edit inside it stops the build.
9. A Claude session and a Codex session exchange a message and a reply; a busy receiver is not interrupted.
10. A grooming run produces a short report in Bot Father's daily session that names at least: one usage figure per session, and any sign of a bot in trouble that it found.
11. A developer bot using the TDD skill produces: a failing test first, a test written by a separate author, and a mutation result.
12. The kit can report plainly what is wrong with a setup: conflicting or broken configuration, a broken skill link, a session the book knows that Orca does not, leftovers no book owns.

<!-- KIT-16 note -->

## [PRD-6] 5. What we are not doing

<!-- KIT-17 scope serves:remote-control-on/R1 -->

- No process framework in this repo other than AssuredLoop, for now: no OpenSpec or the like. This repo uses AssuredLoop to keep its requests and its spec, this PRD; AGENTS.md says how. [decided by the owner, 2026-10-03, #474]
- No Codex-desktop integration; no sidebar, phone or remote work — Orca does that. [decided] Changed by the owner on 2026-11-14 (#755): one exception, Claude Code's own Remote Control, which is on for every Claude Code session the kit starts unless the user set it off for that session (6.4). [decided]
- No Claude handoff / "consult Claude" skill; Claude is a first-class harness. [decided]
- No panel discussion yet. [decided]
- No process or phases in the skills; no research-plan-implement. [decided]
- No kit-owned expert systems (pattern lists, guard scripts). [decided]
- No prescribed PRD format or issue tracker for users of the skills. [decided]
- No performance skill. [decided]
- No "main brain" dispatcher role for now; later it may be an optional recipe built from the existing skills. A third harness is not added now, but adding one must stay cheap. [decided] Changed by the owner on 2026-10-10 (#547): Pi is the third harness, "add a new requirement to support pi". It comes in slices; the first (#578) is in 6.4 and 6.5. [decided]
- No cloud execution. [proposed — carried from Request #9]

<!-- KIT-18 note -->

## [PRD-7] 6. Product

<!-- KIT-19 note -->

### [PRD-8] 6.1 Shape

<!-- KIT-20 rule serves:native-road-only-when-listed/R2 -->

- An npm package with a CLI and skills, installed with `npm install -g @assuredloop/orca-bot-kit`. Working on the kit itself runs a clone's `src/cli.js` by its full path: the `obk` on PATH stays the published install, and the kit calls itself back by the path of the CLI that started it (#220). [decided]
- Everything, skills included, comes from the package. [decided]
- The user manages bots, skills and prompts through an LLM — normally Bot Father's management session, whose skills call the CLI. [decided]
- The harnesses are assumed to be installed and configured. [decided] The kit never handles Pi's credentials: the user signs in to Pi on their own, and when Pi is not ready to start a session (it does not run, or can use no model, or not the one the session names), the kit says so and starts nothing (#578). [decided by the owner, 2026-10-10, #547]
- The repo is `orca-bot-kit`. [decided] The npm package is `@assuredloop/orca-bot-kit` and the command is `obk`. It is published from CI when a GitHub Release is published by hand, through npm's trusted publishing, with no stored token. [decided by the owner, 2026-09-24]
- The core is what the package ships: `src/`, `rules/`, `skills/`, `README.md` and `SETUP.md`. It holds only what a user of the kit uses. What exists only for the kit's own tests lives outside it, under `test/` or `scripts/`: "Core is core and test is test." [decided by the owner, 2026-10-18, #652] → ADR 0052
- The `obk` commands, and no others: `init`, `up`, `restart`, `pause`, `unpause`, `retire`, `health`, `groom`, `roster`, `usage`, `bot create`, `bot change`, `permission allow`, `permission disallow`, `permission approval`, `rules build`, `skills add`, `skills remove`, `skills build`, `skills fetch`, `skills update`, `source add`, `session add`, `session change`, `session clear`, `session compact`, `message to`, `message send`, `message check`, `session record`, `session sent`, `session name`, `session mailbox`, `session trust-hooks`, `session answer`, `temp make`, `temp roles`, `temp retire`, `temp trust-hooks`, `temp answer`. [decided by the owner, 2026-10-18, #652]
- The environment settings the core reads, and no others: `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `OBK_ORCA`, `OBK_ORCA_DATA`, `OBK_TAB_SHELL`, `ORCA_TAB_ID`, `ORCA_TERMINAL_HANDLE`. [decided by the owner, 2026-10-18, #652; `CLAUDE_CONFIG_DIR` signed by the owner on 2026-10-25, requests/native-road-only-when-listed] A check in CI fails when the core has a command or a setting that these two lists do not name, or when they name one that the core does not have.

<!-- KIT-21 note -->

### [PRD-9] 6.2 Host

<!-- KIT-22 rule serves:bot-father-harness-choice/R1 serves:remote-control-on/R1 serves:orca-native-bots-v4/R1 -->

- Orca. A bot is an Orca project; a session is a tab. Naming, ordering, phone and remote access are Orca's. [decided] → ADR 0065 Changed by the owner on 2026-11-14 (#755): a Claude Code session can also be reached from the phone or claude.ai/code through Claude Code's own Remote Control, as 6.4 says. [decided] Changed by the owner on 2026-12-06 and 2026-12-07 (#900): the kit is built again, in a new repo, as add-ons to Orca's own bots, and the owner's bots then move to them one at a time; each bot works on obk as this section says until it moves. [decided] Changed by the owner on 2026-12-08 (#902): on Orca's own bots, one bot may handle an epic across many repos, with no Orca project for a repo, and none for an epic while the bot-folder way passes the live checks; each bot's rules are generated into its own folder, and its chat and its workers read the same rules from files there. [decided] → ADR 0065
- A bot's Orca project is a folder workspace; many tabs share it. Proven live: a git-kind registration of a folder inside the bots repo gets no worktree and cannot host tabs. So a bot's project shows no git status in Orca. [decided by the coordinator on evidence]
- Everything is in the book except one special tab. A session's Orca tab id and the bot's Orca project id live in the book with the session. The only exception is Bot Father's ops tab for whole-fleet maintenance. The kit does not track it at all: no id, no title matching, no session id, no history, not seen by grooming. The kit only makes sure it exists: if Bot Father's Orca project has no tab besides the ones in the book, `obk up` creates one (and sets its title). Nothing more. [decided]
- The kit always tries to set a tab's title to the name in the book, and never reads or relies on what a tab is currently called; the tab id is the key. [decided] (Observed: titles can change even with Orca's dynamic title option off, because the program in the tab writes its own title.)
- A bot home is a plain folder. The kit never creates a git worktree for the bots repo or for a bot, and never registers a bot folder in Orca as a git repo. Orca calls every workspace a "worktree"; the kit's output and docs say "Orca project" or "folder workspace". [decided]
- `obk init` takes `--harness claude|codex` with no silent default and no interactive prompt; the setup step asks the user once and passes it. [decided by the coordinator] Changed by the owner on 2026-10-20 (#674): the harness Bot Father runs on is the user's choice, and Pi is one of the choices, so `obk init` takes `--harness claude|codex|pi`. The owner's words: "You can now relax the restrictions which one bot father uses is up to the user", and "Ask them to choose as part of setup". [decided]

<!-- KIT-23 note -->

### [PRD-10] 6.3 Workspace

<!-- KIT-24 rule -->

- All bots live in one folder, and that folder is one git repo for all bots. It is local; the user may push it. [decided]
- The kit does not copy its code or skills into it unless the user wants that; kit skills are links to the installed package. [decided] → ADR 0014
- Inside that repo: what every bot gets by default, the user's own rules and common skills, the list of online skill sources, and one folder per bot holding its charter and settings, its book of sessions, its `AGENTS.md`, its skills, its shared notes and its work area. Clones of online skill sources sit beside the bots repo, never inside it. File and folder names are the builder's choice. [decided in substance]
- `work/` is gitignored. [decided — blanket]
- ~~Per-bot `memory/`: plain notes all sessions of the bot can read and write.~~ Removed by the owner on 2026-09-23 (#171): never built, and the profile notes, the grooming findings and the book cover what it was for. It comes back only if someone misses it.

- Writing is not banned anywhere: an AI acting on the user's instruction may write whatever the user asks, user-level settings included. What the kit's own mechanical code writes is narrower: it writes the files the kit manages in the bots repo, and it does not reach into the user's global or user-level settings by itself. When that code edits a file that also holds the user's own text, it keeps what the user wrote and leaves a valid file, using the standard library for the format. [decided]
- A symlink loop in a path the kit is given is detected and reported to the user as a problem, in plain words. [decided] (Moved here from section 8 on 2026-09-24.)

<!-- KIT-25 note -->

### [PRD-11] 6.4 Bots and sessions

<!-- KIT-26 rule serves:teach-form-off/R1 serves:remote-control-on/R1 serves:permission-rule-who-adds/R1 -->

- Sessions of one bot share the bot home. One bot may have several sessions. [decided]
- Every session starts at the bot home. A per-session work dir is an instruction only and is always a plain folder; the kit creates it and adds the note to the start prompt automatically. It has nothing to do with git worktrees. When a bot clones a repo into its work dir and works on it, it honours that repo's own rules; whether it clones, uses a worktree there, or does something else is for the user to say. [decided]
  Changed by the owner on 2026-09-24 (#241): it honours both that repo's rules and its own. Where they conflict it does not pick one: it raises the conflict with the user or whoever gave the work, names both texts, and holds the conflicting part until it is settled. Fleet review looks for such conflicts; nothing settles them automatically, and neither side's rules are changed without their owner. [decided]
- Each session sets: harness, model, effort, context window, approval level, start prompt. [decided]
- Every Claude Code session that the kit starts, temporary sessions included, starts with Claude Code's Remote Control on, unless the user set it off for that session. A temporary session takes its maker's setting unless told otherwise. When Remote Control cannot start, the session still starts, and `obk health` says that Remote Control is off for it. Codex and Pi sessions do not change. "Set off" means off at a start and at a resume by the kit. It does not hold after Orca's cold restore. It does not hold either when the session's own extra arguments carry `--settings`, because that replaces the kit's settings; the kit's report and `obk health` name such a session. With Remote Control on, a person who holds the user's claude.ai account can read and drive the session from claude.ai/code or the Claude app. README says what that allows, and how Claude Code's own `disableRemoteControl` setting keeps it off everywhere. [decided by the owner, 2026-11-14, #755]
- The kit never hardcodes a model id; empty means the harness default. Init asks once for the harness. [decided]
- Approval levels: `auto` (default; the harness's real auto mode), `ask`, `dangerously-skip` (only when the user asks for it in plain words). [decided] → ADR 0015
- A bot or a session may run on Pi (`@earendil-works/pi-coding-agent`): `bot create --harness pi` and `session add --harness pi` make one, and `up` opens it in an Orca tab with its model, effort, name and start prompt. Pi asks before no tool call and has no rule for each command, so every Pi session counts as `dangerously-skip`, and the kit refuses `auto` and `ask` for a Pi session and says why. The owner's words: "yes I accept your proposal", answering "count every Pi session as dangerously-skip. The kit refuses --approval auto or ask for Pi, and says why." [decided by the owner, 2026-10-10, #547; slice 1 is #578] A temporary session may run on Pi as well: `obk temp make` takes Pi from `--harness pi`, a role's option or the maker's own harness, and the session gets its tab, work dir, mailbox, model, effort, name and start prompt. Since a Pi session runs as `dangerously-skip`, a maker whose own approval is narrower is refused unless the user allowed that level for the bot's temporary sessions with `obk permission approval --temps`. `obk temp retire` retires it as any other, and `obk temp answer` answers a first-run screen Pi shows, or says what it is. [decided by the owner, 2026-10-10, #547; slice 3 is #648] `obk health` knows a Pi session as it knows a Claude Code or Codex session: a tab that is gone or has only the shell in front, mail Orca has not told it of, its model and thinking level against `bot.yaml` from Pi's own record, a conversation in the book that Pi has no record of, Pi conversations the book does not hold, and a Pi that cannot run it (Pi does not run, can use no model, or cannot use the session's model, as `pi --list-models` answers). It never asks for Pi's credentials, and gives no hook or permission-rule finding for Pi, which has neither. [decided by the owner, 2026-10-10, #547; slice 5 is #660]
- Every bot gets a default set of permission rules from the kit's code, with nobody asked, so auto mode does not stop it for what the kit's rules tell it to do: each of the kit's own commands, narrowed to the kit's path and this bots folder; reading a long message; and its commits. A bot on Codex gets them in Codex's form. `init`, `retire`, `pause` and the permission commands are not in the set, and no broad rule is. `bot create`, `init`, `rules build` and `up` write each default rule a bot does not have yet, by the kit's code alone, and say which rules they wrote, for which bot. [decided by the owner, 2026-09-26, #344; changed by the owner on 2026-10-10, #527: "To set default for every session without the need to ask"] → ADR 0050
  Changed by the owner on 2026-10-10 (#548): `restart` and `bot create` are not in the set either, and keep the user's yes. `restart` closes a long-lived session, and the owner decided that only Bot Father runs them: "obk retire, obk pause and obk restart, because they close a long-lived session; obk bot create, because Bot Father creates the bots" (the owner's fleet rules, bots commit 6bc6835). A bot that still holds one of the two rules, as kit 0.26.0 gave every bot, keeps it: the kit cannot tell its own entry from a user's yes to the same rule, so it removes neither. `rules build` and `up` name each such bot and rule, with the `obk permission disallow` command that takes it back, which takes it back as any rule the user allowed. [decided] → ADR 0051
  Changed by the owner on 2026-10-17 (#564): Orca's `orca orchestration check --run` is not in the set either, because the kit's rules tell every bot to read its mail with `obk message check` and never with the bare check (#555). A bot that still holds that rule, or the rule of `obk session mail` or `obk session nudge`, which #555 removed, keeps it. `rules build` and `up` name each such bot and rule with the `obk permission disallow` command that takes it back, as for `restart` and `bot create`. [decided] → ADR 0050
  Changed by the owner on 2026-10-17 (#615): `bot change`, `session add` and `session change` are not in the set either, and keep the user's yes, because only Bot Father changes bots and sessions. The owner's words: "Q1: yes", answering "Every bot may still change any bot's charter and sessions, and only an instruction stops it. You allowed this on Oct 10. My advice: give that power back to Bot Father only." A bot that still holds one of the three rules, as the kit gave every bot before this change, keeps it. `rules build` and `up` name each such bot and rule with the `obk permission disallow` command that takes it back, as for `restart` and `bot create`. [decided] → ADR 0050
- Permission and approval changes have commands of their own, which keep the user's yes: `obk permission allow`, `obk permission disallow` and `obk permission approval`. No command in the default set grants a rule or widens an approval: `bot change`, `session add` and `session change` grant none; `temp make` takes no approval wider than its maker's, unless the user allowed that level for the bot's temporary sessions with `obk permission approval --temps`; and `session add`, `session change`, `temp make` and `groom` refuse an extra argument that the kit knows sets approval or permissions. An old spelling refuses, names the new command and changes nothing. A role's cap is an ordinary setting, `bot change --role-cap`. [decided by the owner, 2026-10-10, #527: "Change permission and risky operation; you need to make dedicate sub command"] → ADR 0051
- A bot's charter decides which further rules it needs: Bot Father lists the exact rules the charter grants, when it is written and whenever it changes, and they are written through `obk permission allow`. Bot Father, the fleet's manager, adds a rule for one of the kit's own commands with no ask to the user. It decides any other rule, and asks the user first when it is not sure. Narrow and exact only: a rule that lets a bot run any command, a program with any arguments, or any file is the user's to add by hand. An approval still widens only after the user's yes, through `obk permission approval`. No bot grants a rule or an approval to itself, and no bot edits one into or out of a settings file by hand. [decided by the owner, 2026-09-26, #353; who adds a rule changed by the owner, signed 2026-12-11, requests/permission-rule-who-adds, #907] → ADR 0066
- A rule a new charter no longer grants is taken back the same way: Bot Father offers it, and after the user's yes `obk permission disallow` takes it out of the bot's `allow` and its settings. Only a rule the kit wrote is taken back; one the user added by hand stays theirs. A rule of the default set is not taken back, since the kit writes it again. [decided by the owner, 2026-09-26, #360] → ADR 0040
- A bot on Codex gets the same rules, from the same `allow` list, in Codex's own form, in a rules file of the kit's own in its bot folder. A rule Codex has no form for is said so and not written. [decided by the owner, 2026-09-26, #354] → ADR 0039
- Each approval level maps to the harness's own flags; the mapping is a fact kept in `tech-notes.md` and re-checked when a harness updates. A session can carry extra launch arguments the kit does not know about. [decided in substance]
- A start prompt goes to the harness from a file, unless it is very short and simple, in which case it can go as plain text. Either way it arrives as written, apart from two things the kit does on purpose: leading and trailing blank space is trimmed, and when a session has a work dir the kit appends its one-sentence note about it. [decided; the two exceptions settled by the owner on 2026-09-23, #168] A Pi session's prompt may not begin with `@`, after the trim: Pi 1.1.0 reads such a word after `--` as a file to attach and has no escape for it, so the kit refuses it rather than send something else (#578; the architect).
- Start prompt: sent once when the tab is created; not re-sent on resume; **re-sent automatically after `/clear`**. It is the only thing that tells one session's duty from another's when they start in different tabs. [decided]
- Bot creation can resume an external existing session. Setup is done through an LLM, now and later through Bot Father, and that LLM does its best to help the user migrate the rest. [decided]
- Any long-lived session can make a temporary session of its own bot for a piece of work, and retire it when the work is done, without going through Bot Father. Bot Father stays the manager of long-lived sessions; a long-lived session manages only the temporary sessions it made. The owner's words: "any long lived session can create a temp session by default without the prompt … no need to go via bot father", and "I do not want bot father to be the bottleneck". [decided by the owner, 2026-09-24, #227]
  What a temporary session is, the one definition the kit's other uses share (a Codex job's scheduled runs, 6.8): a session of a bot made by one of that bot's long-lived sessions (or, one level down, by a temporary one), its maker, with `obk temp make`. It takes the maker's harness, model, effort, context and approval unless told otherwise (one on another harness than its maker's takes only the approval: model, effort and context are the harness's own, its defaults unless told [#238; the builder's reading, agreed with the architect, and the owner may overrule]), works in `work/<name>`, has its task as its start prompt, and gets a tab and a mailbox like any session. The book records it as temporary, with its maker's session name and when it was made. Its maker retires it with `obk temp retire`, which retires only temporary sessions the caller made; its conversations stay in the book under retired, still marked with their maker. `obk retire` still retires any session. [#250; the details are the builder's reading, agreed with the architect, and the owner may overrule]
  A temporary session may make a temporary session of its own, the same way, one level deep and one at a time: one made by a temporary session makes none, and a temporary maker with one open is refused a second until it retires the first. Retiring a session, by `obk temp retire` or `obk retire`, retires first the temporary sessions it made, and theirs, and names each that went with it. The owner's words: "A one-time developer session starts its own one-time reviewer session, and that reviewer is retired once it is not needed." [decided by the owner, 2026-10-03, #464] → ADR 0033
  A bot's `bot.yaml` can name roles for its temporary sessions (`temp_roles`): each role offers one or more named options, each a harness, model, effort and context with a line on what it is for, the first being the default, and may have a start-prompt file and a cap. `obk temp make --role <role>[:<option>]` takes that option's settings, and `obk temp roles` lists the options so the maker can choose. A flag still wins, a gap is filled as above, and the answer says, for each setting, what was used and where it came from. The session's name begins with its role, and a role's cap counts the bot's open temporary sessions made in it; past it, the make is refused and names them. `obk health` names a malformed role. The kit keeps no table of models. The owner's words: "the bot's config picks each one's model, effort and context size", and a role's options are picked by "the long-lived session making the temporary session". [decided by the owner, 2026-10-03, #465; the key names, the name rule, the role's prompt file standing in for the task, and the book recording the role are the builder's reading, agreed with the architect, and the owner may overrule]
  Every bot carries this as one of the kit's rules, so no start prompt or skill has to say it: it may make its own temporary sessions, answers their first-run screens itself, retires them when their work is done, and before it makes another, retires any of its own whose work is done. Bot Father's default charter leaves a temporary session to its maker to retire. [#251]
  When `obk temp retire` or `obk retire` retires a session that has a work dir, the kit stops, after it closes the session's tab, each of the user's processes whose working folder is in that work dir, and each process that descends from one of them, wherever it works; retiring a bot does the same for each of its sessions. It never stops a process it cannot show to be the session's own, nor the retire's own run or a process that started it, and it names a process that only shares a process group with them, with its pid, working folder and command. It stops them gently, then surely: SIGTERM first, to the whole group where every process in it is the session's own and by pid otherwise, a wait of up to 3 seconds, then SIGKILL to each that still runs; it names each process it stopped and each it could not stop, with why. Where it cannot read the process table or the working folders, as inside Codex's sandbox, it says it cannot tell, stops nothing, and the retire still finishes. `obk health` reports each process still running in a retired session's work dir, with its pid and command, and stops nothing. [decided by the owner, signed 2026-10-10, #537]
  A long-lived session's first-run screen is answered through the kit too, by one command for each screen: `obk session trust-hooks` for Codex's `Hooks need review`, and `obk session answer` for Claude Code's `Teach auto mode` screen. A long-lived session is Bot Father's, so the caller is a Bot Father session or a caller outside every bot's session, such as the user or an assistant of theirs. A session of any other bot is refused, with Bot Father named and nothing typed, and a temporary session's screen stays its maker's. The commands make the same checks as the temp commands: they read the screen, answer only the exact shapes the kit knows, with arrows and a return and never a digit, refuse any other screen and say what it showed, and check afterwards that the screen went. Before the kit trusts a session's hooks, for a long-lived session or a temporary one, it checks that the hooks the review covers are the kit's own: the bot's `.codex/hooks.json` holds no hook the kit did not write, and the count on the screen is the number of the kit's own hooks that Codex does not trust yet. Where the kit cannot tell, it refuses. [decided by the owner, 2026-10-10, #506] These commands are in the kit's default permission set, because they are narrow by construction. [the architect, 2026-10-10, #527 D2] → ADR 0051
- No session of a fleet stops and waits on Claude Code's `Teach auto mode about your environment?` form. When the kit writes its hook into a Claude Code bot's `.claude/settings.json`, it also writes `"skillOverrides": { "auto-mode-setup": "off" }` into that file, and keeps every other entry, other `skillOverrides` entries included. Every session of the bot starts in the bot folder and reads the setting, so Claude Code does not show the form. For this, the kit writes no user-level setting and sends no key to the form, and it never answers the form with Continue. The cost: `/auto-mode-setup` is off in the bot's own sessions, and the user's own sessions outside the bots folder keep it. A user who wants it in a bot's sessions sets `"auto-mode-setup": "on"` under `skillOverrides` in the bot's `.claude/settings.local.json`, which wins over the kit's entry; the kit never writes that file. `obk temp answer` and `obk session answer` stay for a Claude Code version that shows the form all the same. [decided by the owner, 2026-10-26, #708]

<!-- KIT-52 rule serves:claude-session-trim/R3 builds-on:KIT-26 -->

- After a compaction of a Claude Code session, the kit gives the session its start prompt again, as after a `/clear`. The start prompt is in the session's context once. [decided by the owner, #751]

<!-- KIT-54 rule serves:claude-session-trim/R1 serves:claude-session-trim/R2 serves:artifact-group/R1 builds-on:KIT-26 -->

- A Claude Code bot's sessions get no text for the tools, built-in skills and units of the main text that its cut lists name. The kit's default list holds the tools `Artifact`, `ArtifactComments`, `ArtifactData` and `DesignSync`; the skills `artifact-design`, `artifact-diagramming`, `artifact-capabilities`, `update-config`, `fewer-permission-prompts`, `init`, `keybindings-help` and `plugin-authoring`; and the units `text:ultrareview`, `text:product-channels`, `text:fast-mode`, `text:no-planning-documents` and `text:drop-old-cautions`. A user adds names in a `claude_cut` list, in `defaults.yaml` for every bot and in `bot.yaml` for one bot; a unit of the main text is named with the prefix `text:`. A name in the bot's `claude_keep` list in `bot.yaml` wins over every cut list. The tool `Workflow` and the skill `workflow-authoring` go together or stay together: a cut or a keep of either one applies to both. So do the tools `Artifact`, `ArtifactComments` and `ArtifactData` and the skills `artifact-design` and `artifact-capabilities`: a cut or a keep of one of them applies to all five. `obk health` names each `text:` name in a cut or keep list that the recipe does not know. For tools and skills it goes by the records of the fleet's own Claude Code sessions: it names each kept tool or skill that the newest record of its bot does not hold, and each cut tool or skill that is not a default cut and is in no record of the fleet. [decided by the owner, #751]

<!-- KIT-55 rule serves:claude-session-trim/R5 builds-on:KIT-26 -->

- A Claude Code session runs on a main system text that the kit builds from Claude Code's own text, as the harness recorded it in the bot's own transcripts, for the session's Claude Code version, model and memory folder. The kit builds only from Claude Code's own main text: from the first record of a conversation that started or cleared on a launch that the kit knows held no system text but the kit's appended text, with that appended text taken out; a record of any other conversation is not a source. It keeps a copy of that original outside the bots repo, so that a unit that a later keep list names comes back. The kit's recipe names each unit that it cuts by a hash and a `text:` name, and holds no word of Claude Code's text; it never names a unit that guards safety. The kit cuts each named unit that it finds and leaves every other unit. With no fitting record, or no recipe, the session runs on Claude Code's own main text, and `obk health` says why; it also names a recipe unit that it did not find. [decided by the owner, #751]

<!-- KIT-51 rule serves:own-memory-folder/R1 -->

Each Claude Code bot has a memory folder of its own, so that, outside the limits below, no bot loads the notes of another bot. When the kit starts a Claude Code session, it names one memory folder for the session's bot on the launch line: `claude-memory/` in that bot's own folder, the same for every session of the bot, temporary sessions included. When the kit makes that folder, it makes git ignore what is in it, with a `.gitignore` of `*` in the folder, so a push does not publish a note; a user may take that rule away by deleting the file, and the kit does not write it again. The kit names no folder when a user named a memory folder for the bot or the session, or when the session's own extra arguments carry `--settings`, which replaces the kit's; `obk up`, `obk restart` and `obk health` name such a session. The kit never moves, copies or deletes a note for this. When the kit names a bot's folder, that folder holds no notes, and the folder that the bots shared before holds notes, `obk health` says so and names both folders. When a file or a link is at `claude-memory` in the bot folder, or the kit cannot make the folder with its `.gitignore`, the kit does not start that Claude Code session: `obk up`, `obk restart`, `obk unpause`, `obk temp make` and `obk init` say why and what to do, and exit with 1. Only that session is refused; the bot's other sessions and the other bots start as before, and a session that `obk restart` refuses keeps its tab. After a failed creation, the kit takes back only what it made, and tries again at the next start. `obk health` names a file or a link at that path before the next start. The limits, where a bot can still load the shared folder: a conversation that began before this, until its session restarts and then begins a new conversation; a `/clear` in a tab that Orca brought back by itself, before the kit restarts it; a folder that a user named; and a session that carries its own `--settings`. Codex and Pi have no memory folder of their own here. [decided by the owner, 2026-11-14, #752] → ADR 0060

<!-- KIT-27 note -->

### [PRD-12] 6.5 Session identity

<!-- KIT-28 rule serves:pi-compact/R1 -->

- The kit's book is the authority for session ids. Orca loses its resume record when a tab is closed. [decided] → ADR 0012
- The book keeps a Pi session's id, and bringing it up again after its tab closed resumes that conversation. [decided by the owner, 2026-10-10, #547; #578] The kit names the id itself, on the launch line. [the architect, #578] A `/new` typed in a Pi tab reaches the book as a `/clear` does: the book holds the new conversation's id, the session's history keeps the old one, and the new conversation gets the session's start prompt again. Pi has no hooks, so a Pi extension that the kit ships tells the kit, through `obk session record`; the kit puts it on every Pi launch line with `--extension` and writes nothing into Pi's own folder. A tab that Orca brings back by itself does not have it, until the kit restarts the tab. [decided by the owner, 2026-10-10, #547; #662] `obk session clear` on a Pi session types Pi's `/new` into its tab, with the same care as on Claude Code and Codex, and the book confirms it. A Pi screen that says Pi is at work counts as busy wherever the kit types into a Pi tab. [decided by the owner, 2026-10-10, #547; #663] `obk session compact` on a Pi session types Pi's `/compact` into its tab, with the same care, and Pi's own record of the conversation confirms it. A menu row still drawn from an earlier key never runs a command other than `/compact`. [decided by the owner, 2026-10-10, #547; #671]
- The kit learns a session's new id whenever the session starts, resumes or is cleared, and keeps the old one in that session's history. Whatever it installs for this lives in the bot's own folder, never in user-level settings. [decided] → ADR 0022
- `/clear` and compact are supported. `/clear` always makes the harness generate a new session id (certain for Claude Code, likely the same for Codex). The old ids are kept, for history, auditing, finops or whatever needs them. `/clear` means the user wants a clean start; no handoff happens automatically. [decided]
- The user or a bot asks the kit, not the harness, to clear or compact a session (`obk session clear`, `obk session compact`). The kit types nothing into a session that is busy or has a question on its screen: it waits up to 30 s for it to be idle, then refuses with the reason. It presses Return only when the screen shows the harness's own command and nothing else, and takes back what it typed otherwise. It confirms the result: a clear by the new conversation in the book, a compact by the harness's own record within 5 minutes, or it says it is not confirmed yet; a harness that does not offer compact is told so. [decided by the owner, 2026-09-27, #391; the waits and checks are the architect's rulings]
- Session ids are remembered across a restart, whether from a computer restart or one asked for by Bot Father. [decided]
- When skills change, Bot Father's management skill knows how to reload them without a restart. [decided]
- Bringing the fleet up is safe to repeat: it restores what is missing and never closes or disturbs what is already running. [decided in substance]
- Orca has its own per-agent default launch arguments (its "yolo" setting), and when they carry a permission bypass every session Orca relaunches or resumes runs in that mode, whatever the kit asked for. The kit does not set that Orca setting. It checks it during setup and in its health check, and when it finds a bypass there it reminds the user to change it to something safer, in plain words, every time. [decided]
- When something interrupts a tab the kit opened, the caller (an LLM: the setup step or Bot Father) looks at the tab through Orca and answers in the tab: trust is given by clicking yes (if the harness then writes its own config, that is fine); a harness's own update offer is accepted; the oh-my-zsh update question gets a no; anything it does not recognise is raised with the user through Bot Father or whoever asked to start the fleet. The kit's code does not change user-level settings on its own initiative. None of this is a ban: the user can ask the LLM to do it another way. [decided]
- Restarts are avoided but not banned. One happens when the user asks for it explicitly. When everything needs restarting, Bot Father reminds the user to do it from the ops session. [decided]
- Changes reach running sessions without a restart wherever the harness allows it; the sessions a change affects are told. [decided]
- A config change notifies the sessions it affects. [decided — blanket]

<!-- KIT-29 note -->

### [PRD-13] 6.6 Rules and `AGENTS.md`

<!-- KIT-30 rule serves:claude-session-trim/R6 -->

- Each bot has one `AGENTS.md`, shared by all its sessions. It is per bot — the bot's identity — not a universal file. [decided]
- It is built from the bot's charter plus rule units: the kit's common rules, the user's rules, and the bot's own choices, with defaults that every bot gets. What the user wrote by hand is kept, and a conflict with the build is shown, never silently overwritten. [decided] → ADR 0013
- `CLAUDE.md` in the bot folder is a symlink to `AGENTS.md`, except in a bot with a Claude Code session: there it is a file that the kit builds with every unit but the `main` ones, in the same step as `AGENTS.md`, and `AGENTS.md` still holds every unit. [decided; the exception decided by the owner, #751]
- A Pi session starts from its bot's `AGENTS.md` too: Pi reads it in the bot folder, where the session's tab starts. Pi has no permission rules and no hooks, so the kit writes neither for Pi, and `rules build` and `up` say so for each bot with a Pi session: a Pi session runs as `dangerously-skip`, and the bot's allow list does not limit it. [decided by the owner, 2026-10-10, #547; slice 4 is #659]
- The kit imports the good rules from the owner's global rules file and carries them itself. It does not rely on any user-level rules file, and it does not depend on the owner's `agent-infra` repo, which goes away in the long run. The owner intends to remove his own user-level rules; to him only repo-level and bot-level rules make sense now. [decided]
- A short set of always-on rules lives in `AGENTS.md`; the depth lives in skills. No separate principles skill. [decided]
- A bot's charter says what it owns, what good looks like, and what it must ask about first. A bot acts alone only inside that written boundary. [decided in principle; charter fields proposed]
- Two plain defaults in the kit's rules: no silent fallback (when the model a session asks for is not available, the bot says so and asks; it never quietly switches), and role limits such as "read-only, does not modify" are a normal part of a charter. [decided]

<!-- KIT-53 rule serves:claude-session-trim/R6 builds-on:KIT-30 -->

- A rule unit may name its placement in its front matter: `all` (the default, and the value of a unit that names none), `main` or `both`. For a session on a harness whose system text the kit builds (in #751, Claude Code only), an `all` unit is in the instruction file only, a `main` unit is in the system text and not in the instruction file that the session loads, and a `both` unit is in both, from one source. Any other value is refused, and the kit builds nothing for that bot. On Claude Code the kit appends the `main` and `both` units to the system text, whether or not the main text is the kit's, so that no session loses a `main` unit. `AGENTS.md` holds every unit whatever its placement, and a Codex or Pi session gets every unit there until their own system text is built. A session whose harness changes gets every unit at its next start. When a Claude Code session that the kit started starts, is resumed, clears or compacts, the kit gives it its `main` units as context, whatever its launch line says, so that a session with no appended text in its launch line, as after Orca's bare resume, keeps them, and `obk health` names a session with no appended text; `obk rules build` and `obk health` name each session whose system text is older than its bot's units. The kit's `talk` and `profiles` units are `main`, its `limits` unit is `both`, and every other kit unit is `all`. [decided by the owner, #751]

<!-- KIT-31 note -->

### [PRD-14] 6.7 Skills management

<!-- KIT-32 rule -->

- The kit ships common skills the user picks from. The user may keep common skills in the bots root or anywhere. [decided]
- `skills.yaml` lists online sources: repo, subfolder, ref (branch, tag or sha). The kit clones them into the sibling `<bots>.skill-sources/` folder, records the resolved sha, and links what a bot uses. [decided]
- A bot can use skills from the kit, from the user's common folder, from an online source, or from any path; they are linked into both harnesses. Anything the user placed by hand is left alone and shown as not managed by the kit. Skills are per bot. [decided]
- A Pi session loads its bot's skills from the bot's `.agents/skills`, which the kit names on each Pi launch line, so Pi's project trust stays as it is and nothing goes into a folder every Pi session reads. When `skills build` changes a bot's links, it types `/reload` into each of its Pi sessions' tabs that is idle, and tells the user to type it in a tab that is busy or holds a draft, since Pi refuses `/reload` while it works. `/reload` also gives the session the bot's current `AGENTS.md`. `skills build` and `up` say how a Pi session gets its skills. [decided by the owner, 2026-10-10, #547; slice 4 is #659]
- A one-line warning when a source has scripts or hooks; no scanning, no gate — the user takes the risk. [decided]
- Kit skill names carry the prefix `obk-`; folder name = skill name. [decided] → ADR 0019
- Bot Father recommends and provides the right skills for each role the user creates. [decided]

<!-- KIT-33 note -->

### [PRD-15] 6.8 Bot Father

<!-- KIT-34 rule -->

- Init creates Bot Father with its default management session on. [decided]
- An extra ops tab in Bot Father's project, **always out of the book**: a plain shell, any harness, for fleet-wide operations. [decided]
- Roster cards: every bot has a short card — its name, its harness, model and effort, a two-line charter, and one hard limit (for example "read-only, does not modify"). The charter interview produces it, and Bot Father can show the whole fleet as a list of cards. [decided]
- Team recipes: when the user creates bots, Bot Father suggests a few proven line-ups instead of a blank page, for example a developer pair on different models plus an architect (one implements; the other writes the acceptance tests and reviews; the architect arbitrates and digs into hard root causes), or a workhorse, a writer and a thinker for non-developers. Suggestions only; the user picks and changes. [decided]
  Changed by the owner on 2026-09-24 (#233): in the developer line-up each developer works an issue of its own, and the architect hands out the issues, arbitrates and digs into hard root causes. The tests come from a different author than the code, and the review from a different reviewer. Which kind each is (a fresh subagent, a new session, another bot) is the user's to say: Bot Father asks, or leaves it open, and never fixes one itself, and it points a code-writing bot to the kit's `tests-first` and `review` rule units. [decided] Running the developers on different models stays a suggestion. [the architect's reading, 2026-09-24; the owner may overrule]
- Grooming is a separate, optional session. ~~It is woken daily by an Orca automation.~~ [decided] The automation is replaced by the change below (#223); on Claude Code it was built in #237.
  Changed by the owner on 2026-09-24 (#223): scheduled work, grooming first and any bot's scheduled job later, does not use an Orca automation, because an automation cannot carry a model or an effort of its own. A bot on Claude Code uses Claude Code's own scheduling. A bot on Codex keeps a persistent placeholder session in the book; each scheduled run is a temporary session that does the work and sends its result to that placeholder when done, and the placeholder is where the results are read. The model and effort chosen for the job are the ones the run actually uses. [decided]
  Changed by the owner later on 2026-09-24 (#223, recorded in #238): "use with B, then meaning the long lived session we only support claude, and if you want codex, it means the actual grooming is done via codex". So the long-lived session that holds the schedule and reads the results is always a Claude Code session, whatever the bot's harness: the placeholder above is that Claude session. A job run on Codex is a temporary Codex session it makes at each fire, with the job's model and effort, which sends its result back by the kit's mail and is retired by it; before it makes a run, it retires any of its runs left from before. Grooming is the first such job (`obk groom --on --run-on codex`). [decided]
  ~~Verified in slice 11: an Orca automation cannot wake a tab the kit made, so the grooming session is the automation's own, a fresh conversation each run,~~ with its memory in files (the profile notes and the open findings) rather than in the book. The schedule is created off and turned on by one explicit yes after the user has read a run, because it spends tokens every day. [decided by the coordinator, 2026-09-21; the owner was told] The struck part is replaced by the change above: on Claude Code the grooming session is a session in the book, and its runs share one long conversation, which the owner accepted on 2026-09-24 (#223: "just do /compact when needed, add to the skill"). The memory in files carries over, and so does the one explicit yes. [#237; the yes carried over is the architect's reading, and the owner may overrule]
- Grooming reads the managed bots' new history, runs finops, and sends its result to the management session, which recommends further. [decided]
- Grooming keeps a few lines of profile notes per bot: what it is good at, where it struggles, what it costs. Any bot that needs help can read them to pick the right collaborator. [decided]
- Finops is part of the bot-management skill family and one step of daily grooming. Usage comes from the harness transcripts; prices come from a live lookup on the provider's page; it says so when a price is unknown. It advises on model, effort and context, and flags signs that a model is not smart enough. ccusage and third-party price files are optional, not dependencies. [decided]
- Routing: a kit problem is filed as a GitHub issue directly (no draft step); a usage problem goes back to the managed session as feedback. [decided]
- Management skills: how many and how they split is the builder's choice. [decided]
- Conflict checks — a tool writing into a managed config file, and other configuration conflicts — are part of bot management: a doctor skill, or merged into another management skill. [decided] The kit's code reports facts; judging them and proposing a fix is the skill's job. [decided in substance]
- Ordinary bots do not read other bots' histories unless the user asks. Bot Father and grooming may. [decided]
- Practices borrowed from how people run Grok Bots: an interview that writes the bot's charter; a review of the bot list that gives each bot one verdict; a pattern counts only after it appears twice; each finding gets one kind of fix; short reports; pausing a bot also pauses its automation. [proposed]

<!-- KIT-35 note -->

### [PRD-16] 6.9 Messaging

<!-- KIT-36 rule serves:native-road-only-when-listed/R1,notice-idle-or-working/R1 -->

- Sessions and bots can talk. Same harness: native messaging when it works; across harnesses: Orca. [decided] → ADR 0063
- Research result: Claude-to-Claude native messaging is documented and addressable by session name; Codex-to-Codex (`codex queue`) is not trustworthy yet. So: Claude↔Claude native; everything else through the Orca mailbox; retest Codex during the build. [decided rule, researched outcome]
- The native road goes only to a session that the sender's own Claude Code lists as live: its registry of live sessions, `sessions/` under `CLAUDE_CONFIG_DIR` or else under `~/.claude`, holds the receiver's address with a process that runs. Otherwise `obk message to` names the Orca mailbox road and says why, and `obk message send` carries the letter there. A receiver that the sender's Claude Code lists gets no mailbox send from the kit, so a refused native send still has no second road. [decided by the owner, signed 2026-10-25, requests/native-road-only-when-listed] → ADR 0063
- A message through Orca goes as plain text up to a size limit; above the limit it must go as a file that the message refers to. One simple rule, no judgement needed. [decided]
- Default behaviour is "good enough": queued, not interrupting; no waiting for an ack; a reply only when asked for; interrupt supported but used with caution; no over-broadcasting. [decided]
- One road and one signal for each message through Orca (the owner, 2026-10-11, #555): "can we just depend on Orca's own mechanism and do nothing else?" The letter goes into the receiver's Orca mailbox, and Orca's own notice tells the receiver that mail waits. Since Orca 1.4.246, Orca types that notice into the receiver's tab when it has seen the receiver idle or working since Orca last started. A working Claude Code session takes it at its next step, and a working Codex session takes it into its running turn. The kit types nothing else into the receiver's tab; `obk message send` stops once the letter is in the mailbox and says which road it took. For urgent mail the sender asks for an interrupt, `obk message send --interrupt`: only when the receiver is working, the kit presses Escape once in its tab, then sends the letter; never by default. Known limits: Orca does not hold its notice while a Codex menu or question is on the screen, so the notice can answer it. After Orca restarts, it may not see a quiet receiver in a tab an older Orca opened until that receiver writes to its screen again. Until then the notice waits, and `--interrupt` takes the receiver as working and presses Escape. For a Codex receiver the send says that Codex keeps a running command as a background terminal after an Escape. The kit's rules tell every bot to answer Orca's notice with `obk message check`, which marks the mail read, and never with a bare `orca orchestration check`, since Orca rings no more for a mailbox while a delivery is not marked read. The kit keeps no record of unread mail, reminds no session at its turn end, and a retire counts no unread mail. [decided by the owner, signed 2026-10-11, requests/fleet-mail-one-road; the notice changed by the owner, signed 2026-12-03, requests/notice-idle-or-working (#859, #864)] → ADR 0063
- A Pi session gets fleet mail by the same road and signal (#547; slice 2 is #634). Pi has no messaging between sessions of its own, so every letter to or from a Pi session goes through the Orca mailbox, Orca's own notice tells the Pi session, and it reads its mail with `obk message check`. The kit adds no reminder of its own for Pi. [decided by the owner, 2026-10-10, #547]
- The kit sets no message-acceptance override. With the default `auto` level on both ends, Claude Code delivers native messages without asking; that is the harness's own rule. A pair that includes a `dangerously-skip` session would be held for approval, so such pairs use the Orca mailbox. [decided: it is up to auto mode]
- A message that the receiving session's approval rule holds or refuses is not re-sent by another route; the sender waits, or the user decides. Choosing Orca for a mixed-approval pair is transport selection made in advance, not a way around a hold that has happened. [decided by the coordinator after a peer audit]

<!-- KIT-56 rule serves:mail-no-open-tab/R1 builds-on:KIT-36 -->

- A letter to a session with no open tab (it is paused, or its tab is gone) waits in its Orca mailbox for at least 24 hours after the last letter, on Orca 1.4.262 and later, and not always until the session starts: Orca deletes the mailbox of a session with no open tab, with the letters in it, 24 hours after the last letter or read, unless the session starts first (#820). So when the receiver of `obk message to` or `obk message send` has no open tab, the answer says that Orca can delete its mailbox, with the letters in it, 24 hours after the last letter or read, unless the session starts first, and names the command that starts it; the letter still goes, by the same road as before. `obk health` names each session with no open tab whose mailbox holds unread letters, with how many wait (at least that many) and the earliest time Orca may delete them: 24 hours after the newest letter. Orca's answer carries each letter whole, since its inbox has no way to leave the text out; health uses only each letter's read flag and its time, and it keeps, shows and logs no subject and no body. The kit gives these words on every Orca version, and names Orca 1.4.262 in them, so it does not read the version of Orca. The kit keeps no copy of a letter, does not write to a mailbox to keep it alive, and does not open a tab to keep it alive. A letter that was sent while the receiver's tab was open, and is still unread when the tab closes, gets no word at the send; only `obk health` shows it. [decided by the owner, signed 2026-11-19, #841] → ADR 0063

<!-- KIT-57 rule serves:moved-bot-orca-road/R1 serves:moved-bot-session-chat/R1 serves:moved-bot-id/R1 builds-on:KIT-36 -->

- In obk, a bot whose bot.yaml has a `moved:` map (since, by, reason) is served by Orca's own bot. For such a bot, `obk message to` answers with Orca's road `orca orchestration send --to bot:<id>`, and `obk message send` posts there, with no check of its tabs or mailboxes. `obk health` takes the key as known. obk never writes the key. [decided by the owner, signed 2026-12-10, requests/moved-bot-orca-road, #904] For `--to <bot>/<session>`, the road is the open chat of that Orca bot whose title is the session's name: `--chat <id>`, with the id from `orca bot chats --bot <id> --json`, and `obk message send` posts there with the sender's own mailbox as `--from`. With no such chat, the bot's first long-lived session (the first entry of `sessions:` that is not temporary) takes the Home Chat. Otherwise, with no such chat or more than one, or when Orca cannot list the chats, both commands say so, name the bot and the session, and send nothing. `--to <bot>` alone keeps the Home Chat. obk does not make, rename or close Orca chats. [decided by the owner, signed 2026-12-11, requests/moved-bot-session-chat, #906] `<id>` is the id of Orca's bot: the `id` in `~/.orca/bots/<bot>/bot.json`, the folder Orca keeps for the bot, whatever display name the bot has in Orca. When that file is not there or gives no id, both commands use the bot's name in the fleet. obk only reads that file: it does not write to Orca's bot folders, and it does not make or rename an Orca bot. [decided by the owner, signed 2026-12-12, requests/moved-bot-id, #915]

<!-- KIT-37 note -->

### [PRD-17] 6.10 Git behaviour of the bots repo

<!-- KIT-38 rule -->

- Config, rules, prompts, grooming findings and `sessions.yaml` are committed. The CLI never commits by itself; Bot Father commits after a management action; grooming commits once a day. [decided]
  Changed by the owner on 2026-09-24 (#235): every bot commits its own changes to the bots repo often, staging by name only what it changed. It is a rule every bot carries, not left to Bot Father or grooming. The CLI still never commits by itself. Pushing is not part of this decision. [decided] A bot commits what it changed, and what the kit wrote in its own bot's folder (its files there and its book of sessions); Bot Father commits what no bot owns: init's files, the defaults, the user's rules and skill lists. [the architect's reading, 2026-09-25; the owner may overrule]

<!-- KIT-39 note -->

## [PRD-18] 7. Methodology skills

<!-- KIT-40 note -->

### [PRD-19] 7.1 Principles for the skill set

<!-- KIT-41 rule -->

- The skills are candidates for all bots; the user picks them, helped by suggestions. They give techniques only: no process, no phases, no assumed way of working, so the user can apply whatever way of working they like. Lightweight does not mean fluffy: each skill takes a very good portion of the good material from all the sources. [decided]
- Organised by technique, not by role. [decided]
- Written by deep picking and writing from the sources, following the decisions in this PRD; not a summary, and the porting must be of good quality. Each skill gets a couple of different reviews (at least fit with the PRD and lost substance against the sources); the architect steps in only when a case is out of the ordinary. [decided]
- The harnesses' built-in skills are just one more source. Whatever is taken from any source must match our philosophy and not conflict with it. [decided]
- No licence problems: only sources whose licence allows reuse, with credit. [decided]
- The shelf is for all bots, not only developers. After the development techniques come three light ones for other roles: researching (sources, how each claim is supported, fact apart from inference), writing (audience, platform, tone, key facts checked), and a decision memo (conclusion, evidence, alternatives, risks, counter-examples, uncertainty). Same standard: techniques only, deeply written. [decided]
- Plain, neutral tone; no personal colour and no "only I know" voice. [decided]
- The user is free in how they handle PRDs, trackers and work tracking. Skills neither require nor prescribe one. [decided]
- What the kit owns must be maintainable in principle. An existing tool the kit relies on must be standard and famous. [decided] → ADR 0016
- Sources: mattpocock/skills (mostly aligned; tracker, PRD and workflow parts left out), Cursor pstack (cherry-pick; mode, personas, multi-model machinery, PR automation and the principle set left out), superpowers (cherry-pick concrete checks only), Kent Beck (take what is good), Karpathy-style rules, citypaul's mutation skill, Cloudflare's security-audit skill (ideas for review; recommended as an upstream source, not bundled), Claude Code's built-in review skills (ideas for review). [decided: mattpocock mostly aligned, pstack cherry-pick, Kent Beck take what is good. proposed: the superpowers, Karpathy-style, citypaul and Cloudflare uses, and every pick list]

<!-- KIT-42 note -->

### [PRD-20] 7.2 Skills

<!-- KIT-43 scope -->

| Skill | What it covers | Status |
|---|---|---|
| `obk-tdd` | Test first, one vertical slice at a time; tests through the public interface; how to write good tests and the shapes of bad ones; separate test author; mutation testing; bug tests | [decided: exists, test first in vertical slices, separate author, mutation; the rest of the content proposed] |
| `obk-debugging` | Reproduce; find the difference (environment, version, context); failing command before theory; random bugs and slow code | [direction agreed] |
| `obk-arch` | A very light note of what is wanted; shape (data first, candidates); making the app runnable and testable with a big test step; dividing the work into slices | [decided: the light note, runnable and testable, dividing the work; the note's five items (the problem, who it is for, what the user can do, how we know, what we are not doing) proposed and never answered; shape content proposed] |
| `obk-reviewing` | Separate reviewer who only comments; does it follow the repo's rules / does it do what was asked; test checks; filtering; receiving a review | [decided: one review skill, reviewer separate and never edits; content list proposed] |
| `obk-grilling` | Grilling with docs, shipped with the kit | [decided] As one self-contained skill that also sharpens terms and records the glossary and decisions; the name. [proposed] |
| `obk-handoff`, `obk-recall`, `obk-why`, `obk-teach` | Utilities; run on purpose, never automatically; own generic versions | [decided] |
| `obk-personal-facilitation` | Very light to-do and daily help | [decided] |
| the management skills | see 6.8 | [decided] |

<!-- KIT-44 note -->

### [PRD-21] 7.3 Decided rules inside the skills

<!-- KIT-45 rule -->

TDD and tests:

- Test first, one vertical slice at a time. Red/green is for new behaviour. [decided]
- The test author is always separate from the implementer. A subagent counts; or another session, by the user's flavour. [decided] → ADR 0017
- The author gets the requirement and the public interfaces, not the implementer's code plan, and follows the test-writing part of the skill. [decided]
- The implementer cannot change a test to make it pass. [decided] A test that looks wrong is reported to the author. [decided: AGENTS.md, the owner's decisions on how code is made, #108]
- The author's tests are checked by the mutation check below, so silly tests are caught. [decided]
- Mutation check, the rule [decided]. It is how this repo works and what the kit's TDD skill teaches every developer bot:
  1. Everyday work: the agent's own hand check, once per issue, at the end, only where it earns its place. A small representative set of distinct, plausible mistakes in the risky logic the issue changed, chosen before looking at the tests, each run, expected to fail, reverted; it stops when another break would add no evidence, says why the set was enough, and is reported in three lines. Skipped, and said so, for slices with no real logic (docs, wiring, renames, prototypes); size and file type do not decide whether logic is risky. Code with no runnable tests is not skipped as logic-free: the report names the missing coverage, the reason, the stand-in check and what stays uncertain.
  2. Audit: a mutation tool over the whole suite is an occasional audit, at a milestone or when the user asks, in its own tab in the background at a quiet time. Read once; the real gaps become a handful of test issues; the rest is ignored. Never per PR, never repeated for the same PR.
  3. Exception: for a piece of work at the core of the product, one narrowed tool run on the changed logic, in the background, about twenty minutes; if it does not fit, the hand check. Then no more.
  4. Purpose: would the tests catch a real mistake? There is no score to reach. Fix a survivor only if it shows a gap in behaviour the requirement cares about; ignore message wording, logging and no-visible-difference cases; list the rest in two or three lines.
  5. Who: the implementer runs the check; a test that needs strengthening goes to the separate test author.
  6. Proportion: no routine long testing for something minor, never again and again for the same PR; a run heading towards hours is stopped. The mutation check is the third safety net after the separate test author (tests first, red before the code) and the reviewer's look at the tests; it stays the cheapest of the three.
  7. For the toolkit user: the TDD skill teaches the hand check as the everyday way and mentions the tool only as an audit; it never makes a tool a requirement, and it does not spend the user's time on a tool that does not fit their suite.
- Refactoring is outside the red/green loop. A small refactor is part of the change and fits the same old contract (so the existing tests stay green — the assistant's reading). If a change is so substantial that the old tests cannot hold, the tests are redone the proper way: the separate author again, usually deleting the old tests first. A large-scale refactor is a planned activity of its own. [decided]

<!-- KIT-46 rule -->

Review:

- The reviewer is always separate (a subagent counts) and never modifies code; it only comments. The implementer makes the change, and the change is verified again. [decided] → ADR 0017

<!-- KIT-47 rule -->

Architecture:

- An agent being able to check its own work is reached through TDD at the small scale and, at the large scale, through an architecture that makes the app runnable and testable. No separate verification-harness skill. [decided]
- A very light part on stating what is wanted and dividing the work; the user decides the details and the tracking system. [decided]
- When the whole app is designed, or a new feature is planned, the large test work that tests it end to end is planned with it. [decided]

<!-- KIT-48 rule -->

General:

- Less is better where possible. [decided]
- No guard script. [decided]

<!-- KIT-49 note -->

## [PRD-22] 8. Working agreement for building this

<!-- KIT-50 scope -->

How this repo is built is not part of the kit, and the kit's skills must not assume it. The repo's own conventions are in `AGENTS.md`. The way the owner's bots build it (who hands out issues, who writes tests and reviews, when a session is cleared) belongs to those bots: it is in the kit-dev bot's charter and prompts. [decided by the owner, 2026-09-24] The earlier text of this section, with its record of the live checks, is in git history; the live checks still owed are in `tech-notes.md` section 5.
