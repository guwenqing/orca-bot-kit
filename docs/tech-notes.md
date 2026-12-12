# Technical notes: Orca and the harnesses

Facts gathered on 2026-09-19 on the owner's Mac: Orca 1.4.205, Claude Code 2.1.278, Codex CLI 0.153.4
(Codex has since moved to 0.155.1; the Codex facts below were taken on 0.153.4 unless they say otherwise).
The hook and session-id facts in sections 2 and 3 were proved live on 2026-09-20, on Claude Code 2.1.278 and Codex 0.155.1.
Each fact is marked **verified** (seen in local help output, local files or official docs) or **unverified** (must be proven by a live check before code relies on it).
Tools change fast. Re-check a flag with `--help` before using it.

## 1. Orca

- Project: github.com/stablyai/orca, MIT, releases almost daily. No stated CLI stability promise. **verified**
- The CLI that works: `/Applications/Orca.app/Contents/Resources/bin/orca`. `/usr/local/bin/orca` is a root-only symlink on this machine and fails for a normal user. Resolve the CLI path in one place, allow an override (env var or config). **verified**
- `orca agent-context --json` prints the full command schema. `orca <group> <cmd> --help` per command. Nearly every command takes `--json`; parse that, never the human text. `orca status --json` lists capabilities. **verified**
- Most commands need a running runtime (`orca open`, or `orca serve` for headless). **verified**

### Data model (verified)

project → repo (`kind: "git" | "folder"`) → worktree (id = `<repoId>::<absPath>`) → tabs → panes (paneKey = `<tabId>:<paneId>`) → terminal (handle `term_…`).

- A bot's folder becomes a workspace in two steps, and it must end up kind `folder`:
  `orca repo add --path <p>` registers it, then
  `orca project setup-update --setup <repoId> --kind folder [--display-name <n>]` makes it a folder
  workspace and renames the project. Only then does the worktree `<repoId>::<absPath>` exist and take
  tabs. Straight after `repo add` there is no worktree, and `orca terminal create --worktree path:<p>`
  fails with `selector_not_found`. **verified** (Orca 1.4.205, live)
- `orca repo add` only accepts a path inside a git work tree; anywhere else it answers
  `runtime_error: Not a valid git repository`. Before Orca 1.4.236, a folder inside a git repo was
  registered with its own path and `kind: "git"`, whatever the repository root is. **verified** (live)
- **Orca 1.4.236 and later register the git top folder, not the folder given (#712).** Since
  stablyai/orca commit `f6e9e649f4` (2026-10-19, #30657), the runtime's `repo.add` stores
  `git rev-parse --show-toplevel` of the path, and finds an existing repo by either path. The CLI's
  `repo add` sends no `kind`, so a bot home inside the bots repo becomes the bots folder root.
  `project setup-update` refuses a new `--path` on a repo-backed setup ("must be changed by
  re-importing the project"), and `setup-existing-folder` needs a project that exists already. So the
  kit gives the bot home a `.git` of its own for the `repo add` call: its toplevel is then the home.
  The kit makes that `.git` with an exclusive mkdir, puts the file `obk-made-for-orca` in it, and
  removes it straight after; a later `obk up` removes one a dead run left, and only one with that file.
  Seen live on 2026-10-26 (Orca 1.4.240): `repo add --path <T>/a/bots/b1` gave a repo at `<T>/a`;
  with a `.git` in `<T>/b/bots/b2` it gave `<T>/b/bots/b2`; after `setup-update --kind folder` and the
  `.git` removed, `terminal list --worktree path:<b2>` answered ok. **verified** (live, and in the
  source at tag v1.4.240)
- `orca repo add` is idempotent for one path string and answers with the same repo id, but it does not
  resolve symlinks: the same folder reached through a link becomes a second repo with a second project.
  Give it one canonical path (`realpath`). **verified** (live)
- `orca project setup-existing-folder` only accepts a project identity Orca already knows
  (`Imported folder does not match the selected project identity`), so it is not a way to make a new
  folder project from the CLI. **verified** (live)
- `orca project setup-delete --setup <id>` removes the setup, the project and the repo record in one
  call. `orca project setups --json` lists every setup with its `path` and `kind`, which is how the kit
  finds a workspace it made earlier. **verified** (live)
- **Orca's next release guards `setup-delete` (stablyai/orca#27172, commit `cb69d52455`, on main
  2026-10-10, in no tag yet).** Without `--force`, the CLI sends `force: false`, and the runtime refuses
  a repo-backed project that has terminals not known to have exited, or saved metadata for any of its
  workspaces. The refusal is `runtime_error`: "This project has saved details for 1 workspace. …
  Re-run with --force to remove it anyway." A project with a workspace has that metadata after its
  tabs close, so a plain delete of a bot's project is refused. `--force` skips the check. A client that
  sends no `force` at all is not checked. Orca 1.4.223's CLI checks flags before it calls the runtime,
  and refuses `--force` with `invalid_argument` "Unknown flag --force for command: project
  setup-delete", with nothing changed (**verified** live on 1.4.223, 2026-10-10, against a setup id
  that does not exist). `obk retire` sends `--force`, after its own checks, and sends the plain delete
  when that refusal comes (#528). The guard itself is **read in code**, not seen live: a live check is
  owed on the first release with the guard.
- **A removed project stays in the window's sidebar until the window is rebuilt.** `setup-delete`
  sends the window nothing, so the row keeps its old name. The `project.update` call the kit makes
  after a change (ADR 0065) makes the window re-read, and the row stays, now under "Unknown": the
  sidebar builds its rows from the window's own list of workspaces, which a re-read does not prune
  (read in the bundle). Orca's menu item View › Force Reload (`Force Reload\t⌘⇧R` as the menu draws
  it; the name is localized, the shortcut is `app.forceReload` and the user may change it) rebuilds
  the window and the row goes. macOS System Events can click it in the `Orca` process with no
  keystroke, but only with Orca the front app: with another app in front the click is taken (no
  error) and the window does not reload. That was seen twice with the sidebar read through
  Accessibility before and after, where each project row is a button "Project actions for <name>"
  and a stale one reads "Unknown" (#343). One Force Reload drops every stale row. Orca had 11
  terminals before the reload and 11 after. **verified** (live, the owner's
  eye on the sidebar, 2026-09-26, Orca 1.4.212, #343). Reported to Orca as stablyai/orca#23224 (open
  on 2026-09-26), with a proposed fix; once a release carries it, the kit's Force Reload can be
  retired behind a version check.
- Many tabs can share one folder: call `orca terminal create --worktree path:<p>` repeatedly.
- Terminal handles are issued at runtime and are not promised to outlast a restart (three did outlast
  the 2026-09-22 reboot, below, but that is one observation, not a contract), so re-list with
  `orca terminal list [--worktree <sel>] --json` and match on the `tabId` that `orca terminal create`
  returned. **The tab id is the key, never the title.** Always set a title (`--title` at creation, kept
  as the tab's `customTitle`), but do not identify a tab by it: the title `terminal list` reports is
  whatever the program in the tab last wrote, and Claude Code writes its own — a tab whose `customTitle`
  is `Kit Arch` lists as `✳ Chatgpt-bot-kit orca migration`, one titled `orca-bot-kit dev` lists as
  `◐ orca-bot-kit-dev`, and a zsh prompt rewrites a shell tab's title to its folder. Orca's own
  `settings.tabAutoGenerateTitle` is `false` on this machine, so that option is not what moves them.
  **verified** (live)
- **A tab keeps its tab id across an Orca restart.** On 2026-09-22 the machine was rebooted and Orca started
  again (the running Orca started at 16:06). The three working tabs read before and after by the coordinator
  kept their tab ids, and on that occasion their handles too (`term_8de5ea5c…`, `term_ee149c15…`,
  `term_46f87f78…`). The tab id is what the kit keys on; a handle is still re-listed rather than kept. Orca afterwards was 1.4.207, which its own trace log first records at 16:03 that day. The
  last version on record before it is 1.4.205 (2026-09-21); whether another ran in between is not recorded.
  **verified by observation** of one reboot, not by a deliberate test. A deliberate restart test is still
  owed if the owner wants one; it closes every tab on the machine, so it is his to schedule (#176).
- Orca calls every workspace a "worktree", a plain folder included. Say "Orca project" or "folder
  workspace" in anything a user reads, so nobody thinks a git worktree was made. The kit never makes
  one: no `git worktree add`, no `orca worktree create`, and no bot folder left registered as git kind.
- State file: `~/Library/Application Support/orca/profiles/<profile>/orca-data.json`, one per profile
  (`local-default` on this machine). Internal; read only as a cross-check.
- **Orca's own default launch arguments**, the "yolo" setting of PRD 6.5, live in that file under
  `settings.agentDefaultArgs`: a mapping of agent name to one string of extra arguments, e.g.
  `{"claude": "", "codex": "", "gemini": "", ...}`. Orca adds them to the agents it launches, relaunches
  and resumes itself, so they override what a session was started with. On this machine every entry is
  an empty string. **verified** (live, read on 2026-09-21)
  **A missing entry is not "no arguments".** In Orca's own code (`out/shared/tui-agent-launch-defaults.js`
  and `tui-agent-permissions.js`, 1.4.205) `resolveTuiAgentLaunchArgs` falls back to
  `DEFAULT_TUI_AGENT_ARGS` whenever the settings hold no string for that agent, and that default is
  `YOLO_TUI_AGENT_ARGS` — `--dangerously-skip-permissions` for `claude`, `--dangerously-bypass-approvals-and-sandbox`
  for `codex`, which are exactly the kit's own `dangerously-skip` flags. So a file with no entry for a
  harness means Orca will add the bypass. **verified** (read in the installed app)
- **Orca 1.4.223 moved its settings into SQLite.** A fresh profile has no `orca-data.json`. It holds
  `profile-state.db` with its `-wal` and `-shm`, plus `.authority` and `.backup.*.db` files. Orca holds the db
  open in WAL mode, and its `-wal` can carry changes not yet checkpointed into the db. **verified** (the
  folder listed live, 2026-10-09). The settings are one JSON document: table
  `profile_state_documents (domain TEXT PRIMARY KEY, payload TEXT, domain_version, revision, updated_at,
  content_hash)`, row `domain = 'settings'` (`domain_version` 1), with `agentDefaultArgs` at the top level of
  `payload`. **reported** in #507 by the owner; the kit's system test reads it live. Orca's CLI has no
  command that prints its settings: `orca --help` and `orca agent-context` list none. **verified** (1.4.223)
  A SQLite open of the live db, read-only included, writes reader marks into Orca's `-shm`, and is refused
  while a writer holds the db in exclusive locking mode. **verified** on a test db, not on Orca's own. So
  `obk health` reads a copy of the `-wal` and the db in a private temporary folder, and removes it at once
  (#507). A copy that Orca changed during the copy is thrown away: a part of the `-wal` over a db that was
  just checkpointed reads as older settings. On macOS `copyFileSync` does not return when its source is
  truncated during the copy, as a checkpoint truncates the `-wal`; `readFileSync` does return.
  **verified** (a 600 MB file truncated during each copy, and a test db checkpointed during the kit's copy)

### Terminal commands (verified from help)

- `orca terminal create [--worktree <sel>] [--title <t>] [--command <text>] [--focus]`.
  **`--command` with a harness fails for a workspace that was just created.** It answers
  `runtime_error: Timed out waiting for terminal handle after creation` and leaves a tab that never goes
  live and never appears in `terminal list`. Eight combinations, all eight failed: folder kind and git
  kind, an ordinary project path and one under /private/tmp, `claude` and `codex`, bare and with flags.
  The same call works in a workspace the user already has open in Orca. Non-harness commands
  (`echo hi`, `sleep 30`, `codex --version`, `sh -lc codex`) work in a just-created workspace too.
  So: create the tab plain and type the launch command in with `terminal send`; model, effort, approval
  and resume flags go in that text. **verified** (live)
  **Why it sometimes works is unknown.** The same call succeeded twice from another session, in
  workspaces just as newly made and just as unopened, one `repo add` earlier. Eight failures from one
  session, two successes from another, no variable found that separates them. The kit does not depend
  on it, and it is not worth more probing.
- There is no way to give a tab environment variables: `terminal create` takes only `--worktree`,
  `--title`, `--command` and `--focus`. A shell's own startup question therefore cannot be turned off
  per tab; it has to be answered in the tab. **verified** (from the command schema)
- `--command` and `terminal send` both type into the tab's **interactive shell**, so a shell that is
  busy with a question of its own swallows the first characters: with the owner's zsh asking
  `[oh-my-zsh] Would you like to update? [Y/n]`, `claude` arrived as `laude` and `exec codex` as
  `xec codex`. `tui-idle` cannot gate this: its answer for a shell says nothing about whether the
  shell is ready (next entry). **verified** (live) A line can also land in the question whole: on
  obk 0.25.0 a `temp make` line went into `[Y/n]`, the `obk session mailbox` part was lost and the
  harness part ran (#498).
- **Orca holds a new tab's typed text only until its shell is ready, or for 15 s.** Read in the
  1.4.219 bundle (#498): the daemon queues input to a new pane until the shell prints Orca's
  `ESC]777;orca-shell-ready` mark, which Orca's zsh wrapper prints from `zle-line-init`, so at the
  first prompt and never during a start-up file. After 15 s (`shellReadyTimeoutMs`) it writes the
  queue to the shell anyway: into a question that is still open. The state is the daemon's own; no
  CLI command or runtime method gives it. Where the mark does not come, the daemon calls the shell
  ready when the shell is in front and `stty -a -f <tty>` shows `-icanon`, `-echo` and `lnext =
  <undef>` (shared/pty-slave-line-discipline-echo.js).
- **A shell at a ready prompt has its tty at `-icanon -echo` with `lnext = <undef>`; a start-up
  question does not.** Measured on 2026-10-05 and 10-06 in a pty with `stty -a -f` (#498): zsh 5.9 at
  a prompt `-icanon -echo`, lnext `<undef>`; zsh in `read -k 1` (oh-my-zsh's question) `-icanon echo`,
  lnext `^V`; zsh in `read -s -k 1` `-icanon -echo`, lnext `^V`; bash 3.2 at its readline prompt
  `-icanon -echo`, lnext `<undef>`; bash in `read -p` `icanon echo`, lnext `^V`; `/bin/sh` at its
  prompt `-icanon -echo`, lnext `<undef>`. The pane pid Orca gives is
  `/usr/bin/login`, which runs as root, and `lsof -p <it>` shows nothing to the user; `lsof -a -R -d 0
  -u <uid> -FpRn` lists the user's processes with their parents, and the shell, the pane's child, has
  the tty on fd 0 (`p88639`, `R88620`, `f0`, `n/dev/ttys010`). Both that `lsof` and `stty` ran under
  `codex sandbox` (0.160.0), where `ps` and `pgrep` do not. So before it types a launch line, the kit waits up to 15 s for the shell in front
  with its tty in that mode, and otherwise types nothing and names the screen. A question asked
  through bash's readline (`read -e -p`) looks ready (`-icanon -echo`, lnext `<undef>`), to Orca as
  well; none is known in a start-up file. The architect accepted that as a known limit (#498). **verified** (live,
  in a pty; the probe in an Orca tab is in #498's PR)
- **A variable set on the launch line reaches the session's own shell tool, on both harnesses; a
  `PATH` entry does not.** The kit's launch line starts `OBK_CLI=<the running CLI> …`, and a Claude
  Code bot and a Codex bot each running `printenv OBK_CLI` wrote that path back exactly, a space in
  it included, and their mail sent with `"$OBK_CLI" message send` reached that CLI (#220). A `PATH`
  prefix on the same line is not enough: Codex's shell tool puts `/opt/homebrew/bin` back in front of
  it, so a Codex bot runs the machine's `obk` whatever the line said (measured by the architect for
  #220). A hook the harness runs inherits `PATH` from the harness's launch, on both harnesses. So the
  kit names itself by path in its hook and nudge. **verified** (live, 2026-09-24, Claude Code
  2.1.281, Codex 0.156.1) It named itself by `OBK_CLI` in the rules a bot reads too, until #344: a
  Claude Code allow rule matches the command as written, not after the shell expands a variable, so
  the rules build now writes the building CLI's path and the bots folder's path where a rule unit
  says `"${OBK_CLI:-obk}"` and `<bots>` (ADR 0050).
- `orca terminal wait --for exit|tui-idle --timeout-ms <n>`. **`tui-idle` is about a TUI, not a shell.**
  All four answers seen live:
  - a tab running no TUI, sitting at a clean shell prompt: exit 1, `ok:false`,
    `error.code: "timeout"` — never satisfied, however long the timeout. So this is **not** a way to
    ask whether a shell is ready for typing; the tty's mode is (above, #498).
    **Except after Codex:** a shell that Codex has quit back to answers `ok:true`, `satisfied:true`,
    and went on answering so for more than 45 s and after an `echo` was run in it. A shell that Claude
    Code quit back to answers `timeout`. **verified** (live, 2026-09-24, Orca 1.4.209, Codex 0.156.1,
    Claude Code 2.1.281, #232)
  - a TUI that Orca can see is blocked: `ok:true`, `wait.satisfied:false`, `status:"running"`, and
    `wait.blockedReason` says what it is — `"agent-interactive-prompt"` for Codex sitting on its
    folder-trust question.
  - a TUI waiting for work: `ok:true`, `wait.satisfied:true`.
  - **a TUI busy working: exit 1, `ok:false`, `error.code: "timeout"`**, the same answer as a tab with
    no TUI at all, until it goes idle. A Claude Code bot mid-turn (`✽ Architecting…`) answered a
    2-second wait that way, and `ok:true`, `satisfied:true` two seconds later once the turn was done.
    So `timeout` means "nothing went idle in time", not "no harness". `obk up` takes its second look
    for 2 seconds, so a session already working on its start prompt then is reported as not started
    (#232). **verified** (live, 2026-09-24, Orca 1.4.209, Claude Code 2.1.281; seen again for #232 on
    a Claude tab writing out a long answer). Codex busy on a `sleep 25` it ran answered `ok:true`,
    `satisfied:true` throughout, and so did a Claude Code and a Codex bot each busy on a `sleep 45`
    their start prompt gave them, so a busy harness can read as idle too (same day, Codex 0.156.1).
    Seen again on Orca 1.4.210: at 16:23Z on 2026-09-25, `tui-idle` answered idle for both kit-dev
    Codex reviewers that Orca's cold restore had resumed, while their screens showed Codex working
    (the architect, #318). The kit acts on the tab's foreground, not on this answer (below).
  **`blockedReason` does not catch everything.** Claude Code showing its folder-trust screen answers
  `satisfied:true` with no `blockedReason` at all, while Codex on the same kind of screen answers
  `satisfied:false` with one. So it is a useful hint and not a test: whether something on screen wants
  answering is settled by reading the screen, not by this field.
  Seen once since (2026-09-24, Orca 1.4.209, Codex 0.156.1, the #221 live check): `obk up` reported a
  Codex tab that was sitting on its trust question as up, with no `blockedReason`, so Codex's screen is
  not caught every time either.
  So **neither answer says whether a harness is in the tab**: `timeout` comes from a busy harness as
  well as from a shell, and `ok:true` from a shell Codex left as well as from a harness. This entry
  used to say that a `timeout` meant "no TUI". That was wrong, and it is how a busy session was told
  it was not up (#232). The kit asks the process table instead (the entry on the foreground process
  group, below). **verified** (live, 2026-09-24, Orca 1.4.209, both harnesses)
  **What `blockedReason` rests on, and what it misses (#329).** Read in the Orca 1.4.212 bundle on
  2026-09-26: the reason comes from one text match on the tab's output, lowercased, over its last 12
  non-blank lines, the lowest match winning, and dropped when the agent's own start screen shows below
  it. The reasons and their words: `agent-update-prompt` (`update available`, then `press enter to
  continue`), `agent-cwd-prompt` (`choose working directory to`, then the same),
  `codex-model-migration-prompt` (`codex just got an upgrade`, then the same),
  `agent-hooks-review-prompt` (`hooks need review`, then `press enter to confirm`),
  `agent-trust-workspace` (`do you trust`, `trust this` or `trusted workspace`, then workspace, folder,
  directory or repo), `agent-interactive-prompt` and `agent-approval-prompt`. No pattern covers Claude
  Code's menus; Orca sees those only through the harness's hooks. **verified** (read in the bundle)
  Measured against it live on 2026-09-26 (Orca 1.4.212, Codex 0.157.1, Claude Code 2.1.283):
  - Codex 0.156.1's update offer ended "enter continue · esc skip", matched nothing, and a system
    test's line typed with a return took `1. Update now` (#329).
  - Codex's hooks review now ends "enter confirm · esc skip", and its `/new` menu "enter select · esc
    back". Both answered `satisfied:true` with no reason.
  - Codex's trust screen answered `agent-trust-workspace`, and **went on answering it once it had
    been answered**: on the idle input line, and after a finished turn, until `/new` redrew the screen.
    While it did, Orca's gate refused a line sent with `--enter` (below).
    Not seen again in two careful tries for #342 (the architect, same versions, a throwaway fleet):
    trust answered with return alone, and then with `1` and a separate return (`1` alone only moves
    the selection), and the hooks review with arrow-down and return. Each time the reason was gone
    on the hooks screen, and a line sent with `--enter` went through in 2 s. The first time, Codex's
    start header was drawn after the trust text. So when it happens is not known. How it could happen,
    read in the 1.4.212 bundle and not seen: the "tab's output" is Orca's line model of the raw
    stream, which keeps only newlines, carriage returns, backspaces and `CSI A/K/G/D/C`. It drops
    absolute cursor moves, which Codex draws with, so Codex's screens pile up on a few long lines.
    The trust words stay in that text until 12 non-blank lines come after them, or a Codex start
    header ("openai codex", then "model:" and "directory:") does, and `/new` draws one. A replay of
    the #342 bytes through those functions, lifted from the bundle, did not match Orca's live answer
    on the trust screen itself, so it was not used as evidence. On a Codex tab where Orca names
    this reason and the screen shows no question, the kit types nothing and says so (#342). A
    plain `terminal read` (no `--screen`) came back with `source: "screen"` too, so the CLI does
    not show the text the match reads. **verified** (live, the two tries), the rest read in the bundle
  - Claude Code's trust list answered `timeout` with no reason, and `terminal show` named no agent in
    the tab for minutes, until its selection was moved; then it answered `agent-trust-workspace`.
  **verified** (live)
  **What a harness's own question looks like on screen.** `terminal read --screen --json` answers
  `{ terminal: { handle, status, tail: [rows], …, source } }`: one string per rendered row, and
  `source: "screen"`. An orphaned Codex tab's screen came back that way too. Every question of the
  harnesses' own seen here is a list of choices, one per row, with the harness's pointer at the start
  of one: `›` on Codex, `❯` on Claude Code. All of Codex's are numbered (trust
  `› 1. Trust and continue` / `2. Quit`, the hooks review, `/new`, the update offer), and so are Claude
  Code's but its trust list, which on 2.1.283 is ` ❯ No, exit` / `   Yes, I trust this folder` /
  ` Enter to confirm · Esc to cancel`. The same pointer starts each harness's input line and its echo
  of the user's past turns. Claude Code's idle input line is `❯` alone, or with placeholder text,
  between two rules of `─`. Codex 0.157.1's is `› Ask Codex to do anything`, with a status row right
  under it and lined up with it (`  GPT-6-Luna medium · <path>`), and a wrapped draft or echo goes on
  in rows lined up the same way. So the kit takes the lowest pointer row on the screen, which is the
  input line whenever that is up, and counts a question only when that row is a numbered choice with
  another numbered choice lined up beside it (ADR 0065). Claude Code's trust list does not count; what
  keeps the nudge out of it is Orca naming no agent in that tab. **verified** (live, 2026-09-26)
  **A slash command typed, and a harness at work (#391).** Seen live on 2026-10-03 in
  `test/system/session-clear.test.js`, runs 2 to 5 (Claude Code 2.1.288, Codex 0.160.0):
  - Codex 0.160.0 draws its slash menu above its input line: the selected row starts with `›`
    (`› /new  start a new chat during a conversation`), the other matches under it, a blank row, then
    the input line, as its own snapshot tests draw it (`codex-rs/tui/src/bottom_pane/snapshots/`,
    `*slash_popup_*.snap`, rust-v0.160.0). Orca's `terminal read --screen` shows that input line bare,
    `›`, while the menu is open: with the command sent whole, a character at a time 100 ms apart, or
    `/` alone. The snapshots draw the typed text there. Why Orca's read misses it is **not known**. So
    the kit takes a bare line on Codex only where the session's rollout says `cli_version` `0.160.0`
    (its `session_meta` line), with the input line empty or its placeholder before the first
    character, and the menu holding one command row, selected, naming the command; Return with the
    menu open runs the selected command (`chat_composer.rs`, rust-v0.160.0). Run 5 cleared and
    compacted a Codex session that way, each confirmed by its record (the architect's ruling on #391).
  - Orca's `tui-idle` timed out with Codex's menu open, and still after a backspace had closed it. On
    Claude Code it stayed satisfied with the menu open.
  - Claude Code 2.1.288 puts a non-breaking space (U+00A0) after its `❯` when the line holds text:
    `❯\u00a0/clear`. Its slash menu sits above the input box's top rule, a row per command with its
    description wrapped onto rows set far in, and no pointer marks a selection; with `/clear` typed,
    `/clear` was its one row.
  - Claude Code 2.1.296 marks the menu's selected row with its pointer: `  ❯ /compact  Free up
    context…`, then `    /autocompact …` under it, all above the input box's top rule. Under Orca
    1.4.223, `terminal read --screen --json` shows its input line bare, `❯`, whatever it holds, and
    gives the line's text as `result.terminal.draft` beside `tail`: `hello`, `hello/compact`,
    `/compact`, and no `draft` key when the line is empty. With `hello/compact` no menu came up.
    Seen in four probes on 2026-10-09 (#510), in a throwaway tab, before and after a turn.
    Whether the same `draft` is what made Codex 0.160.0's line bare is **not checked**.
  - Codex 0.162.0 under Orca 1.4.223 does the same: the screen's input line reads `›` alone whenever
    it holds text, and `draft` gives the text: `/`, `hello`, `hello/compact`, `/compact`, `/new`, the
    same at 300, 1000 and 3000 ms. An empty line gives no `draft`, and the screen shows `› Ask Codex
    to do anything`. With `/compact` or `/new` typed, the menu is the command's one row, selected,
    and the input line comes right under it, with no blank row between. `/` and one backspace left the
    line empty, with no turn before and after one. No warning row showed, and F2 showed "No
    warnings". Seen in one probe on 2026-10-10 (#516), in a throwaway tab, launched with the folder's
    trust and without `--dangerously-bypass-hook-trust`. So the kit reads `draft` on Codex as on
    Claude Code, and takes a bare line only with no `draft` on 0.160.0. **verified** (live, once)
  - Codex 0.162.0 renamed the first answer to "Where should the new conversation run?" after `/new`:
    `› 1. Use current Git worktree  Keep using the current working directory`, then `  2. Create new
    Git worktree   Create a separate checkout of this repository in another directory` and `  enter
    select · esc back`, in a git-initialized folder, with no `draft`. Esc closed it, and no new
    conversation began. 0.160.0 said `1. Current checkout`, and 0.162.0's binary holds no "Current
    checkout". The kit answers that whole row 1, as it answers `1. Current checkout`, and never row 2.
    Seen in a probe on 2026-10-10 (#516). **verified** (live, once)
  - At work, Codex shows `• Working (5s • esc to interrupt)` or `• Executing requested command (36s •
    esc to interrupt)`. Claude Code 2.1.288 never showed "esc to interrupt": its row is a spinner
    glyph, a word ending in `…`, then the time (`✶ Unfurling… (36s · ↓ 131 tokens)`); a finished turn's
    row has no `…` (`✻ Cooked for 1m 19s · done 3:48 PM`). While a 75 s foreground command ran,
    `tui-idle` timed out on both harnesses (runs 3 to 5).
  **verified** (live), but for the cause of the bare line.
  **A handle just listed can be refused as `terminal_handle_stale`, for a moment.** Seen five times
  between 2026-09-24 20:30Z and 2026-09-25 06:40Z (Orca 1.4.209), every time `obk message send`'s
  `terminal wait --for tui-idle` on a Codex review tab (four on `kit-dev/reviewer`, one on
  `kit-dev/review-271`), from developer-1 and from the architect. When it was checked, the same
  handle was listed again minutes later with `orphaned: false`, and `terminal wait`, `show` and
  `read` worked on it; once the same wait a minute later answered `timeout` instead. So it comes
  and goes on a handle that stays good (#294). Read in the 1.4.209 bundle: a handle's record keeps
  the renderer graph epoch it was issued in and the pane's pty generation, and a look at a tab the
  window has loaded refuses `terminal_handle_stale` when either has moved since, `terminal wait`
  and `terminal show` alike. A graph reload
  moves the epoch and also rejects every wait in progress with that code. `terminal list` issues
  the handle again at the current epoch, under the same `term_…` string while the pane's process
  is the same one. So `obk message send` lists the tab again and looks once more after that
  refusal, and reports a second one as it is (#294). What moves the epoch or the generation that
  often on that one tab was not found. **verified** (live, the five sightings) and read in the bundle.
  **What that costs, proven the hard way.** A start prompt sent as a second `terminal send` into a fresh
  Claude tab that had answered `satisfied:true` landed on the folder-trust list and confirmed its
  default `No, exit`: the harness quit back to the shell. Nothing Orca offers tells that screen from a
  ready one — `terminal list` carried no agent identity for a tab then, and the `agentIdentity` it
  carries on 1.4.209 names the harness on either screen. So the kit types one line into
  a tab it opens and no more: the start prompt goes on that line as the harness's own prompt argument,
  and the harness holds it until the trust question and the update offer are answered. Both harnesses
  then run it by themselves. **verified** (live, Claude Code 2.1.278 and Codex 0.155.1)
- **`agentIdentity`** (`"claude"`/`"codex"`) is on a harness tab in `terminal list --json` and
  `terminal show --json` on 1.4.209, and is absent on a plain shell tab. Orca builds it from ranked
  evidence (`out/shared/pane-agent-evidence-sources.js` in the app bundle): a live hook, the
  foreground process, a launch Orca saw, a finished hook, a sleeping session, a sibling pane, the
  title. It is **late** and it can be **stale**:
  - late: it came 0.5–1 s after the launch line, and for a first-run Codex it was still missing at
    1 s, when the tab already answered `blockedReason: "agent-trust-workspace"`, and there at 6 s.
  - cleared: within 2 s of Claude Code's `/exit`, about 1 s after Claude Code's Ctrl-C twice, and
    within about 3 s of Codex's `/quit` after a turn.
  - stale: Codex started and quit with `/quit` before any turn left a tab at a zsh prompt whose
    `terminal list` still said `codex` more than 70 s later, while `terminal show` for the same tab said
    `claude`, left over from an earlier run in it. `orca worktree ps` still listed a `claude` agent
    `done` for that pane.
  So it names the harness that is or was in a tab, not one that is running now. **verified** (live,
  2026-09-24, Orca 1.4.209, Claude Code 2.1.281, Codex 0.156.1, #232)
- **The foreground process group of a tab's terminal says whether a program is running in it.**
  `orca diagnostics memory --json` lists every pane under `result.worktrees[].sessions[]` as
  `{ sessionId, paneKey, pid, cpu, memory }`; `sessionId` is the tab's `ptyId`, and `pid` is the
  pane's own process, `/usr/bin/login` on macOS, with the login shell (`-/bin/zsh`) as its child. The
  call took 0.15 s. `ps -o pid=,ppid=,tpgid=,comm= -p <pid>` gives the terminal's foreground group:
  the shell's own pid at a prompt, the harness's (`claude`, `codex`) while it runs, and the shell's
  again within 3 s of every quit above, the stale-identity one included. The harness leads its own
  group, and its `comm` is exactly `claude` or `codex` (native installs, started by the kit's launch
  line, which has no `exec`). A stale identity can sit over another program: Codex quit before any
  turn, then `less` run in the same tab, gave `agentIdentity: "codex"`, `less` in front and `tui-idle`
  `satisfied:true` for 20 s. So the kit takes a harness to be in a tab when the foreground is not its
  shell (a busy one included), and the mail nudge types only when the process in front is the one
  Orca names. When the pid or the group cannot be read it says it cannot tell and
  types nothing (ADR 0065). `diagnostics memory` is a diagnostics command and may change.
  **verified** (live, 2026-09-24, Orca 1.4.209, macOS 26.6.2, Claude Code 2.1.281, Codex 0.156.1, #232)
- **Orca's runtime says who is in front of a tab, from outside any sandbox: `terminal.inspectProcess`.**
  Its CLI does not offer it; Orca's own runtime client does (`call('terminal.inspectProcess', {
  terminal: <handle> })`), and no attestation of the caller applies to it (only `orchestration.*`
  goes through that). Read in the Orca 1.4.212 bundle on 2026-09-26: Orca's terminal daemon runs `ps
  -axo pid=,ppid=,pgid=,tpgid=,stat=,tty=,lstart=,command=`, walks down from the tab's own process to
  its terminal's foreground group, and answers `{ foregroundProcess, hasChildProcesses,
  foregroundProcessEvidence: { verdict: 'live'|'unverifiable'|'exited', processName, reason?, fence }
  }`. `processName` is set only for a program Orca knows as an agent, named from its arguments;
  anything else is named in `foregroundProcess` by its short kernel name. Seen live on 1.4.212 from a
  probe's own tab: the shell at its prompt gave `live`, `processName: null`, `foregroundProcess:
  null`, `hasChildProcesses: false`; `less` gave `foregroundProcess: "less"`, `hasChildProcesses:
  true`; a `node` program gave `"node"`. `terminal.isRunningAgent` took more than 5 s on that `node`
  program and timed out, and it guesses from titles and output as well. The kit asks
  `inspectProcess` where `ps` cannot read a tab (ADR 0065, #298). **verified** (live, 2026-09-26, Orca
  1.4.212, for the shell, `less` and `node`, and in #298's attended system test for an idle Claude Code,
  which was named in front).
  **On macOS it cannot see a harness that is running a command.** `ps` prints `??` for a process with
  no terminal, and the check that walks the tab's processes takes `??` for another terminal: the answer
  is `unverifiable`, reason `tty_boundary`, `foregroundProcess` the leader's short kernel name, and
  `hasChildProcesses: true`. Claude Code runs every command in `/bin/zsh -c …` with no terminal, so a
  Claude tab running a command, or holding one in the background, answers that way. The kernel name of
  a native Claude Code is its version file (`2.1.282`; `ps -o comm=` gives `claude`, `-o ucomm=` gives
  the version). Seen live on 2026-09-26 (Orca 1.4.212, Claude Code 2.1.282, the architect, #298's run
  and a direct call); read in Orca's source at `agent-foreground-process-remote-evidence.ts:74-78` and
  `process-table-snapshot.ts:156`, whose own pty code does treat `??` as no terminal. An Orca bug,
  reported as stablyai/orca#23245; its proposed fix, stablyai/orca#23251, was still open on 2026-10-03
  and is not in Orca 1.4.219. From #350 until #555 the kit's answer was a Codex sender's own hook,
  which read the tab with `ps` outside the sandbox (section 3). Since #555 the kit types no mail
  nudge, and a Codex sender's `--interrupt` presses nothing into such a tab (ADR 0065). **verified** (live)
- **Orca's runtime client answers in well under a second, even on a loaded machine.** The kit runs it
  as Orca's binary with `ELECTRON_RUN_AS_NODE=1` and `src/orca-runtime.cjs`, gives the client 2 s
  (`CLIENT_WAIT_MS`) and ends it at 3 s (`CLIENT_KILL_MS`) (ADR 0065). On 2026-09-27 (#384; Orca
  1.4.214, macOS, 10 cores) a throwaway probe run through `scripts/test-system.js` made its own folder
  project and one plain shell tab. It ran the client exactly as the kit does, with its own bounds
  raised to 30 s so that slow calls showed rather than being cut off, and timed each call to the end
  of the process. `terminal.inspectProcess` on its tab, p50 / p95 / max: idle (30 calls) 72–85 /
  156–199 / 200 ms; beside the full unit suite (1914 calls, 2502 tests passing, 29.5 min) 209 / 304 /
  721 ms; beside 20 CPU spinners for 60 s (94 calls) 136 / 333 / 425 ms. `project.update` on its
  project: idle max 90 ms, suite 124 / 178 / 446 ms. Under the suite, the call itself, after the client
  had loaded, took 6 / 132 / 447 ms. A bare Electron-as-node start (`-e 0`) cost about what a bare node
  start does: idle 43 against 40 ms, suite p95 102 against 87 ms. None of the 3918 calls under load
  took 2 s. So both bounds stay: the worst whole call was under a quarter of the kill, and the worst
  call inside the client under a quarter of its wait. The probe was not kept; its method is this
  paragraph. **verified** (live, once, on this machine)
- **Orca's runtime client is `app.asar.unpacked/out/cli/runtime/client.js` in the app's
  `Contents/Resources`, and only there from Orca 1.4.259 (#844).** It exports `RuntimeClient`,
  made with `(userDataPath, requestTimeoutMs, …)`, and `call(method, params)` answers the envelope.
  Up to 1.4.258, Orca also had `out/cli/runtime-client.js`, a file that only exported the same class
  again, and the kit loaded that one. In Orca's source, `src/cli/runtime-client.ts` is at each tag checked from
  v1.4.212 to v1.4.258, and not at v1.4.259 to v1.4.263 or at v1.4.267. `src/cli/runtime/client.ts` is at each tag checked
  from v1.4.205 to v1.4.267. The installed Orca 1.4.263 (2026-11-21) has `out/cli/runtime/client.js`
  and no `out/cli/runtime-client.js`, and its runtime still registers `project.update` and
  `terminal.inspectProcess`. Its `inspectProcess` answer still carries `foregroundProcessEvidence`
  with `verdict` and `processName` (read in `out/main/daemon-entry.js`). From 1.4.259 until #844,
  the kit found no client, so the window was never told and the front-process question always ended
  in "cannot tell". Since #844 the kit loads the new file, and when an Orca app has no file there, its
  "cannot tell" answer names the file. Not seen: the older builds' `out/` folder; it is taken to
  follow `src/`, as in 1.4.263. **read in code** (Orca's source at the tags, and the installed 1.4.263)
- **A harness Orca resumed by itself sits where the kit's own does, and carries none of the kit's
  variables.** Read with `ps` on 2026-09-25, after that morning's machine restart and Orca's cold
  restore (below). Every kit-dev harness Orca had resumed, four Claude Code and two Codex, was the
  direct child of its tab's login shell (`-/bin/zsh`), which was the child of the pane's
  `/usr/bin/login`, and it led the terminal's foreground group. The two Codex sessions the kit
  launched that evening had the same tree. The restored ones carried `ORCA_TAB_ID`, the other `ORCA_*`
  variables and `ORCA_AGENT_LAUNCH_TOKEN`, and neither `OBK_TAB_SHELL` nor `OBK_CLI`. The kit-launched
  ones carried both, with `OBK_TAB_SHELL` equal to their parent's pid, and no launch token. So the
  process tree tells the tab's own harness from one the session started, launch line or not: a child
  of the shell that `login` started for the pane. The marker tells only whether the kit's launch line
  started it (#318). **verified** (live: the restore by Orca 1.4.210, read at 03:00Z on 2026-09-26
  under the 1.4.212 app and the 1.4.210 daemon; macOS 26.6.2, Claude Code 2.1.282, Codex 0.156.1)
- **`ps -E` reads a same-user harness's environment.** `ps -E -ww -o command= -p <pid>` answers with
  one line: the command and its arguments, then each variable as a `NAME=value` word, all separated
  by spaces. It did so for `claude` and `codex` alike (same date and versions). A value with a space
  in it cannot be told from the next word, and an argument such as a start prompt can look like a
  variable, so a reader should look for one whole word it knows. That answers the reading half of
  #261's open question on macOS. #318 uses the marker only to report in `obk health` which sessions
  the kit's launch line did not start, never to decide what is typed into a tab. Whether the mail
  nudge may rest on it was #261's to settle, as below, and ADR 0065 records it. **verified** (live)
  **#261 settles it: the kit types into a harness under another name when it carries the launch
  mark.** When the program in front of a tab is not named as the agent Orca names, the kit reads
  its environment and parent with `ps`. It types only when that process carries this tab's
  `ORCA_TAB_ID` and an `OBK_TAB_SHELL` equal to its own parent's pid, so the tab's shell started it
  on the kit's launch line, and only where Orca names an agent at all. A program the shell starts
  later has no mark, since the line sets it for the harness alone and does not export it. A program
  the harness starts has the harness as its parent. A tab Orca restored by itself has no mark, and
  keeps the name rule (a harness under another name there stays "cannot tell"). A sender inside
  Codex's sandbox cannot run `ps` at all (#298, #408), gets only Orca's runtime, which gives no pid,
  and so stays "cannot tell"; its own hook then decides it with `ps` (#350). Seen outside Orca first (2026-09-28): a shell starting
  `OBK_TAB_SHELL=$$ … node …` gave a `node` whose `ps -E` carried `OBK_TAB_SHELL=<the shell's pid>`
  with that shell as its parent. Seen live (2026-09-28, Orca 1.4.215, Claude Code 2.1.283 run as
  the child of a `node` wrapper typed on the kit's launch-line shape, codex-cli 0.157.1 as the
  sender, `test/system/node-harness-nudge.test.js`): `node` led the tab with the mark, Orca named
  `claude` as the agent, an idle session was nudged and read its mail, and a busy one was typed into
  (Orca saw no turn start, as #402 found). After it quit, `less` in its place got nothing typed;
  Orca named no agent at that moment, so the no-agent guard is what refused there (the fake tests
  cover `less` while an agent is still named). Not seen: a real npm install, where `node` is the
  harness itself, and Codex through npm. **verified** (live, as said)
- `orca terminal send [--terminal <h>] [--text <t>] [--enter] [--interrupt] [--wait-submit <s>] [--retry-request <id>]` — `accepted:true` means input accepted, not that the agent read it; never resend on silence; use `--retry-request` for an idempotent retry.
  **A carriage return or a line feed inside `--text` does not submit early.** Sent with `--enter` into a running agent, a line with `\r` or `\n` in the middle arrives as **one** message with a line break where the character was, and is answered once: Claude Code's transcript shows one user turn holding both lines, and Codex's screen shows one prompt of two lines and one answer. So the mail nudge, which carries the sender's subject as typed, cannot be split into two prompts by a subject that has one in it. **verified** (live, 2026-09-23, Orca 1.4.207, Claude Code 2.1.280 with `--model haiku`, Codex 0.155.1; #176)
  **While Codex sits on its own update offer, Orca refuses a line with `--enter` as `agent_prompt_blocked`.** Seen three times in a row on 2026-09-23 (Codex 0.155.1 offering 0.156.0); answered `2` (Skip), the next line went through. **verified** (live)
  Not every time: the gate rests on the same text match as `blockedReason` (above; read in the
  1.4.212 bundle). On Codex 0.156.1's offer, whose footer matched nothing, a system test's line sent
  with `--enter` went through, and its return took `1. Update now` (#329). And on a Codex tab whose
  trust screen had been answered, the stale `agent-trust-workspace` refused every line sent with
  `--enter` (2026-09-26); the gated runs below may have been that, which was not checked. In the
  bundle, a re-issue with `--retry-request` runs the gate again rather than getting past it, and a
  send without `--enter` passes no gate. On Codex 0.157.1, text sent that way with a return inside it
  landed in the input line as a draft and was not submitted. **verified** (live, except what is said
  to be read in the bundle)
  **A line into a tab with an agent in it can be gated, and the recovery can be refused too.** Seen live on 2026-09-21, in system test runs:
  `ok:false`, `error.code: "agent_prompt_blocked"`, with `error.data.orchestrationRequestId` and the message
  "Re-issue the exact command with `--retry-request <id> --wait-submit <seconds>`; do not retry it without
  that ID." The kit does exactly that, once, with a short wait. What sets it off is not known: it did not
  happen again in a probe of the same shapes — a short line, three long ones, and three sent while the agent
  was working — so treat it as a thing that happens rather than a thing you can bring about. It has since
  hit three runs out of four, always on a line typed into a freshly started agent tab by something other
  than the kit, and never on the kit's own nudge. **And the re-issue is not a cure**: one of those runs got
  `operation_unknown — Terminal prompt <id> may have reached its exact terminal incarnation before restart.
  It will not be sent again`, with the line demonstrably not on the tab's screen. So a typed line into an
  agent tab is best effort, whatever Orca's message says; anything that matters must survive it not
  arriving. Fleet mail does: it is in the mailbox either way. **verified** (live)
- `orca terminal read [--terminal <h>] [--cursor <n>] [--limit <n>] [--screen]`, `rename`, `show`,
  `split`. Use `--screen` to see what the tab renders; the default read returns emitted output with the
  escapes stripped, so a TUI comes back as stacked fragments. `--screen` is how an agent looks at a tab
  to decide whether something is waiting to be answered. **verified** (live)
- `orca terminal close --terminal <h> [--tab]` closes one. **Never use `orca terminal close --worktree <sel> --all`: it removes tabs, layouts and resume records.**
  With `--tab` it answers `{ close: { handle, tabId, closeMode: "tab", ptyKilled } }`, and **what was running in the tab is gone with it**: a tab whose shell was sitting on a `sleep` left neither the shell nor the sleep behind, though `ptyKilled` read `false`. So a tab the kit closes leaves no process behind to be found later. **verified** (live, 2026-09-21, Orca 1.4.205)
  **`--tab` can answer `tab_not_found` for a tab Orca lists, and a close without `--tab` then closes it (#405).** Read in the 1.4.215 bundle: `terminal list` builds its rows from the window's pane graph and the PTY records, while `close --tab` looks the tab up in a per-worktree tab snapshot the renderer publishes separately (`mobileSessionTabsByWorktree`), and throws `tab_not_found` when the tab is not in it; the snapshot has rows for a tab only when it is in a group's tab order and has leaf ids. Seen by Bot Father after a machine restart (Orca 1.4.214): `close --tab` refused with `tab_not_found` while `terminal list` listed the terminal with its tab id and `orphaned: false`. What put the tab outside the snapshot is not known, and the state was not reproduced. Read in the bundle: `terminal close --terminal <h>` without `--tab`, for a tab of one pane, asks the renderer to close that tab by id and then stops its PTY; for a tab of several panes it closes only that pane. Seen live (2026-09-28, Orca 1.4.215, Claude Code, `test/system/close-without-tab.test.js`): on a kit-made one-pane tab, orphaned, whose harness had quit, the close without `--tab` answered `ptyKilled: true`, the listing dropped the tab within 87 ms, the pane's and the shell's processes were gone, and `obk up` resumed the book's conversation in a new tab. So `obk restart` closes that way when `--tab` answers `tab_not_found`. **verified** (live for the close without `--tab`; the refusal itself only as Bot Father saw it)
- `orca terminal list --worktree path:<p>` **fails with `selector_not_found`** for a path Orca has no project for; it does not answer an empty list. So anything that asks Orca what tabs a folder has looks in `project setups` first. **verified** (live)
- **A tab can be listed under another id while it is orphaned.** `terminal create` answers `terminal: { handle, tabId, paneKey: "<tabId>:<leafId>", ptyId, … }`, with `ptyId` of the form `<setupId>::<path>@@<8 hex>`. `terminal list` then gives that terminal its `tabId` with `orphaned: false`, until the pty is missing from the renderer's current pane graph. From then on it lists the same `handle` and `ptyId` with `tabId` and `leafId` both `"pty:<ptyId>"` and `orphaned: true`. This is Orca's `buildPtyTerminalSummary`: `orphaned = !Eea(pty, ptySurfaceTopology())`, `tabId = orphaned ? "pty:" + ptyId : pty.tabId`. A running harness advances the graph. Claude Code typed into a tab of a project the window has not loaded turned it orphaned within 2 s. A plain shell, with or without a title change, stayed `false` for 75 s. It clears again once the pane is in the graph (#185). While orphaned, the scoped listing still includes the terminal. **`terminal show --terminal <h>` answers with the real `tabId`**, still marked `orphaned: true`. `terminal close --terminal <h> --tab` works on it, answers with the real `tabId`, and leaves nothing running. So the tab id stays the key: the kit reads an orphaned entry's real id from `terminal show`. **verified** (live, 2026-09-23, Orca 1.4.207, Claude Code; #187, the `show` fact first found in review)
  Whether an orphaned tab's screen can be read varies. On 2026-09-25, before the machine restarted (1.4.209 then), two throwaway fleets' Bot Father tabs were orphaned and `terminal read --screen` showed only the launch line: the harness ran, but nothing it drew could be read, so its trust question could not be answered with sight. After the restart (Orca 1.4.210), a fresh throwaway fleet's tabs were also listed `orphaned: true` right after `obk init`, which sends the window its quiet `project.update` nudge (#224). Yet `terminal read --screen` rendered Claude Code's trust screen and then its prompt, `terminal send` reached it, and no `terminal switch` was needed. Not established: whether the Orca version, the restart, or the window's state made the difference. So the nudge alone does not clear `orphaned`, but a tab can be orphaned and still readable. **verified** (live, 2026-09-25, #235's live check)
- **A close is answered before the listing agrees.** `terminal close` answers `ok` while `terminal list`
  still reports the tab, for a second or two on a busy machine — seen live when the slice 04 system
  tests were written, which is why they poll for the tab to go rather than list once. So anything that
  closes a tab and then lists must wait for the listing to catch up: a caller that believes the answer
  finds the tab it has just closed and takes it for one that is still live. **verified** (live)
  **On Orca 1.4.255 a closed tab can stay listed for minutes, `connected: false` (#733).** Three
  sources, kept apart:
  1. Reported by Bot Father (2026-11-10, Orca 1.4.255, obk 0.36.0): `obk temp retire` refused three
     times out of eleven retires that night, because the closed tab was still listed after the kit's
     5 s wait. The harness process was gone (`ps`). `terminal list` listed the tab with
     `connected: false`, `orphaned: false`, and its title changed to the work folder path. A few
     minutes later the tab was off the listing, and `obk retire` finished. **seen by Bot Father**,
     not reproduced.
  2. Read in the 1.4.255 bundle (`out/main/index.js`, the `terminal list` class and
     `buildTerminalSummary`): the listing has one row for each pane in the window's pane graph,
     with `connected` true only when the pane says it is connected and its pty is in Orca's live
     inventory. It also has one row for each connected pty that no pane holds, `orphaned: true`.
     A pty that is not connected and is held by no pane is not listed. So a row with
     `connected: false, orphaned: false` is a pane that the window still holds. The row alone does
     not prove that its process ended: the pane's own flag can be false while its pty is live
     (`connected: !c && e.connected`). In source 1 the process had ended, by `ps`. What keeps the
     pane in the graph for minutes is not known. **read in code**
  3. Measured by a probe (2026-11-10, 02:31 EST, Orca 1.4.255, four plain shell tabs in a throwaway
     project, nobody using the window): after `close --tab` (answered `ptyKilled: false`), each tab
     was listed `connected: true`, first as itself and then `orphaned: true` under `pty:<ptyId>`.
     The listing dropped it at about 2.0 s. Its pane process and shell lived about 0.3 s more, and
     `diagnostics memory` listed its pty until they ended. No row ever showed `connected: false`:
     the state of source 1 did not show in the probe. **verified** (live, the timeline)
  So, for a retire only, the kit takes a tab still listed after its wait as gone when the listing
  says `connected: false` and `diagnostics memory` lists no session for its pty. Anything else,
  `diagnostics memory` refused or unreadable included, still refuses. A restart and a pause keep
  waiting for the tab to leave the listing, because `up` must not find it there.
- Worktree selectors: `id:<repo-id>::<path>`, `name:<displayName>`, `path:<path>`, `active`.

### What a fresh kit-made tab asks, and the usual answer (verified live unless said otherwise)

A tab the kit opens may be waiting on a question before the harness is running. The kit types nothing
into a tab that is not idle and reports the tab instead; the agent driving the setup answers. These are
what to do when the user has said nothing. When he asks for something else, do that — whatever it is.
Nothing in the kit's code, tests or skills stands in his way.

- The shell's own question. On this machine zsh asks `[oh-my-zsh] Would you like to update? [Y/n]`, and
  it swallows anything typed while it is up. The usual answer is `n`; the user updates his shell
  himself. It cannot be turned off per tab, since a tab cannot be given an environment of its own.
  It reads one key: `n` alone, with no return, answered it and left the shell prompt, and the update
  check's `LAST_EPOCH` moved to today. **verified** (live, 2026-09-27, oh-my-zsh bf77e35, brought up
  with `ZSH_CACHE_DIR` set to a throwaway folder holding `LAST_EPOCH=0`, so the user's own cache was
  not touched)
- A folder-trust question. Claude Code draws a list whose selection starts on **`No, exit`**, so it
  takes an arrow down and then return, not a bare return. Codex draws `1. Yes, continue` / `2. No, quit`
  (`Trust this folder?` with `1. Trust and continue` / `2. Quit` on 0.156.1, seen 2026-09-24) with the selection already on yes, and says plainly that trusting applies to the **repository root**,
  not the bot folder — for a bot that means the whole bots repo. Click yes either way. The harness then
  writes its own config, which is fine.
  On Codex 0.157.1 the screen ends `enter continue · esc quit`, and return alone took
  `1. Trust and continue`: the hooks review came next and `~/.codex/config.toml` gained the root.
  **verified** (live, 2026-09-27, #335)
- **Claude Code names the repository on its folder trust (#877).** Seen live on 2026-12-04, Claude
  Code 2.1.336, in the run of `test/system/skill-reference-files.test.js` for PR #838: the kit's folder
  trust of a bot folder in a throwaway bots folder had three more rows between `Security guide` and the
  choices: `This folder is part of the repository at:`, `│ <the bots folder>`, and `Saying yes trusts
  that whole repository, including anything added there later, and its settings can run commands.`
  The choices were `❯ No, exit` and `Yes, I trust this folder and its repository`. **verified** (live,
  the screen). The rest of this note is **read** in the binaries on this machine on 2026-12-04, not
  seen live:
  1. The row's text is in 2.1.332 to 2.1.336, the versions installed. It did not show in the live runs
     on 2.1.330.
  2. The rows show when the folder is inside a git repository and is not the repository's root, and a
     feature gate is on. A bot folder is always below the bots folder, which `obk init` makes a git
     repository. So the first Claude Code tab of a bot can show them.
  3. A yes writes `hasTrustDialogAccepted` on `projects["<repository root>"]` in `.claude.json`. Claude
     Code keyed `projects` by the git root, or else by the folder, on 2.1.284 too (section 2, #240). So
     the rows tell what a yes already did; they do not make the trust wider.
  4. The trust check passes when the repository root's record has the trust, and it also looks up the
     folder's parents. So after one yes, a folder inside the same repository does not show the folder
     trust at all.
  5. The rows do not depend on the `.claude.json` that the session reads: a fresh one does not take
     them away.
  The usual answer is yes when the repository on the row is the session's own bots folder, the same as
  Codex's trust of the repository root above. Any other repository goes to the user, with no keys
  (the architect's decision on #877, 2026-12-04).
- A harness update offer. Codex shows `✨ Update available! … 1. Update now / 2. Skip / 3. Skip until
  next version`. Accept it. The selection starts on `1. Update now` and the screen ends
  `enter continue · esc skip`, so return accepts it. A digit then return is no way to pick an option
  here: `2` then return, meant as Skip, took **Update now** on 0.156.1 (2026-09-26, #329). **verified**
  (live, 0.156.1). 0.157.1 has had no newer release to offer, so it has not shown there.
- Codex's hooks review, because the kit's own hook is new to it: `Hooks need review … 1. Review hooks /
  2. Trust all and continue / 3. Continue without trusting`. Trust them, or the kit's hook never runs
  (section 3). The selection starts on `1`, so it takes an arrow down and then return; the screen ends
  `enter confirm · esc skip`. On some runs it started on `2` already, and then return alone is the
  answer, so read where it starts. **verified** (live, 2026-09-27, 0.157.1: the kit's hook ran and the
  book got the session's id, #335)
- Codex's `/new` may ask `Where should the new conversation run?` with `1. Current checkout` /
  `2. New worktree`, ending `enter select · esc back`. The selection starts on `1`, and return took
  it: a new conversation in the same folder, and no worktree added. **verified** (live, 2026-09-27,
  0.157.1, #335; also seen on 0.156.1)
- Claude Code may offer to learn the machine: `Teach auto mode about your environment?` with
  `1. Yes / 2. Not now / 3. Don't show again`. Answer **Not now**: it would write settings of the
  user's, and that is not the kit's to start. **verified** (live, 2.1.278)
  Read in the 2.1.283 binary: Esc on it is Not now (both the list's and the dialog's cancel choose
  "later"). It shows in auto mode when the user has no auto-mode environment set, at least 5 startups
  and at least 5 auto-mode denials, and not within 7 days of a Not now; Don't show again ends it for
  good. On this machine the last Not now was 2026-09-21T09:26Z, so no run before 2026-09-28T09:27Z
  can show it. Proving Esc live waits for that (#370).
  **On 2.1.283 it is a form, not a numbered list, and Enter on it is Continue (#416).** Seen live
  (2026-09-28, about 09:42Z, Claude Code 2.1.283 in auto mode, a throwaway tab of #261's live test):
  it came right after the session's first turn finished, not at startup, and read `Teach auto mode
  about your environment?`, a line on reading this project, recent sessions and optionally the shell
  history and other repos, then `How you use Claude here  Mixed`, `❯ Also scan shell history  true`,
  `Also scan your other repos  false`, `Continue`, and `←/→ to change usage · Enter to continue · Esc
  to cancel`. No numbers, so a check for numbered choices does not see it. The test's `/exit` with
  a return most likely pressed Continue: by 09:47Z `~/.claude.json` had lost `autoModeEnvSetup`, which
  in 2.1.283's code only the accept path clears (read by the architect); no scan was found in the
  transcripts or settings. So nothing may send this form a return, and the kit's screen check refuses
  it by its own words (#416). Esc cancelling it stays read in code, not seen live (#370). **verified**
  (live, the form and its words; the Continue, worked out from the code)
  Seen again (2026-09-28, about 17:00Z, 2.1.283 in auto mode, #239's live run 1), also right after
  the first turn. `~/.claude.json` had no `autoModeEnvSetup` at all when read at 17:07Z, just after the
  run, and nothing is known to have set it since 09:47Z; so the conditions read in the code above look
  like not the whole story (worked out, not proven). Nothing answered it; the
  test's teardown closed the tab, and `~/.claude/settings.json` was unchanged. Esc still not seen.
  **On 2.1.289 it is a numbered list again, drawn above the input box (#489).** Seen live
  (2026-10-05, about 03:15 local, Claude Code 2.1.289 in auto mode, `temp-answer`'s live run 1), right
  after a temporary session's first turn: `Teach auto mode about your environment?`, `Auto mode works
  better when it knows your environment. Takes about a minute.`, `❯ 1. Yes`, `2. Not now`, `3. Don't
  show again`, and `Enter to confirm · Esc to cancel`. Below that foot sits the input box, with its
  own `❯`, so the list is not the lowest pointer row on the screen. The selection starts on `1. Yes`.
  Nothing answered it (the architect's ruling on #489: no key to a real Teach screen in a test, since
  a Not now is recorded for the whole machine); the teardown closed the tab. **verified** (live, the
  list, its words and where it sits; what `2. Not now` and Esc do on 2.1.289, not seen)
  **On 2.1.302 it is the form again (#604).** Seen live (2026-10-17, about 06:21Z, Claude Code
  2.1.302, Orca 1.4.225, kit-dev developer-595's tab), right after a turn: the 2.1.283
  form's rows, but with `❯ Also scan shell history  false` and the foot `←/→ to change · Enter to
  continue · Esc to cancel`. The kit refused it on its shape, a check it makes only after the frame
  passes, so the screen had the frame the kit asks for; the frame's own rows were not recorded. The
  session stayed stopped until about 08:40Z; what answered it then is not recorded here. The kit now
  answers this shape with Esc, as the 2.1.283 form. **verified** (live, the form and its words; Esc
  on 2.1.302, not seen)
  Seen again on 2.1.302 (2026-10-18, about 07:25Z, Orca 1.4.225, kit-dev developer-641's tab, #646),
  after a turn: the same form, but with `❯ Also scan shell history  true`. Who or what set it to
  `true` is not known. The kit refused it, because its shapes held each value exactly. The architect
  sent one Esc by hand at about 08:33Z; the form was gone, and the session went on. The kit now
  matches the form's title, description, row names and foot exactly, and takes any value after each
  of the three settings. **verified** (live, the form with `true`, and Esc removing it; whether that
  Esc recorded a Not now, not seen)
  **On 2.1.310 it is the 2.1.302 form, its description on one row (#701).** Seen live (reported 2026-10-25,
  Claude Code 2.1.310, Orca 1.4.238, two sessions of two bots on the same evening): the 2.1.302 form's
  rows and foot, but its description, `Claude Code reads this project, … to make better decisions.`,
  on one row where 2.1.302 broke it after `and other`. The kit refused it on that row. The fleet's
  manager sent one Esc by hand; the form was gone, and the session went on. Read in the 2.1.310
  binary: the description is one string, drawn as plain text, so Claude Code wraps it at word breaks
  to the tab's width; a tab of about 200 columns or more holds it on one row. The kit now matches the
  description by its words, on as many rows as it is wrapped onto, and the rest of the form exactly,
  as before. **verified** (live, the form and Esc removing it, by the issue's report; the wrap, read in
  code)
  **A project setting turns the form off (#708).** Read in the 2.1.310 binary: the form's gate first
  asks whether the `auto-mode-setup` feature is on, and that is false when the merged settings hold
  `skillOverrides["auto-mode-setup"] === "off"`; the code names `auto-mode-setup` as a built-in
  command that `skillOverrides` may turn off. The merge takes the user, project and local files in
  that order, so the bot's `.claude/settings.local.json` wins over its `.claude/settings.json`.
  `skillOverrides` is not among the keys Claude Code strips from a repo's settings. Its other
  conditions, read the same way: at least 5 startups, `autoModeEnvSetup.denials` at least 5 (it
  counts up to 5), no `autoModeEnvSetup.dismissed`, no `dismissedAt` within 7 days, and no
  `autoMode.environment` in user, flag or managed settings (Claude Code ignores `autoMode` in a
  project or local file). Seen (2026-10-25, 2.1.310): in a scratch folder whose only setting was
  that override in `.claude/settings.json`, `claude -p "/auto-mode-setup"` answered `Skill
  "auto-mode-setup" is disabled via skillOverrides. Remove the override from your settings to run
  it.`; `~/.claude.json` was unchanged. So the kit writes the override into each Claude Code bot's
  `.claude/settings.json` beside its hook. **verified** (live, that a project file's override
  reaches the merged settings; that the form then does not show, and that local wins, read in code)
- Anything else: type nothing and raise it with the user, naming the bot, the tab and what is on screen.

The kit's own code does not change user-level settings on its own initiative.

Codex started in a brand-new folder on this machine showed no trust question at all (the owner's global
config puts it in "YOLO mode"), only the update offer.

### What a session leaves running when its tab closes (#537)

Seen twice on 2026-10-09 and 2026-10-10 (#537): after `obk temp retire` closed a temporary session's tab,
the test runs it had started in its work dir ran on with launchd (pid 1) as their parent, one for 17 h 45 m
at 80% CPU, and one full suite of 11 processes in one process group, some of them working in the run's
throwaway `obk-*` folders. Closing the tab ends the harness, not what its commands started. **seen** (live,
by the owner and the architect)

macOS has no working folder in `ps`. `lsof -a -d cwd -u <uid> -Fpn` lists each of the user's processes
with its working folder (`p<pid>`, `fcwd`, `n<path>`), as a real path, and exits 0; `ps -A -ww -o
pid=,ppid=,pgid=,uid=,stat=,lstart=,command=` gives the tree, the groups, and when each process started,
as five words (`Fri Oct  9 14:26:20 2026`, a space before a one-digit day). A pid can be taken again and
a process can change its own command line, so the kit knows a process again by its pid and start time. `/bin/kill -s TERM -- -<pgid>`
signals a group and `/bin/kill -s TERM -- <pid>` one process; a pid that is not there gives `kill: <pid>:
No such process` and exit 1. **verified** (live, 2026-10-10, macOS 27.0.1, by developer-537)

### Session resume inside Orca (verified)

Orca stores a resume record per pane key (`sleepingAgentSessionsByPaneKey`) and relaunches with `claude --resume <id>` / `codex resume <id>`. Closing a tab drops the record. Orca's Session History can find old transcripts but does not know which bot and session they belonged to. This is why the kit keeps its own book (ADR 0012).

**Orca reads a Codex resume's conversation only from the word straight after `resume` (#885).** Read in the Orca 1.4.291 source:
the terminal send takes the word after `resume` as the target, and a word that starts with `-` gives no target
(`structured-agent-cli-conversations.ts`, `invocationAfter`). Orca takes a resume with no target as a resume of any
Codex chat it holds, and refuses it with `agent_session_ownership_unknown` while those chats are not live. A Claude
line is not hit: Orca finds `--resume <id>` anywhere in it. So the kit types `codex resume <id>` first and its flags
after the id. codex-cli 0.174.0 parses `codex resume [OPTIONS] [SESSION_ID] [PROMPT]` with options after the id:
a line with the kit's flags after the id binds the id to `SESSION_ID` and the text after `--` to `PROMPT`.
**verified** (from codex's parser, with an unknown flag and a third positional added, 2026-12-07). From 03:07Z on
2026-12-07, Orca refused five kit resumes of paw's two Codex sessions in this way. **seen** (live, issue #885).

### When Orca restores its tabs by itself (cold restore)

- **Seen on 1.4.210, after the owner's machine restart on 2026-09-25, when Orca also moved from 1.4.209
  to 1.4.210** (the architect, about 16:20Z, #318). Orca resumed every kit-dev tab's harness by itself,
  3 s after it started, as a bare `claude --resume <id>` or `codex resume <id>`. None of the kit's launch
  line came with it. The harnesses carried `ORCA_AGENT_LAUNCH_TOKEN` and no `OBK_*` variable (the tree
  and the variables are in section 1). With no kit flags, Codex fell back to the user's
  `~/.codex/config.toml`. kit-dev's `reviewer` and `review-286` ran on `approval_policy never` with
  `sandbox danger-full-access`, where `bot.yaml` asks for `auto`, and `obk health` flagged both. The
  Claude Code sessions matched their settings only because the user's own defaults happen to match.
  Bot Father's `daily` and `grooming` and amc-tutor's `prep` were not brought back. A `/clear` in a
  restored Claude tab was not written to the book, and the session was not told its duty again (#318).
  **verified** (live)
- **How it works, read in the 1.4.212 bundle.** Orca's own trace (`logs/main.trace.ndjson`,
  `updater.install`) records 1.4.210 installed at 16:08Z on 2026-09-25 and 1.4.212 at 00:13Z on
  2026-09-26. The restore above ran on 1.4.210, whose bundle was not read.
  - The id is the agent's `providerSession` for the pane while its state is not `done`, and otherwise
    the pane's sleeping record (`sleepingAgentSessionsByPaneKey`).
  - The command is the agent's configured command with `--resume <id>` (Claude Code) or `resume <id>`
    (Codex) added, plus Orca's default launch arguments: `settings.agentDefaultArgs`, or the arguments
    the pane's own Orca launch saved. A bypass there reaches every restored session (section 1, and
    `obk health`'s finding on Orca's settings).
  - It is the pane's startup command. The daemon starts the login shell with Orca's wrapper, and the
    wrapper `eval`s the command at the first prompt. So the harness is the shell's child, as seen.
  - It mints `ORCA_AGENT_LAUNCH_TOKEN` for the pane.
  - It runs when the daemon has no live session for the pane and the pane's terminal history is on
    disk. A pane the daemon still holds is attached again and nothing is run.
  - Sleeping records are written when Orca quits and every 60 s, and only for an agent that is not
    `done`, has a provider session id and is on Orca's resumable list. That would explain the tabs
    that were not brought back; it was not checked for them.
  - No setting turns the restore off.
- **An Orca update that leaves the daemon running leaves the tabs and their harnesses running.** The
  update to 1.4.212 restarted the app at 00:13:54Z on 2026-09-26. At 03:40Z the terminal daemon was
  still the 1.4.210 one (`daemon/daemon-v36.pid`, `appVersion` 1.4.210, running since 16:20Z), and so
  were the harnesses the morning's restore had started, so nothing was restored again. The bundle says
  an update keeps an old daemon that owns live sessions. A pane's `ORCA_APP_VERSION` is the daemon's:
  a tab opened after the update still read 1.4.210. So the version a fact was seen on is the app's
  (the trace above, or `orca --version` once the app has restarted), and for anything about a pane,
  also the daemon's. **verified** (live, with `ps` and Orca's own files)
- **What the kit does with such a tab, proven live with a stand-in** (#318,
  `test/system/restored-tab.test.js`, passed on 2026-09-26: Orca app 1.4.212 with the 1.4.210 daemon,
  Claude Code 2.1.283, Codex 0.156.1). A cold restore can't be staged without restarting the owner's
  Orca. So the kit's harness is quit, and the same bare resume is typed into the tab's shell. The
  harness in front then had the tab's `ORCA_TAB_ID` and no `OBK_TAB_SHELL`. `obk health` named each
  such session, with its restart. A `/clear` (Claude Code) and a `/new` (Codex) there were written to
  the book, the old id went into history, and the session was told its duty again. A stranger's
  `claude` in another tab of the same project was not written down. **verified** (live)
- **Not what the 2026-09-25 restore showed, and not explained:** in that stand-in, the bare `codex
  resume <id>` of a conversation the kit had started with `--approve-for-me`, and the `/new` after it,
  recorded `approval_policy on-request` and `sandbox_policy workspace-write`. That is the kit's `auto`,
  not the user's `never` and `danger-full-access`. Orca's own restore runs the command through its
  shell wrapper, with its default arguments, which this stand-in did not. **verified** (live, from the
  rollouts)
- Not known: whether 1.4.209 restored the same way. No older bundle is on disk.
- **An old tab that Orca keeps in its saved layout can run a booked conversation a second time (#862).**
  Seen on 2026-11-24 (Orca 1.4.272, Claude Code 2.1.331, the issue): after an Orca update on
  2026-11-23, `obk up` opened new tabs for three sessions whose tabs were gone. About 25 hours later
  Orca brought the three old tabs back in the same millisecond, each with `claude --plugin-dir … --effort
  xhigh --resume <the same conversation>` and none of the kit's line. Each conversation then ran in two
  harnesses that wrote into one transcript, and the owner talked to both. It happened again at 20:10
  that day in a second bot, where one record named a temporary session retired the day before.
  **verified** (live, by the reporter)
  - Where Orca keeps it, seen in a copy of `profile-state.db` on this machine (2026-11-25): the
    `workspaceSession` state holds `tabsByWorktree` (the saved tab layout) and
    `sleepingAgentSessionsByPaneKey`, one record per agent pane: `paneKey` (`<tabId>:<leafId>`),
    `tabId`, `worktreeId` (`<repoId>::<folder>`), `agent`, `providerSession` (with `id`, the
    conversation), `state` and the times. A live agent's pane has a record too. Since 1.4.27x the state
    is in `profile_state_document_parts`, one row per key path; the parts count when their meta's
    `legacy_revision` is the `revision` of the `workspaceSession` row in `profile_state_documents`, whose
    own payload is then an older copy (Orca source v1.4.272,
    `src/main/persistence/profile-state/document-parts/profile-state-document-parts-storage.ts`).
    **verified** (the file and the source)
  - What wakes them, read in Orca's source at v1.4.272: an open of a workspace from Orca's phone app
    (`activateManagedWorktree` with `clientKind: 'mobile'` calls `queueSleepingAgentWake`,
    `src/main/runtime/workspaces/startup/workspace-activation.ts`), and Orca's own restore at its
    start. Main resumes a record in its own pane when the pane's tab is still in the saved layout; the
    renderer's sweep (`resumeSleepingAgentSessionsForWorktree`,
    `src/renderer/src/lib/agent-session/resume/resume-sleeping-agent-session.ts`) opens a fresh tab only
    for a record with no tab, and first retires one whose conversation already runs in a live pane.
    Bot Father read on 2026-11-25 that every resume road works on the worktree id of one open
    workspace, so a record under a worktree id that Orca no longer has cannot wake. `orca worktree
    activate` comes from the CLI as a `runtime` client and does not wake records. **read in code, not
    proven live**
  - What the kit can and cannot do. `orca terminal close` needs a terminal handle, and a tab that only
    sleeps has none; `--worktree … --all` is never the kit's (the safety rule). No supported command
    removes a record (`retireStrandedSleepRecord` is renderer IPC only), and the kit never writes
    Orca's files. So the kit does not prevent the wake. From #862 to #884 the kit's SessionStart hook
    told such a tab that it ran a copy and must do no work. #884 took that notice out (the owner:
    "加了个错误的workaround").
  - **A session that Orca opens again in its own tab, after the kit's tab is gone (#884).** Seen on
    2026-12-07 (Orca 1.4.291, the issue and the architect's comment on it): after Orca's terminal
    host stopped, Orca resumed each Claude conversation in a tab of its own when the workspace was
    opened (`claude --plugin-dir …/orca-agent-view --effort medium --resume <id>`), and the kit's
    booked tab no longer existed. Orca did not resume a conversation that a live pane still held.
    **verified** (live, the Orca daemon log, by the architect). The kit's hook runs in such a tab, as
    it is in the bot folder's project settings. When its tab is one that no session of the bot names
    and the conversation it reports is the one the book holds for a session, the book now names this
    tab for that session, so that the session's mail and records work there with no restart; then the
    hook answers as in any tab of the book. Not when the process table shows another process with
    the conversation id as a word on its line (`--resume <id>`, `resume <id>`): then the book stays,
    and the hook says in one line where the kit keeps the session. Where the table cannot be read, the
    book follows. A retired session's conversation gets nothing. The hook makes no Orca call for any
    of this. **verified** (the kit's tests, fake Orca)
  - **The stand-in, run live** (a system test since removed by #884, 2026-11-25, Orca 1.4.272,
    Claude Code 2.1.332). A second tab of the bot's own project, with a bare `claude --resume <C>` typed
    into its shell, stands in for Orca's wake. The resume came up while the session's own tab still
    held C. It kept the id C: its `SessionStart:resume` lines are in C's own transcript. The kit's
    notice reached it, naming the session, C and both tabs. The book did not change, and the
    session's own tab still ran the same process. Claude Code wrote the hook's added context into the
    transcript (a `hook_additional_context` attachment after the `hook_success` line) only once the
    copy had taken its first turn: there was no such line 45 s after the start, and there was one
    after one turn. **verified** (live, developer-862); why the line waits for the turn is not known.

### Orca's own agent hooks (verified)

Orca writes hooks into the user-level harness settings (`~/.claude/settings.json`, Codex hooks). They post to a local port using env vars set in each pane: `ORCA_PANE_KEY`, `ORCA_TAB_ID`, `ORCA_WORKTREE_ID`, `ORCA_TERMINAL_HANDLE`, `ORCA_AGENT_HOOK_PORT`, `ORCA_AGENT_HOOK_TOKEN`. Those variables are inherited all the way down — a harness started in a tab has them, and so does a hook the harness runs — so `ORCA_TAB_ID` is how anything running in a tab knows which tab it is in. **verified** (live). Orca's own per-pane record (`providerSessionId` in `…/orca/agent-hooks/last-status.json`) was empty for kit-made tabs, so it is not a cross-check to lean on. `…/orca/agent-hooks/last-status.json` holds per pane: state, last hook event, provider session id, transcript path. Internal; a cross-check only. The kit's hooks live in the bot folder and must not touch these (ADR 0022).

### Mailbox

`orca orchestration send --subject <s> [--to <run:id|dispatch:id|legacy_handle>] [--from <handle|run:id>] [--body <b>] [--type status|handoff|question|…] [--priority normal|high|urgent] [--thread-id <id>] [--payload <json>]`.
`orca orchestration check [--terminal <h>] [--run <id>] [--wait --types … --timeout-ms <n>] [--peek|--all] [--ack <delivery_id>]` — FIFO, replayed until acked. Also `reply --id <id>`, `inbox`, `run-create --objective <t>`, `run-use --id <run>`, `run-current`. **verified** (from help)

Proved live on 2026-09-21 (Orca 1.4.205), in throwaway workspaces since removed:

- **A tab's terminal handle is not an address to keep.** A send to a live handle works, from a sender in no Run, and `check --terminal <h>` reads it — but Orca warns `legacy_terminal_recipient`: "a live terminal-only mailbox. Delivery is not durable after that terminal closes." A send to a handle with no live pane is refused outright: "has no live pane or durable Run/Dispatch mailbox." Handles are issued per tab, so mail sent to the handle a session had yesterday has nobody to reach.
- **A Run is the mailbox that outlives a tab.** `run-create` answers a `run_<id>`; `send --to run:<id>` goes through with no warning, and `--from run:<id>` is taken, so a reply has an address to go back to. The kit cannot remove a Run: there is no `run-delete`, and `orchestration reset --messages` would empty the whole machine's mailbox, which the kit never runs. Up to Orca 1.4.261 nothing removes a Run. From 1.4.262 Orca deletes one itself, a day after its last write, when its tab is not open: see "Orca deletes a settled Run" below (#820).
- **A Run is bound to one coordinator terminal, and Orca's notice goes there and nowhere else.** When mail arrives, Orca writes `You have 1 orchestration message. Run orca orchestration check --run <id>` into the Run's coordinator tab, not into the tab of whoever the mail is for. The binding rules, proved live on 2026-09-24 (Orca 1.4.209) in throwaway projects:
  - `run-create --objective <t> [--from <handle>]` binds `--from` when it is given, and otherwise the caller's own terminal (`ORCA_TERMINAL_HANDLE`). With neither, Orca picks the one active terminal it can find and refuses when there is more than one: `no_active_sender_terminal`. A read-only probe run outside any Orca tab resolved to a terminal that was not the prober's, so the kit never leaves the choice to Orca.
  - `run-use --id <run> [--from <handle>]` rebinds by the same rule.
  - **One terminal holds one Run.** Binding a terminal to a Run empties the coordinator of the Run it held before (`coordinator_handle: null`). So a Run made without `--from` in a session's tab takes that session's own notices away.
  - `--from` may name a tab other than the caller's. That was accepted from a kit-made Claude tab and from a shell with no `ORCA_*` variables at all, and the caller's own binding was left as it was. Orca's `consumer_fenced` guard only compares `--from` with an attested agent launch, and needs `ORCA_AGENT_LAUNCH_TOKEN` to attest one (read in the 1.4.209 bundle). No tab the kit makes had that variable then. On 1.4.210 that no longer holds: see the 1.4.210 entry below.
  - A `--from` naming a handle with no live pane is refused: `stable_pane_required`.
  - Up to Orca 1.4.271, closing a tab does not clear its binding: the Run keeps the dead handle as `coordinator_handle`. From 1.4.272 it does (#858): see "From Orca 1.4.272 a closed tab loses its Run" below. Either way, when the kit opens a new tab for a session that already has a Run (a restart, or a closed tab brought back by `obk up`), that Run has to be bound to the new tab (on 1.4.209 the kit did it with `run-use --from`; on 1.4.210 it is done from inside the new tab, below). Seen live: the same Run, generation 1 on the closed tab, generation 2 on the new one.
  - `run-show --id <run>` answers `{ run: { id, objective, coordinator_handle, consumer_generation, legacy, created_at, updated_at } }`.
  - **A Run another Orca made is not found, and only `run-show` says so plainly** (#508). Runs live in Orca's own database on the machine, not in the bots folder, so a fleet moved to a new machine has a book that names Runs the new Orca has never had. `run-show --id <run>` for an id not in the database is refused `run_not_found`, "Run <run> was not found."; a legacy Run is answered, with `legacy` set. `run-use --id <run>` is refused `run_not_found`, "Run <run> was not found or is inspect-only.", for a missing Run and for a legacy one alike, so its refusal alone cannot tell the two apart. So the kit replaces a session's Run only when `run-show` says it is not found. **read in code** (the 1.4.223 bundle, `out/main/index.js`, `orchestration.runShow` and `bindRun`, 2026-10-10); the missing case seen by the owner after a move to a new machine (#508).
  - **Orca deletes a settled Run, with every letter in it, from 1.4.262** (#820; stablyai/orca PR 43322, merged 2026-11-17). Read in Orca's source at tag v1.4.263 (commit 131f209f), as text and not run:
    - A Run is a candidate when it is not legacy, it is homed in this database, its `created_at` and `updated_at` are more than 24 hours old, no letter of the Run was made in 24 hours, and no delivery of the Run was made or acknowledged in 24 hours (`settled-run-retention.ts`, `RETENTION_AGE = '-24 hours'`; the task, dispatch, question and gate tables count too, and the kit uses none of them).
    - What writes to a Run: a letter sent to `run:<id>` is filed under that Run (`resolveMessageRun`), so a letter **to** a session keeps its Run; a letter **from** a session does not touch the sender's Run. A read that hands mail over makes a delivery, and `--ack` acknowledges it. `run-use` changes `updated_at` only when the binding changes. `run-show` and `inbox` write nothing.
    - It is deleted only while none of its parties is live (`settled-run-retirement.ts`): the `run:<id>` handle, its coordinator handles, the readers of its unread mail, the coordinator's pane, and the panes the coordinator sent from. A handle is live when a `check --wait` waits on it, when it reaches a terminal open now, or when its mailbox custody is not `elsewhere` (`isLiveOrchestrationHandle`). `resolveStructuredWorkerIdentity` gives null for a handle without the `structworker_` prefix, so for a kit tab (`term_…`) the custody is `elsewhere`. So a kit session whose tab is closed (paused, or closed in a crash) has no live party, and its Run goes with every letter in it. Orca's own test "keeps a settled Run while its coordinator, a reader of its unread mail or its worker terminal is live" deletes a Run that holds an unread letter once nobody is live.
    - When: a timer every minute; the prune runs when the last one is an hour old or more, and that time is kept in the database (`orchestration-db-maintenance.ts`). So a Run goes at the first hourly pass 24 hours after the latest of its last letter, its last read or acknowledgement, and its last rebind.
    - After that, `run-show`, `run-use`, `check` and `send` on the id are refused `run_not_found`, as for a Run this Orca never had. So the kit cannot tell the two causes apart, and its words name both.
    - Not settled by the source: what Orca sees at its start. Every liveness test reads memory only (waiters, terminal handles, PTY records), and the first prune can run a minute after the orchestration database opens. If the restored tabs' PTY records are not back by then, a session whose tab is open again can lose its Run, if nothing wrote to it for 24 hours. When its own tab's `obk message check` then finds its Run missing, it makes a new one there, as the launch line does. **read in code, not proven live**: this machine ran Orca 1.4.255 when it was read (2026-11-19).
    - So a letter to a session with no open tab waits for at least 24 hours after the last letter, on Orca 1.4.262 and later, and not always until the session starts. The kit does not promise more (#841, ADR 0063). When the receiver has no open tab, `obk message to` and `obk message send` say that Orca can delete its mailbox, with the letters in it, 24 hours after the last letter or read, unless the session starts first, and name the command that starts it. `obk health` names each session with no open tab whose mailbox holds unread letters, from the `read` and `created_at` of the newest 100 letters that `inbox --full` gives, and of the whole mailbox when those 100 hold no unread letter (`inbox` has no cursor and no unread filter, and no cap on `--limit`; review of PR #842): at least how many wait, and the earliest time of the deletion, the newest letter's `created_at` plus 24 hours. A read or a rebind after that letter only puts the time later. The kit gives these words on every Orca version, and keeps no copy of a letter, writes nothing to a mailbox and opens no tab to keep it.

  The kit used to make each session's Run from wherever `obk up` ran. So the Run was bound to that tab, usually Bot Father's, and the tab got lines about other sessions' mail (seen 2026-09-21 and in issue #228). Every new Run also emptied the Run that tab held before. The kit then made a session's Run with `--from` the session's own tab, so it was bound there from the moment it existed. Seen live after that change (1.4.209): a session brought up from another session's tab got a Run bound to its own tab, and the tab that ran `obk up` kept its own Run and coordinated no other. Orca 1.4.210 refuses that `--from` from inside another tab, so the kit now makes and binds the Run from inside the session's own tab (#317, below).

  Orca writes the notice only into a pane the window has loaded, and only once the agent there has reported idle (read in the bundle: delivery walks the window's loaded panes). A tab the kit opened and nobody has looked at is listed as orphaned and gets no notice, even when it is the coordinator. Seen live on 2026-09-24: four kit-made Claude tabs, each coordinating its own Run and each with unread mail, some after checking in their own tab, showed no line. So Orca's notice is not a delivery mechanism the kit can lean on; the kit's own nudge is. **verified** (live, 1.4.209)

  **A window restart orphans a live fleet's tabs, and their mail waits without a word (#579).** Seen by the owner (2026-10-16, Orca 1.4.224 to 1.4.225, obk 0.27.0): Orca updated itself and its window restarted, while the daemon and every session kept running. The new window had not loaded most panes, so 11 of the fleet's 19 session tabs were listed `orphaned: true`. Mail sent to them after the restart had `delivered_at: null` for about 45 hours, while letters sent before the restart had `delivered_at` within 1 s. One of three tabs that `obk restart` opened was orphaned again at once. `orca terminal switch --terminal <h>` loaded the pane: the tab was no longer orphaned, and Orca delivered the waiting letters about 10 s later. The switch types nothing into the tab, but it moves the user's view to that tab, so what the user types can land there. So `obk message send` reads the receiver's tab in the listing just before it posts a letter on the Orca road, and when the tab is orphaned it says that the letter waits and that Orca will not tell the receiver until the window loads the tab. It names the switch and its cost, and does not run it. The look is made once, at the send: a letter already waiting when a tab becomes orphaned later gets no word. **verified** (seen by the owner on the live fleet, #579)

  **A session that sat idle through Orca's restart gets no notice, in a tab that is loaded and bound (#630).** Seen on the owner's fleet (2026-10-17, Orca 1.4.225, obk 0.28.0): five long-lived sessions, three Codex and two Claude Code, got no notice for days. Each tab was listed `orphaned: false`, each Run's `coordinator_handle` was that tab, and `orca terminal switch` delivered nothing. Every letter to them since 2026-10-16 had `delivered_at: null` until `obk restart` opened a new tab; the letters then had `delivered_at` set within seconds. The timing, read from file and record times only: Orca's main process started at 2026-10-15T01:06Z (the 1.4.225 self-update of #579). None of the five took a turn from before that start until its restart on 2026-10-17 at about 21:28Z (each conversation record has no entry in that gap). Every long-lived session that kept getting notices took a turn after that start and before its mail came. Read in the 1.4.225 bundle (`out/main/index.js`): the terminal notice returns at once unless the tab's `lastAgentStatus` is `idle` and `lastAgentStatusObservedLive` is true. A record that a new main process makes for a pty that is already running starts with `lastAgentStatus: null` and `lastAgentStatusObservedLive: false`, and only a new terminal title from the harness sets them (`applyTrackedPtyTitle`). An idle harness writes no new title. So the cause, worked out from these: Orca rings a tab only after it has seen that tab's harness write an idle title since Orca's main process started, and a session that sits idle at its prompt through that start is never rung, until it takes a turn or its tab is new. Not reproduced: that needs a restart of Orca's main process. Also read in the bundle: binding a Run to another tab (`run-use` from a new tab) marks the Run's unacknowledged deliveries `fenced`, so a restart also clears the block of #555, a delivery left open by a bare `orca orchestration check`. `orca orchestration inbox --terminal run:<id> --json` answers a Run's newest messages with every column, `read` and `delivered_at` among them, and Orca checks no reader for it, so any tab can read it (verified live, 2026-10-17); a letter that `obk message check` read has `read: 1` and may keep `delivered_at: null`. So `obk health` names a session with a letter older than one hour that is unread and has no `delivered_at`, when its harness is idle now, and names `obk restart`. It reads no subject and no body. It reads each mailbox once, the newest 100 letters (review of PR #632): the answer is newest first (`ORDER BY sequence DESC LIMIT ?`), has no cap on `--limit` in Orca's schema, carries every body (Orca's local `send` puts no cap on a body; its 64 KiB cap is for a federated message only, read in the 1.4.225 bundle; so 100 letters can make the answer more than a megabyte, and the kit takes it whatever its size), and has no unread count to read instead. A full read whose oldest letter is unread may have more below it, and the finding says "at least" or that older letters may wait. A full read whose oldest letter is read is taken as whole, because Orca hands mail to its reader oldest first. The scope boundary, the architect's ruling of 2026-10-17: `orca orchestration reply` marks the one letter it answers read, out of order (read in the 1.4.225 bundle, not proven live), so an older unread letter below such a letter is not named. The kit never runs `reply`, and the session's next `obk message check` takes that older letter anyway. **read in code, not proven live** (the cause); **verified** (live, the inbox answer and the timing)

  **When Orca 1.4.214 types its notice, and why a Codex tab never gets it (#402).**
  Read in code (the 1.4.214 bundle, 2026-09-27): the notice goes into a tab only when the tab is its Run's current consumer, Orca's status for the tab is `idle` as seen live, and the tab is TUI-idle; it is tried again when the tab's title turns idle and on a short timer. Orca's status comes from the tab's title alone: `✳ ` or a title naming an agent reads idle, braille spinner characters read working, anything else gives no status. Orca writes a title of its own for Codex, `Codex ready`, only from its Codex hook. No notice goes to a mailbox while an earlier delivery to it is still open. Enter is pressed once, 500 ms after the notice, and nothing checks that it was taken.
  Seen live (2026-09-27, Claude Code 2.1.283, Codex 0.157.1, the kit's own line held back by a wrapper so that only Orca's notice could arrive, throwaway fleet since removed): Claude Code titles its tab `✳ <name>` when idle. An idle Claude receiver got the notice within 1 s; it ran Orca's check, which showed the subject and not the body, so it did not act on the mail, and the message stayed delivered and unread. Mail sent to the same receiver while it was busy was never announced, 3 minutes after its turn ended with its title back to `✳` (the open delivery above is the likely reason, not proven). Codex titles its tab with a spinner while working and the thread's name when idle (`Follow live test instructions | bots`). An idle and a busy Codex receiver got no notice in 80 s and 100 s, and Orca never marked either message delivered. So on 1.4.214 the kit's own line was what reached a Codex tab, and a Claude tab got both (#402; replaced for #509, and for #555; ADR 0063). **verified** (live, 1.4.214, and read in code as said)
  **When Orca 1.4.223 types its notice, and what it records (#509).**
  Read in code (the 1.4.223 bundle, `out/main/index.js`, minified, 2026-10-09; nothing of 1.4.214 is left on this machine to compare): the live path stores its state in Orca's database. A new message is tried at once when the coordinator tab's status is `idle` and was seen live, and again 2 s later. The notice goes in only when the tab's mailbox is a `run:` or `dispatch:` one, no delivery to it is open (`status='outstanding'` with a message still unread), no `check --wait` is waiting in that tab, and the tab is settled (a hook's turn end, an idle title, or the screen says ready). It is tried again when the title turns idle, on a timer of about 3 s after the last output, and after a pane change, with no cap. Each message gets one notice: when it settles, Orca sets the message's `delivered_at` and never points at it again, read or not. Enter follows 500 ms later, pressed when the status is `idle` **or `working`**; nothing checks that a turn started, and the input box is not looked at. Nothing turns the notice off: no flag on `send`, `run-create`, `run-use` or `check`, no setting and no environment variable (only an end-to-end test's Enter delay). `check` without `--peek` opens a delivery and marks nothing read; `--peek` changes nothing; `--ack` marks the messages read. `check` and `inbox --json` show `delivered_at`. A tab may not act as another: a check naming another tab's terminal is refused "This terminal is attested as <h> and cannot act as <other>", so a sender cannot see whether its notice went. A Codex tab reads idle when its title does, which is the `Codex ready` title Orca's own Codex hook writes at rest; Orca's hooks are in `~/.codex/hooks.json` and trusted on this machine (read 2026-10-09). **read in code**; live: see below.
  Seen live (2026-10-09, `test/system/mail-one-signal.test.js` at b6c10e5, Orca 1.4.223, Claude Code 2.1.296, Codex 0.162.0, throwaway fleet since removed): Orca typed its notice into an idle kit-made Codex tab at once after the send, and Codex took it as a turn, so a Codex tab does get Orca's notice now, with Orca's Codex hook trusted in `~/.codex`. In the same run an idle kit-made Claude tab got no notice within 8 s, and the kit's line went in instead. Which tabs the window had loaded was not recorded. **verified** (live, once)
  Seen live in a second run (2026-10-10, the same test at b410c57): a busy Claude receiver got nothing typed, and the kit's `Stop` hook in the bot's `.claude/settings.json` told it at the turn end, with two mails named once in one reason. Claude Code 2.1.296 showed no screen about the new hook, and draws a blocking Stop hook's reason as "Stop hook error: <reason>"; the session goes on with it all the same. A busy Codex receiver took the kit's line as a user message inside its running turn, 18 s after the send (at its next step), left nothing in its input box, read the mail in that turn, and got no Orca notice for it in the 60 s after the turn ended. A Codex receiver whose first turn had just ended was being named by the kit's own naming hook (#480), which held its typing turn, so the send typed nothing and said so. **verified** (live, once)
  Seen live in a third run (2026-10-10, the same test at 484c009, all seven cases passing): Orca's notice reached an idle Codex in about 2 s, and the send typed nothing; an idle Claude got no notice in 8 s, and the kit's line went in. A Codex the kit's naming hook was typing into got nothing from the send, and Orca's notice reached it 30 s later, once the naming was done. The kit's Claude hook, now telling as the Stop event's `additionalContext`, was drawn as "Stop hook feedback" and not "Stop hook error", and the session went on and read its mail. A busy Codex took the kit's line 17 s after the send, at its next step. **verified** (live, once)
  Seen live by the architect's probe (2026-10-11, Orca 1.4.224, the raw `orca orchestration send` with no line of the kit's; reported in #555, not rerun here): Orca parks its notice for a busy receiver and offers it again once the receiver is idle (`mailbox-pointer-delivery.ts`: "Refusal parks and re-offers rather than dropping"). A busy Codex got it about 75 s after its turn ended, an idle Codex at once, and a Claude Code session sent to 5 s after its turn ended got it about 3.5 min later. One Escape into a busy tab brought it about 1 s (Claude Code) or 2 s (Codex) later. The busy Claude Code session was writing text with no tool running, in a tab the window had loaded, with no other mail waiting: the probe did not cover a Claude receiver in a tool call. A delivery left unacknowledged gets no later notice for that mailbox (`hasOutstandingMailboxDelivery`); the notice text names `orca orchestration check`, which does not acknowledge, and `obk message check` does. So the kit relies on this notice alone (ADR 0063). **verified** (live, 1.4.224, by the architect's probe)
  Seen live for #555 (2026-10-11, Orca 1.4.224, Claude Code 2.1.296, the kit's `message send --interrupt` at 873b987): a Claude receiver in a foreground Bash loop, in a tab of the real kit-dev project that the window had loaded, got one mail without `--interrupt` and nothing for 30 s; the loop went on. The send with `--interrupt` pressed one Escape, Claude Code showed "Interrupted · What should Claude do instead?", and Orca marked both mails delivered 3 s after the send and typed one notice for each, each a new turn. In `test/system/mail-interrupt.test.js` the same case failed three times: there the bots' project is a throwaway one the window never loads, so the Claude tab is orphaned (`tabId` `pty:<ptyId>`, above), and Orca delivered no notice to it at all, not after an Escape and not to an idle Claude receiver that had no Escape, whose title was idle, whose `orca worktree ps` state was `done` and for which `terminal wait --for tui-idle` was satisfied (40 s to 120 s, four runs). The test's Codex receiver, in the same throwaway project, got its notice 4 s after the send; whether its tab was orphaned was not logged. So a system test cannot see Orca's notice reach a Claude tab in a project the window has not loaded. **verified** (live; the cause, the orphaned tab, is worked out from these runs and not read in Orca's code)
  **From Orca 1.4.246, Orca types its notice into a working tab too (#859).** Read in Orca's source, not run: up to 1.4.245 the notice went only into a tab whose agent was idle as seen live (`mailbox-pointer-delivery.ts:42`). From 1.4.246 (stablyai/orca#36137, commit a1f7f976710, tag of 2026-11-02) a pane takes mail when Orca has seen it live as idle or working (`mailbox/routing/mailbox-owner.ts:15-18` at v1.4.272: "agents queue or steer text sent during a turn"). The holds are Claude Code's own dialogs (`claude-open-dialog-hold.ts`, false for every other agent), a screen veto for OMP only (`screen-input-veto.ts:9`), exited agents and unsettled panes. No hold covers a Codex menu or question. The notice is `\nYou have 1 orchestration message. Run …\n` in one write, then Enter 500 ms later (`message-formatting.ts:228`, `mailbox-pointer-delivery.ts:23`). Seen live (2026-11-24, #855, Orca 1.4.272, Codex 0.170.0, Claude Code 2.1.331): a busy Codex took the notice as a user turn in its running turn, 24 ms after a `function_call_output`; a busy Claude Code queued it (`queue-operation` `enqueue` about 1 s after the letter) and wrote it as a user turn at the Escape of `--interrupt`, before its interrupt line; with Codex's `/new` menu up, the notice went into the tab and the menu was gone 5 s later, though the kit typed nothing. That a key of the notice answered the menu is worked out from the screen, not seen. The kit's words say this since #859 (ADR 0063).
  **After Orca restarts, a quiet receiver in a tab of an older terminal host can wait for its notice (#864).** Seen in the records (2026-11-25, Orca 1.4.272): an idle Codex, in a tab held by the terminal host of Orca 1.4.255 (protocol v55), got no notice for 25 minutes after Orca restarted. Read in Orca's source at v1.4.272, not run: the notice goes only to a pane Orca has seen live (`mailbox-owner.ts:21-24`). For a quiet agent after a reattach, that needs a hook report for the current turn, a paint since the reattach (`reattached-ready-screen.ts:81-84`), or a proof in the quit ledger `terminal-reattach-paint.json` (from 1.4.266). Orca asks the program to repaint only on a host of protocol v60 or later (`daemon-pty-buffer-snapshots.ts:228-231`), and Codex at rest does not repaint by itself. The ledger file was not there. Seen in the records: a second send, with `--interrupt`, said the receiver was busy and pressed Escape; the first mail's `delivered_at` is 07:23:15, the time of that send, and Codex started a turn at 07:23:16. Worked out, not seen: the kit's `tui-idle` look needs the same paint (`wait/tui-idle-evidence.ts:107-118`), so it timed out and the kit took the receiver as busy; and the Escape made Codex write to its screen, so Orca saw it and sent its notice. That the pane was not seen live is worked out too, not proven: Orca's memory was not read. A tab opened on a 1.4.272 host can be repainted, and each quit of 1.4.272 writes the ledger.
  **In a throwaway bots folder, the newest project's tabs are orphaned, and a newer project makes the older ones real (#561).** Seen live in five runs of one probe (2026-10-18, 00:00 to 00:27 EDT, Orca 1.4.225, nobody using the window), each in its own bots folder from `obk init`: `obk up` of a Codex bot's session, then of a Claude bot's session, each in its own new project. Each tab was listed orphaned when it had just opened and when its harness was ready (runs 1 to 4). The Codex tab turned real (a UUID `tabId`, `orphaned: false`) when the Claude bot's project was made, and stayed real to the end. The Claude tab stayed orphaned. A plain tab opened with `terminal create` (no `--focus`) in the Claude tab's own project did not change that, and was itself orphaned 30 s later (run 2). In runs 3 and 4, the probe then made a third project, as `obk up` makes a bot's project (`makeProject`, then `tellWindow`), with one plain tab in it. Just after that, the Claude tab was real, and it stayed real to the end (about 40 s more); the plain tab was orphaned 30 s later. While the Claude tab was real, Orca's notice reached its transcript 2 s after a plain send, and Claude read the letter (runs 0, 3 and 4). In run 0 the Claude tab was real from its bring-up with no third project, which these patterns do not explain. In another run that night (00:08 EDT, reported by the developer of #634), a Pi tab and a Codex tab were orphaned as soon as they came up, and `orca terminal switch` to the Pi tab left it orphaned for 15 s. So the night alone does not keep a throwaway tab real. From #561 to #687, a system test that checks Orca's notice to a Claude or Pi tab made one more throwaway project after that tab was up (`test/helpers/newer-project.js`), in a run that named its file between midnight and 6 am (the owner's rule, `test/helpers/night-gate.js`). The #676 note below gives the cause: the window does not load a project until it fetches that project's worktrees. A newer project's add makes it fetch the older ones, by a code path not found. Since #676, each bring-up of a bot makes the window fetch its project's worktrees. So #687 took the extra project out: it would hide whether `obk up` alone loads the tab, which is what the tests check now. Each of those tests now checks that the tab is real after `obk up` alone and stays real for 10 s, and fails plainly when it is not. The 10 s watch is there because #676 saw a new tab real when it opened and orphaned 2 s to 7 s later. Because `obk up` now makes the tab real, the night gate covers the whole live part of each test. Read in the 1.4.225 bundle (`out/main/index.js`): the runtime method `terminal.subscribe` asks the window to mount a tab (`requestRendererTerminalTabMount`) only when the tab's leaf has no `ptyId`. It is a stream method. Called once through `src/orca-runtime.cjs` on the Claude tab, it exited 1 within 84 ms with no output, in run 0 (tab real) and in run 1 (tab orphaned); whether the call was refused or its answer was not `ok` is not known, and the tab did not turn real. The kit's tests mount no tab. **verified** (live, five runs; the cause is not known)
  **The window does not load a new project's tabs until it fetches that project's worktrees, and `orca worktree set` makes it fetch (#676).** Seen by the owner (2026-10-20, obk 0.32.0, Orca 1.4.225): `obk up` of two new bots opened tabs that Orca listed `orphaned: true`. Their mail had `delivered_at: null`. `orca terminal switch`, a click on the tab, and `obk restart` did not help. After an Orca restart, the new bots' tabs were real. Read in the 1.4.225 bundle (`out/main/index.js` and the window's `out/renderer/assets/*.js`), 2026-10-21:
  - `terminal list` marks a terminal orphaned unless the window's last pane graph has a pane that holds its pty, or the pty was registered after that graph came.
  - The window publishes a tab in that graph only when the tab is mounted, or is parked with a live link to its pty. It mounts terminal tabs only for worktrees in its list of each repo's worktrees (`worktreesByRepo`).
  - The window fills that list for a repo only through `fetchWorktrees`: at start, on `worktrees:changed`, on `ui:activateWorktree`, and from its own add dialogs.
  - `repo add` and `project setup-update` send only `repos:changed`. So does `project.update` (`tellWindow`). On `repos:changed` the window fetches repos and folder workspaces, not worktrees.
  - `terminal create` without `--focus` starts the pty in Orca's main process, and then the window adds the tab with that pty. It does not mount it. `terminal switch` makes the worktree active, and fetches nothing.
  - `worktree set` (runtime `worktree.set`) writes the worktree's record and then sends `worktrees:changed` for its repo. With no field given, the CLI sends only undefined fields, and main writes an empty change.

  Worked out from these, not read as one line: the window takes a repo's worktrees when that repo is still the `git` kind that `repo add` gives a subfolder. Nothing makes it fetch them again after setup-update turns it into a folder project. A later project's add then makes the window fetch the older projects' worktrees, as #561 saw, but the code path for that was not found. Why one run of #561 had a real tab from the start was not found either.

  Seen live in four probes (2026-10-21, 03:31 to 04:01 EDT, Orca 1.4.225, through the runner, plain shell tabs and no harness). Each project was made as `obk up` makes one, and each tab was opened as `obk up` opens one:
  - A new project's tab was real when it opened, and orphaned 2 s to 7 s later, in each of six projects.
  - A second `project.update` for the project did not clear it in 30 s. `orca terminal switch` answered `navigated: true`, and the tab stayed orphaned for 30 s.
  - One more project made the older tab real at once, and its own tab was orphaned 2 s later (as #561).
  - `orca worktree set --worktree path:<home> --read` made the tab real within 0.2 s, two times out of two. The same command with no field did it within 0.4 s, two times out of two. The tab stayed real for the 30 s watched.
  - `worktree show` before and after the no-field set: its own answer was the same as the show before it. The next show had `projectId` and `projectHostSetupId` filled in, and `sortOrder` 2.6 s earlier, on a project made seconds before. Two shows with no set between were the same.

  Read in code: for a worktree with a stored record, the no-field set writes the same record back (`Gje`, `Lje`), so `sortOrder`, `lastActivityAt` and `isUnread` stay as they are. Only a worktree with no stored record would get Orca's defaults (`sortOrder` now). The sortOrder that probe 4 read after the set was older than the set, so that project had a record.

  So each bring-up of a bot (`init`, `up`, `restart`, `unpause`, `temp make`) runs `orca worktree set --worktree path:<home>` with no field, and a project made before this is loaded too. When `obk message send` finds the receiver's tab orphaned, it runs the same call for the receiver's project and looks again for up to 2 s. A tab still orphaned is said as before, with `orca terminal switch`, because #579 showed that a switch loads a tab after a window restart. The kit prints no command with "worktree" in it (PRD KIT-22): when the call fails, `obk up` says to run `obk up` again. **verified** (live: the orphaned tabs and what cleared them); **read in code, not proven live** (the cause)
  **Since #689, every system test that can touch Orca waits for the night, and a night run ends by 06:00.** Because each bring-up makes a throwaway tab real in the owner's Orca window, `test/helpers/system.js` gates every system test on it when the test starts: it runs only in a run that names its file, between midnight and 6 am local time, and otherwise opens nothing and is reported as skipped, with why. A test that does not touch Orca (`codex-update-offer`) takes its `test` from `test/helpers/system-no-orca.js` instead: it runs at any hour, with `OBK_ORCA` pointed at a path that does not exist. `test/repo-guards.test.js` checks which helper each file takes. `scripts/test-system.js` cuts the limit of a run that starts between 00:00 and 05:59 to the whole seconds left until 06:00, and runs nothing when less than 1 s is left. The limit works as any limit does (#653): node's test timeout cancels a running test 30 s before it, and the test's teardown runs; at the limit, the whole group gets SIGKILL. So a teardown that takes more than those 30 s is cut off at 06:00, and can leave its tabs or its project. The runner's check after the run names a project left. **design** (unit tests with a fixed clock and a fake Orca; not run live)
  Seen live for #555 (2026-10-11, Orca 1.4.224, `test/system/teach-list-gate.test.js`, four runs): the test starts a staged program in a tab twice, one stage after the other. The second stage's premise, that Orca names an agent in the tab, gave up after 30 s in three runs: twice after the first stage's program read the Escape of `message send --interrupt`, and once after a first stage that typed nothing. It passed once, after a first stage that took `/reload-skills` and no Escape. So the Escape is not the cause, and the cause is unknown (#560). The first stage passed every time, in both orders. **verified** (live; the cause unknown)
  Read in the Claude Code 2.1.296 binary: a Stop hook's `{"decision":"block","reason":…}` is drawn as "Stop hook error: <reason>" in red, with a "Stop hook error occurred" notice; its `{"hookSpecificOutput":{"hookEventName":"Stop","additionalContext":…}}` is drawn as "Stop hook feedback: <text>" in gold, and is added to the messages the turn goes on with, except in its bare mode (`CLAUDE_CODE_SIMPLE` or `--bare`). **read in code**, the drawing **verified** (live, run 3)
  Read in the Codex source (rust-v0.162.0, `hooks/src/engine/discovery.rs`, `dispatcher.rs`, `events/stop.rs`), not seen live: a `Stop` hook may answer `{"decision":"block","reason":…}` (or exit 2 with the reason on stderr), and Codex goes on with the reason as a prompt; an `async` hook's stop answer is dropped. A hook's trust hash covers its event, its matcher and its whole entry (command, timeout, `async`), and its key the file, the event and its place, so a new or changed entry is untrusted and shows "Hooks need review". The TUI takes a line entered during a turn as a steer into that turn. **read in code**
  Seen in a real fleet's Codex rollout (guanxi/architect, 2026-10-08, read 2026-10-09 for #509): Orca's notice started a turn in a Codex tab (06:31:39Z), and three kit lines typed while that turn ran each went in as a user message of the same turn at once (06:36:48, 06:39:11, 06:42:22Z), so Codex took them as steers and none waited. A "Fleet mail from …" line seen in that tab's input box the next day, after its session was resumed, was not one left unsent: nothing after the resume is in the rollout, and on resume Codex seeds its input history with the conversation's own user messages (`tui/src/chatwidget.rs`, `record_replayed_user_message_history`, rust-v0.162.0), so an Up key brings back the newest one. What sent that key is not known; the kit sends none. **verified** (rollout) and **read in code**
  Read in the Claude Code 2.1.296 binary's strings, not seen live: no review screen for a new or changed hook in a project's `.claude/settings.json`; the only "Hooks changed in …" text is for a cloud session's pinned settings. **unverified**
- **Reading a Run is fenced to one reader.** `check --run <id>` reads as the caller's terminal, or as `--terminal <handle>`. A reader bound to another Run is refused with `consumer_fenced: This coordinator terminal is bound to <other run>, not <run>`. `run-use --id <run>` binds the reader, and the read then works. `check --run <id> --terminal <h>` (also with `--peek` or `--ack`) reads and acknowledges as `<h>`, from another tab or from a shell with no Orca at all. So `obk message check` bound and read as the session's own tab when it was live, wherever it was typed. **verified** (live, 2026-09-24, 1.4.209). On 1.4.210 a read as another terminal is refused from inside a tab (below).
- **A read binds nothing; `run-use` is what binds.** `check --run <id> --terminal <h>` is judged on whether `<h>` is the Run's coordinator, and a closed tab stays its Run's coordinator. So reading as the handle `run-show` names works after that tab is closed: peek, read and `--ack` all went through, and `run-show` still named the closed handle with the same `consumer_generation`. A live tab that holds no Run is refused `consumer_fenced: This coordinator terminal is no longer bound to Run <id>`, a handle Orca never issued `stable_pane_required`, and once `run-use --from <new tab>` rebinds the Run, the old closed handle is fenced out the same way. So `obk message check` for a session with no live tab reads as the Run's own coordinator and calls no `run-use`: the old way, binding the caller's terminal first, handed the session's Run to whoever read it and left the reader's own Run with no coordinator (#249). A Run with no coordinator has no reader to read as, and its mail waits until the session's tab is up and bound again; from Orca 1.4.262 it waits only until Orca deletes the Run, a day after its last write (#820). Seen through the kit in a throwaway fleet: a paused session's mail read with `--peek` and without, from a shell tab holding no Run and from another session's tab, left all three Runs with the same coordinator and generation, and `obk unpause` bound the Run to the new tab. Orca's own notice for the next message showed in no tab, the new one included: the window had not loaded it (orphaned), as above. Not seen: whether a closed handle still reads after Orca itself restarts. **verified** (live, 2026-09-24, 1.4.209)
- **From Orca 1.4.272 a closed tab loses its Run, so a session with no open tab has no reader for its mail (#858).** Read in Orca's source at tag v1.4.272: commit 910fe80ce8a (stablyai/orca#47135, 2026-11-22) adds `retireCoordinatorPaneRuns` (`src/main/runtime/orchestration/db/runs/retired-coordinator-runs.ts`). Orca calls it when a terminal ends with nothing left in its pane (`src/main/runtime/terminal/lifecycle/pty-exit-lifecycle.ts`), and when main closes a tab or a pane. It calls `unbindOtherRunsForCoordinator` (`src/main/runtime/orchestration/db/runs/run-lookup.ts`). That sets `coordinator_handle`, `coordinator_pane_key` and `coordinator_orca_session_id` to null, adds one to `consumer_generation`, fences the unacknowledged deliveries, and routes unread direct mail to the Run's mailbox. A restart, a sleep, a lost host and a respawn in place keep the binding. `run-use` still binds the Run to a new coordinator. In the same source, every `check --run <id>`, with `--peek` or without, goes through `resolveRunScope` with `requireCurrentConsumer` (`src/main/runtime/rpc/methods/orchestration/runs/run-scope.ts`, `messaging/check-run.ts`). It matches the caller to the Run's coordinator by pane key, and refuses every caller that is not the coordinator, with nothing read. A Run with no coordinator has no such caller. The refusal depends on the caller (`resolveRunScope`, `unboundCallerError`): a call with no caller handle gets `run_required`; a caller with no pane key and no Orca session id gets `stable_pane_required`; a caller that holds another Run gets `consumer_fenced`, "This caller is bound to Run <other>, not Run <id>. Nothing changed."; and a caller that holds no Run gets `consumer_fenced`, "This caller does not coordinate Run <id>, which has no coordinator now. Nothing changed." So on 1.4.272 no `check` reads such a Run, from a tab or from a shell. Only `orchestration inbox --terminal run:<id>` shows its letters, and it marks none read. Seen live (#855, 2026-11-24, Orca 1.4.272): after `orca terminal close --terminal <h> --tab`, `run-show --full` gave `coordinator_handle: null` and `consumer_generation: 2`; generation 2 is the bind at start plus one for the unbind (worked out, not seen). Seen live the same night (`test/system/restart-mail-work.test.js`): `obk pause`, a letter, `obk unpause` and `obk restart` all worked, and the letter was delivered in the new tab. So `obk message check` for a session with no open tab reads as the closed handle only where Orca still keeps the binding (1.4.271 and older). On a Run bound to no tab it reads nothing and binds nothing, and says that the mail waits and which command starts the session. The kit does not use `inbox` as a second read road: the session would see those letters again, and #249 asked only that a read does not move the mailbox (kit-dev architect, 2026-11-24). **read in code** (the unbind and the read rule), **verified** (live, the unbind)
- **On Orca 1.4.210 a caller in an attested tab may name only itself** (#317). From inside a kit session's Claude tab, `run-create --from <another tab>`, `run-use --id <run> --from <another tab>` and `check --run <run> --terminal <another tab>` are all refused, and change nothing: `consumer_fenced`, "This terminal is attested as <caller> and cannot act as <other>", `effectsApplied: false`. The same holds for a closed tab's handle, so a closed tab's Run can no longer be read from elsewhere. `run-show` and `send --to run:<id>` still work from any tab. Inside a tab from `terminal create` with no `--command`, a plain `run-create` binds that tab, `run-use --id <run>` with no `--from` (or with its own handle) binds it too and takes a Run over from a closed tab, and `check` as itself reads. **verified** (live, 2026-09-25, 1.4.210, a throwaway folder project; its probe Run `run_00967974a507` is left behind, as Runs cannot be removed). Read in the 1.4.210 bundle and not tested live: every orchestration call sends `ORCA_TERMINAL_HANDLE`, `ORCA_PANE_KEY` and `ORCA_AGENT_LAUNCH_TOKEN`, and the caller is attested only when all three are there, the token matches the one Orca stored for that pane, and the pane has reported a hook event; an unattested caller may still name any live handle. A tab from `terminal create` with no `--command` gets no launch token. When Orca restores its tabs after an update or restart it resumes each harness itself, mints a token for it, and does not type the kit's launch line. Orca's own guide says `--from` cannot nominate another coordinator and is to be left off for ordinary calls. So the kit makes or binds a session's Run from inside the session's own tab: the launch line starts with `obk session mailbox`, which runs in the tab's shell before the harness does, and a session Orca restored gets its Run back at its first `obk message check` in its own tab, which binds the book's Run to that tab. Not known: what a shell outside Orca gets on 1.4.210 (allowed by the code as read, against Orca's stated intent, so the kit does not build on it).
- **`reply --id` is filed under the replier's Run, not the recipient's**, so the recipient's `check --run` does not return it. A reply the recipient can actually read is an ordinary `send` back to their `run:<id>`, with `--thread-id`.
- **No wake-up reaches a harness that has not read that mailbox.** A message addressed to the tab of a running Claude session left that session's screen untouched. But once a terminal is bound to a Run — which `run-use` does, which `obk up` does for the session's own tab when it makes the Run, and which `obk message check` does again for a session whose tab is live — and the window has loaded that tab, Orca writes a line of its own into that tab for the next message: `You have 1 orchestration message. Run orca orchestration check --run run_…`. Seen live in a kit-made Claude tab. **On this machine that advice fails**: it says bare `orca`, which is the root-only symlink at `/usr/local/bin/orca`, and the session answered `Unable to determine Orca.app path from symlink`. So the kit types its own line naming `obk message check`, and the rules tell a bot to use that one. The mailbox is pull-only in every case: something has to run `check`. What does carry, and is what PRD 6.9 means by "queued, not interrupting", is one line typed into the tab: a busy Claude Code tab takes it as a queued message and finishes what it was doing first, and Codex takes it as the next turn. **verified** (live, 2.1.278 and 0.155.1)
- **What a message carries, and what a delivery is.** A message is `{ id, run_id, delivery_contract, from_handle, to_handle, subject, body, type, priority, thread_id, payload, created_at, delivered_at }`; the sender is `from_handle`, as `run:<id>` when a Run sent it, and `thread_id` is null unless it answers something. A plain `check --run <id>` hands over the oldest batch that has not been acknowledged and names it: `{ runId, deliveryId, messages, count, acknowledged, … }`. `check --run <id> --ack <delivery_id>` acknowledges that batch and checks in the same call, answering `acknowledged: "<delivery_id>"` with the next batch beside it — an empty one when there is no more mail, `deliveryId: null` and `count: 0`. `--peek` answers `{ runId, messages, count, acknowledged }` with no `deliveryId` and changes nothing. **verified** (live)
  **A Run has one outstanding batch at a time, and newer mail waits behind it.** A plain `check` replays the outstanding delivery, the same messages under the same `delivery_…` id, however much mail has come in since; only when there is none does it make a new one, of the oldest unread messages, at most 50. `--ack` takes a delivery id, not a message id (`stale_delivery`), marks exactly that delivery's messages read, and makes the next. `--peek` lists every unread message, up to 100, whatever batch it is in. So a delivery left unacknowledged — by a read that stopped before its `--ack`, or by Orca's own `check` typed by hand — hides everything after it from a reader that takes one batch per check, and `obk message check` takes batches until none is left (#299). Read in the bundle (`getOrCreateRunDelivery`, `acknowledgeMailboxDelivery` and the Run `check` handler, 1.4.209); the head-of-line part seen live in #299, the limits of 50 and 100 not.
- **Size.** A 200 KB body is stored and read back whole. A body near 1 MB never reaches Orca at all: it travels as a command-line argument and dies on `ARG_MAX`. So the kit's own limit sits well below that, and a long message goes as a file the message names (PRD 6.9).
- Group addresses exist (`@all`, `@idle`, `@claude`, `@codex`) and reach the live Dispatches of the sender's own Run; the kit does not use broadcast groups. Store: `…/orca/orchestration.db` (SQLite), readable for grooming.
- **From Orca 1.4.246 the orchestration commands print a short answer unless they are given `--full`, and a plain `check` acknowledges what it hands over (#729, #730).** Read in Orca's source at tags v1.4.245, v1.4.246 and v1.4.255, and in the installed 1.4.255 CLI (`out/cli/handlers/orchestration/`). Without `--full`, `run-create`, `run-use` and `run-show` answer `{ runId, objective, … }` with no `run` and no `coordinator_handle`; `send` answers `{ messageId }` with no `message`; `check` and `inbox` give each letter as `{ id, type, from, to, subject, body, … }`, with no `from_handle`, `created_at`, `thread_id`, `read` or `delivered_at`, and `inbox` cuts a body at 200 characters. With `--full` each answers the whole record, as before: seen live on 1.4.255 (2026-11-09) for `run-show` (`{ run: { id, objective, coordinator_handle, consumer_generation, legacy, created_at, updated_at }, removedWork }`), `inbox` (every column, `read`, `created_at` and `delivered_at` among them) and `run-list`. 1.4.245 and older know `--full` on `inbox` only, and refuse it on the others with `invalid_argument` "Unknown flag --full for command: orchestration <command>" before they call the runtime, so nothing is done (the same flag check as `--force` above; its words are the same in the v1.4.205, v1.4.214 and v1.4.238 source). So the kit gives every orchestration call `--full`, and sends it again without the flag only on that refusal. From 1.4.246 a plain `check` takes a batch of at most 50 and acknowledges it in the same step, and says so with `deliveryAcknowledged: true`; `check --ack <id>` without `--wait` acknowledges (an acknowledged one again is no error) and answers with no batch, `deliveryId: null`, and a `next` that says a plain check already acknowledges. So `obk message check` reads again after a batch Orca acknowledged, and acknowledges by `--ack` only a batch Orca did not. A plain check that runs out of time on 1.4.246 or later may have taken a batch as read that the kit never saw. **read in code**, and **verified** live for the read-only answers above; the answers of `run-create`, `run-use`, `send` and a consuming `check` with `--full` are not yet seen live.
- **A consuming `check` given `--retry-request <id>` can be asked again, and the same id answers the same batch (#735).** Read in Orca's source at tags v1.4.245, v1.4.246 and v1.4.255: a `check` that is not a peek is a durable mutation (`isOrchestrationMutation`, `orchestration-rpc-contract.ts`). Given a request id, Orca keeps its answer as a receipt under that id (`orchestration-mutation-executor.ts`). From 1.4.246 the receipt commits in the same transaction as the take (`recordTaken` in `check-run.ts`), and a take whose receipt cannot be kept rolls back. The same command again with the same id answers the kept receipt and takes nothing new; it waits for the first request if that is still running, and runs as new if the first never reached Orca. The same id with other input is refused `request_mismatch`. The CLI takes any UUID for the flag (`retry-request-flag.ts` checks the shape only), and without it a `check` has no request id and no receipt. Every public tag from v1.4.205 to v1.4.255 has the flag on `check`. Receipts are kept 30 days and at most 10,000, the oldest pruned first (`mutation-receipt-capacity.ts`). A `--peek` before the check, or `inbox`, cannot stand in for this: Orca goes on with a request after its CLI is killed, so a look after a time-out can come before the take commits. So `obk message check` gives each consuming read a new UUID, and asks a read that Orca did not answer in time again with the same id while the check's 40 seconds last; no other call is asked again. An Orca that refuses the flag as unknown (`invalid_argument`, "Unknown flag --retry-request for command: orchestration check") is asked again without it. **read in code**; shown by the fake (`test/message-check-retry.test.js`); and **verified** live on 1.4.255 (2026-11-10, `test/system/check-retry-request.test.js`, in a plain shell tab): a consuming check with a UUID the test made answered its three letters with `deliveryAcknowledged: true` and `mutation: {"requestId":"2274a1f2-2f57-4279-9cd8-67d2f25f1b9a","replayed":false}`; `inbox` then gave each `read: 1`; the same command with the same id answered the same letters under the same delivery id, with `mutation: {"requestId":"2274a1f2-2f57-4279-9cd8-67d2f25f1b9a","replayed":true}`; a new id answered no letters; and `obk message check` with the flag exited 0 and showed the two letters sent after. Not seen live: a read that Orca answers too late, since the real Orca cannot be made slow on purpose.
- **Listing Runs, for anything that wants to know what it left behind.** `orca orchestration run-list --json` answers the usual envelope, `{ id, ok, result: { runs, nextCursor }, _meta }`. Each run carries `id`, `objective`, `coordinator_handle`, `consumer_generation`, `legacy`, `created_at`, `updated_at`. **Newest first.** `--limit` is capped at a hundred: `--limit 101` is refused outright with `invalid_argument: Too big: expected number to be <=100`, rather than clamped. `nextCursor` is a base64 `{createdAt, id}` and `--cursor <it>` returns the next page, which is how anything counting Runs on a machine that has many of them has to read. **verified** (live, 2026-09-21, Orca 1.4.205, on a machine holding a hundred of them)
- Two Runs made while proving the above are still listed, "obk probe run for beta" and "obk size probe". Orca offers no way to delete a Run, they belong to nothing, and they can be ignored. The binding checks of 2026-09-24 left "obk probe 228 A", "B", "C" and "S", and the Runs of a throwaway bots folder named `obk bot-father/daily` and `obk p228/…`. The checks for #249 left "obk probe 249 S" and "obk probe 249 R", and a throwaway fleet's `obk bot-father/daily` and `obk coder/daily`.
- **Orca knows one of its own bots by its id or its display name, never by its folder (#915).** For `orchestration send --to bot:<x>` and for `bot chats --bot <x>`, Orca takes the bot whose id is exactly `<x>`, else the bot whose display name is `<x>` without regard to case, else it refuses: `bot_not_found` for the send, `invalid_argument` "No bot named <x>" for the chats. Orca names the bot's folder in `~/.orca/bots` from the display name it is made with ("Bot Father" gives `bot-father`, and a name already taken there gets `-2`). A rename changes the `name` in the folder's `bot.json`, and keeps the folder and the `id`. **read in code** (the installed 1.4.306 bundle, 2026-12-11). By id, by display name and by folder name, `bot chats` answered as said here: **verified** (live, 2026-12-11, 1.4.306, reads only). `orchestration send --help` names `bot:<id>` too; a send to an id was not tried.
- **A letter's type decides whether one of Orca's own bots can answer it (#919).** Orca takes three types for a bot. A `status` is shown to the bot with "nothing to answer", and Orca refuses `orchestration reply` to it (`invalid_argument`, "That was status from …"). A `question` and a `handoff` can be answered. When the bot ends its turn with no reply, Orca tells the sender of a `question` that it was not answered, "so do it yourself". It tells the sender of a `handoff` that the job is still the bot's, and marks that notice as passive. The bot sees a `handoff` headed "the job is yours now", also when the letter is only information. So the kit sends each letter to a moved bot as a `handoff`. **read in code** (the installed 1.4.306 bundle, 2026-12-12); not seen live.

### Automations (verified from help)

`orca automations create --name <n> --prompt <p> --provider claude|codex --trigger hourly|daily|weekdays|weekly|<cron>|<rrule> [--time] [--timezone] [--precheck <cmd>] [--missed-run-grace-minutes <n>] [--workspace <sel> --workspace-mode existing] [--reuse-session]`; also `list|show|edit|remove|run|runs`.
`--reuse-session` sends later runs to "the previous live automation session when it is still available". It can only reuse a session the automation itself started; it cannot target a tab the kit created. **unverified:** that it keeps one long conversation; that missed runs fire after a reboot beyond the grace window.
- **Orca does not deduplicate an automation by name.** Creating the same `--name` twice against the same workspace made two automations, both listed, both schedulable. So anything that wants one automation rather than a growing pile has to look for its own before creating, and edit that instead. **verified** (2026-09-21, 1.4.205)
- `--workspace path:<dir>` resolves to the same project and setup ids the kit's book records for that bot, and the created automation carries them as `runContext.projectId` / `projectHostSetupId` beside `runContext.path`. `automations list --json` reports `enabled` per automation, so whether grooming is on is readable without keeping a copy of the fact. `--disabled` at creation makes one that exists and does not run, and `reuse-session` is off unless asked for. `automations edit --id <id> --enabled|--disabled` toggles one; changing the time needs `--trigger` passed with `--time`, or the edit is refused with `--time requires --trigger or --schedule`. **verified** (2026-09-21, 1.4.205)

## 2. Claude Code

- Launch flags (**verified** from `claude --help`): `-n/--name <name>`, `--model <m>`, `--effort low|medium|high|xhigh|max`, `--permission-mode acceptEdits|auto|bypassPermissions|manual|dontAsk|plan`, `--dangerously-skip-permissions`, `--resume <id>`, `--add-dir <dir>`. There is no context-window flag; the context window is a suffix on the model name, `--model 'sonnet[1m]'`, and the quotes are needed because `[1m]` is a glob to zsh. **verified** (live on 2.1.278: `claude -p 'reply with the single word ok' --model 'sonnet[1m]'` answered, and the same model in an Orca tab came up as `Sonnet 5 with high effort`).
- A prompt given as a positional argument (`claude [options] -- '<prompt>'`) starts an interactive session and is run as its first message, after the folder-trust question is answered. `--` is needed: a prompt that starts with a dash is otherwise read as an option and the session never starts. **verified** (live, and against 2.1.278's parser)
- The suffix really reaches the session: with `--model 'sonnet[1m]'`, `/status` in the tab reports `Model: sonnet[1m] (claude-sonnet-5[1m])`. **verified** (live)
- Approval levels: `auto` = `--permission-mode auto`; `ask` = `--permission-mode manual`; `dangerously-skip` = `--dangerously-skip-permissions`.
- `AGENTS.md` is read directly from v2.1.277, but only when no `CLAUDE.md` / `CLAUDE.local.md` exists in the working directory or above it, and not on Bedrock or with telemetry disabled (docs: code.claude.com/docs/en/memory). The kit symlinks `CLAUDE.md` → `AGENTS.md` in each bot folder with no Claude Code session, which always works. In a bot with a Claude Code session, the kit builds `CLAUDE.md` as a file: `AGENTS.md` word for word, with the `main` units left out (#768). **verified**
- Skills: `<project>/.claude/skills/<name>/SKILL.md`, `~/.claude/skills`. Symlinked skill folders are followed. Skill directories are watched; add, edit, remove is picked up in a running session. The command comes from the folder name. A user skill named like a built-in (`debug`, `design`, `review`, `simplify`, `run`, `verify`, `loop`) replaces the built-in. **verified** (docs)
- **`/reload-skills` is Claude Code's own reload, and a busy tab queues it as a command.** It is described as "Pick up skills added or changed on disk during this session", and the 2.1.271 changelog fixes it, so it is at least that old. Seen live on 2026-09-24 (2.1.281, `--model haiku`, Orca 1.4.209). The session ran in an Orca tab, in a throwaway folder whose `.claude/skills` was there from the start, and each line went in with `terminal send --enter`:
  - Idle, a skill just linked in: `Reloaded skills: 56 skills available (no changes)`, and the Skill tool loaded the skill (`Successfully loaded skill`). After the link was taken away, a reload answered `55 … (no changes)` and the Skill tool answered `Unknown skill: zq-alpha`. The watcher had already done the work, as section 3 says for a directory there at start. Once, a reload typed at the same moment as the link answered `(1 added)`, so the reload can beat the watcher. It never did harm.
  - Busy, in the middle of a 50-second foreground command (`tui-idle` answered `timeout`): Orca accepted the line, and Claude Code showed it as a queued message (`Press up to edit queued messages`). When the turn ended it ran as a local command: the transcript holds `<command-name>/reload-skills</command-name>` and a `local_command` line with its stdout, and no model turn follows. So nothing reached the model as text. The skill linked in during that turn had been picked up mid-turn by the watcher, and it loaded afterwards.
  - An edit to a linked skill's `SKILL.md` was read by a running session the next time it loaded the skill, with no reload.
  - Earlier the same day, the architect ran `claude -p` kept open across turns. A `.claude/skills` made after the session started was refused (`Unknown skill`) until `/reload-skills` answered `(1 added)`, and then the skill loaded. So the reload also covers the one case the watcher misses (section 3).
  **verified** (live)
- Hooks: project settings in `<project>/.claude/settings.json`, read out of the folder the session starts in. A hook there runs with nothing in user-level settings, and needs no approval of its own: once the folder is trusted, it runs. The hook input is JSON on stdin — `{ session_id, transcript_path, cwd, hook_event_name, source }` — and `source` is `startup`, `resume`, `clear` or `compact`. **verified** (live, 2.1.278): `/clear` gives `source: "clear"` with a **new** `session_id`; `--resume <id>` gives `source: "resume"` with the **same** id.
- A SessionStart hook can put text into the session: print `{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"…"}}` on stdout and the session has it. **verified** (live: a session answered from text only the hook gave it, including straight after `/clear`).
- **The registry of live sessions** is `~/.claude/sessions/<pid>.json`: `{ pid, sessionId, cwd, startedAt, procStart, status, name, messagingSocketPath, … }`. It maps a **live process** to the conversation it is having **now**, and holds nothing about a conversation that process had before — so it can say which conversation a running harness is in, and never which one it was in earlier. **verified** (read on this machine, 2.1.278)
- **Remote Control (#755).** Read on 2026-11-14 in the docs (`remote-control`, `settings-reference`) and in the 2.1.325 binary, without running it; **not checked live** unless said. `claude --remote-control [name]` starts an interactive session with Remote Control on; the name is optional, so the kit puts the flag directly after `claude`, where the next word is always one of its own flags. No flag turns it off for one session. On a resume, Claude Code sets `replBridgeEnabled: true` for a conversation that has a stored `bridgeSessionId` and is not a fork, whatever `remoteControlAtStartup` says, so `remoteControlAtStartup: false` does not keep a resumed session off. `disableRemoteControl: true` in the merged settings (which include `--settings`) makes the bridge start refuse before it makes a handle (`managed_disabled`), on a fresh start and on that resume path; the tab and `claude doctor` then call it the organization's policy. Claude Code reads only the last `--settings` on a line. The registry entry gets `bridgeSessionId` when the Remote Control handle is installed and `null` when it goes; a failed or retrying connection keeps the handle, so the field means "enabled", not "connected". The entry's `procStart` is the process's start time as `ps -o lstart= -p <pid>` prints it under `LC_ALL=C` and `TZ=UTC` (binary; seen on one entry on this machine: `procStart` read 20:27:58 where the local `ps` read 15:27:58 EST). `ps -o lstart=` follows the locale (under `LC_ALL=fr_FR.UTF-8` it printed `dim. 15 nov.`), and `ps -o etime=` does not: it printed `22-06:13:21` under every zone and locale tried, on macOS 27. So `obk health` reads the start as now less `etime`, reads `procStart` as UTC, and takes an entry only when the two agree within a few seconds. An entry that a killed process left under a reused pid does not count. Checked on 2026-11-14 against the 15 live entries on this machine, under `TZ=America/New_York` and `LC_ALL=de_DE.UTF-8`: all 15 agreed. Still to check live, at night, each with a backup first: whether the flag asks a one-time consent question; whether a session with the flag starts under `disableRemoteControl`; whether `--resume` with the flag reuses the remote entry; whether a clean `/exit` archives it; what `bridgeSessionId` does through a failure, a retry and a reconnect; whether the kit's `--settings` off beats the user's own auto-connect; on to off through `restart`, `unpause` and a cold restore; a turn and a `/clear` sent from the device; and a fork made from claude.ai/code.
- **A hook runs as a child of the harness process.** Measured live (2.1.278): the hook command's process has `claude` as its parent, and `claude`'s parent is the shell the launch line ran in. So the process tree, not an environment variable, is what says which conversation a hook belongs to — everything a session starts inherits the session's environment, `ORCA_TAB_ID` included. **verified** (live)
- Cross-session messaging (docs: code.claude.com/docs/en/cross-session-messaging, min 2.1.224): addressed by session name; works across folders; a busy receiver reads between tool calls; an idle receiver starts a turn. Two classes: bypassing (`bypassPermissions`) and prompting (everything else). Same class delivers without asking; a bypassing sender to a prompting receiver is held (dialog expires after 5 min). Sender gets a delivery notice (held, delivered, denied, expired, refused). Rate limits and duplicate suppression are built in. Registry: `~/.claude/sessions/<pid>.json`, where the entry carries the name beside the session id. **verified** (docs)
- **Two config dirs, two registries, no road between them (#700).** Seen live on 2026-10-25 (Claude Code 2.1.310, Orca 1.4.238), after the owner switched the Claude account in Orca: Orca starts each new Claude tab with `CLAUDE_CONFIG_DIR` set to a profile of its own, `~/Library/Application Support/orca/claude-profiles/<account>/home`, which links most of `~/.claude` but not `sessions/`, and keeps its own `.claude.json` and `settings.json`. A session registers in `sessions/` under its own config dir, and its ListAgents and SendMessage see only that registry: a session started after the switch listed only the one other session started after it, and a send to a long-lived session in `~/.claude/sessions` answered `No agent named '<address>' is reachable.` The sockets stay in `/tmp/cc-socks/<pid>.sock` for both. So the kit names the native road only to a session the sender's own registry lists live, and the mailbox otherwise. **verified** (live). Not checked: whether Claude Code skips a registry entry whose process has ended; the kit does. Seen again on 2026-11-10 (Claude Code 2.1.322, Orca 1.4.255, kit-dev developer-738's own tab, which the kit started): the session ran with `CLAUDE_CONFIG_DIR` at the profile that `selected-host` names. Its start changed that profile's `.claude.json` at 05:15, and `~/.claude.json` stayed as last changed on 2026-11-05 (compared by modification time only). So a check of what a tab's session wrote reads the profile's `.claude.json` too (#738). **verified** (live, once)
- **What a `SendMessage` answers, by where it went (#705).** Read on 2026-10-25 from every SendMessage result in this machine's transcripts (the `toolUseResult` field, Claude Code 2.1.281 to 2.1.310). A send to another Claude session answers `{ success, message, display, msg_id }`, in every version, and never with `pin` or `routing`. Sends inside the same process answer otherwise: a team teammate's inbox `{ success, message, msg_id, routing }` (2.1.281 to 2.1.291); a running subagent or teammate `{ success, message, pin }`, with a `msg_id` too on 2.1.283; a finished subagent that the send resumes `{ success, message, pin, resumedAgentId }`, with `revivedAgentId` from 2.1.301, and once (2.1.301) with `revivedAgentId` and no `resumedAgentId`; a subagent to its parent, `to: "main"`, `{ success, message }`. A failed send has `success: false`. A `notify_when_idle` subscription sends no message, and answers `{ success, message, display }` with no `msg_id`. The result is kept twice: the transcript's `toolUseResult`, as above, and the copy the model reads, which drops `display` and `revivedAgentId` and keeps every other field. So, in both copies, only a message that went to another session has a `msg_id` and neither `routing` nor `pin`. **seen on disk**. Not checked: which copy the hook gets, and what Claude Code 2.1.311 or later answers.
- **The name is an address, and it survives a resume.** Proved live on 2026-09-21 (2.1.278, in Orca tabs): a session launched `claude --permission-mode auto -n obk-nameprobe` was addressed by that name from another session, woke while idle and answered. Its tab was then closed and it was brought up in a new tab with `--resume <id>` **and no `-n`**: the registry still held the name, the conversation came back, and a message sent to the name reached it and was answered from what it had been told before the close. The kit passes `-n` on every launch line it types: a fresh start gets a new name, a resume of a conversation the kit gave a name of its own keeps that one (#286), and a resume of any other conversation gets a new one (#319). **verified** (live)
- **A name more than one session holds is refused.** On 2026-09-24 a send to `bot-father.daily` was refused with "72 agents are named 'bot-father.daily'. Re-send with the ref of the one you mean": one live session, the rest offline sessions of this account listed through Remote Control, from earlier runs, other machines and throwaway test fleets. Offline ones count. So `<bot>.<session>` is not an address, and the kit adds a token of its own for each new conversation (#286); a session still under the bare name is written to through its mailbox until the kit's launch line next starts it, which renames it (#319). **verified** (live, in the issue)
- The name is kept inside the conversation: its transcript carries `agent-name` lines (`agentName`) beside `custom-title` and `bridge-session` lines, and the `bridge-session` id stays the same across a `/clear` in one process (seen in kit-dev transcripts, 2.1.281). **seen on disk**.
- **`--resume <id> -n <other name>` renames a conversation that already has a name.** Run live by the owner on 2026-09-25 (2.1.282, macOS, a scratch folder): a conversation started `claude -n obk-probe286-a` recorded `customTitle`/`agentName` `obk-probe286-a`; `claude --resume <its id> -n obk-probe286-b` reopened the same conversation (same id), its process record said `name: obk-probe286-b`, the transcript's latest `customTitle`/`agentName` was `obk-probe286-b`, the peer listing showed `obk-probe286-b` and no `obk-probe286-a`, and a native message to `obk-probe286-b` was delivered. So the kit's launch line moves a session under an old name to an address of its own (#319). The kit's own restart of a session under `<bot>.<session>` was then run live in `test/system/old-named-session.test.js` (2026-09-26, Claude Code 2.1.283, Orca 1.4.212): the same conversation came back in a new process registered under the new address the book held, and one native send to it arrived. Orca's own restore types a bare `claude --resume <id>`, with no `-n`, and renames nothing. **verified** (live, in #319). Not checked: whether the old name still reaches the conversation for a native send; it was not listed.
- Subagents: a subagent starts with a fresh context; a fork inherits the conversation. Test authors and reviewers must be fresh subagents. **verified** (docs)
- Transcripts: `~/.claude/projects/<cwd-slug>/<sessionId>.jsonl`, where the slug is the working directory with every character that is not a letter or a digit turned into `-` (checked against real folders on this machine). One folder per working directory is how the kit asks Claude Code what conversations a bot home has had. Usage per API call in `assistant.message.usage` (`input_tokens`, `output_tokens`, `cache_read_input_tokens`, `cache_creation_input_tokens`); dedupe by `requestId` + `message.id`, and **keep the last of a repeated pair, not the first**: the same request and message id can be written twice with the usage still rising, seen live with `output_tokens` going from 16 to 301 between `09:29:21.187Z` and `09:29:21.936Z`. 4,736 repeated pairs in 137 transcripts carried identical usage and one did not, so keeping the first looks correct for a long time and then quietly undercounts. Model in `message.model`; effort in `effort`; each line carries its own `timestamp`, so usage can be counted from a moment rather than from a whole conversation. `/clear` starts a new session file. **`input_tokens` excludes the cache reads**: a real line reads `input_tokens: 2` beside `cache_read_input_tokens: 13460`. Compaction marker is a line with `type: "system"` and `subtype: "compact_boundary"`, carrying `compactMetadata` with `trigger`, `preTokens`, `postTokens` and `cumulativeDroppedTokens`. **verified** (2026-09-21, 2.1.278: 131 transcripts read, 2 genuine markers; 15 files held the string and 13 of those were only sessions discussing it, so match the two fields and not the text).
- **A subagent's calls are in files of their own, beside the conversation that started it**: `~/.claude/projects/<cwd-slug>/<sessionId>/subagents/agent-<name>.jsonl`, with an `agent-<name>.meta.json` beside each (`agentType`, `description`, `toolUseId`, `spawnDepth`), which is not a transcript. The lines have the main transcript's shape, with `isSidechain: true`, `agentId`, and `sessionId` set to the parent conversation's id, so usage is counted from them the same way and belongs to the conversation that started them. The same call (`requestId` + `message.id`) can be written into more than one subagent file of one conversation, at the same moment and with its figures still rising (`output_tokens` 8 in one, 322 in four others), so a call counts once across the main transcript and all its subagent files together. Read on this machine on 2026-09-27: 286 subagent files under 71 conversations, none nested, none without its main transcript, 25 calls in two or more subagent files, none also in the main transcript. Over one grooming window they held about 3,900 calls that `obk usage` did not count (#371). **seen on disk**
- **What a session really runs with, in its transcript.** The model is `message.model` on `assistant` lines, the effort is `effort` on the same lines, and the approval is `permissionMode`, on `user` lines and on lines of their own, `{"type":"permission-mode","permissionMode":"auto","sessionId":…}`, which carry no timestamp. Seen live on 2026-09-24 (2.1.282, `claude -p` in a throwaway folder): `--permission-mode auto` records `auto` and `--permission-mode manual`, the kit's `ask`, records `default`. `--model 'sonnet[1m]'` records `claude-sonnet-5`, with nothing that shows the context window, so a transcript cannot say which window a session runs with. A `haiku` session given `--effort low` records no `effort` at all. **verified** (live). That `--dangerously-skip-permissions` records `bypassPermissions` is **unverified**: the value is on this machine's transcripts, and the flag's help says it bypasses every permission check, but no run tied the two (a throwaway run with the flag was refused by the session's auto-mode classifier, 2026-09-24).
- **A `/clear` reads the instructions again.** A transcript carries an `attachment` of type `instructions` holding the instruction files a conversation loaded. On kit-dev on 2026-09-24 (2.1.281), developer-2's conversation `2336e09a…` began at 03:18Z, and its `instructions` attachments (03:18Z and 03:37Z) lack three passages that reached `AGENTS.md` between 04:00Z and 04:31Z. The book ends it by `clear` at 05:06:24Z, and the conversation that the clear began, `c009a7c2…`, carries all three. The book saying `clear` rather than a restart is what shows the process ran on. So the kit notes the rules a Claude session read when its hook hears a clear, as it does when it starts one. **verified** (read from the harness's own records by the architect and checked again for #271)
- **A start prompt on the launch line is in the transcript as the user's turn, word for word, and not before the folder is trusted.** It is a `type: "user"` line whose `message.content` is the prompt as the kit gave it. Seen live on 2026-09-25 (2.1.282, Orca 1.4.209, a throwaway bots folder): a tab held on the folder-trust list had no id in the book and no transcript; three seconds after the list was answered, the conversation the hook named held the prompt. In a folder already trusted, the hook's id and that line were both there 4.4 to 7.1 seconds after the launch line was typed, about as `up`'s second look ends. **verified** (live; #274)
- **A resume of an id the harness never wrote down fails.** A session paused before its first turn had an id in the book from its hook, and `claude --resume <id>` answered "No conversation found" (developer-1, 2026-09-24, 2.1.281, #295). **verified** (live, once). So the kit resumes an id only when the harness has a record of it, and asks that of the file name (`<id>.jsonl`, or a Codex rollout ending `-<id>.jsonl`). And such a session has no file at all: on 2026-09-25 (2.1.282, a throwaway folder in a trusted one) a session left 15 seconds with no turn had its SessionStart hook report `source: "startup"` with an id and a `transcript_path`, and neither that file nor its project folder existed after it was ended. **verified** (live). What `codex resume <id>` does with an id that has no rollout is **unverified**.

- **Auto memory, and how one bot gets its own.** Claude Code keeps what it learns in a memory folder with a `MEMORY.md` index and one file per memory; the first 200 lines or 25 KB of the index, whichever comes first, load at the start of every conversation, and Claude is told to shorten the index when it nears the limit, whatever is past it being dropped on the next load. Memory files are kept out of the transcript clean-up. **verified** (docs, code.claude.com/docs/en/memory). The docs describe no background consolidation.
  Measured live on 2026-09-23 (2.1.280, `claude -p` with `--model haiku` in throwaway projects, each asked to save one codeword to its memory):
  - **The default folder is the git repository's, not the working folder's.** Started in a subfolder of a repo, the memory landed under `~/.claude/projects/<slug of the repo root>/memory/`, and nothing under the subfolder's slug. So every bot in one bots repo shares one memory unless each is given its own. The kit gives each Claude bot its own on the launch line, `claude-memory/` in the bot folder (#752, ADR 0060). The docs say the same: "all worktrees and subdirectories within the same repo share one auto memory directory".
  - **A project's `autoMemoryEnabled: true` does not beat `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`.** This machine turns memory off with that variable in the `env` block of the user's `~/.claude/settings.json`; with only `autoMemoryEnabled: true` in the project's `.claude/settings.json` the session said it had saved and nothing was written. With the project's settings also carrying `env: { CLAUDE_CODE_DISABLE_AUTO_MEMORY: "0" }`, it was written.
  - **`autoMemoryDirectory` in a project's settings puts that project's memory where it names.** The docs' contract (memory page, "Storage location"): read from any settings scope, project included; the value must be an absolute path or start with `~/`; in a project's `.claude/settings.json` it is honoured under the same workspace-trust rule as hooks there, so only once the folder is trusted; and while `permissions.blockReadsOutsideWorkingDirectories` is on, no memory is loaded from or saved to a directory a repository-supplied settings file chooses. Live: with `autoMemoryEnabled: true`, the variable set to `"0"` and `autoMemoryDirectory` naming a folder of its own, the memory went to that folder and nowhere else, and a new session in the same project, asked for the codeword, answered it. So one bot gets a memory of its own with those three keys in its own `.claude/settings.json`, in a trusted bot folder.
  **verified** (live)
- **A memory write under an Orca profile stops on a dialog, and why (#722).** Orca's profile has `projects` as a symlink to `~/.claude/projects` (seen in both profiles on this machine, Orca 1.4.245). Claude Code 2.1.317 names its memory folder through that link.
  **Read in the 2.1.317 binary, not a statement of the vendor:** the exemption "auto memory files are allowed for writing" compares paths as text, with no link resolved. A write is checked on each spelling of its path: as asked, and where it lands. The landing is not the memory folder as text, so the exemption fails, and it is under `.claude`, so the safety check fails. When the path as asked is safe and the landing is not, `personOnly` is set, and that gives a `safetyCheck` with `classifierApprovable: false`. So neither an allow rule nor the auto-mode classifier can clear it. **read**
  **Read in the same binary, for the folder and the settings that the key must agree with:** the memory folder is keyed by the canonical root of the repository. A `.git` file with no `commondir` beside its git folder is the repository's own top, so `git init --separate-git-dir` keeps the checkout as the root whatever the git folder is called. A linked worktree's root is the folder above its shared git folder, and only when that folder is named `.git`; otherwise Claude Code uses the shared folder itself. Local settings are read from `<canonical root>/.claude/settings.local.json`, with the older `<cwd>/.claude/settings.local.json` merged under it. Project settings are read from the cwd only. So a key in the root's local file changes the folder, and a key in the root's `settings.json` does not. **read**
  **Read in the Orca 1.4.245 bundle:** `claude-profiles/selected-host` holds the home of the profile that Orca routes a new Claude tab to. Orca removes the file when it has no accounts, and writes it empty when it routes no profile. **read**
  **Seen live on 2026-11-03, once each** (Claude Code 2.1.317, `claude-haiku-5-5` at low effort, under the Orca profile, in a pty of the probe's own and not an Orca tab, with the cwd at `<repo>/bots/b1`). The kit's own line in a real tab is `test/system/memory-write.test.js`, which passed on 2026-11-03 (Claude Code 2.1.317, Orca 1.4.245): no dialog, the Write to the physical path, and the seeded `MEMORY.md` read. That run came before the root's local file and the rules for an unusual repository, which only the unit tests cover. The live repository there has an ordinary `.git` folder, and no local file at its root.

  | Start | The write went to | Result |
  |---|---|---|
  | New, no setting | profile path | dialog, "via a symlink" |
  | New, `--settings` with `autoMemoryDirectory` on the physical folder | physical path | no dialog; a `MEMORY.md` already there was read |
  | Born with the flag, bare `claude --resume`, no path in the conversation | physical path | no dialog, "Allowed by auto mode" (the classifier); the mode stayed auto |
  | As above, then `/clear` | profile path | dialog |
  | Flag, `/clear` in the same process | physical path | no dialog |
  | Born with no flag, resumed with the flag | profile path | dialog |
  | As above, then `/clear` | physical path | no dialog |
  | Born with no key, key added in `settings.local.json`, bare resume | profile path | dialog |
  | Running session, key added while it runs | profile path | dialog |
  | Key in `settings.local.json`, new session | physical path | no dialog |
  | Born with the flag, key in `settings.local.json`, bare resume, `/clear` | physical path | no dialog |
  | Key in `settings.json`, untrusted folder, new session | physical path | no dialog |
  | Key in `settings.json`, born with it, bare resume, and that with `/clear` | physical path | no dialog |
  | Flag and `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`, or flag and `autoMemoryEnabled: false` | none | memory stays off; the session did not know a codeword that a session with the flag alone did know |

  **Worked out from the table, not stated anywhere:** a conversation keeps the memory path it began with. Its transcript holds the system prompt as a `prompt_snapshot` attachment (seen), and a resume seems to reuse it. A `/clear` begins a conversation under the settings of the process at that moment.
  **The trust screen:** with the key in `settings.local.json` or in `settings.json`, a tab's folder-trust screen showed no row about memory (seen, the same runs). The text "This folder changes where automatic memory is written" is in the binary, in a `[y/N]` prompt with no screen for another start path (read; not seen).
  **The key in a project file:** the schema's text says `autoMemoryDirectory` is "Ignored if set in projectSettings (checked-in .claude/settings.json) for security". The binary reads it from local and project settings once the folder is trusted, and the runs above agree. The kit's flag does not depend on this. The hand edit in obk-bot-building (#211) does, so a later version that obeys its own text ends that hand edit. **read and seen**
  So the kit names the physical folder on the launch line. Since #752 it is one folder for each bot, `claude-memory/` in the bot folder (ADR 0060). Not checked: other Claude Code versions, and whether a session that the classifier refuses would then ask a person.
- **A memory folder inside the bot folder (#752).** Seen on 2026-11-14 in a fence: Claude Code 2.1.325 by its full path, `-p --permission-mode auto`, a local stand-in for the Messages API on 127.0.0.1 that recorded each request body, `env -i` with a scratch `HOME` and `CLAUDE_CONFIG_DIR` and a dummy key, in a scratch bots repo, with `--settings '{"autoMemoryDirectory":"<bot>/<folder>"}'`. No call left the machine. **verified** (fence)
  - The Memory section of the system text names the folder, and says that it already exists. Claude Code makes the folder at the start, before any write. With `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` it makes none and sends no Memory section.
  - Two Writes into `<bot>/claude-memory/`, `<bot>/memory/`, `<bot>/.memory/` and `<bot>/.claude/memory/` each went through, with no call to the auto mode check. The control, a Write to `<bot>/.claude/ctl` with the folder named elsewhere, was refused: "auto mode could not check some actions". So the exemption for memory files covers a named folder inside the working folder.
  - A new session loaded a `MEMORY.md` that was already in the folder.
  - With a `.gitignore` of `*` in the folder, git listed none of its files, Claude Code wrote and loaded the notes as before, and no request named the `.gitignore`.
  - Not checked here: a real interactive tab under Orca's profile, with the real server-side auto mode. `test/system/memory-write.test.js` holds that at night.
- **A key in a bot's checked-in `.claude/settings.json` is honoured** (seen by kit-dev/architect on 2026-11-14, Claude Code 2.1.325): a new session of a bot whose `.claude/settings.json` names `autoMemoryDirectory` got that folder. **seen**
- **A settings file that does not load does not stop a session, and its memory folder is the default (#782).** Seen on 2026-11-17 in a fence: Claude Code 2.1.326 by its full path, `-p`, a local stand-in for the Messages API on 127.0.0.1, `env -i` with a scratch `HOME` and `CLAUDE_CONFIG_DIR` and a dummy key, in a scratch git repository with the cwd at `<repo>/bots/b1`. No call left the machine. The memory folder was read from the Memory section of the request's system text. **verified** (fence)
  - A user-level `settings.json` with a trailing comma, with a `//` comment, or with mode 000, and a bot's `.claude/settings.json` with a trailing comma: each session ran, and exited 0. Claude Code wrote to stderr: "These settings files did not load, so nothing in them is in effect, including hooks and permission rules. Each loads again once the problem listed for it is fixed:", then the file and "Invalid or malformed JSON", or "Settings file could not be read: EACCES: permission denied". The `autoMemoryDirectory` in the broken file was not used: the memory folder was the default one of the repository, under `<CLAUDE_CONFIG_DIR>/projects/<slug of the repo>/memory/`.
  - So a comment is not valid in a settings file on this version: its parser is as strict as JSON.
  - With the kit's `--settings '{"autoMemoryDirectory":…}'` on the line, each of those sessions got the folder of the flag.
  - With a good user-level file that names `autoMemoryDirectory` and the flag on the line, the flag's folder won. So the kit names no folder when a readable file names one, or it would replace the user's choice.
  - Not seen: an interactive tab, other versions. The kit's own output does not rely on any of this. When the kit cannot read or parse such a file, it names no folder and says so (ADR 0060, #782).

- **Claude Code's own scheduler, which grooming runs on (#237).** A session schedules a prompt with its `CronCreate` tool (`cron`, `prompt`, `recurring`); `CronList` and `CronDelete` list and cancel. From the docs (code.claude.com/docs/en/scheduled-tasks, read 2026-09-25): jobs belong to the conversation and fire only while Claude Code runs and is idle, a fire due while it is busy waits for the turn to end, and missed fires are not made up; a recurring job fires up to 30 minutes after its time and expires 7 days after it was made, firing once more and then deleting itself; a `--resume` or `--continue` restores the jobs that have not expired, and a new conversation starts with none; a fire cannot run a built-in command such as `/clear` or `/compact`, which reaches Claude as plain text; a session holds at most 50 jobs; `CLAUDE_CODE_DISABLE_CRON=1` turns it off. **verified** (docs). The tool's own description in 2.1.282 gives a different jitter, "up to 10% of their period late (max 15 min)", and says a job is "Session-only (not written to disk, dies when Claude exits)"; its `durable` parameter reads "Has no effect — durable persistence is not available" on this account (seen 2026-09-24 by the architect, and 2026-09-25). **verified** (the tool's description)
  How a job is written in the conversation's transcript, seen live on 2026-09-25 (2.1.282, a one-shot probe job made and deleted in a kit-dev session): the call is an `assistant` line with a `tool_use` item `{ name: "CronCreate", input: { cron, prompt, recurring } }`; its answer is a `user` line whose `tool_result` names that `tool_use_id` and whose `toolUseResult` is `{ id, humanSchedule, recurring, durable }`, the `id` 8 characters, with the line's `timestamp`. A `CronDelete` is answered with `toolUseResult: { id }`, and a `CronList` with `toolUseResult: { jobs: [{ id, cron, humanSchedule, prompt, durable }] }`, while the text Claude reads cuts each prompt at about 100 characters with `…`. A call that failed has `is_error: true` on its `tool_result` and a string `toolUseResult` beginning `Error:`. So the kit reads which grooming jobs a conversation holds from its transcript, as it reads usage. **verified** (live)
  Seen live in #237's system test (2026-09-26, Claude Code 2.1.283, Orca 1.4.212, five runs of `test/system/groom.test.js` on throwaway fleets, the grooming session on `sonnet` at `medium`; the fifth passed end to end):
  - **A line typed into the tab is obeyed**, even a long one, which arrives wrapped as pasted text (`<pasted_content …>`): the session called CronList and then CronCreate as `obk groom --on --at` asked.
  - **A fire is written** as a line `{"type":"system","subtype":"scheduled_task_fire"}` and then the job's prompt as a `type: "user"` line with string content, about 60 ms later. All five daily jobs fired 30 minutes after their time, to the second or one second more (the scheduler checks once a second), so the tool's own "max 15 min" is wrong on this version and the docs' 30 is right.
  - **The run uses the session's model and effort**: every assistant line of the fired run had `message.model` `claude-sonnet-5` and `effort` `medium`, the ones on its launch line.
  - **A cross-session message arrives** as a `type: "user"` line whose content begins `Another Claude session sent a message:\n<cross-session-message from="uds:/tmp/cc-socks/<n>.sock" from-name="<the sender's name>" from-mode="prompting">`: `from` is the sender's socket and its name is `from-name`.
  - **A run renews its own job**: it made a new one with the same cron and prompt, and deleted the one that fired, leaving one with a later expiry.
  - **The job survives `obk restart`** (a `--resume`) **and a compact** (`obk groom --compact`, a `compact_boundary` line): CronList answered it after each.
  - **The job survives `/clear`**, against the docs' "a fresh conversation clears them": the conversation the `/clear` began answered CronList with the job made before it. A job lives in the running process, not in one conversation. So the kit reads the jobs from the conversations the current process has had: the book's current one, and back through its `clear` history until the conversation where the process began.
  - **A resume brings back only the jobs of the conversation it resumes.** After a `/clear`, `obk restart` resumed the conversation the clear began, and CronList answered no job: the one made before the clear, still running a moment earlier, was gone. A resume of a conversation that did not begin with a clear brought its job back, as the docs say.
  - **Where a process began is in the transcript**: the kit's SessionStart hook leaves an `attachment` line `{"type":"hook_success","hookEvent":"SessionStart","hookName":"SessionStart:<source>"}` in the conversation, with `startup` on a fresh start, `resume` after `--resume`, `clear` in the conversation a `/clear` began and `compact` after a compact. A bare `claude --resume <id>` typed into the tab after `/exit`, with none of the kit's launch line, as Orca's cold restore starts a session (#318), wrote the same `resume` line.
  **verified** (live). **unverified**: that Orca's own cold restore runs exactly that bare command; it was not triggered, because it means restarting Orca under everyone's tabs.
- **A background shell ends with its tab, and Claude Code tells the resumed conversation only at its next turn (#726).** Seen in kit-dev's architect transcript (Claude Code 2.1.309, 2026-10-23, and again on 2.1.322, 2026-11-09): a shell started with `run_in_background` was running when its tab closed. When the conversation was resumed in a new tab, Claude Code wrote a `queue-operation` line, `"operation":"enqueue"`, whose content is a `<task-notification>` with `<status>stopped</status>` and `<summary>Background shell command didn't finish before the previous session ended</summary>`. The session read it as a `user` line only at its next turn, and a resumed Claude session has no turn until something is typed into it. So `obk restart` types one line into each session whose tab it closed and whose conversation it resumed, when the gate lets the line in. The line tells the session what the restart ended and gives it that turn. `obk unpause` types the same kind of line into each session it took off pause and resumed, since a pause closes the tab too (#732). **seen** (in the transcript). Not checked: Codex's and Pi's background shells at a resume.
- **Claude Code writes a folder it runs in into `~/.claude.json` (#240).** Read in the 2.1.284 binary, with its docs: `projects["<git root, or the folder>"]` is written on every interactive start past the folder trust (on mount and on exit: `lastSessionId`, costs and the like), trusted or not by any setting, and `numStartups` and tip counters change on every start, so the file is never the same after a run. Seen live on 2026-09-28 (2.1.284): a session whose folder trust was left unanswered wrote no key for its folder. Nothing found gives an interactive session trust without writing: `--dangerously-skip-permissions` does not, `-p` is not interactive, `CLAUDE_CODE_SANDBOXED` changes what the session may do, and an ancestor's trust stops at the git root, which a bots folder is. `CLAUDE_CONFIG_DIR` moves both `~/.claude` and `.claude.json`, and the login's keychain item with them. The owner chose (b) on 2026-09-29: after a run, the test runner takes out exactly the keys that run added under its own throwaway folders, from this record and from Codex's `config.toml`, the known writers' included, and names them; everything else in both files stays as it was. It reads, changes and writes each file straight away, through a temp file and a rename. A harness that writes the same file in that moment can lose its own write, or put a removed key back; the owner accepted that race with (b). **verified** (live, the unanswered trust); **unverified** (the rest, read in the binary)
- **A folder whose `.claude/settings.json` pre-approves a permission asks for trust, naming it (#238).** Seen live once, on 2026-09-29 (Claude Code 2.1.284, Orca 1.4.215, `codex-groom-run`'s live run 4): after `obk bot change --allow 'Bash(<kit> temp trust-hooks:*)'` on a throwaway Bot Father, its next new session stopped on the folder trust with `⚠ This folder pre-approves 1 tool permission in .claude/settings.json:`, the rule cut short with `…`, `These will apply without asking. Only proceed if you trust this configuration.`, and the usual ` ❯ No, exit` / `   Yes, I trust this folder`. **seen** (live, developer-1). Worked out, not proven: the rule is what brought the screen up. Runs 2 and 3 of the same test, with no rule, came up in the same kind of fresh folder with no screen, and Claude recorded the folder in `~/.claude.json`, which it does only past the trust. The architect's cleanup of `~/.claude.json` between them removed only entries for folders no longer on disk. **Not known**: whether a folder already trusted is asked again when a rule is added. So the owner's Bot Father may show this screen once after the rule goes on. `codex-groom-run` answers it in its own throwaway tab, and only when the rule named is exactly its own (the architect's ruling on #238).
- **Which allow lists a Claude session reads (#635).** Read in the docs on 2026-10-17 (code.claude.com/docs `settings` and `permissions`), not seen live. `permissions.allow` merges across every scope: the user's `~/.claude/settings.json` (`$CLAUDE_CONFIG_DIR/settings.json` when that is set), the shared `.claude/settings.json` of the session's starting folder only (not the git root's), the local `.claude/settings.local.json`, and managed settings. Since 2.1.211, a session started below a git repository's root reads and writes the local file at the **repository root**, and still reads a legacy one in its starting folder; the local file stays in the starting folder when there is no repository, when the root is the home folder, or when the root, its `.git` or its `.claude` is not the user's. "Yes, and don't ask again" writes there. `~/.claude/settings.local.json` is read only by a session started in the home folder. Matching: `Bash` and `Bash(*)` match every command; `Bash(x:*)` is `Bash(x *)`, which matches `x` and `x <anything>`; any other `*` matches any text, spaces included. So `Bash(obk:*)` matches `obk run --timeout 300 -- sh -c …`. The managed settings files are `managed-settings.json` and then each `*.json` in `managed-settings.d/`, not hidden, in alphabetical order, in `/Library/Application Support/ClaudeCode/` on macOS and `/etc/claude-code/` on Linux and WSL (the `managed-settings` page, 2026-10-17). Health names each rule in these files that lets `obk run` run any command. Managed policy can also come from MDM or the claude.ai console, which no file shows, so health cannot see a rule there. **read in docs**
- **The system prompt and what each switch does (#751).** Seen with Claude Code 2.1.325 on 2026-11-14, against a local stand-in for the API that recorded each request body and made no call to Anthropic: `claude -p` and interactive runs under a pty (not in Orca), with a scratch `HOME` and `CLAUDE_CONFIG_DIR` and a dummy key, in a copy of kit-dev's bot folder. Parts are named here by heading or tool name only; the text is Anthropic's.
  - **What a request holds.** `system` is three blocks: a billing line, an identity line, and the main text (sections `Harness`, `Session-specific guidance`, `Memory`, `Environment`, `Context management`, and on Fable 5.2 also `Finishing work` and `Memory, notes and feedback`, plus unheaded paragraphs). The first user message holds the instruction files (`CLAUDE.md`, or `AGENTS.md`, and `MEMORY.md`), the attribution reminder and the start prompt. A second message, of role `system`, holds the environment, the names of the deferred tools, the agent types, the skill listing, MCP servers' instructions and the date. On the kit-dev architect copy (Fable 5.2, interactive), in characters: main text 12,785; instruction files 25,503; start prompt 6,438; environment message 14,128; 15 tools sent at once 65,256, of which Artifact is 25,764. Real fleet sessions also carry a `Claude in Chrome browser automation` section and a larger Artifact text from the account. The main text depends on the model. `-p` differs from an interactive session (another identity line, 12 tools). **verified**
  - **`--system-prompt` and `--system-prompt-file` replace the main text only.** The identity line, the instruction files, `MEMORY.md`, the environment message, the skill listing, the tools, the hooks and their output all stay. A tool's own paragraph is still added after the replaced text (Artifact's), unless the tool is removed. The `Memory` section goes with the main text: the session still sees `MEMORY.md` but not how to save a memory. `--exclude-dynamic-system-prompt-sections` is ignored with a replaced text. **verified**
  - **The file is read once for each process.** `/clear` and `/compact` in the same process keep the text the process started with, even when the file changed. **verified**
  - **The snapshot (`--system-prompt-snapshot`, on by default) keeps the recorded text for the whole conversation until a compaction.** A resume with another text, and a bare `claude --resume <id>` with no flag, both get the recorded text. After a compaction the next request records the running process's text, and a later bare resume gets that. With the snapshot off a resume takes its own launch's text, and records nothing, so a later bare resume gets the old record or, with none, the harness's own text. A compaction made by a process whose last request is the compaction itself leaves no record, and a later bare resume then gets the harness's own text. Within one process the text is byte-identical from request to request. **verified**
  - **Every transcript records the text.** An `attachment` line of type `prompt_snapshot` holds `systemPrompt` as a list of sections (and, on a later line, the tools), and an `api-request-shape` line holds `system` and `tools`, with the version. Seen in the probes and counted in a real kit-dev transcript. **verified**
  - **Which switch takes text out of the request.** `--disallowedTools <Tool>`, a `permissions.deny` entry with a tool's name, and `--tools <list>` each remove the tool and its text; a removed SendMessage also shortens ListAgents' text. MCP tools are deferred, so only their names and the server's instructions are in the request: a deny of the server's name (`mcp__<server>`) removes the names and leaves the instructions; `--disallowedTools mcp__<server>__<tool>` left the name in. With Claude Code's own main text, `--disallowedTools Artifact` also drops the Artifact paragraph from the main text. A tool name that the version does not have prints a warning that the deny rule matches no known tool, and the session starts; a skill name in `skillOverrides` that the version does not have is ignored. `skillOverrides` with `"off"` removes a built-in skill from the listing. Turning off the `workflow-authoring` skill while the Workflow tool stays puts that skill's text into the tool's description (5k to 22k). `--disable-slash-commands` removes the Skill tool and every skill, the bot's own too, and grows Workflow the same way. **verified** Not seen, because the scratch config has no account: what removes the Chrome section and the claude.ai connectors (`--no-chrome`, `--strict-mcp-config`). The binary names 129 `CLAUDE_CODE_DISABLE_*`, `CLAUDE_CODE_ENABLE_*` and `ENABLE_CLAUDEAI_MCP_SERVERS` variables; none is documented in `claude --help`, and none was tried. **read**
  - **Claude Code reads `AGENTS.md` with no `CLAUDE.md` beside it.** In a copy of the bot folder with no link, the instruction files held `AGENTS.md`. `claudeMdExcludes` with the paths of both files stops them loading, for the session and its subagents; `MEMORY.md` still loads. **verified**
  - **What does not depend on the main text.** A subagent has its own built-in text (about 3k), whatever the main text is, and gets the instruction files. A SubagentStart hook's `additionalContext` reaches the subagent. The auto mode classifier that runs in the client (seen because the stand-in is a gateway) has its own prompt (about 139k) and never gets the main text; it gets the instruction files as the user's instructions, and `autoMode.environment` from settings. It gets neither a SessionStart hook's `additionalContext` nor the text of `--append-system-prompt-file` (2.1.325, a stand-in API, 2026-11-15). Each main request also carries a `safeguards` field with a `classifier_context`: the permission mode, the permission rules and where each comes from, the trusted directories, the auto mode lists and environment, and the git state (seen by field name in the stand-in's records). That a check on the real API's side reads it is worked out from the name; what such a check reads of the main text is not known. The compaction request has its own instruction, and the message after a compaction does not give the start prompt again. A SessionStart hook fires on `clear` and on `compact`, the automatic compaction included, and its output lands in the context once. After a compaction the first message (the start prompt) is gone from the context; the summary holds only the model's account of it. The instruction files are read again from disk on `/clear` and after a compaction. **verified**
  - **A real `CLAUDE.md` file beside `AGENTS.md` wins.** With a real file, not a link, beside `AGENTS.md`, the instruction files held `CLAUDE.md` only. **verified**
  - **The settings keys `systemPromptFile`, `appendSystemPrompt` and `systemPrompt` do nothing** in a project `.claude/settings.json`: the request held the harness's own main text. Only a launch flag sets the system text. **verified**
  - **`--append-system-prompt-file` adds its text after the main text.** Alone, the request held the harness's own main text, then the appended text. With `--system-prompt-file`, it held the file's text, then the appended text. `claude --help` says that the snapshot records the appended text too. **verified** (the order); **read** (the snapshot)
  - **A built main text, given back by `--system-prompt-file`, reaches the request with the parts that Claude Code adds by itself after it (#769, #784).** A record's first `prompt_snapshot` holds the main text as a list of sections; joined with a blank line, they are the request's main text byte for byte, the appended file the last section. With the kit's text built from such a record (two units cut in `-p` on Opus, five in an interactive session on Fable) and given by `--system-prompt-file` with the appended file, the request's main text was the built text, then the appended text, with no cut unit and no boundary marker. In the interactive session, Claude Code also put the Artifact tool's paragraph between the two, as it does for a tool that is there after a replaced text; the original held it too. 2.1.325, a stand-in API, 2026-11-15. **verified**
  - **What Claude Code adds by itself after a replaced main text (#784).** Seen with 2.1.325 on 2026-11-16. Live, on the account, in Orca, with the kit's line (`test/system/claude-added-parts-live.test.js`, one bot for each of Fable 5.2, Opus 5.5 and Haiku 5.5): after the kit's main file and before the appended file, Claude Code added the WebSearch tool's paragraph (423 characters) and the Chrome extension's section (4,107 characters), the same sums for the three models. The own text of each model held both, so a file that kept them gave the session each two times (the live check of #769 failed on it). Fenced, with a tiny replaced text and the stand-in API, Claude Code added only the Artifact tool's paragraph (965 characters, the same sum for the three models): the stand-in is not the first-party API and the fence has no Chrome extension, so WebSearch and Chrome do not come up there. That fenced paragraph is not the live one. In the live probe of 2026-11-17 (Claude Code 2.1.326), the `claude-haiku-5-5` bot that keeps `Artifact` got the Artifact paragraph two times, as 672 characters with sha256 a3e26a60b7fb5cd5ce107e95443772918add7de5920441404968aacbc2bba839 (#793). The live baseline of #751 (2.1.325, Opus 5.5) gives the same size, 672 characters, with no sum. The 965-character paragraph was seen only fenced, on 2.1.325, and these notes did not keep its sum. Which parts come back depends on the model, the version and the session's tools; the kit's recipe names in its `back` list those that do not guard safety (WebSearch; not the Chrome section, which limits the use of the user's existing tabs), and the live probe gives their sums for a new version. **verified**
  - **The Artifact tool's text names its skills and its other tools, and gives no stand-in for a skill that is turned off (#781).** Read by names and sizes in the fleet's own records, Claude Code 2.1.301 to 2.1.327, on 2026-11-18. The `Artifact` tool's description (19,000 to 21,000 characters) tells the session to load `artifact-design` before it writes a page, and `artifact-capabilities` for a page that takes input, keeps data or uses a device. It names `artifact-capabilities` also when that skill is cut: in a 2.1.327 record of a bot that kept `Artifact` and `artifact-design` only, the listing did not hold `artifact-capabilities`, and the description named it. When the session has `ArtifactComments` and `ArtifactData`, the description names them as the tools that take its comment and data actions, and their own descriptions (4,000 to 5,000 characters) name `Artifact`; in that 2.1.327 record, which had neither, the description named neither. It does not name `artifact-diagramming`. Of the other default cuts, only the listing entry of `artifact-capabilities` and the body of `artifact-diagramming` name another one, `Artifact`. In four records of the #784 live bot that kept only `Artifact` (2.1.326 and 2.1.327), the Skill tool was there and `artifact-design` was not in the listing, and the tool's description held no page rules in its place. **verified** The 2.1.327 binary adds the page rules to the tool's description only when the session has no Skill tool at all, so a skill that `skillOverrides` turns off does not start it, unlike the Workflow tool. **read**
  - **The name `ArtifactCheck` is in no session's tools, only in the agent types' lists (#812).** Read by names and sizes in the fleet's own records, Claude Code 2.1.281 to 2.1.330, 30 days back, on 2026-11-21. No record holds `ArtifactCheck` in an `api-request-shape` tool list, in an attachment's tool list or in a `deferred_tools_delta`. The name is only in the agent listing, in the "All tools except" list of the `Explore` and `Plan` agent types, beside `Artifact`, `ArtifactComments` and `ArtifactData`. That list is the same in sessions that have the Artifact tool and in sessions that do not, so the kit's deny of the three does not take their names out of it either. **verified** In the 2.1.330 binary, `ArtifactCheck` is a tool of the Artifact family: its table of Artifact names holds the four names, and `ArtifactCheck` takes the Artifact tool's `verify` and `preview` actions. The fleet's sessions are not offered it. **read** So the default cut list does not name it: a deny of it removes nothing today, and the name in the agent listing costs about 15 characters in each of two lines. When Claude Code would offer the tool is not known. `test/system/claude-added-parts-live.test.js`, which runs for each new Claude Code version, prints an `artifact-family` line for each session: the tools of the Artifact family that the session was offered and that the default cut list does not name. The line fails nothing.
  - **What the SessionStart hook is told, and what an allow rule changes (#769, PR #783).** Seen with 2.1.325 on 2026-11-15, against the local stand-in, interactive under a pty, with a hook that saved its input. The input holds `session_id`, `transcript_path`, `cwd`, `hook_event_name`, `source`, and on `startup` only also `model`. On `clear`, a plain one and one after `/model`, and on `resume`, it names no model. `/model <id>` sets the model for the next requests and saves it as the default in the user's `settings.json`; the record then names the new model, in a `model` attachment (`identity.modelId`) and in each assistant message. In `-p` mode, one allow rule, three allow rules, an ask rule and a pattern deny rule (`Bash(rm:*)`) in the project's `settings.json` each left the main text and the tool list byte for byte as with none. With `--model claude-opus-5-5` on the line, a user's `settings.json` with another default `model` (Fable, Haiku) or none gave the same main text and tools, and the request ran on Opus; with no `--model`, the default `model` decided the request's model and its text. **verified**
  - **A SessionStart hook's parent process is the Claude Code process.** `ps -o args= -p $PPID` from the hook showed the `claude` launch line, in print mode and in an interactive session. After a launch with `--append-system-prompt-file`, the line held the flag on `startup` and `compact`. After a bare `claude --resume <id>` of that conversation, it held no flag on `resume`, `clear` and `compact`. **verified**
  - **A bare resume keeps the appended text only until a compaction or a `/clear`.** In an interactive session resumed with no flag, the requests held the recorded appended text until `/compact` or `/clear`, and none after either. **verified**
  - **On the real account (#751, night probes).** Seen with Claude Code 2.1.325 on 2026-11-15, model `claude-opus-5-5`: interactive runs under a pty (not in Orca), with the real `HOME` and the fleet's Orca Claude profile, in an empty scratch folder outside any repo. One short request each. Read from each run's transcript as sizes in characters, counts and names only.
    - **The baseline.** The main text is 15 parts, 13,526 characters, with a `Claude in Chrome browser automation` section of 4,107 and a 672-character paragraph of the Artifact tool. 16 tools go in full; the largest is `Artifact` (a description of 21,848 and a schema of 15,300), and `advisor` is there as a tool the server runs, with no description. 52 deferred names: 20 of the Chrome server, 8 of the Claude Docs connector, 2 of the Google Drive connector, 1 of a plugin's server (`easel`), and `ArtifactComments`, `ArtifactData` and `DesignSync`. MCP instructions come from three servers: Chrome (1,022), Claude Docs (1,893) and `easel` (80); Google Drive gives none. The skill listing names 34 skills, `artifact-design`, `artifact-diagramming`, `artifact-capabilities` and `claude-in-chrome` among them. **verified**
    - **`--no-chrome`** removes the Chrome section, the 20 Chrome names, the Chrome server's instructions and the `claude-in-chrome` skill. Nothing else changes. **verified**
    - **`--disallowedTools Artifact ArtifactComments ArtifactData`** removes the Artifact tool, its paragraph in the main text and the two deferred names. The three `artifact-*` skills stay in the listing; a skill's own `skillOverrides` entry takes it out (seen in the stand-in, #767). **verified** (the deny)
    - **`--strict-mcp-config`** removes the two claude.ai connectors: their 10 names and the Claude Docs instructions. Chrome and the plugin's server stay. **verified**
    - **`--disallowedTools mcp__claude_ai_Claude_Docs mcp__claude_ai_Google_Drive`** removes the 10 connector names and leaves the Claude Docs instructions, as in the stand-in runs. **verified**
    - **`ENABLE_CLAUDEAI_MCP_SERVERS=false`** in the environment removes the two claude.ai connectors, their names and the Claude Docs instructions, as `--strict-mcp-config` does. **verified**
    - **`--disallowedTools advisor`** removes nothing: the `advisor` tool is still sent, at the same size. **verified**
    - Not checked here: `--remote-control`, which would connect the session to the account.
- **A shell copy of a saved tool result can stop a tab on a permission dialog (#763).** Claude Code saves a large tool result (a big shell output, or a binary file such as a PDF that WebFetch fetched) as a file in a `tool-results/` folder beside the conversation's transcript, outside the work dir. Read in this machine's transcripts under `~/.claude/projects` on 2026-11-17. Four calls stopped on a dialog that a person had to answer: each a plain `cp` of a saved file into a scratch or work folder, with the source named through the Orca Claude profile (`<profile>/home/projects/…`, a link to `~/.claude/projects`): two in kb research work on 2026-11-02 and two in kit-dev study work on 2026-11-14. The same kind of `cp` through the profile path passed 3 times on 2026-11-14, so a copy can stop, not always does. Shell reads of saved files (grep, sed, cat, pdftotext) passed in about 130 calls, by both spellings of the path. Copies named through `~/.claude/projects` passed 13 times, none stopped, but all were in October on older versions. So whether the link is part of the cause is not settled (compare the write through a link, above). The harness's own messages agree with the kit's rule: the note on a file WebFetch saved names Read as the way to open it, and the note on a large shell output names only where it was saved. The Read tool opens a saved file, PDFs included, with no dialog. **seen on disk**. Codex's records on this machine (3.4 GB) hold no saved tool result of Codex's own, and Pi's hold none; whether either one saves large results to a file was not checked in their code or docs. The kit's `limits` unit tells every bot and its helpers to use the harness's read tool on such a file.
- **Which instruction file Pi and Codex read (#751).** Pi 1.3.0 reads one context file for each folder: the first of `AGENTS.override.md`, `AGENTS.md`, `AGENTS.MD`, `CLAUDE.md` and `CLAUDE.MD` (`loadContextFileFromDir` in `dist/core/resource-loader.js` of the installed package). So Pi never reads a `CLAUDE.md` beside an `AGENTS.md`. Codex 0.169.0 names `AGENTS.override.md` and `AGENTS.md` for project instructions, and no `CLAUDE.md`; it reads more names only through `project_doc_fallback_filenames`. **read** (Pi in the installed code; Codex in the binary's strings, not run)

## 3. Codex CLI

- Launch flags (**verified** from `codex --help` on 0.155.1): `--approve-for-me` (automatic review, workspace-write sandbox), `-a/--ask-for-approval on-request|never`, `-s/--sandbox read-only|workspace-write|danger-full-access`, `--dangerously-bypass-approvals-and-sandbox`, `-C/--cd <dir>`, `--add-dir <dir>`, `-c key=value`, `codex resume <id>`.
- **Codex 0.157 shares one background server between its sessions by default, and the kit starts Codex without it.** `codex features list` reports `daemon_auto_start experimental false` on 0.156.1 and `stable true` on 0.157.1. **verified** (both versions on this machine, 2026-09-26). On 0.157.1 a bare `codex resume <id>` typed into a tab failed once in two tries with `Error: Cannot use the shared background server: Experimental feature request failed. To work without the background server, rerun the same command with --no-daemon`, and the same resume with `--no-daemon` came up (developer-2, #318's live runs, 2026-09-26). **seen** (live, once). `--no-daemon` ("Run without the shared background server, even if it is already running") is accepted by `codex` and `codex resume` on 0.156.1 and 0.157.1, and 0.155.1 refuses it with `unexpected argument '--no-daemon'`. **verified** (from each version's parser). So every Codex launch line the kit types carries `--no-daemon`, which on 0.157 is how 0.156 ran by default, and the kit needs Codex 0.156.1 or newer (#330). Orca's own cold restore types a bare `codex resume <id>` (section 1), so it can still meet the error on 0.157. `obk health` names a session the kit's line did not start, and `obk restart` brings it back on the kit's line.
  **A command run through the shared server carries the tab of the session that started it (#408).** Seen by kit-dev/architect after a machine restart (2026-09-27, Orca 1.4.214, codex-cli 0.157.1): Orca brought three Codex sessions back as bare `codex resume <id>`. The shared server's processes (`codex app-server --listen` and its children) all carried one session's `ORCA_TAB_ID` and terminal handle, and another of those sessions, whose own process had its own tab id, reported that the commands it ran saw the first one's. After `obk restart` of that second session, its new Codex (with `--no-daemon`) stopped at "This conversation is open in another app. Close it there and press R to continue here.", and `lsof` showed the server, a child of the first session's restored Codex, still holding its rollout. **seen** (live, by the architect). A tool command of `codex exec` (0.157.1, no server) inherits Codex's own environment whole (`OBK_TAB_SHELL`, `ORCA_TAB_ID` as given) and adds `CODEX_THREAD_ID` and `CODEX_SESSION_ID`, both the conversation id, `CODEX_SANDBOX=seatbelt` and `CODEX_VERSION`. **seen** (live, developer-1, a scratch folder, 2026-09-27). So the kit's launch-line mark reaches the commands of a Codex it started, and that Codex never uses the shared server; a command with no mark in a Codex session's tab cannot be taken to be that session, and the kit refuses to take its caller from the tab. Not seen: which environment the server gives a hook.
  **Whether a restart frees a conversation the server holds depends on whether the server is still the child of the Codex that started it.** In the real case above, the server was a direct child of the first session's restored Codex (ppid 1324), and when that session was restarted the server went with it; the second session then came back after one retry. **seen** (live, by the architect). In the kit's system test (`test/system/restored-codex-caller.test.js`, 2026-09-28, the same versions), the server started by a bare resume ran as `codex app-server --listen unix:// --managed-daemon` under pid 1, with a `codex app-server daemon pid-update-loop` beside it; after `obk restart` of both sessions, one came back at "This conversation is open in another app" and stayed there through one more restart of it alone. **seen** (live, developer-1). `codex app-server daemon stop` ended that server (`{"status":"stopped"}`) but not the updater helper, which Codex records in `~/.codex/app-server-daemon/daemon-updater.pid` and which no command of Codex's ends; a later run's server reused the running helper rather than starting another. **seen** (live, developer-1). In a later run both sessions came back at "open in another app" after the restart, and `codex app-server daemon stop` followed by `obk restart` of each brought both back ready, with the kit's commands working in them. **seen** (live, developer-1, 2026-09-28). So the kit's advice leads with the stop, once every session using the server is back on the kit's line, and warns that it stops the server for everything using it. The kit does not run it itself.
- **Codex fires SessionStart for a resumed conversation only at its first turn, and Orca lists the pane only then (#226).** Seen live twice on 2026-09-28 (codex-cli 0.157.1, Orca 1.4.215, Claude Code 2.1.283 as the control; `test/system/codex-resume-listed.test.js`): after `obk restart` of a Codex session whose conversation was in the book, a SessionStart hook in the bot folder did not run, and `orca worktree ps --json` listed no agent for the project, for 45 s and more. One typed line later the hook ran with `source: "resume"` about 2 s after it, and the pane was listed with `agentType: "codex"` about 5 s after it. A resumed Claude session's hook ran at the resume (+3 s) and it was listed at +4 s, with no line. Orca's `agentIdentity` named `codex` 7–11 s after the restart, before any hook, from the tab's title. The agent row names neither the bot nor the session: `displayName` and `taskTitle` are null for both harnesses. So the kit types one line into a Codex session it has just resumed (#226, the owner's decision of 2026-09-24), through the gate every typed line goes through, and reports `listLine`. **verified** (live, twice)
- `-c model_reasoning_effort=<effort>` and `-c model_context_window=<n>` are taken as written, with no quotes of their own: a value that is not TOML is used as a raw string. **verified** (live on 0.155.1: `codex exec --skip-git-repo-check --strict-config -c model_context_window=200000 -c model_reasoning_effort=low` ran, and the header printed `reasoning effort: low`; `--strict-config` would have refused a key it did not know).
- A prompt given as a positional argument (`codex [options] -- '<prompt>'`) is run as the session's first message, after the trust question is answered. `--` is needed: `codex` exits 2 with `unexpected argument` on a prompt that starts with a dash. **verified** (live, and against 0.155.1's parser)
- `-c model_context_window=<n>` really reaches the session: the rollout's `token_count.info.model_context_window` follows it, at 95% of the number given — 123456 came back as 117283, 200000 as 190000, and a session with no override as 258400, which is 95% of gpt-6-astra's own 272000. A value that is not a whole number is refused by Codex itself, at startup: `invalid type: string "1m", expected i64`. **verified** (live, 0.155.1)
- Approval levels: `auto` = `--approve-for-me`; `ask` = `-a on-request`; `dangerously-skip` = `--dangerously-bypass-approvals-and-sandbox`. In `auto` the sandbox limits writes to the launch folder plus `--add-dir`; network and outside commands (`orca`, `gh`, `git fetch`) go through the auto reviewer.
- **The Orca CLI does not reach Orca from inside a Codex session at the kit's default approval level, and one Codex setting changes that.** Run through the kit on 2026-09-21 (Codex 0.155.1, Orca 1.4.205), the bot writing down what it got. Plain `--approve-for-me`: `orca status --json` runs and exits 0 but answers `"app": {"running": false, "pid": null}` and `"runtime": {"state": "stale_bootstrap", "reachable": false, "connectionState": "disconnected"}`, and `orca orchestration check --terminal $ORCA_TERMINAL_HANDLE --peek --json` is refused with `runtime_unavailable: Could not connect to the running Orca app` (exit 1). The same bot at the same approval level with `-c sandbox_workspace_write.network_access=true` answers `"app": {"running": true, "pid": 15485}`, `"runtime": {"state": "ready", "reachable": true}`, and the mailbox check answers `ok: true` (exit 0). So the calls the kit makes are refused without that switch and succeed with it, and the kit sets it for Codex sessions. **verified** (live)
  **It is the sandbox that decides, not the approval level.** Run on 2026-09-23 (Codex 0.155.1, Orca 1.4.207) with `codex exec` in throwaway folders, each asked to run `orca status --json`: the `workspace-write` sandbox with the switch reached Orca (`reachable: true`), the same sandbox without it did not (`false`), and `--dangerously-bypass-approvals-and-sandbox` with the switch reached it too, so the switch is accepted and harmless where there is no sandbox. The approval policy only decides who says yes to a command. So the switch goes on every Codex session, as ADR 0015 says (#176). At `ask` the kit passes only `-a on-request`, so the sandbox is whatever the user's own Codex config says: `danger-full-access` on this machine, `workspace-write` by Codex's own default. **verified** (live)
  **Codex's folder trust in a subfolder of a git repo is given to the repo root**: its question says "Trusting will apply to the repository root". A bot folder is always inside the bots repo, so one trust answer covers every bot folder on that machine. **verified** (live, 2026-09-23, Codex 0.155.1)
- **A Codex session at the kit's default level cannot start a Codex of its own.** Inside `--approve-for-me` (with the network switch above), `codex exec --skip-git-repo-check '…'` exits 1 at once: `WARNING: proceeding, even though we could not create PATH aliases: Operation not permitted (os error 1)` then `Error: failed to initialize in-process app-server client: Operation not permitted (os error 1)`. No rollout is written. At `--dangerously-bypass-approvals-and-sandbox` the child runs and is on record. So a Codex child that takes over the book's conversation needs a session outside the sandbox. The system test for it runs its Codex bot at that level (#163). **verified** (live, 2026-09-23, Codex 0.155.1)
  **What those runs do not establish**, said here because the first version of this note claimed more than they show (review of PR #132). They do not establish *why*: the `task_name_for_pid` line the CLI prints is in the **successful** run too, so it is not the cause of the failure, whatever it is. And they do not exercise Codex's own approval or escalation path: the command exits 0 carrying JSON that says the runtime is not there, so there is nothing for Codex to escalate, and what a Codex session would do with a command it did consider blocked is untested. The finding is about the answer the kit's own calls get, not about the whole of what auto mode can be made to do.
- The owner's global `~/.codex/config.toml` sets `approval_policy = "never"` and `sandbox_mode = "danger-full-access"`. Pass explicit flags per session so this does not leak into bots.
- Instructions: `AGENTS.md` from the project root down to the working directory; discovery stops at a git root, which is why sessions start at the bot home. 32 KiB cap. **verified** (docs)
- **Memories are the user's, not a project's.** Codex keeps them in `~/.codex/memories/` (`MEMORY.md`, `memory_summary.md`, `raw_memories.md`, `rollout_summaries/`), written from past sessions and consolidated by Codex itself. `codex features list` reports `memories  stable  false` on 0.155.1, and this machine also sets `[memories] generate_memories = false` and `use_memories = false`. There is no folder per project, so a Codex bot cannot have a memory of its own: turning memories on for its sessions (`-c features.memories=true` and the `[memories]` keys, as extra arguments) lets it read and add to the one store every Codex session of the user shares. **verified** (on disk and from `codex features list`, 2026-09-23, 0.155.1); how Codex consolidates is its own and not observed here.
- Skills: `.agents/skills` in the cwd and parents up to the repo root; `$HOME/.agents/skills`. Symlinks are followed. "Codex detects skill changes automatically. If an update doesn't appear, restart Codex." User-only invocation needs `allow_implicit_invocation: false` in the skill's `agents/openai.yaml`. **verified** (docs)
- **A skill added while a session runs: Claude Code needs the skills directory to have existed when the session started; Codex picks up a directory made later, at least once.** Checked live on 2026-09-22 (Claude Code 2.1.280, Codex 0.155.1) for issue #157, adding a skill through `obk skills add` and `skills build` to sessions already running.

  **Claude Code, verified.** In a `.claude/skills` that was there at start, the Skill tool loaded the new skill (`Successfully loaded skill`). Where the directory was made after the session started, the Skill tool refused it: `Unknown skill: <name>`. That refusal comes from Claude Code's own skill registry, not from the model, so it is the harness saying it never registered the skill. So "skill directories are watched" (section 2) holds only for a directory that existed when the session began. **verified** (live)

  **Codex, not the same, and not fully settled.** Codex's own rollout is the evidence here, not what the model answered. A bot started with no `.agents/skills` was given a skill mid-session. At the start of the next turn the rollout carries a fresh `<skills_instructions>` catalog that lists the new directory and the skill, and the model loaded it (`cx-without-probe`, 23:34:23Z). The reviewer of #157 saw the same thing independently on unchanged `main` (`cold-codex-probe`, a catalog update at 01:38:36Z). So Codex does register a skills directory created after the session started, and "Codex needs the directory at start" is **not** true. **verified** (live, twice)
  One thing did not follow the same way, once. A *second* skill added to that same late-made directory got no catalog update before the next question, and the model said it did not know. With the directory present from the start, a later second skill was registered and chosen from its description. That is one observation each way: enough to suspect Codex rescans a late-made root once and does not watch it afterwards, which would fit its docs ("if an update doesn't appear, restart Codex"), and not enough to state it. **unverified**

  What the kit does about it: every bot has both directories from the start (#157). That is what Claude Code needs, and for Codex it is at worst harmless and plausibly what keeps a second skill visible.
- **With `.agents/skills` there from the start, Codex takes a skills change at the start of its next turn, resumed or not, and not in the middle of a turn.** Codex has no reload command: `/skills` only lists skills and turns them on and off. Seen live on 2026-09-24 (Codex 0.156.1, Orca 1.4.209), with the rollout as the evidence:
  - A fresh session: after one turn, a skill was linked in. The next turn's rollout carries a new `<skills_instructions>` catalog that lists it.
  - The same conversation after `/quit` and `codex resume <id>`: one skill linked in and another taken away between turns. The next turn's catalog lists the new one and not the old one, and asked to use the new skill, the session read its `SKILL.md` and followed it.
  - **The model's own account of its catalog is not evidence.** Asked for its `zq-` skills in that same turn, the resumed session answered `NONE` while the catalog it had just been given listed one.
  - An edit to a linked skill's body was read at the next use, since the model reads `SKILL.md` from disk. The edited description did not reach the catalog: no new catalog came at the next turn, and the old description stayed. That is one sample.
  - The report behind #231, read afterwards from the reviewer's own rollout (resumed, `.agents/skills` there from the start): the catalog lacked `obk-bot-building` until 03:45:23Z and had it from then on. The answer "absent from this session's catalog" came during a long turn that began before the link was made. At the next turn the model said the skill was "now in this session's skill catalog". So that session was not a miss. The skill arrived at the start of the next turn.
  So the kit types nothing into a Codex tab when skills change. It says the change arrives at the start of the next turn, that a restart makes a skill appear if it is still missing then (Codex's own docs), and that meanwhile the session can read the skill's `SKILL.md` by its path. **verified** (live)

- **Rules: a bot folder's `.codex/rules/*.rules` is read by the TUI the kit starts there**, below the bots repo's git root. The form is `prefix_rule(pattern=["word", …], decision="allow"|"prompt"|"forbidden")`, one command's leading words per rule, and `codex execpolicy check --rules <file> -- <command>` answers which rules match. Seen live on 2026-09-26 (Codex 0.157.1, Orca 1.4.212, #354), with the rollout and the disk as the evidence: in a kit-made throwaway fleet, a session on the kit's `auto` launch line (the rollout's `turn_context`: `on-request`, `auto_review`, `workspace-write`), with a hand-written `<bot>/.codex/rules/obk.rules`, had `echo obk-forbid-probe` rejected ("policy forbids commands starting with `echo obk-forbid-probe`"), ran a `touch` of a file outside every writable root that an `allow` rule named (the file was made, with no review), and had the same `touch` of another file, which no rule named, stopped by the sandbox (`Operation not permitted`, no file). `codex exec` in a folder two levels below a git root read that folder's rules too, and the same run without the file ran the echo. **verified** (live). So an `allow` rule runs its command **outside the sandbox**, without the reviewer. developer-1 saw the same for `codex exec` the same day: an allowed `curl` reached the network that the sandbox had refused it without the rule.
  **The sandbox reads everywhere and writes only the bot folder, `/tmp` and `$TMPDIR`**: the same rollout's `permission_profile` gives the root `read` and those three `write`, and the bot folder's own `.codex` `read` only. **verified** (read in the rollout)
  **What the sandbox does to the kit's writes beside the bots folder (#534).** Probed on 2026-10-10 with `codex sandbox -P :workspace -C <bot folder> -- node <probe>` (codex-cli 0.162.0, a scratch folder outside `/tmp`, no Orca): a write or `mkdir` in `<bots>.messages/` gets `EPERM`; a new SQLite file in `<bots>.locks/` fails to open ("unable to open database file"); an existing one opens read-only without an error, and its `BEGIN IMMEDIATE` passes while a process outside the sandbox holds that lock. So a lock a Codex session took in its sandbox excluded nobody, with no error. guanxi's architect hit the `EPERM` on a long message's body the same day, though its `obk.rules` allows `obk message send`: its rollout shows the send ran inside a script tool, so an `allow` rule is no sure road out of the sandbox. The kit now keeps each bot's message bodies, start prompts and locks in a folder of the bot's own in `<bots>.messages/`, `<bots>.prompts/` and `<bots>.locks/`, names those three with `--add-dir` on every Codex launch line, and opens a lock file for writing before SQLite does, so a lock it cannot write is an error. **verified** (probe); the `--add-dir` road through the kit: see `test/system/codex-sandbox-writes.test.js`. The bot's turn at its `bot.yaml` (#595) is a lock there too, `<bots>.locks/<bot>/<bot>.bot.lock`, beside the book's: `session add`, `permission allow` and the other commands that change `bot.yaml` take it, so they make that folder before `up` does, and a Codex session reaches it through the same `--add-dir`.
  **Which rules files a Codex session reads (#635).** Read in the source at tag `rust-v0.163.0` (commit 83086188), not seen live: `core/src/exec_policy.rs` loads `<layer folder>/rules/*.rules` for each enabled config layer, low to high: `/etc/codex/rules`, `$CODEX_HOME/rules` (default `~/.codex`), and the `.codex/rules` of every folder from the project root down to the session's folder (`config/src/loader/mod.rs`); the project root is the nearest folder with `.git`, and a `.codex` that is `$CODEX_HOME` is skipped. An untrusted project's layers are left out. "Always allow" appends a `prefix_rule` to `$CODEX_HOME/rules/default.rules` (`execpolicy/src/amend.rs`). In `prefix_rule`, any element of `pattern` may be a list of alternatives, `decision` is `allow` when it is left out, and the strictest matching rule wins; a first word is matched exactly. Health names each allow rule in these files that lets `obk run` run any command. It reads comments and calls of `prefix_rule`, `host_executable` and `network_rule` whose arguments are literals, with the pattern and then the decision by place or by name, and says it cannot tell for anything else in a file, such as a pattern kept in a variable or a string with an escape: a rules file is Starlark, and the kit does not evaluate it. Each element of a pattern is one word, matched exactly, so a word with spaces in it is one word. Checked with `codex execpolicy check --rules <file> obk run --timeout 300 -- sh -c true` (codex-cli 0.163.0, 2026-10-17): a call over several lines with a comment inside, and a pattern kept in a variable, are both `allow`; a rule only in a comment matches nothing; a `decision="forbidden"` wins over an `allow` in the justification's text; `prefix_rule(["obk"], "forbidden")` is forbidden; `"\x6fbk"` is read as `obk`; a pattern word `"run --timeout 300 -- sh -c"` matches nothing for `obk run --timeout 300 -- sh -c true`. **read in source**; those cases **verified** with `execpolicy check`
  **Codex ignores an untrusted project's `.codex/` layers, rules included** (its advanced-config docs: "ignores project `.codex/` layers, including `.codex/config.toml`, project-local hooks, and project-local rules"). Not tried live: `codex exec` writes `trust_level = "trusted"` into `~/.codex/config.toml` for the folder it runs in, even one under `$TMPDIR` that nothing trusted before (seen 2026-09-26, 0.157.1), so it cannot run in an untrusted project, and a `-c projects."<folder>".trust_level="untrusted"` did not stop the rules either. The TUI's trust screen offers only to trust or to quit, so a kit session is always in a trusted project. **verified** (docs); **unverified** (live)
  **A review by Codex's automatic reviewer is a conversation of its own**: a rollout whose `session_meta` carries `thread_source: "guardian_review"`, `source: {subagent: {other: "guardian"}}` and `parent_thread_id` set to the conversation it reviews, and whose last answer is JSON with `outcome` `allow` or `deny`. The command it reviews asked for `sandbox_permissions: "require_escalated"`. **verified** (read on this machine, a 0.156.1 kit-dev reviewer's rollouts) Seen again on 2026-10-02 (#449): all 71 guardian rollouts in kit-dev's folder name in `parent_thread_id` a conversation kit-dev's book claims, and `session_id` holds the same value; a session's spawned subagent names its parent under `source.subagent.thread_spawn.parent_thread_id` instead. So `obk usage` counts a session's spawned subagents, at any depth, in its conversation's row as subagent calls, and its reviews there as `review_calls`, apart; one whose parent no session claims stays unclaimed. **verified** (session_meta read, 2026-10-02)
- Hooks: `~/.codex/hooks.json`, **and `<project>/.codex/hooks.json` in the folder the session starts in** — same JSON shape as Claude Code's `hooks` block, same events, same payload on stdin (`{ session_id, transcript_path, cwd, hook_event_name, source, model, permission_mode }`). A SessionStart hook can put text into the session the same way, with `additionalContext`. **verified** (live, 0.155.1).
- **While the hooks review is on screen, the conversation has not started.** Measured live (0.155.1): a tab left on `Hooks need review` for four minutes had no rollout in `~/.codex/sessions` for its folder at all — Codex does not begin the conversation behind that screen. So there is no "conversation running while the hooks file is untrusted" to be had by leaving the screen alone; the third choice, `3. Continue without trusting (hooks won't run)`, is what gives one: the conversation runs and no hook fires. On the numbered screen `2` trusts every hook and continues, `1` opens the review list — Orca's own hook sits there beside the kit's — and `esc` backs out of it. `t` does nothing on the numbered screen; it is the review list that answers to it. **verified** (live)
- A project hooks file must be **trusted once**. The TUI shows `Hooks need review … 1. Review hooks / 2. Trust all and continue / 3. Continue without trusting`; `t` on the review screen trusts all. Until then the hook does not run and nothing else says so. Orca has reported that screen as `blockedReason: "agent-hooks-review-prompt"`, but on Orca 1.4.209 it does not: see the next line. Trust is recorded per hook entry in `~/.codex/config.toml` under `[hooks.state."<file>:<event>:<n>:<m>"]` as a hash, so **changing an entry asks again** while an unrelated change to the file does not. `--dangerously-bypass-hook-trust` skips it; the kit does not use it. **verified** (live)
- **What the hooks review covers, and how Codex records trust (#506).** Read in the Codex 0.162.0 source (tag `rust-v0.162.0`, commit c1382380, `codex-rs/tui/src/startup_hooks_review.rs`, `hooks/src/engine/discovery.rs`, `hooks/src/lib.rs`, `config/src/fingerprint.rs`). The review counts every hook that is new or changed, from every source but the managed ones: `$CODEX_HOME/hooks.json` and `[hooks]` in `$CODEX_HOME/config.toml` (Orca keeps its own hooks there), hooks given with `-c`, plugins, and the `.codex/` folder of each trusted folder from the git root down to the session's folder. The count row is `1 hook is new or changed.` or `<n> hooks are new or changed.`, and the screen does not show at a count of 0. `2. Trust all and continue` trusts exactly the hooks it counted, and writes them to the user's config.toml. Trust is one table a hook: `[hooks.state."<file>:<event>:<group>:<handler>"]` with `trusted_hash = "sha256:<hex>"`. `<event>` is snake case (`session_start`, `post_tool_use`, `stop`), and the two numbers are the 0-based places of the group in the event's list and of the hook in the group. The hash is SHA-256, in lowercase hex, of the JSON with every key sorted and no spaces of `{"event_name", "matcher" (left out when the group has none, and always for `stop`), "hooks": [{"type": "command", "command", "timeout", "async"}]}`. A hook with no table is new, and one with another hash is changed. So moving a hook in the file changes the key of each hook after it. **verified** for the hash: computed for amc-tutor's three kit hooks, it matched all three tables Codex wrote in the owner's config.toml (2026-10-09, read only). The rest is read in the source, not seen live. So `obk session trust-hooks` and `obk temp trust-hooks` answer only when the count on the screen is the number of the kit's own hooks that have no table with their current hash.
- **Rollouts can be too big for one string, and archived ones move (#396).** A rollout is one JSON record a line, with `session_meta` first; a kit session's was seen at 1.28 GB and a carried-in one at 1.56 GB (2026-09-28), past what a single string holds, so the kit reads the first line alone and a whole rollout a line at a time, never whole (`src/lines.js`). Codex moves a rollout the user archives into `~/.codex/archived_sessions/`, one flat folder of `rollout-<time>-<id>.jsonl` (seen: 1,232 files, no subfolders), so the kit's lookup by id searches there after `sessions/`; a fork's origin can be there (the live case's was). Whether Codex archives in any other way, or to any other place, is not known. **verified** (live, the folder and the sizes)
- **A GPT-6 Codex told to wait sleeps in its own turn (#432).** Codex 0.158.0 has a built-in `sleep` tool (feature `sleep_tool`, stable and on by default; offered to models that list "clock", which `models_cache.json` shows for gpt-6-astra, gpt-6-sol and gpt-6-luna, not gpt-5.x), which holds the turn open for up to 12 h and ends early when new input arrives. Seen live on 2026-09-28 (Orca 1.4.215, `test/system/codex-sleep.test.js`): a bot whose prompt ends "Say nothing now and wait." called `sleep` (1 h, then 12 h), its tab stayed busy, and the kit's mail notice, typed into that busy tab, ended the sleep about 11 s after the send; the bot read its mail 16 s after it, twice. The send then reports `nudgeUnseen` ("no turn start was observed"), which is misleading here. Once the woken tab went idle at 16 s; the other time it was not yet idle when the test stopped watching, at about 16 s, and what came after was not seen. So a real bot still gets its mail, and the kit's launch line keeps the tool. `-c features.sleep_tool=false` removes it (seen live: no sleep call, the turn ends); the system tests pass it, since their waits for an idle tab never end otherwise. **verified** (live); the source reading is **unverified**.
- **A system test gives Codex its trust at launch, so nothing is written into the user's config (#240).** On the launch line, through the session's `extra_args`: `-c 'projects={"<bots folder realpath>"={trust_level="trusted"}}'` (the whole table in one `-c`; the dotted form `-c projects."<path>".trust_level=…` cannot work, since Codex splits a `-c` key on every `.`), `--dangerously-bypass-hook-trust`, and `-c tui.show_tooltips=false` (which stops a model-notice counter being written at startup). On 0.160.0 that counter is `[tui.model_availability_nux]`, a count per model of its new-model notice. Read in its source (tui/src/app/startup_prompts.rs, tag rust-v0.160.0), not seen live: it is written at startup only while `tui.show_tooltips` is on, and at most 4 times per model, and a `-c` reaches it, since the TUI takes the setting from the effective config. `codex-first-run-screens` gives its Codex that one override, and none of the trust ones, which it answers on purpose; `codex-groom-run`'s Codex run, made inside its grooming job, does not, so the runner names a changed counter as a harness write and leaves it (#456). Seen live on 2026-09-28 (Codex 0.158.0, Orca 1.4.215): no folder trust and no hooks review showed, the kit's SessionStart hook ran, and `~/.codex/config.toml` gained no `[projects]` or `[hooks.state]` table for the test's folder, across 12 converted system tests; a resumed Codex kept the arguments (`restart`, 3 of 3). Only `codex-first-run-screens`, which answers the screens on purpose, added its one of each. **verified** (live). Read in the 0.158.0 source, not seen: the trust check tries the session's folder and then its git root, realpath first, so the bots folder covers every bot; with the folder trusted and no bypass, the hooks review still shows and the hooks do not run; its `3. Continue without trusting` writes nothing. Also read, not seen: a `codex exec` in a folder already trusted this way writes no trust of its own (the write happens only while `trust_level` is unset); #240's live run did not reach it. This is for tests only; a user's own bots answer their trust as before.
- **A system test turns off Codex's update offer at launch (#581).** Codex shows its update offer at start whenever `$CODEX_HOME/version.json` names a newer `latest_version` than its own, and a system test answers no such screen. So every Codex session of the system tests is launched with `-c check_for_update_on_startup=false` (`test/helpers/codex-trust.js`), for that run only, with nothing written. Seen on 2026-10-17 (Codex 0.163.0), Codex run in a pty outside Orca with a throwaway `CODEX_HOME` holding a fake API key and a `version.json` that offers 99.0.0, `--no-daemon` and the folder trusted by `-c`: without the key it drew `✨  Update available! 0.163.0 -> 99.0.0` under its input line; with the key it drew its input line and no update text. Neither run changed `version.json`. In a throwaway `CODEX_HOME` Codex draws the offer as a box with "See https://github.com/openai/codex for installation options.", not as the `1. Update now` menu, because it finds no install there; that the menu rests on the same check is worked out, not seen. Without an `auth.json` Codex stops at its sign-in screen first and shows no offer. Without `--no-daemon` it leaves an app-server daemon running under that `CODEX_HOME`. **verified** (live, the box; `test/system/codex-update-offer.test.js`)
- **Orca does not flag either Codex first-run screen on 1.4.209.** Measured live (2026-09-24, Orca 1.4.209, codex-cli 0.156.1, #288): a tab the kit opened stopped on `Trust this folder?`, and after that was answered, on `Hooks need review`. On each screen `terminal wait --for tui-idle` answered `ok:true`, `satisfied:true` with no `blockedReason`, three times in a row, and `agentIdentity` was null. `obk up` reported both tabs as come up. The rendered screen (`terminal read --screen`) is the only thing that shows either question. So `up`, `restart` and `unpause` do not say a tab came up when Orca names no reason; they say the kit cannot see whether a screen is waiting, and point the caller at the tab. **verified** (live)
- **A hook runs as a child of the harness process here too.** Measured live (0.155.1): the hook command's process has `codex` as its parent, and `codex`'s parent is the shell the launch line ran in. A `codex exec` the session starts is a harness of its own, further down that chain, and it fires the same hook with its own conversation id — which is how a child's conversation can be mistaken for the session's. **verified** (live)
- **Codex runs its SessionStart hook outside its `workspace-write` sandbox**, where `/bin/ps` does not
  start at all (#298). Seen through the kit on 2026-09-25 (codex-cli 0.156.1). kit-dev's `review-237`
  and `review-325` ran at the kit's `auto` level, and their rollouts' `turn_context` records
  `sandbox_policy.type: "workspace-write"`. The book holds each one's conversation id. The only code
  that writes that id is the hook's `recordSession`, and it writes only after its `ps -Ao
  pid=,ppid=,comm=` has answered. So the hook's `ps` ran, and the process-tree check works on Codex at
  the kit's default level. Codex says so itself: its `Hooks need review` screen reads "Hooks can run
  outside the sandbox after you trust them" (seen 2026-09-26 on 0.156.1 and on 0.157.1). A `/new`
  goes the same way: in #318's live check (0.156.1), a `/new` in a `workspace-write` session was
  written to the book. **verified** (through the kit's own record, and on Codex's screen)
- **Codex runs a `PostToolUse` hook for its shell tool outside the sandbox too, right after the
  command** (#350). Seen on 2026-10-03 (codex-cli 0.160.0, `codex exec -s workspace-write` in a
  throwaway folder, trust given at launch): with `{"PostToolUse":[{"matcher":"Bash","hooks":[…]}]}`
  in the folder's `.codex/hooks.json`, the model's one shell command could not start `/bin/ps`
  (`zsh:1: operation not permitted: /bin/ps`), and the hook that ran straight after it ran `/bin/ps`
  with exit 0. Its stdin was `{ session_id, turn_id, transcript_path, cwd, hook_event_name:
  "PostToolUse", model, permission_mode, tool_name: "Bash", tool_input: { command }, tool_response,
  tool_use_id }`, with `tool_response` the command's output as a string and `transcript_path` null.
  Both saw the same `TMPDIR`, and a file the command wrote there was there for the hook: Codex lists
  the sandbox's writable places as `[workdir, /tmp, $TMPDIR]`. The hook inherited `ORCA_TAB_ID` and
  `OBK_TAB_SHELL` from the launch. Its `{"hookSpecificOutput":{"hookEventName":"PostToolUse",
  "additionalContext":"…"}}` reached the model before its reply. 0.160.0's binary also names
  `PreToolUse`, `PermissionRequest`, `PreCompact`, `PostCompact`, `SessionEnd`, `UserPromptSubmit`,
  `SubagentStart`, `SubagentStop`, `Stop` and `Interrupt`, and a hook may be `async`. **verified**
  (live, once) Then through the kit, in `test/system/codex-nudge.test.js` (2026-10-03, Orca 1.4.219,
  codex-cli 0.160.0, Claude Code 2.1.288): a Codex sender in its sandbox left the nudges for a Claude
  receiver running a loop and one holding a background `sleep`, both `tty_boundary`; the kit's hook
  typed both, and each receiver read its mail, the busy one after its loop. **verified** (live)
- **A new hook entry does not run until it is trusted, and nothing says so.** Codex's hooks
  documentation (read 2026-10-03): "Codex records trust against the hook's current hash, so new or
  changed hooks are marked for review." The same `codex exec` without the bypass switch ran Codex's
  other, trusted hooks and not the new entry, and printed nothing about it (0.160.0, 2026-10-03). So
  a hook entry the kit adds to a Codex bot's file brings up `Hooks need review` there once more.
  **verified** (live, for the entry not running; the review screen for an added entry not seen)
- **A Codex tab shows the thread's name, and only `/rename` gives a thread one (#480).** Codex
  titles its terminal from `tui.terminal_title`, by default `activity`, `thread-name` and
  `project-name`; no item is fixed text, and `orca terminal rename` is overwritten at the next turn
  (the reporter, 0.160.0). No flag or `-c` key names a thread at launch (`codex --help`, and the
  source at rust-v0.160.0). `/rename <name>` calls the app server's `thread_set_name`, cancels the
  title Codex would make up, and appends `{ id, thread_name, updated_at }` to
  `~/.codex/session_index.jsonl`, the newest line for an id winning
  (`codex-rs/rollout/src/session_index.rs`). With a space after the command name Codex closes its
  slash menu (`chat_composer.rs` `sync_command_popup`), so the input line shows the whole command.
  A `Stop` hook gets `{ session_id, turn_id, transcript_path, cwd, hook_event_name: "Stop", model,
  permission_mode, stop_hook_active, last_assistant_message }`, and an entry with `"async": true`
  runs in the background without holding the turn (`hooks/src/engine/discovery.rs`, every event
  but `SessionEnd`). So the kit names a session's thread `<bot>.<session>` from an async `Stop` hook,
  once the session is idle, through the safe typing path of `obk session clear` (the architect's
  ruling on #480). The name survives `codex resume` (the reporter). **verified** (live, once) in
  `test/system/codex-thread-name.test.js` (2026-10-04, codex-cli 0.160.0): Codex wrote its own
  title for the throwaway thread into `session_index.jsonl` as the first turn ended ("Acknowledge
  system test", 17:55:28Z); the kit's hook typed `/rename name-codex.main` and Codex wrote that
  line at 17:56:41Z; the tab's title read `name-codex.main | <folder>`; after `obk restart` it read
  the same with nothing typed, since the index already named the thread. The one hook run took
  about 73 s: each character waits on a look through Orca's gate, up to 2 s while the slash menu is
  open, so the hook's timeout is 300 s. With the looks between keys cut to 250 ms (#480 review), a
  second live run (2026-10-04, PR #481 at b5c2425) went from the turn's end (19:59:46Z) to the name
  in the index (20:00:15Z) in 29 s, the hook's start, the wait for idle and the typing turn
  included; how much of that the turn was held was not measured. Codex prints nothing for a rename and draws typed text a
  cell at a time, so the tab's output does not show the command whole; `session_index.jsonl` is
  the record of it. The screen with the whole command typed was not captured.
  **Orca's mail notice inside the kit's `/rename` (#713).** Seen in this machine's records
  (2026-10-26, Orca 1.4.240, codex-cli 0.164.0): `session_index.jsonl` named two threads
  `assure\nYou have 1 orchestration message. Run \`orca orchestration check --run run_bec0c716fbb4\`.`
  (05:31:46Z) and `assuredloop.r\nYou have 1 … run_07d3f61eb931 …` (05:46:58Z), and four more on
  2026-10-10. In `orchestration inbox`, each of those letters had `delivered_at` within 1 s of its
  sending and stayed unread. The thread's rollout shows a turn ending 13 s before. Read in the
  1.4.240 bundle: Orca's notice is `\nYou have N orchestration message(s). Run \`orca orchestration
  check --run <id>\`.\n` in one plain write, and Enter 500 ms later. It goes into a tab that is idle
  and settled, with no `check --wait` waiting on its mailbox, and Orca does not look at the input
  line. So the notice joined the half-typed command, and Orca's Enter ran `/rename` with the notice
  as part of the name. Since #713 the naming reads the session's mailbox last before it types, and
  types nothing while a letter is unread with no `delivered_at`. It sends the command in one write,
  and its line check refuses any row under the input line other than the one that stood there at
  its last look before the write. That row is Codex's status row, which a user can set to one item
  with no ` · ` (`tui.status_line`, review of PR #717). **verified**
  (records), **read in code** (Orca). Seen live (2026-10-26, `test/system/codex-thread-name.test.js`
  after #713, Codex 0.164.0, Orca 1.4.240): the one-write `/rename name-codex.main` ran as a
  command (the index named the thread so, and no user turn held it), and the input line was empty
  after it. A probe wrote `/rename name-codex.main` and Orca's notice text in one send into the
  test's own tab. Orca gave no draft, and the screen showed `› /rename name-codex.main`, then the
  notice on the row under it, then the status row `  GPT-6.1-Sol xhigh · <path> · …`. No turn
  started. **verified** (live, once)
  Read in the same source (`hooks/src/engine/command_runner.rs`), not seen live: Codex starts each
  command hook in a session of its own (`ProcessMode::NewSession`), and at the hook's timeout it
  kills the hook's whole process group. A hook still running when its Codex is killed hard can
  outlive it, and the closing terminal does not reach it. So the naming types only while the book
  still holds the hook's tab and conversation, and stops well before the timeout.
- **Trusting a hooks file does not replay what it missed.** A conversation that was already running when the file was still untrusted is never reported: no SessionStart arrives for it after `t`, and nothing else says the kit missed one. The next conversation reports normally. So "no id recorded" cannot be read as "there was no conversation". **verified** (live, in the PR #88 review)
- **Codex records no pid anywhere a reader can use.** `~/.codex/thread-writer-locks/<thread>.lock` is an empty lock file; `~/.codex/session_index.jsonl` holds `{ id, thread_name, updated_at }`; a rollout's `session_meta` carries the id, the folder and the time and no pid. So there is no Codex equivalent of Claude Code's live-session registry. **verified** (read on this machine, 0.155.1)
- **Neither harness links a new conversation to the one the same process had before.** A `/clear` or a `/new` leaves nothing behind saying "this replaced that". With the point above, that means **a conversation that has ended cannot be tied to the session that had it** by anything either harness writes down — which is why the kit never assigns an unrecorded conversation to a session and says what it found instead. **verified** (live, and by reading both harnesses' own files)
- **Codex's own record of every conversation**: `~/.codex/sessions/<yyyy>/<mm>/<dd>/rollout-<stamp>-<id>.jsonl`, whose first line is `{"type":"session_meta","payload":{ id, cwd, timestamp, … }}`. `cwd` is the folder the conversation ran in, which for a kit session is always the bot home. A conversation spawned as a subagent says so under `payload.source`. **verified** (live, read on this machine)
- **The user's turn in a rollout is a `response_item` message with `role: "user"`** and `input_text` content. Codex's AGENTS.md goes in the same way, as `# AGENTS.md instructions for <cwd>…`. The `event_msg` `user_message` line is not always written: read on this machine on 2026-09-25, about 300 rollouts from 0.153 to 0.156.1 all carried the `response_item` for their user turns, while `user_message` was in 17 of them. A kit-started 0.156.1 session (kit-dev review-300) had its whole start prompt, work-dir note included, as that `response_item`, with an `item_completed` event of `item.type: "UserMessage"` beside it, and no `user_message`. **verified** (read on this machine; #274)
- **Codex has no `/clear`; `/new` is its clear**, and Codex reports it as an ordinary start: no hook fires at `/new` itself, and when the first prompt of the new conversation arrives, SessionStart fires with `source: "startup"` and the **new** id. So the source word cannot tell a `/new` from a program start on Codex — the id can. `codex resume <id>` keeps the **same** id and fires SessionStart for it. **verified** (live)
- **Codex 0.156.1's `/new` asks a question before the new conversation starts**: `Where should the new conversation run?` with `1. Current checkout` (keep the current working directory) and `2. New worktree` (an isolated managed checkout). Text typed while it is up goes into the menu: its return picks option 1 and the rest is lost. Whatever clears a Codex session answers it with `1` and waits for it to go before asking anything (#245). For a bot, option 1 is the bot home; the kit never makes a git worktree (PRD 6.2), so `2` is never the answer. The answer is in the tables in SETUP.md step 5 and `obk-bot-building`. **verified** (live, screen recording of the tab, 2026-09-24, Codex 0.156.1)
  **On 0.157.1 the menu did not show** in #318's and #329's live runs (developer-2, 2026-09-26), and the screen's tip said worktrees had moved to `/worktree`. **seen** (live, twice). The menu's text is still in the 0.157.1 binary, so whether it can still appear, and when, is **not known**. The answer when it does is the same. `--worktree` as a launch flag is not new in 0.157: `codex --help` on 0.156.1 lists it too. **verified** (from both versions' help, 2026-09-26)
- No in-session scheduler in the CLI. **verified** (help)
- Subagents: spawned only after a direct request or an instruction in a skill, so a skill must ask explicitly. **verified** (docs)
- `codex queue --thread <id|name> --message <text>` (since 0.149): no official docs page, seems to reach only sessions on a shared app-server daemon, no delivery receipt, no sender identity; a queued row from 12 Sep was still undelivered a week later on this machine. Not trusted; retest. **verified as untrusted**
- Transcripts: `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`, grouped by date, not by project. Lines are `{timestamp,type,payload}`. `session_meta` (id, cwd, context_window); `turn_context` (model, effort, approval_policy); `event_msg/token_count` (`info.last_token_usage`, `info.total_token_usage`, `info.model_context_window`); top-level `compacted` records; `event_msg/turn_aborted` with `reason="interrupted"`; `thread_settings_applied`. There is no `/clear`; a new conversation is a new rollout file. **verified** locally
- **What a session really runs with, in its rollout.** The latest `turn_context` carries `model`, `effort`, `approval_policy`, `approvals_reviewer` and `sandbox_policy.type`, and the latest `token_count` carries `info.model_context_window`. Seen live on 2026-09-24 (0.156.1, `codex exec` in a throwaway folder): `--approve-for-me`, the kit's `auto`, records `on-request`, `auto_review` and `workspace-write`; `-c model_context_window=200000` records 190000. `-c approval_policy=on-request`, the setting the kit's `-a on-request` gives (from `codex --help`; `codex exec` has no `-a`), records `on-request` with this machine's own `approvals_reviewer = "auto_review"` and `sandbox_mode = "danger-full-access"` from `~/.codex/config.toml`. So on this machine an `ask` session's approvals go to Codex's automatic reviewer, not to the user: the user's defaults leak in, and health reports it. **verified** (live). That `--dangerously-bypass-approvals-and-sandbox` records `never` and `danger-full-access` is **unverified**: its help says it skips every prompt and the sandbox, and the pair is on this machine's rollouts, but no run tied them (a throwaway run was refused, as in section 2).
- **A new conversation (`/new`) reads `AGENTS.md` again.** On 0.157.1 the new rollout's first turn carried an `AGENTS.md instructions` message holding text added before the `/new` (assuredloop/reviewer, 2026-09-27, in #391's thread). On 0.160.0, `obk session clear` on a Codex session after a charter change gave a new rollout whose `AGENTS.md instructions` message held the added line (#391, live run 5, 2026-10-03). So the kit stamps the rules when its hook hears a Codex clear, a new id in the same tab, as it does for Claude Code's `/clear`, and `obk health` offers `obk session clear` for a session on older rules. **verified** (live, 0.157.1 and 0.160.0)
- **Neither summing `last_token_usage` nor taking the final `total_token_usage` is right.** `total_token_usage` is a running total, so adding it up across events double counts: a conversation that used 80,565 came to 200,901 that way. But the two obvious repairs each fail on real data, and both failures were found in a review of this note's first version, which claimed summing the lasts was safe:
  - **A record can be repeated.** Two adjacent events can carry an identical positive `last_token_usage` while `total_token_usage` does not move; the second is the same call written down again. 128 such pairs in 250 rollouts on this machine. Summing the lasts counts those twice.
  - **The running total can reset.** Mid-conversation it can drop back and start again, a new window; 26 such resets in the same 250. Taking the final `total_token_usage` then reports only the last window. One conversation's true total was 2,854,977 across two windows and its final cumulative said 1,489,245.
  So count by the **difference in `total_token_usage` between one event and the one before**, field by field: a positive difference is that call's usage, no difference is a repeat and not a call at all, and a negative difference is a new window, where the event's own `last_token_usage` is the usage. Within a window the difference equals `last_token_usage` exactly, which is why a short conversation makes the wrong rules look right. A reader counting from a moment has to walk the earlier events anyway, because the difference is only meaningful against the one before. **verified** (2026-09-21, 0.155.1)
- **Every `token_count` event with usage carries both figures, whole.** Read on this machine on 2026-09-27, streaming every rollout in `~/.codex/sessions` (959 files, Codex 0.133.0 to 0.158.0-alpha.2, three of them over 700 MB): 197,240 `token_count` events with an `info`, and none without `total_token_usage`, none with it null, none with a figure missing from it, none without `last_token_usage`. So the case #302 worked out, an event with only its own figure followed by a running total that includes it, has not been seen. The kit treats such an event as it treats a broken running total: not counted, and said to be (#371). **seen on disk**
- **A child rollout can start from its parent's spend, in two ways.** Read on this machine on 2026-09-27, every rollout in `~/.codex/sessions` matched against its parent's (942 with usage, Codex 0.133.0 to 0.158.0-alpha.2):
  - **Copied history.** A rollout whose `session_meta` has `forked_from_id` can begin with its origin's `token_count` records copied in, the same `total_token_usage` and `last_token_usage` as in the origin's rollout. They are always a leading run, and the child's own calls carry the running total on from the last of them. The copy can start part way into the origin, where one child's first record has a total of 26,461,432 against its own call of 98,340, or at the origin's first record. 36 rollouts have copies, and all 36 have `forked_from_id`; no rollout without it has any.
  - **A running total carried in, nothing copied.** 118 children, with `forked_from_id` or without (`source.subagent.thread_spawn` with `parent_thread_id`, and three `guardian` reviews), copy no record but start with the parent's running total inside their own: a first record's total of 1,706,960,430 against its own call of 47,221, where 1,706,913,209 was the parent's total when the child started.
  - **Where the copy ends is told by the origin's records, not by time or position.** In rollouts Codex rebuilt, every line has one timestamp, copies and own calls alike, so "stamped at the child's start" drops real calls. The first `inter_agent_communication_metadata`, the child's first message from its parent, marks the end in most children but not in rebuilt ones. `subagent_history_start_ordinal` in `session_meta` points into the parent's history, not at a line of the child's. The origin of every fork on this machine was in `~/.codex/sessions`, found by its id in the file name.
  - **A record whose own figure is nothing is not a call.** 1,720 `token_count` records on this machine have every field of `last_token_usage` at 0 and a `total_tokens` above 0 (one reads 81,522). Wherever one is not a rollout's first record, 1,624 of 1,624, the running total does not move at it. 96 children begin with one, with the parent's running total inside it.
  So a rollout's first record counts its own `last_token_usage`, never its running total, and one whose own figure is 0 in every field is not a call, and a fork's leading records that are also in its origin's rollout, running total and own figure both, are the origin's calls and are not counted under the fork. A fork whose origin cannot be read whole (missing, unreadable, a broken line, a figure missing from a record) cannot be split, so none of it is counted, and it is said to be (#376). Counted the old way, the 154 affected rollouts came to 283.3 billion tokens; counted this way, 1.39 billion, equal for every one of them to the sum of its own calls' `last_token_usage`. None of the 120 rollouts in the kit's bot folders was affected. **seen on disk**
- **Cached tokens are inside `input_tokens` here, unlike Claude Code.** A real record reads `input_tokens: 21265`, `cached_input_tokens: 20992`, `output_tokens: 39`, `total_tokens: 21304`, and 21265 + 39 = 21304. `reasoning_output_tokens` sits inside `output_tokens` the same way. So uncached input on Codex is `input_tokens - cached_input_tokens`, and a figure that takes each harness's `input_tokens` as it stands compares unlike things and prices Codex's cached tokens at full rate. **verified** (2026-09-21, 0.155.1)
- **Codex 0.157.1 shows nothing of a running command's output.** Watched live on 2026-09-26 (Orca 1.4.212, a kit-made tab in a throwaway fleet, `terminal read --screen` about every 0.7 s, #363): the start prompt asked for a 40-second shell loop printing one line a second. No line of it was on screen while it ran. The status row read `• Working (Ns • esc to interrupt)` and, from about 22 s, added `· 1 background terminal running · /ps to view · /stop to close`. Once a command ends, the screen shows `• Ran <command>` with its last few lines, or `(no output)`, and `+ Show details` (seen once here, and in the architect's run for #341). A file the loop appended to in the bot home grew line by line all the while, and the `workspace-write` sandbox allowed the write. So a watcher reads a Codex command's progress from what it writes, not from the screen. **verified** (live)
  The model can also lose the end of a long command. Codex ran the loop through its exec tool with a 30 s yield, received STEP-01 to STEP-30, and failed to poll for the rest (`write_stdin failed: Unknown process id`). The loop ran to its end in the background, but the model summed only the first thirty lines and printed that. It happened in one run of two (the architect's summed all forty). So a result the model states about a command's output is not proof that it saw all of it. **seen** (live, once)

## 4. Skill names (verified in docs and spec)

Agent Skills spec: `name` is 1–64 chars, lowercase letters, digits and hyphens, no leading, trailing or double hyphen, and must match the parent folder. Colon or slash prefixes fail to load in some hosts. Only `name` and `description` are portable frontmatter. Kit skills are `obk-<name>`; folder = `name` = symlink name (ADR 0019).

## 5. Live checks still owed

1. ~~The session id reported after `/clear` is the new one, on Claude Code and on Codex.~~ **done** (2026-09-20, issue 04): see sections 2 and 3 above.
2. ~~A Claude session launched with `-n` keeps its name after `--resume`, and messaging works inside an Orca tab.~~ **done** (2026-09-21, issue 08): see section 2.
3. ~~Two `auto` Claude sessions deliver to each other without a prompt.~~ **done** (2026-09-21, issue 08): see section 2.
4. ~~Codex `auto` mode lets a bot run `orca`~~ **done** (2026-09-21, issue 08): only with `-c sandbox_workspace_write.network_access=true`; see section 3. `gh` under `auto` is still owed.
5. ~~An Orca automation with `--reuse-session` keeps one grooming conversation.~~ **no longer needed** (slice 11): grooming does not use `--reuse-session`. PRD 6.8 says how it runs: the grooming session is a Claude Code session in the book, and its runs share one long conversation. When the grooming is done on Codex, each run is a temporary Codex session that the grooming session makes. Whether the flag keeps one conversation is still unverified.
6. `codex queue` retest.
7. ~~An Orca tab id is still the same after Orca restarts.~~ **verified by observation** (2026-09-22 reboot, see section 1); a deliberate restart test is still owed if the owner wants one (#176).
8. That `dangerously-skip` records `bypassPermissions` on Claude Code and `never` with `danger-full-access` on Codex (sections 2 and 3, #271).
9. ~~Whether Codex reads `AGENTS.md` again at `/new` (section 3, #271).~~ **done** (2026-10-03, #391): it does, on 0.157.1 and 0.160.0; see section 3.
10. ~~That `claude --resume <id> -n <other name>` gives the conversation the new name.~~ **done** (2026-09-25, by the owner, #319): it does; see section 2.
11. ~~Grooming on Claude Code's scheduler (#237), in `test/system/groom.test.js`.~~ **done** (2026-09-26, run 5 passed end to end): see section 2. Still owed: that Orca's own cold restore runs a bare `claude --resume <id>`.
12. That `obk retire --bot` removes the bot's project on the first Orca release with the `setup-delete` guard (stablyai/orca#27172), before the fleet takes that release (section 1, #528).

## 6. Pi

Pi is `@earendil-works/pi-coding-agent`; `/opt/homebrew/bin/pi` links to its `dist/bundle/cli.js`. Facts
gathered on 2026-10-16 for #578 on the owner's Mac: Pi 1.1.0, Orca 1.4.225. "Seen live" is one probe in a
throwaway folder project, `openai/gpt-6-luna` at thinking `low`; "read in code" is Pi 1.1.0's `dist/` and
docs, or Orca's 1.4.225 bundle. The kit was tested with Pi 1.1.0.

- **Flags** (from `pi --help`, **verified**): `--model <pattern>` (a trailing `:<thinking>` is allowed),
  `--thinking off|minimal|low|medium|high|xhigh|max`, `--name <name>` (the session's display name),
  `--session-id <id>`, `--session <path|id>`, `--approve`/`-a` and `--no-approve`/`-na`, `--` before
  messages. There is no approval mode and no rule for each command, only tool lists (`--tools`,
  `--exclude-tools`) and extensions. There is no context-window flag; a model's own name carries it
  (`cursor/claude-opus-5-5@1m`). Pi's docs say it "does not ask for approval before every tool call"
  (`docs/security.md`). So every Pi session counts as `dangerously-skip`, with no flag for it (#547).
- **A message after `--` that starts with `@` is a file to attach**, not text: `parseArgs` sends it to
  `fileArgs`, and Pi exits with `File not found` when there is no such file, or sends the file in `<file>`
  tags when there is. Pi 1.1.0 has no escape for it, reads piped stdin only when stdin is not a TTY, and
  does not trim its first message. **read in code** (`dist/cli/args.js`, `dist/cli/file-processor.js`,
  `dist/cli/initial-message.js`). So the kit refuses a Pi session whose trimmed start prompt begins with
  `@` (#578). A later Pi with an escape can lift this.
- **`--session-id <id>` opens the session with that id in the working folder's session folder, and makes
  one with that id when there is none**, printing `Warning: No project session found with id '<id>';
  creating a new session with that id.` The id must match `^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$`.
  It cannot be combined with `--session`, `--continue` or `--resume`. **read in code** (`main.js`,
  `createSessionManager`; `session-manager.js`, `assertValidSessionId`) and **seen live**: a kit-chosen
  UUID started a new session; quitting with ctrl+d and starting again with the same `--session-id` showed
  the old turns, printed no warning, and the next turn went into the same file, the model recalling the
  first turn. So the kit names a Pi session's id itself, writes it into the book before the line is typed,
  and resumes with the same flag (ADR 0012).
- **The session store.** `~/.pi/agent/sessions/--<folder>--/<timestamp>_<id>.jsonl`, where `<folder>` is
  the working folder's resolved path without its leading `/`, with `/`, `\` and `:` turned into `-`
  (`getDefaultSessionDirPath`); `PI_CODING_AGENT_DIR`, `PI_CODING_AGENT_SESSION_DIR`, `--session-dir` or a
  `sessionDir` setting move it, and the kit reads only the default place. The first line is
  `{"type":"session","version":3,"id","timestamp","cwd"}`; a `--name` adds `{"type":"session_info","name"}`;
  then `model_change`, `thinking_level_change`, and `message` lines whose `message.role` is `system`,
  `user`, `assistant` or `toolResult`. A user turn's `content` is a list of `{type:"text",text}` (or a
  string). The folder was made at launch and the file only after the first turn. **seen live** and
  **read in code** (`docs/session-format.md`).
- **`/new` in a Pi tab, and how the kit learns it (#662).** Pi 1.3.0, 2026-10-19, outside Orca: a
  throwaway folder, a plain pseudo-terminal of 120 by 40, every `ORCA_*` and `OBK_*` variable removed,
  `openai/gpt-6-luna` at thinking `low`, the line `pi --no-approve --session-id <uuid> --name probe-662
  -e <a logging extension in a throwaway folder>`. `settings.json`, `models.json`, `trust.json` and
  `auth.json` in `~/.pi/agent`, and its `extensions/` list, were the same before and after.
  - **Seen live**: an extension named with `-e` loads with `--no-approve`. It runs in Pi's own process:
    its `process.pid` was the pid the pseudo-terminal started, so Pi does not start itself again, and a
    command the extension starts is Pi's own child, as a Claude Code hook is Claude Code's. That command
    had Pi's whole environment.
  - **Seen live**: `/new` fires `session_shutdown` (reason `new`, with the new file as
    `targetSessionFile`); then the extension is loaded again; then `session_start` with reason `new`,
    `previousSessionFile` the old file, and `ctx.sessionManager.getSessionId()` the new id. Pi made the
    new id itself (a UUIDv7, `01a152f4-c1d5-7324-…`), and the new file is
    `<the same session folder>/<timestamp>_<new id>.jsonl`. The start gives `session_start` with reason
    `startup` and the id of `--session-id`. Reasons in the types (`core/extensions/types.d.ts`):
    `startup`, `reload`, `new`, `resume`, `fork`. **read in code**: `/new` is `runtimeHost.newSession()`
    with no options (`interactive-mode.js`, `handleClearCommand`).
  - **Nothing links the new conversation to the old one.** **Seen live**: the new file's header is
    `{"type":"session","version":3,"id","timestamp","cwd"}`, with no `parentSession`, and no
    `session_info` line: the `--name` does not carry over. **read in code**: `parentSession` is set only
    by `/fork`, `/clone` and `newSession({ parentSession })` (`docs/session-format.md`,
    `session-manager.js`). The old file stays as it was.
  - **Seen live**: a later `pi --no-approve --session-id <the new id>` printed no `No project session
    found` warning and showed only the turn after the `/new`.
  - **Seen live**: `pi.sendMessage({ customType, content, display: true })`, with no `triggerTurn`, in the
    `session_start` handler after `/new`, wrote a `custom_message` line into the new file and started no
    turn. At the next turn the model used it ("Which color does this session work on, by the note
    above?" answered `teal`, the note's word). So it does what Claude Code's `additionalContext` does
    after a `/clear`.
  - So the kit ships a Pi extension, `src/pi-record.js`, and puts `--extension <its path>` on every Pi
    launch line, beside `--no-approve`. At each `session_start` it runs the kit's own `session record`,
    as the Claude Code and Codex hooks do, with Pi's id and reason; after a `/new` the kit answers with
    the start prompt, and the extension gives it to Pi with `sendMessage`. Nothing goes into
    `~/.pi/agent` or the folder's `.pi/`.
  - **Seen live in Orca** (2026-10-19, 04:06 local, `test/system/pi-new.test.js` at 6d36900, passing;
    Pi 1.3.0, Orca 1.4.225): after `/new` and a return typed into a kit-made Pi tab, the book held the
    new id 97 ms after the return, with the old id in the history. Pi listed `pi-record.js` under
    `[Extensions]` beside Orca's three. The start prompt showed in the new conversation under the
    heading `[obk-start-prompt]`, and the new file held it as a `custom_message`. After `obk restart`
    the next turn went into the new id's file, and a second `/new` was followed in 97 ms too. Pi also
    printed `This project is not trusted. Project .pi resources and packages are ignored. Use /trust
    to save a trust decision, then restart pi.`: a line in the chat, not a question.
  - **Orca's own restore of a Pi tab** runs `pi --session <transcriptPath>`, with none of the kit's
    flags (read in code, above): no `--extension`, so such a tab does not follow a `/new` until the kit
    restarts it; no `--no-approve` (#578); and no `--skill` (#659). Not fixed here.
  - `obk session clear` types `/new` into a Pi tab since #663: see the next point.
- **Pi's input box, slash menu and at-work row, for `obk session clear` (#663).** Read on 2026-10-19
  in Pi 1.3.0's `dist/` (pi-tui `components/editor.js`, `components/select-list.js`, `autocomplete.js`,
  `fuzzy.js`; coding-agent `modes/interactive/interactive-mode.js`, `components/custom-editor.js`,
  `components/status-indicator.js`). **read in code**; what Orca's `terminal read` showed is the last
  point, kept apart.
  - The input box is a rule of `─` across the width, the editor's rows with no pointer and no
    placeholder, then a second rule. The empty editor shows its cursor as an inverse space. The slash
    menu is drawn **below** the bottom rule, unlike Claude Code's and Codex's: a row per command, the
    selected one starting `→ `, the others two spaces, and a row `(<n>/<total>)` when it scrolls (5
    rows by default). Pi's footer (the folder, the counts and the model) comes under it.
  - The menu opens at a `/` at the start of the message, and is filtered at each character by a fuzzy
    match on the bare command name, best first; an exact name gets 100 points more, so `/new` puts
    `new` first. The selection starts on the first row.
  - With the menu open, Return writes the selected row's command into the line (`/<name> `) and then
    submits it, trimmed (`tui.select.confirm`, "Fall through to submit"). So the selected row is what
    runs, as on Codex. Escape closes the menu; with no menu open, Escape is Pi's interrupt.
  - The menu's list is rebuilt after each character, asynchronously, and the old list stays on screen
    until the new one comes. A Return in that moment applies the old list's row against the old
    prefix, which writes a wrong line. Worked out from the code, not seen: this may be why `/reload`
    typed 10 ms apart did not run (#659, above). The screen cannot tell an old list from a new one
    when both have the same selected row.
  - A space after `/new` closes the menu: the line then has arguments, and `new` has no argument
    completions. Return then submits `/new ` trimmed, which is `/new`.
  - `/new` is taken before Pi looks at whether it is streaming, as `/reload` is. `handleClearCommand`
    shows `✓ New session started`; an extension's `session_before_switch` can cancel it.
  - While Pi works, its status is drawn into the box's **top** rule: `── <spinner> <message> ──…`. The
    usual message is plain `Working` (`defaultWorkingMessage`; `showWorkingStatusIndicator` adds no hint),
    so the row is `── ⠋ Working ───…`. It reads `Working (escape to interrupt)` only when Pi resets its
    extensions' UI while the status is up (`resetExtensionUI`). An extension can set any message. Pi's
    other states are `Compacting context... (escape to cancel)`, `Retrying (<n>/<max>) in <s>s... (escape
    to cancel)` and `Summarizing branch... (escape to cancel)`, where the key is the user's binding for
    `app.interrupt`, `escape` by default. A narrow box cuts the status. With no status, the top rule is
    only `─`, or `─` with ` ↑ <n> more ` when a long draft scrolls (`createScrollBorder`); the bottom rule
    can carry ` ↓ <n> more `. Pi's startup help says `escape to interrupt` too, and is no turn. The kit's
    older busy marker, `esc to interrupt`, matches none of these. So the kit counts the box's top rule
    with any other text in it as at work, only where Orca names the agent pi: in `obk session clear`'s
    looks and in the typing gate's idle answer, which `obk skills build` reads before it types `/reload`
    (#663; the plain `Working` row was the reviewer's finding). Pi measures by terminal columns, and the
    kit counts characters, so a status with an emoji, CJK or a combining mark is not as long as the
    bottom rule. Pi also draws plain full-width dividers in the chat (`DynamicBorder`, in `/hotkeys`
    and `/changelog` output). So the kit walks up from the bottom rule over rows with a rule's ends,
    and the first that decides is taken: one as long is the top rule, and rows above it are the chat;
    one not as long with words of more than ASCII is a status, so Pi is at work; one not as long with
    ASCII words is a draft, since an ASCII status always fills the width, and the walk goes on. The
    kit does not measure columns (the reviewer's second and third looks).
  - **Seen in Orca** (2026-10-20, Orca 1.4.225, Pi 1.3.0 on `gpt-6-luna`, low; a throwaway fleet of
    `test/system/pi-clear.test.js`, `terminal read --screen`, a 120-column tab, run 2 at 4a3125e):
    - At rest: two plain rules of `─` across the width, with nothing between them, then the footer.
    - `/new`, typed one character a send 100 ms apart: the editor row `/new`, and under the bottom
      rule one menu row, `→ new         Start a new session`, then the footer.
    - `/new ` (a trailing space): the editor row `/new`, and no menu row. Return on `/new ` was seen
      on 2026-10-21 (#673, the `/compact` point below).
    - `obk session clear` when idle: exit 0 in about 4.8 s, a new id in the book, and the screen
      `✓ New session started` with the box empty.
    - At work on a `sleep 40` bash call: the top rule was `── ⠋ Working ───…` (`⠙` a moment later),
      with no hint, the bottom rule plain, and `$ sleep 40` and `Elapsed <n>s` in the chat above.
      Orca's `tui-idle` wait timed out here. `obk session clear` waited 30 s, typed nothing, and was
      refused with that row quoted.
    - At the end of the turn: the box empty, and both rules plain again.
    - Not seen: the scroll labels, a status other than `Working`, a wide status, a chat divider over
      the box, and a stale menu list. **verified** (live, for the points above)
- **`/compact` in a Pi tab, for `obk session compact` (#671).** Read on 2026-10-20 in Pi 1.3.0's `dist/`
  (coding-agent `core/slash-commands.js`, `core/agent-session.js`, `core/session-manager.js`,
  `core/compaction/compaction.js`, `modes/interactive/interactive-mode.js`; pi-tui `autocomplete.js`,
  `components/editor.js`). **read in code**, and seen in Orca for the points marked **seen live**.
  - The slash menu lists `{ name: "compact", description: "Manually compact the session context" }`. Pi runs
    a line that is `/compact`, or `/compact <instructions>`, as a manual compaction (`handleCompactCommand`).
    It first aborts any turn that runs; the kit types only into an idle tab.
  - While it compacts, the status is `Compacting context... (escape to cancel)`, in the input box's top
    rule, so the kit's at-work check counts it as busy (the point above).
  - At the end of a compaction, Pi appends one line to the conversation's session file:
    `{"type":"compaction","id","parentId","timestamp","summary","firstKeptEntryId","tokensBefore",…}`,
    with `timestamp` an ISO time taken when the line is written (`appendCompaction`). Pi's automatic
    compaction writes the same kind of line. The conversation id stays the same. So the kit confirms a
    compact by a `compaction` line in the book's conversation's file, written after the kit began to
    type and dated at or after that moment, as it does for Claude Code's `compact_boundary` and Codex's
    `compacted`.
  - A compact can fail with no line: `Nothing to compact (session too small)`, `Already compacted` (the
    last entry is a compaction), `Compaction cancelled`, or an error of the model. A manual compact keeps
    about the last 20000 tokens (`keepRecentTokens`), so a short conversation has nothing to compact.
    The kit then says, after 5 minutes, that the compact is not confirmed yet.
  - A menu list still drawn from an earlier key: Return applies the selected row against the prefix that
    list was made for (`applyCompletion`), and the screen cannot tell that list from a fresh one. **Seen**
    on 2026-10-20 with Pi 1.3.0's own `Editor` and `CombinedAutocompleteProvider` run in isolation, outside
    Orca, with an extension command `ccompact` in the list (the reviewer's finding on #671, then repeated):
    a list settled for `/compac` gave `/compact` again, but a list settled for `/compa`, with `compact`
    selected and the line `/compact`, made Return submit `/ccompact`. That line runs an extension command
    of that name, or goes to the model as a prompt. So a selected row of `compact` is not enough.
  - A space after `/compact` makes Pi ask for the list of `/compact `, and `compact` has no argument
    completions, so the menu closes. **Seen** in the same probe: `/compact`, settled, then a space, settled:
    no menu, and Return submitted `/compact` (`submitValue` trims). A stale `/compa` list with `ct ` typed
    at once still showed until it settled; a Return while it showed submitted `/cocompact`, and a Return
    after it settled submitted `/compact`. Older requests cannot open the menu again, since a result counts
    only while the text is the one it was asked for (`isAutocompleteRequestCurrent`).
  - So on Pi, `obk session compact` types `/compact`, checks the editor row and the selected row `compact`,
    types one space, and presses Return only when the editor reads `/compact` and no menu row shows below
    the box (#671). Otherwise it takes back all nine characters. `obk session clear` had the same gap with
    a list left from `/n`, which makes Return submit `/nnew` (developer-671, with Pi 1.3.0's own editor
    code in isolation). So since #673 it types `/new`, checks the selected row `new`, types one space, and
    presses Return only when the editor reads `/new` and no menu row shows; otherwise it takes back all
    five characters.
  - **Seen live** on 2026-10-21 in Orca 1.4.225 with Pi 1.3.0 and gpt-6-luna (`test/system/pi-clear.test.js`
    at 92f8448): during the kit's clear, the screen showed `/ne` with five menu rows, then `/new` with the
    one row `→ new`, then `/new` with no menu row, and then `✓ New session started`. The book held the old
    id at the read with no menu, and the new one after it. So Return on `/new ` runs Pi's `/new`.
  - **Seen live** on 2026-10-21 in Orca with Pi 1.3.0 and gpt-6-luna (`test/system/pi-compact.test.js`):
    before Return, the editor read `/compact` with no menu below the box. Then the box's top rule read
    `Compacting context... (escape to cancel)`. Pi's file got one `compaction` line about 20 s after the
    kit began, with `tokensBefore` 56019, and the screen showed `[compaction]` and `Compacted from 56,019
    tokens`. During a turn, the kit typed nothing and said after 30 s that the session is busy.
- **`/reload` in one send meets no stale menu, so `obk skills build` keeps its one send (#679).** `obk
  skills build` types `/reload` into an idle Pi tab with no draft by one `orca terminal send --text
  /reload --enter` (`typeIntoTab`), with no screen check and no space. Read on 2026-10-21 in Orca
  1.4.225's `app.asar` and Pi 1.3.0's `dist/` (pi-tui `components/editor.js`, `stdin-buffer.js`,
  `terminal.js`, `tui.js`, `autocomplete.js`). **read in code**, and seen in a probe where marked.
  - Orca takes its agent-prompt road, the text in a bracketed paste, only for a tab whose foreground
    agent is `claude` or `codex` (`isTerminalRunningSettledPromptAgent`). A Pi tab gets the plain road
    (`writeActionWithinLimit`): the text in one write (in 16 KiB pieces, so `/reload` is one), then a
    wait of 500 ms plus 1 ms for each 4 KiB begun, so 501 ms, then `\r` in a write of its own.
  - Each of those writes reaches the pty whole. For a local tab, Orca's pty controller sends its terminal
    daemon one `write` notice with the whole string (`client.notify('write', { sessionId, data })`). The
    daemon (`out/main/daemon-entry.js`) gives it to the session, which holds input only while its shell
    is not ready yet (`shellReady.tryEnqueue`), and then to node-pty. Orca's node-pty 1.1.0
    (`Resources/node_modules/node-pty/lib/unixTerminal.js`) puts the whole buffer into one `fs.write` on
    the pty's master side, and writes only what is left after a short write. Read in Orca 1.4.225's
    files.
  - macOS keeps one short write together for the reader. Read in xnu's `bsd/kern/tty_dev.c`, the same in
    xnu-8792.81.2 and in xnu-12377.121.6, the newest public release. The source of this Mac's Darwin
    27.0.0 is not public. `ptcwrite`, the master side's write, takes the tty lock and puts each byte into
    the input queue, and it lets the lock go only at the end. It stops early only when the queue holds
    `TTYHOG - 2` bytes (1022) or the replica side is not open. `ptsread`, the replica side's read, takes
    the same lock. So a read gets all of a 7-byte write or none of it, while the queue has room. Pi reads
    its input as it comes, so the queue of an idle Pi is empty.
  - Pi hands one read of its input to its editor key by key, in one synchronous loop
    (`StdinBuffer.process`, the terminal's `data` handler, `TUI.handleInput`). The slash menu opens and
    changes only when a request for its list ends, which is always after an `await`. Each new key cancels
    the request before it. So one read of `/reload` leaves one request, for `/reload`. Its list selects
    `reload` (an exact name gets 100 points more), and Return with that list writes `/reload ` and
    submits it trimmed. A Return that comes before the list ends finds no menu and submits the line as it
    is: `/reload`.
  - A stale list needs three things at the Return: an earlier read of part of the text, whose list has
    ended; a later read of the rest; and no list yet for the whole text. So Pi must read the one write of
    `/reload` in two pieces. Then Pi must also read nothing more until the Return, 501 ms later, or the
    list must take longer than that to end. Pi's own slash list is filtered in memory, with no wait on a
    file or a process. Neither Orca's three Pi extensions nor the kit's `pi-record.js` adds an
    autocomplete provider. A user's own Pi extension can.
  - **Seen** on 2026-10-21 with Pi 1.3.0's own `Editor`, `CombinedAutocompleteProvider`, `StdinBuffer`
    and built-in commands, outside Orca, with one more command `rreload` in the list (developer-679's
    probe, kept in the text of PR #681, not in the repo). Orca's shape, `/reload` then 501 ms then `\r`,
    submitted `/reload`, with the menu `/reload → reload` at the Return. `/reload\r` in one read
    submitted `/reload`. `/rel` and `oad` in two reads, then 501 ms, then `\r`, submitted `/reload`. The
    probe can see a stale list: `/rel`, its list ended, then `oad\r` in one read, submitted `/rereload`.
    A list made 800 ms slow submitted `/reload` with Orca's shape (no menu at the Return), and
    `/rereload` only with `/rel` and `oad` read 900 ms apart.
  - **Seen** on the same day on macOS (Darwin 27.0.0): of 120,000 writes of `/reload` to a pty's master,
    each in one `write`, a raw-mode reader in another process, which waits with `select` and then reads,
    never got one in two reads. This agrees with the kernel code above. It is a sample, not the proof.
  - So Pi reads Orca's one write of `/reload` in one piece, and the first thing that a stale list needs
    is not there. One send of `/reload` meets no stale menu, and the kit keeps it. This rests on the path
    above: Orca 1.4.225, its node-pty 1.1.0 and the macOS kernel. `obk session clear` and `obk session
    compact` type their commands a key at a time, 100 ms apart, so a list ends between two keys; that is
    why they need the check of the selected row and the space (#671, #673). Not seen: a live run in Orca
    for this point. The earlier live `/reload` runs above (#659) passed.
- **Project trust.** When the working folder or a folder above it has `.pi/settings.json`, `.pi/mcp.json`,
  `.pi/extensions|skills|prompts|themes`, `.pi/SYSTEM.md`, `.pi/APPEND_SYSTEM.md` or a project
  `.agents/skills`, Pi asks first, unless `--approve`/`--no-approve`, an extension, or a saved answer in
  `~/.pi/agent/trust.json` decides (`docs/security.md`). The last of the two flags on a line wins
  (`cli/args.js`). Context files (`AGENTS.md`, `CLAUDE.md`) load whatever the trust is. **Seen live**, in a
  folder with an empty `.agents/skills`: `Trust project folder?`, the folder, then `→ Trust`, `Trust parent
  folder`, `Trust (this session only)`, `Do not trust`, `Do not trust (this session only)`, and the foot
  `↑↓ navigate  enter select  escape/ctrl+c cancel`. The selection starts on `Trust`, which saves to
  `trust.json`. Two arrows down and a return took `Trust (this session only)`, and `trust.json` was
  unchanged. The kit's screen check does not see this screen (its pointer is `→` and its foot has no
  "Enter to"), and Orca gave it no `blockedReason`: `terminal wait --for tui-idle` was satisfied. So the
  kit puts `--no-approve` on every Pi launch line: Pi then loads none of the folder's own files and asks
  nothing, and the kit refuses `--approve` and `-a` as extra arguments (#578). A start with `--approve`
  showed no screen either.
- **Context files.** Pi loads one context file per folder, the first of `AGENTS.override.md`, `AGENTS.md`,
  `AGENTS.MD`, `CLAUDE.md`, `CLAUDE.MD`, from the working folder and the folders above it, and the one in
  `~/.pi/agent`. So the kit's `CLAUDE.md` link beside `AGENTS.md` is not read twice. **read in code**
  (`core/resource-loader.js`, `loadContextFileFromDir`).
- **Readiness.** `pi --list-models [search]` lists the models Pi can use, those of an extension's provider
  included (the owner's `cursor/…`), and exits 0. With no provider signed in it prints `No models
  available. Use /login …`; with no match, `No models matching "<search>"`. The search is fuzzy:
  `openai/gpt-6-luna` matched it, and `openai/gpt-6-luna:high` matched nothing. About 0.3 s each.
  `pi auth check --provider <p>|--model <m> --json --no-refresh` knows only Pi's own providers: it answered
  `provider_not_found` for `cursor` and `invalid_state` for `cursor/composer-2.5`, models the owner uses.
  So the kit asks `--list-models`, never `auth check`, and never asks for a credential. **verified**
  (local commands, 2026-10-16; the empty case with `PI_CODING_AGENT_DIR` set to an empty folder).
- **What Orca shows in a Pi tab** (**seen live**, Orca 1.4.225): `terminal show` gave `agentIdentity: pi`
  from the trust screen on; the title became `π - <name> - <folder>`; `worktree ps` listed the pane as
  `agentType: pi`, state `done` after the turn; Orca's `agent-hooks/last-status.json` held
  `providerSession { key: session_id, id: <the kit's id>, transcriptPath }` for the pane. Orca writes its
  Pi extensions into `~/.pi/agent/extensions` (`orca-agent-status.ts`, `orca-prefill.ts`,
  `orca-titlebar-spinner.ts`), and they load in a kit-made tab. Pi renames its process: `ps` shows command
  `pi` with no arguments.
- **Orca's own restore of a Pi tab** runs `pi --session <transcriptPath>`, with none of the kit's flags.
  **read in code** (the 1.4.225 bundle's resume command table). Not seen live.
- **Pi's update notice** (`Update Available … New version 1.3.0 is available. Run pi update`) is a line
  in the conversation, not a question; nothing answers it. **seen live**.
- **Fleet mail in a Pi tab (#634).** Read on 2026-10-17 in Pi 1.3.0 (installed on the owner's Mac that
  day; slice 1 saw 1.1.0) and the Orca 1.4.225 bundle, and seen live on 2026-10-18 on the same versions.
  - **Seen live** (2026-10-18, 04:22Z): one letter by `obk message send` to a Pi session of a real bot
    (kit-dev), in a tab the window had loaded (`orphaned: false`), its prompt telling it to run
    `obk message check` when told of mail. The letter had `delivered_at` within 1 s, and Orca's notice
    landed in Pi's session file as a user turn ("You have 1 orchestration message. Run `orca
    orchestration check --run <id>`."). 3 s later Pi ran the kit's `obk message check`, not the bare
    check the notice names; the check gave it the letter and marked it read, and Pi answered.
    Nothing was typed into the tab but Orca's notice.
  - In `test/system/pi-mail.test.js` (2026-10-18, 00:08 local) Orca listed the throwaway project's Pi
    tab and Codex tab as orphaned as soon as they were up, and `orca terminal switch` to the Pi tab,
    answered ok, left it orphaned for 15 s. The likely cause, worked out and not proven: the window had
    never loaded that project, and the Orca CLI has no command that opens one there. Seen live by #561
    (2026-10-18): one more project with one plain tab made the older projects' tabs real, and a tab
    added to the same project did not; the cause is not known. So the test took that step
    (`test/helpers/newer-project.js`) in a night run that named it, and failed plainly when a tab was
    still orphaned 30 s later. Since #687 it takes no such step: `obk up` loads the tab (#676), and
    the test fails when the tab is not real after `obk up` alone.
  - **Seen live** (2026-10-19, 00:37 local, the same test at a554dc7, passing): the step above made
    the idle Pi tab real. Orca's notice reached it 2 s after the letter, and its own
    `obk message check` with no `--bot` read the letter. Its reply by `obk message send` with no
    `--from` reached the Codex sender, which read it 24 s after the first letter. A letter without
    `--interrupt` to a busy Pi tab typed nothing into it. With `--interrupt` the send pressed Escape
    once, and Orca's notice came 4 s later. The busy Pi's 100-step loop stood at step 39 at the Escape
    and still at step 39 when both letters were read: it wrote no step after the Escape.
  - An earlier run of the same test (00:11 local, at b34ffc9) failed at the reply. The test's prompt
    sent the Pi's check output only to a file (`>>`), so the Pi's tool result was "(no output)". The Pi
    never saw the letter that asked it to reply, and the Orca mailbox held no reply. The check now goes
    through `tee -a`. This was a fault in the test, not in the kit.
  - `orca terminal list` shows a Pi tab's title in Orca's own words: `Pi - <name> - <folder>`, and
    `Pi ready` at rest after a turn. Pi itself writes `π - <name> - <folder>` (its `APP_TITLE` is `π`);
    Orca's renderer has the label table `pi: { workingLabel: "Pi", idleLabel: "Pi ready", … }`, and its
    main bundle puts the label in place of `π` for the title it shows. **read in code**; the two shown
    titles **seen live**.
  - Pi has no messaging between sessions of its own, so the kit sends every letter to or from a Pi
    session by the Orca mailbox. A Pi launch line starts with the kit's mailbox step, as a Codex line
    does.
  - Orca's Pi extension `orca-titlebar-spinner.ts` titles the tab `π - <name> - <folder>` at rest and
    `<braille frame> π - <name> - <folder>` while Pi works, and `π ! …` while a dialog waits. Orca's
    status rules for agent `pi` read `^π - ` as idle, and Pi's hooks count as `authoritative`. So Orca's
    notice reaches a Pi tab by the same rule as a Claude Code tab: an idle title seen live, and a tab
    the window has loaded (section 1).
  - Pi's bash tool runs each command with Pi's whole environment (`getShellEnv` spreads `process.env`),
    so `ORCA_TAB_ID`, `ORCA_TERMINAL_HANDLE`, `OBK_TAB_SHELL` and `OBK_CLI` reach an `obk` that a Pi
    session runs. So `obk message check` and `obk message send` take the caller from a Pi tab, as from
    a Claude Code tab. Pi has no shared background server, so the Codex refusal of #408 does not apply.
  - An Escape while Pi works aborts the turn (`app.interrupt`, the editor's `onEscape`), and the abort
    kills the running command's whole process tree (`core/tools/bash.js`, `killProcessTree`). Codex
    keeps such a command as a background terminal; Pi does not, so `message send --interrupt` says
    nothing of it for Pi. An Escape also puts any queued steering or follow-up messages back into the
    editor.
  - A line typed while Pi works is queued as a steering message (Enter), not a new turn. Orca types its
    notice only into an idle tab.
- **First-run screens of Pi 1.3.0, and what a session leaves (#648).** Read on 2026-10-18 in Pi 1.3.0's
  `dist/` (the bundle the bin runs, `dist/bundle/chunks/`, has the same strings), and seen in one probe
  outside Orca: a throwaway folder, a plain pseudo-terminal of 120 by 40, every `ORCA_*` and `OBK_*`
  variable removed (Orca's Pi extensions then do nothing), the line `pi --no-approve --session-id <uuid>
  --name pi-probe-648`, no prompt and no model turn, then ctrl+d.
  - **Seen outside Orca**: Pi printed `Warning: No project session found with id '<id>'; creating a new
    session with that id.` and a `Model scope: …` line, then its startup help, `[Skills]`,
    `[Extensions]` (Orca's three and the user's two packages), the editor and the foot. No question
    waited for a key. ctrl+d ended it with exit 0, and no Pi process was left. `settings.json`,
    `models.json` and `trust.json` in `~/.pi/agent` had the same SHA-256 before and after. Pi made the
    working folder's session folder under `~/.pi/agent/sessions` at once, empty, since there was no turn;
    the throwaway folder stayed empty. What Orca's extensions add in a real tab is not seen yet.
  - **With `--no-approve` and an existing `~/.pi/agent/settings.json`, no core screen of Pi's waits for
    a key**, before or after a turn. **read in code**: `--no-approve` sets the trust override to false
    (`cli/args.js:232`), so `main.js:595` never asks, and nothing is read from or written to
    `trust.json`. The other candidates do not ask: the changelog is lines in the chat, and shows nothing
    when `lastChangelogVersion` is the running version (`interactive-mode.js:988-1008`); there is no
    consent screen apart from the first-time setup below; the model selector and login open only on `/model`, ctrl+L or `/login`; the update
    notice is lines in the chat; a missing package in `settings.json` is installed by npm with no question;
    and after a turn there is no rating or feedback question, and compaction asks nothing.
  - **What can still wait for a key** (**read in code**; none of them seen): Pi's first-time setup, which
    `--no-approve` does not skip, on an official build with `PI_EXPERIMENTAL=1`, no `PI_CODING_AGENT_DIR`
    and no `settings.json` (`main.js:539`, `cli/startup-ui.js:98-113`): `Welcome to Pi, the minimal
    coding agent.`, then `Pick a theme.` with foot `↑↓ navigate  enter continue  escape/ctrl+c skip setup`,
    then `Opt-in to anonymous usage data sharing?` with foot `… enter finish  escape/ctrl+c skip setup`
    (`components/first-time-setup.js`); Pi's deprecation warning, `Press any key to continue...`, when
    `~/.pi/agent/hooks` or `<cwd>/.pi/hooks` exists, or a `tools/` folder there holds more than `fd` and
    `rg` (`migrations.js:203-268`); a dialog that an extension opens in its `session_start`, which holds
    the start prompt until it is answered: `ctx.ui.select` and `confirm` drawn with the trust screen's `→`
    pointer and foot `↑↓ navigate  enter select  escape/ctrl+c cancel`, and `ctx.ui.input` with the foot
    `enter submit  escape/ctrl+c cancel` (`components/extension-input.js:47`); and a tool's question during
    a turn, such as `cursor_ask_question` of the
    `pi-cursor-sdk` package on a `cursor/…` model. The installed extensions open no dialog at start.
    Without `--no-approve`, a bot folder under a bots repo whose root has `.agents/skills` would get the
    trust screen, since a `.agents/skills` in any folder above counts (`core/trust-manager.js:151-170`).
    So the kit knows these shapes by name, answers none of them, and says what is on the screen (#648).
  - **A bad `--model`** (not found, ambiguous, unknown provider) makes Pi print the error and exit 1
    before its screen comes up (`main.js:745-753`); an empty `--name` exits 1 too (`main.js:570-577`).
    With no `--model`, Pi takes the first of the user's `enabledModels`.
  - **What Pi writes for a session** (**read in code**): its session folder at start, and the session file
    at the first message (`session-manager.js:290-300, 784-813`); nothing in the working folder, no pid
    file and no lock of its own. `settings.json` changes only for a new `lastChangelogVersion` or a missing
    `deviceId`; `auth.json` may be written on a token refresh; `pi-cursor-sdk` writes its two
    `cursor-sdk-*.json` files in `~/.pi/agent`. So a retired Pi session leaves its conversation file, as a
    Claude Code or Codex session leaves its transcript, and the book keeps its id under retired.
  - **On quit** (**read in code**): ctrl+d on an empty editor, or ctrl+c twice, ends Pi; a running bash
    tool's process group is killed with SIGKILL (`core/tools/bash.js:63-81`), and closing the terminal
    kills the tracked children too. A process that a finished command left in the background is not
    tracked, and lives on (worked out, not proven), which is what the retire's stop of the work dir's
    processes is for (#537).
- **Rules and skills in a Pi session (#659).** Read in Pi 1.3.0's `dist/` (`core/skills.js`,
  `core/resource-loader.js`, `main.js`, `modes/interactive/interactive-mode.js`) and seen live on
  2026-10-19 between 01:30 and 01:45 local. Each probe ran the real `pi` 1.3.0 outside Orca, in a
  throwaway folder in the scratchpad: a bot folder with `AGENTS.md`, a `CLAUDE.md` link to it,
  `.agents/skills` holding one real skill folder, one link to a skill folder outside and one link that
  leads nowhere, and `.pi/skills` holding one more. The `ORCA_*` and `OBK_*` variables were taken out
  of each probe's environment, so Orca's Pi extensions told Orca nothing. The probes that asked the
  model used `openai/gpt-6-luna` at thinking `low` and prompts that asked only for a word.
  - **`--skill <folder>` loads every skill in that folder with `--no-approve` on.** **Seen live**, by
    `pi --mode rpc --no-session --no-approve --skill <bot>/.agents/skills` and RPC `get_commands`, which
    lists the skills and calls no model: the real skill and the linked one were listed, with source
    `local` and scope `temporary`. The link that leads nowhere was left out with no message
    (`skills.js`: "Broken symlink, skip it"). The `.pi/skills` skill was not listed. Without `--skill`,
    the same line listed none of the folder's skills. With `--approve` instead, the `.pi/skills` skill
    and both `.agents/skills` skills were listed. Each run listed the skills in the user's own
    `~/.agents/skills` as well: Pi reads that folder whatever the trust.
  - In code: Pi resolves each `--skill` path against the working folder and gives it to the resource
    loader as an extra skill path. The loader loads extra paths whatever the project trust and whatever
    `--no-skills`. In a folder it follows links to folders, takes a folder with a `SKILL.md` as one
    skill and looks no deeper, skips names that start with `.` and `node_modules`, and honours
    `.gitignore`, `.ignore` and `.fdignore`. A skill's name is its frontmatter `name`, or else its
    folder's name. A skill with no `description` is not loaded. Of two skills with one name, the first
    found wins, and Pi warns of the other. The `<location>` the model is given is the path through the
    link, not the real path.
  - `--no-approve` gives no implicit trust on `/reload` either: `main.js` sets `autoTrustOnReloadCwd`
    only when neither flag is given, and `trust.json` is left alone. **read in code**.
  - **A running Pi session does not take a new skill, or a changed `AGENTS.md`, by itself.** **Seen
    live** in an interactive `pi --session-dir <scratch> --no-approve --skill <bot>/.agents/skills`
    driven through a pseudo-terminal. After the first turn, a link to a second skill was put into
    `.agents/skills`, the first link was taken away, and `AGENTS.md` got another probe word. The
    second turn's session file held no new system message. Then `/reload` printed `Reloaded
    keybindings, extensions, skills, prompts, themes, and context files` and listed the new skill
    set. The third turn's session file held a `message` with `role: "system"` whose `sections` were
    `project_context` (the new probe word) and `skills` (the new skill in, the old one out).
  - **`/reload` reloads more than skills.** **Seen live**: its box said `Reloading keybindings,
    extensions, skills, prompts, themes, and context files...` and its status line `Reloaded
    keybindings, extensions, skills, prompts, themes, and context files`. The next turn took the new
    `AGENTS.md` with the new skills, as above. In code (`agent-session.js`, `reload`), it also reads
    the settings files again, stops every extension with `session_shutdown` (reason `reload`) and
    starts them again with `session_start`, Orca's three Pi extensions and the user's packages among
    them, and keeps the tools that were on. The conversation stays as it was. So `obk skills build`,
    by typing `/reload`, also gives a running Pi session the bot's current `AGENTS.md` and restarts
    its extensions. Not seen live: what an extension of the user's does at that restart.
  - So Pi 1.3.0 sends a change to its system prompt as a system message at the next turn, with only
    the sections that changed (`_preparePromptAndToolLoadout`, `diffSystemPromptSections`). An
    `/export` to HTML shows the prompt the session started with, not that change, so it cannot show
    whether a reload took. A model asked to list its skills after a reload once repeated its earlier
    answer: the session file is the check.
  - **`/reload` is refused while Pi works.** **Seen live**: `/reload` typed during a turn that ran
    `sleep 20` printed `Wait for the current response to finish before reloading.`, and nothing was
    reloaded or queued. In code, the editor's submit handler takes `/reload` before it looks at
    whether Pi is streaming (`handleReloadCommand`), so a busy Pi does not keep it for later, unlike a
    line of text, which it queues as steering.
  - **Typed one character at a time, `/reload` did not run.** **Seen live**: with 10 ms between
    characters, the command menu opened at `/` and the return did not run `/reload`. The same text
    written to the terminal in one piece, then a return 0.3 s later, ran it. `orca terminal send
    --text /reload --enter` runs it: **seen live** in `test/system/pi-rules-skills.test.js`
    (2026-10-19, 03:54 local, Pi 1.3.0, Orca 1.4.225, run 82c8eb9e). After `obk skills build`
    typed it, the tab showed `Reloaded keybindings, extensions, skills, prompts, themes, and context
    files`, and the session file's system message at the next turn named the skills added since.
  - **Orca calls a Pi tab idle while Pi shows a selector.** Seen live by developer-660 on
    2026-10-19 at 02:15 local (Pi 1.3.0, Orca 1.4.225), not by this slice: with Pi's `/model`
    selector open, `terminal wait --for tui-idle` answered ok with no `blockedReason`, and the kit's
    gate found no question on the screen. The selector points with `→` and ends `Enter to select ·
    Ctrl+S to set as default · Escape/Ctrl+C to cancel`. In code, each of Pi's selectors and dialogs
    ends with its cancel key, `escape/ctrl+c` by default, then `cancel`, `to cancel`, `to close` or
    `skip setup` (`components/*.js`, `keyHint("tui.select.cancel", …)`). Pi draws the key from the
    user's keybindings, and the model selector draws no foot when it has no set-as-default hint. So
    the kit's screen check counts that foot as a question on a Pi screen, and only there (#659). A
    rebound cancel key, or a selector with no foot, is not seen. In the same live run (82c8eb9e),
    with `/model` open, `obk skills build` said `not told` with `question-on-screen` and typed
    nothing. In that run Orca's own wait called the tab not idle, so Orca's answer is not the same
    each time; the screen check does not depend on it. **seen live**
  - Context files: the probes' startup listing showed `[Context] AGENTS.md` and no `CLAUDE.md`, and
    the line `This project is not trusted. Project .pi resources and packages are ignored.` **seen
    live**.
  - So the kit puts `--skill <bot home>/.agents/skills` on each Pi launch line, the folder it already
    links every bot's skills into for Codex, and never writes into `~/.pi/agent`. `obk skills build`
    types `/reload` into a Pi session's tab only when Orca finds it idle. A Pi session reads the bot's
    `AGENTS.md` because its tab starts in the bot folder.
- **`obk health` and a Pi session (#660).** Seen live on 2026-10-19, 02:15 local, in a throwaway fleet
  (a research probe through `npm run test:system`, not kept), Pi 1.3.0 and Orca 1.4.225, five Pi sessions
  on `openai/gpt-6-luna` at thinking `low`. What health said before #660:
  - A healthy Pi, idle after its start turn: no finding, `running: yes`. Every setting was `unknown`:
    health read the Pi record with the Codex reader, which finds nothing in it.
  - After `/quit` in its tab: the shell-in-front finding, in the same words as for Claude Code and
    Codex, with the restart command. Pi printed `To resume this session: pi --session <id>` and left
    the tab's shell in front.
  - Its tab closed: the "Orca has no tab of that id" finding, as for the others.
  - The book given another id than the one Pi was in: the real id was named as a conversation the
    book does not name, in words about the kit's hook ("a clear it did not record, or a Codex hooks
    file trusted late"), which are not true for Pi. Nothing said that the book's own id had no Pi
    record.
  - A session whose model Pi does not list, and health with no `pi` on PATH: no finding.
  - No hook finding and no permission-rule finding for the Pi-only bot.
  - Pi's model selector (`/model`): no finding. The kit's typing gate answered that the tab was idle
    and could take a line, and Orca's `terminal wait --for tui-idle` was satisfied with no
    `blockedReason`. The selector replaces Pi's input box between its two rules, with a `→` pointer,
    and its foot is `Enter to select · Ctrl+S to set as default · Escape/Ctrl+C to cancel`, which the
    kit's screen check does not take for a question. Its title stayed `π - <name> - <folder>`, with no
    `!`. #661 teaches the screen check this screen; health has no screen finding for any harness.
  - `ps -E -ww -o command= -p <pid>` of a running Pi gave the one word `pi`: no arguments and no
    environment, so neither `ORCA_TAB_ID` nor the kit's `OBK_TAB_SHELL` mark can be read. So health
    cannot tell a Pi that the kit started from one that Orca restored with `pi --session <path>`
    (above), and it says nothing about it. `frontOfTab` gave `{ front: 'program', command: 'pi' }`,
    and the gate gave `agent: 'pi'`, `idle: true`.
  - Orca's `terminal show` gave `agentIdentity: pi` and the title `Pi ready` or `π - <name> - <folder>`;
    after `/quit` the identity was gone. Every tab of the throwaway project was listed as orphaned.
  - A Pi record names the model and thinking level on each reply: an assistant `message` carries
    `provider`, `model` and `thinkingLevel`, beside the `model_change` (`provider`, `modelId`) and
    `thinking_level_change` (`thinkingLevel`) lines written at the start. **seen** in a kit-dev Pi
    record of 2026-10-18, and **read in docs** (`docs/session-format.md`: a `model_change` may name a
    virtual model, and the replies then name the physical model that answered).
  - How Pi takes a model pattern and keeps its selection, **read in code** (Pi 1.3.0), after the
    reviewer's points on #660. `resolveModelReference` ignores case. A `provider/` prefix is only a
    hint: the whole text may be a model id on another provider, such as `anthropic/claude-opus-5-5`
    on `openrouter`. A pattern that is part of a model's id or display name also resolves, so which
    model it chose depends on Pi's catalog. On a resume with `--model` or `--thinking`, Pi writes no
    `model_change` or `thinking_level_change` (`sdk.js`), so an old change line can stand before
    replies on another model. `getBranchSelection` keeps the last `model_change` over later replies
    only when the catalog says it names a virtual model (api `pi-virtual`), and only while that
    model is registered: "If the virtual model is no longer registered, Pi falls back to the physical
    model that answered last" (`docs/virtual-models.md`). A `custom` line `pi.virtual-model-state`
    or a failed routing (an assistant message with api `pi-virtual`) shows that a model was virtual
    once, not that its router is still there. A reply's `thinkingLevel` is the level of the request,
    after a router changed it (`pi-agent-core`, `agent-loop.js`). So health takes the reply when the
    change names the same model, or one that a reply shows is physical. Otherwise a match on either
    is `unknown`, so a session on a virtual model always shows its model and level as `unknown`,
    which is no finding. A pattern that is part of an id is `unknown` too. The record does not hold
    a display name, so a pattern that is one shows as a mismatch.
  - **Seen live after #660** (2026-10-19, 03:45 local, `test/system/pi-health.test.js` at 584d806,
    passing, same versions): the healthy Pi had model `match` (observed `openai/gpt-6-luna`) and effort
    `match` (observed `low`), read from its record, and no finding. With another id in the book: the
    finding that Pi has no record of it, and the one that names Pi's real id as not in the book, neither
    with words about a hook. A model Pi does not list: a config finding naming the session, the model
    and `pi --list-models`. No `pi` on PATH: one config finding to install Pi, and no model finding.
