// A fake Orca CLI for the ordinary suite. `OBK_ORCA` points every sandboxed
// run at it, so `npm test` never reaches the real Orca — not even by mistake.
//
// It answers the commands the kit is allowed to use, in the envelope Orca
// 1.4.205 really uses (docs/prd/prd.md, the slice interface and the tech notes),
// it remembers what it was told to create and what was typed into each tab,
// and it can be steered into every way Orca can let the kit down. Its whole
// world is two files in one directory, named by OBK_FAKE_ORCA_DIR:
//
//   state.json   what Orca "has", and how it should misbehave
//   calls.log    one JSON line per call: { args, cwd, caller }. `caller` is
//                the ORCA_TERMINAL_HANDLE of the process that made the call,
//                the terminal Orca attests it as, and is left out for a call
//                from a plain shell outside Orca, which has none.
//   clock.log    one JSON line per call, in the same order: { args, at }, `at`
//                the time the call reached the fake, in ms since the epoch
//                (#391: how far apart the kit's keys were sent). Apart from
//                calls.log so that nothing reading that one sees a new key.
//
// state.json, all optional except the lists:
//   setups      [{ id, projectId, hostId, repoId, path, displayName, kind, ... }]
//   terminals   [{ handle, tabId, worktreePath, title, typed: [...],
//               notices: [...], ... }]
//               `typed` is what the kit sent into the tab with `terminal send`,
//               one `{ text, enter }` per send, with `waitSubmit` and
//               `retryRequest` as well, as given, when the send carried
//               `--wait-submit` or `--retry-request`. Every send the fake answers
//               is typed: it does not model Orca replaying a receipt for a
//               request id it has seen instead of typing again.
//               The fake does not run what is typed, with one exception: the
//               step a launch line starts with, which gives the session its
//               mailbox (see `holdSteps`).
//               `notices` is what Orca itself wrote there: "You have N
//               orchestration message. Run `orca orchestration check --run
//               <id>`", one per message sent to a Run this terminal
//               coordinates. Neither is part of what Orca reports about a tab.
//               A terminal with `orphaned: true` is listed the way Orca 1.4.207
//               lists a tab of a project its window has not loaded: the same
//               handle and ptyId, but `tabId` and `leafId` both `pty:<ptyId>`
//               and `orphaned: true`. Its real tab id is still the one kept
//               here, and it is what `terminal close` and `terminal show`
//               answer with. Set it back to false and it is listed as it was
//               made. Seen live (#187, #185, the review of PR #190).
//   automations [{ id, name, enabled, rrule, provider, prompt, runContext }]
//               The daily jobs Orca runs by itself. Orca does **not**
//               deduplicate them by name: the same --name against the same
//               workspace twice gives two automations, both listed and both
//               schedulable (verified live, 2026-09-21), so the fake creates a
//               second one just as readily. Making that idempotent is the
//               kit's job, and a fake that quietly merged them would hide the
//               one failure this is worth testing.
//   repoAddKind the kind `repo add` registers a folder as (Orca says "git" for
//               a folder inside a git repo, which is why the kit must correct it)
//   repoAddAsGiven  true: `repo add --path <p>` registers <p> itself, as Orca
//               did up to 1.4.23x. Left out, it registers the top folder of the
//               git repo <p> is in, as Orca 1.4.240 does (seen live, #712):
//               `repo add --path <T>/a/bots/b1`, with only `<T>/a` a git repo,
//               answered a repo at `<T>/a`. The top folder is what
//               `git rev-parse --show-toplevel` gives in <p>, so a `.git` that
//               git does not take as a repository (an empty folder, say) does
//               not count, and the search goes on up. It is spelled as <p> is
//               spelled: the ancestor of <p> that is that folder. A path in no
//               git repo is refused `runtime_error`, "Not a valid git
//               repository: <p>", and changes nothing. A setup at <p> or at the
//               top folder is answered as the one Orca has, and nothing is made.
//               What `project setup-update` and the rest do is the same either way.
//   hold        { command, gate, from, when, then, ms }, or a list of them, each
//               with a gate of its own — the first call of `command` after the
//               `from` made before the hold was set (0 if left out), from a
//               process whose environment has every variable `when` names set
//               to the value it gives (any process, if left out), waits until a
//               file is at `<gate>.go`. It writes its own pid to `<gate>.held`
//               first, so a test knows the call is in progress and can kill the
//               caller then, or let another run go on (#712). Once the file is there, `then: 'drop'`
//               ends the call with no answer and nothing changed, as a call that
//               never reached Orca's runtime; anything else lets it go on as it
//               would have, from the world as it is by then: Orca carried out a
//               call whose caller is gone. Either way it writes `<gate>.done`
//               as it exits. Bounded: after `ms` (30 s if left out) with no
//               file, it goes on as if dropped. Only that one call is held.
//   reachable   false: the app answers but its runtime is not there
//   status      an answer for `status` to print instead of its own (null counts)
//   waitIdle    what `terminal wait --for tui-idle` finds in the tab:
//                 true (default) a TUI that is up and idle: ok, satisfied
//                 'blocked'      a TUI that is up with something to answer:
//                                ok, not satisfied, and the reason
//                                `blockedReason` names
//                 'busy'         a harness that is up and working: Orca
//                                refuses with `timeout`, as for a shell
//                 false          no TUI at all — a plain shell prompt — which
//                                Orca reports by refusing with `timeout`
//                 'quit'         a harness that quit back to its shell: ok,
//                                satisfied, as though a TUI were idle there
//               A list is one of those per call of `terminal wait`, the last
//               entry answering every call after it, counted from the call
//               after the list was set (`waitIdleFrom` is how many came
//               before, which helpers/cli.js writes). [true, false] is a tab
//               the harness came up in and then died in: the thing a single
//               look cannot tell from a harness that is running.
//               Measured live on Orca 1.4.209 with Claude Code 2.1.281 and
//               Codex 0.156.1 (#232): a busy harness and a plain shell both
//               time out, and a shell Codex quit to answers ok. So neither a
//               timeout nor an ok says whether a harness is there; what a tab
//               holds is read from its process group, by the fake `ps` in
//               helpers/fake-ps.js, and `waitIdle` also decides who is in
//               front there unless a test says otherwise.
//   blockedReason  the reason a 'blocked' wait names for every tab. Left out,
//               agent-interactive-prompt. Orca's names are in the tech notes
//               (section 1); live, Codex's trust question answered
//               agent-trust-workspace (captured, #342), and went on answering
//               it after the question was answered (seen live, not captured).
//   foreground  who is in front of every launched tab, for the fake `ps`:
//               'harness', 'shell', or one of the ways it cannot be read
//               (helpers/fake-ps.js lists them). Left out, it follows waitIdle.
//               One terminal can carry a `foreground` of its own, for that
//               tab alone; Orca never reports it. A terminal's `environment`
//               says what the program in front carries for `ps -E` (#318):
//               left out, what the kit's launch line gave it; 'orca' for a
//               harness Orca resumed by itself (helpers/fake-ps.js lists the
//               rest). Orca never reports that either.
//   tty         how every tab's tty reads, for the fake `lsof` and `stty`
//               (#498): 'prompt', the default, is a shell ready for a launch
//               line; helpers/fake-tty.js lists the rest. Orca never reports it.
//   byName      { "<word>": { front, tty, screen } } — for the tab whose title
//               ends with that word, a session's name, set before the kit makes
//               it (#498): who is in front before anything is launched in it,
//               how its tty reads, and its screen (helpers/fake-ps.js).
//   screen      the rows `terminal read --screen` renders for every tab that has
//               no `screen` of its own: one string per row, as Orca 1.4.212
//               answered (captured live, #329; the captures in
//               helpers/screens.js end at their last drawn row). Left out, the
//               harness's idle screen as captured, with no question on it:
//               Codex's for a tab a Codex launch line was typed into, Pi's
//               for a tab a Pi launch line was typed into (a reconstruction,
//               PI_IDLE: Pi never draws Claude Code's screen, #663), Claude
//               Code's for any other (helpers/screens.js, CODEX_IDLE, PI_IDLE
//               and CLAUDE_IDLE). So a test that says nothing about screens
//               means what it meant before. One terminal can carry a `screen`
//               of its own, for that tab alone, or `screen` under its entry in
//               `byName` (helpers/fake-ps.js), set before the kit makes it.
//               Orca shows it only through `terminal read`, never in `list`
//               or `show`.
//   screenSource  the `source` `terminal read --screen` answers with: `screen`,
//               the default, for the rendered screen, or `screen-unavailable`,
//               Orca's word when a screen was asked for and none could be
//               rendered, when `tail` holds accumulated output instead (here the
//               same rows, so a kit that ignored `source` would believe them).
//               A read without `--screen` answers `stream`, for accumulated
//               output. Those three words are Orca's help text; only `screen`
//               was seen live. One terminal can carry a `screenSource` of its
//               own, as with `screen`.
//   draft       on one terminal only: the text in the harness's input line,
//               which `terminal read` answers as `draft` beside `tail`, with or
//               without `--screen`. Orca 1.4.223 does so for Claude Code
//               2.1.296, whose `tail` shows that line as a bare `❯`, and leaves
//               the key out when the line is empty (#510, seen live). Its help:
//               "When present, draft is UI-only composer text excluded from
//               tail". Left out, a read gives no `draft`.
//   screenAfterSend  on one terminal only: the rows its screen shows once the
//               next `terminal send` reaches it, as a screen that moves on when
//               a key answers it. That send puts it in place as the terminal's
//               own `screen` and clears it, so a send after that changes
//               nothing. Left out, a send leaves the screen as it was.
//   nextScreens  on one terminal only: a list of screens, one for each of the
//               next sends, in order: the first `terminal send` puts the first
//               in place as the terminal's own `screen`, the second send the
//               second, and so on, each taken off the list as it is used. A
//               send after the list has run out changes nothing. A screen that
//               moves on with every key, as a harness's input line and its
//               menus do while a command is typed, entered and answered (#391).
//               When a terminal carries both, `screenAfterSend` is used first.
//               An entry may be `{ screen, tuiIdle }` in place of the rows: it
//               puts up `screen` and sets the terminal's own `tuiIdle` to what
//               it says, or takes it away when it says nothing. Its `draft`
//               is the terminal's `draft` from then on; an entry with none,
//               rows alone included, takes the draft away. With `then`,
//               and `reads` (1 if left out), the screen moves on by itself:
//               `screen` answers the next `reads` reads of that tab, and
//               `then` every read after them, until a send moves it on again.
//               A screen that draws late, after the key that caused it has
//               gone in (#391: a menu drawn with an at-work row the read
//               before did not show).
//   tuiIdle     on one terminal only: what `terminal wait --for tui-idle`
//               finds in that tab, one of the `waitIdle` words below, in
//               place of `waitIdle`, which goes on deciding everything else
//               (who `ps` finds in front, what a send's receipt says). A
//               screen Orca's tui-idle reads apart from the harness's state:
//               an open slash popup, worked out on live run 3 of #391 to stop
//               tui-idle answering ok (not seen). Orca never lists it.
//   agentIdentity  what `terminal show` and `terminal list` give as every
//               tab's `agentIdentity`, when the key is there (null included).
//               Left out, a tab carries its own: null when it is made, and the
//               harness its launch line names once that line is typed into it:
//               `claude`, `codex`, or `pi` for a Pi tab (seen live on Orca
//               1.4.225, tech notes, section 6; #634).
//               Live it is both late and stale (#232): up to ~5 s after the
//               launch line it may not be there yet, and a tab back at a zsh
//               prompt still said `codex` more than 70 s after Codex quit. The
//               fake keeps a tab's own value after its harness quits, as Orca
//               does.
//   submit      what Orca sees happen after a text-plus-Enter `terminal send`
//               it was asked to watch with `--wait-submit`, in every tab that
//               has no `submit` of its own:
//                 'turn-started' (default) the line started a turn: the receipt's
//                                `prompt.stages` are input_accepted and
//                                turn_started, and there are no warnings
//                 'unseen'       no turn start within the wait: stages
//                                input_accepted alone, and Orca's warning that
//                                the Enter may have been swallowed, naming
//                                the request id to confirm it with. The
//                                default, in place of 'turn-started', for a
//                                tab with a harness launched in it while
//                                `waitIdle` says 'busy' (as the last `terminal
//                                wait` found it, when it is a list): seen live
//                                (#402), a busy harness's receipt never showed
//                                turn_started, even after a 60 s wait. A
//                                `submit` a test sets wins over that.
//                 'unsupported'  Orca did not watch the line at all and answers
//                                a receipt it builds itself: stages
//                                input_accepted alone, `provider` and
//                                `observation` both 'unsupported',
//                                `baselineWorkingSequence` 0, and its warning
//                                that this provider cannot report delivery.
//                                Seen live (#394) when the kit's line raced
//                                Orca's own notice in a Claude tab.
//                 'old-host'     the same from an Orca host too old to keep
//                                prompt receipts: `provider` 'old-host',
//                                `observation` 'unsupported', and its warning
//                                to update Orca on that host (#394).
//               These two answer so with or without `--wait-submit`: Orca
//               watched nothing either way.
//               The answer is Orca 1.4.214's, key for key (seen live, #394):
//               `result.send` carries `handle`, `accepted`, `bytesWritten` and
//               the `prompt` receipt, `result.mutation` the request id again,
//               and `result.warnings` Orca's words when it saw no turn start.
//               An idle harness answered 'turn-started' in about 1.8 s; a
//               harness busy mid-turn queued the line and answered it later,
//               and still answered 'unseen', in Claude Code and Codex alike.
//               Orca has no stage for a queued line, so a queued line and a
//               lost one look the same. A send without `--wait-submit` is not
//               watched, and answers input_accepted alone with no warning: that
//               is worked out from Orca's help, not seen live. Neither is the
//               receipt for a tab with no harness in it, which here is the same.
//               `bytesWritten` is the fake's own count. One terminal can carry a
//               `submit` of its own, for that tab alone; Orca never lists it.
//   fail        { "<command>": { code, message, after } } — that command
//               answers ok:false. With `after: n` the first n calls of it go
//               through and the ones after that fail, which is how a test
//               breaks the second tab of a run and not the first. With
//               `since: "<other command>"` it goes through until that other
//               command has been called, and fails every time after, which is
//               how a test refuses the listing after a delete and not before.
//               `sinceFrom` counts the calls of that other command made before
//               the failure was set (0 if left out), as it does for `hang`, so
//               a setup's own calls do not count (#498: diagnostics refused
//               once a launch line is typed, and not before).
//               With `times: n` only n calls fail, the first n after the `after`
//               ones, and every call after them goes through again: a refusal
//               that comes and goes, as `terminal_handle_stale` did live on
//               1.4.209 (#294), where the same handle worked minutes later.
//               With `with: "<flag>"` only a call that carries that flag
//               fails: `{ "orchestration check": { with: "--ack" } }` refuses
//               an acknowledgement and lets a plain read go through (#729).
//   reissue    { "<handle>": "<new handle>" } — once a call naming that handle
//               with `--terminal` has been refused, the next `terminal list`
//               that reports its terminal hands it out under the new handle,
//               and from then on it has only that one: the old handle is
//               refused as any handle the fake does not have. Read in Orca
//               1.4.209's bundle (#294): `terminal list` re-issues a handle at
//               the tab's current state, and the string usually stays the
//               same; this is the case where it does not. Left out, a listing
//               hands out the handle it always has.
//   keepOnDelete  true: `project setup-delete` answers ok, in the same words
//               as a delete that took, and the setup stays in `setups`, so the
//               listing after it still has it. A delete Orca answered but did
//               not carry out: not seen live, and the case #282 guards
//               against, where the answer alone would have the kit report a
//               project gone that Orca still has.
//   readdOnDelete  true: `project setup-delete` removes the setup and answers
//               ok, and a new setup appears at the same path under a new id,
//               as `repo add` would make it. The id the kit deleted is off the
//               listing, but the folder is still one of Orca's projects. Not
//               seen live either; it is the other half of "no longer listed"
//               in #282, which a check by id alone would call gone.
//   deleteGuard  { workspaces, terminals } — the guard Orca's next release puts
//               on `project setup-delete` (commit cb69d52455, stablyai/orca#27172,
//               in no tag yet; read in Orca's code, not seen live, #528). A
//               delete without `--force` of a project that has live terminals or
//               saved workspace details is refused, code `runtime_error`, in
//               Orca's words: "This project has <parts>. Removing it detaches
//               those terminals from Orca and deletes the saved workspace
//               details. Re-run with --force to remove it anyway.", the parts
//               "N terminal(s) still open" and "saved details for N
//               workspace(s)", joined by " and ". A refused delete changes
//               nothing. A delete with `--force` checks nothing and goes ahead
//               as before. `workspaces` (1 if left out) is how many workspaces
//               Orca keeps saved details for in the project: a project with a
//               workspace normally has them, even with all its tabs closed, so
//               in practice a plain delete is refused. The live terminals are
//               the ones in the fake's world at the setup's path, a closed one
//               still lagging under `closeLag` included, and `terminals` more
//               (0 if left out): ones Orca still counts open after their
//               closes and no listing shows. `true` is `{}`. Left out, there
//               is no guard, as on Orca 1.4.223.
//   forceUnknown  true: `project setup-delete` with `--force` is refused as
//               Orca 1.4.223's CLI refuses a flag the command does not take,
//               before it reaches the runtime, so before the setup is looked
//               for: code `invalid_argument`, message "Unknown flag --force for
//               command: project setup-delete", and nothing changes. The same
//               delete without `--force` goes ahead, with no guard. Read in
//               Orca's code, not seen live (#528). Orca's `data` for this
//               refusal was not recorded, so the fake's is empty.
//               With neither key the fake takes `--force` and a plain delete
//               alike: on this point it is neither Orca, so every test written
//               before #528 means what it meant, and a test about the flag
//               names the Orca it means.
//   closeLag   a whole number: how many more `terminal list` answers still
//               carry a terminal after its own `terminal close` has answered
//               ok. 0, the default, is a close the listing agrees with at once.
//               Seen live and written down in both system tests: Orca answers
//               the close before `terminal list` stops reporting the tab, for a
//               second or two on a busy machine, so a caller that believes the
//               answer and lists straight away finds the tab it just closed.
//               Counted in listings that report it, not in seconds, so a test
//               does not depend on how fast anything runs; the terminal is gone
//               from the fake's world once the count runs out. It goes on
//               answering `rename`, `wait` and `send` while it lags, because to
//               anything that found it in a listing it is a tab like any other.
//   closingAs  { connected, ptyLive } — how a terminal that `closeLag` keeps
//               listed after its close looks while it lags (#733). `connected`
//               is the `connected` that `terminal list` and `terminal show`
//               give it from the close on, true or false; left out, they give
//               no `connected`, as before. `ptyLive: false` takes its session
//               out of `diagnostics memory` from the close on, as a pane whose
//               process has ended; left out or true, `diagnostics memory` goes
//               on listing it, as before. One terminal can carry a `closingAs`
//               of its own, for that tab alone, in place of the state's; Orca
//               never lists it. It changes nothing for a terminal that has not
//               been closed, or for a close with no lag. Read in Orca 1.4.255's
//               source: `terminal list` gives every pane in the window's graph
//               `connected` (the pane's own flag and its pty live), so a row
//               with `connected: false` and `orphaned: false` is a pane still
//               in the window's graph. The row alone does not prove that its
//               process ended: a pane whose own flag is false is listed so
//               while its pty is live, which is why the kit also reads
//               `diagnostics memory`. That row, held for
//               minutes after the harness had stopped, is from the report in
//               #733; a live probe on 2026-11-10 did not show it. That probe
//               saw the closed tab listed `connected: true` for about 2 s, and
//               `diagnostics memory` list its pty until its process ended.
//   refuseClose  on one terminal, not on the state: { tab, pane }, each a
//               { code, message } refusal. `terminal close --terminal <its
//               handle> --tab` is answered ok:false with `tab`, and the same
//               close without `--tab` with `pane`; either left out closes the
//               tab as ever. A refused close changes nothing, so the tab stays
//               listed. Seen live on Orca 1.4.214 after a machine restart
//               (#405): `close --tab` refused `tab_not_found` for a terminal
//               `terminal list` listed with that tab id and `orphaned: false`,
//               and the close without `--tab` worked. In 1.4.215's code the
//               refusal likely comes as code `runtime_error` with message
//               `tab_not_found` (read, not seen live). Orca never lists it.
//   afterMail   on one terminal only: what the receiver does once mail comes
//               to the Run it coordinates (#509). { waits, busy, record,
//               text }. Armed by the next `orchestration send` that gives
//               this terminal Orca's notice, it happens at the `waits`th
//               `terminal wait` on this terminal after that send (2 if left
//               out, so the kit's first look still finds what it found
//               before, and the look after it finds the change). Then, once:
//                 record  { file, harness }: a user turn is written at the end
//                         of that conversation record, in that harness's own
//                         shape (Claude Code's `type: "user"` line, Codex's
//                         `response_item` message with `role: "user"`), stamped
//                         with the time it is written. Its text is `text`:
//                         'notice' (the default) is Orca's notice as it wrote
//                         it into this tab, naming the Run; a string is that
//                         turn word for word; null writes nothing. A record
//                         that cannot be written to (a folder in its place)
//                         is left as it is.
//                 busy    true: from then on the tab answers `terminal wait` as
//                         a busy harness does (`tuiIdle: 'busy'`), a turn
//                         under way; false or left out, it answers as before.
//               So Orca's notice taken as a turn is `{ busy: true, record }`;
//               a turn of other work is `{ busy: true, record, text: '…' }`;
//               a turn that leaves no record is `{ busy: true }`. What a
//               harness writes, and when, is from the tech notes (sections 2
//               and 3); that Orca's notice lands as a user turn is from
//               the request for #509 (Orca types it into an idle tab, and
//               the harness takes it as a turn of the user's).
//               `spoil`, with `record`: after that turn is written (or not),
//               the record cannot be read any more: 'remove' takes it away,
//               'mode000' leaves it with no permissions at all, 'folder'
//               puts an empty folder in its place. A record that was
//               readable when the send took its mark and is not by the watch
//               (R1: it counts as no notice seen).
//               `busyFor`, with `busy: true`: the turn is over after that
//               many more looks, and the tab answers idle again (its own
//               `tuiIdle` taken away). Left out, it stays busy. A turn of
//               other work that started and ended within the watch.
//               `fired` is set once it has happened. Orca never lists it.
//   hang        { command, ms, applied } — that command is answered as it would
//               have been, `ms` later (a minute if left out): an Orca that is
//               slow to answer, or has stopped answering. What cuts it short
//               is a limit of the caller's own; `session mailbox` gives each
//               Orca call twenty seconds (#317). With `applied: true` the
//               command takes effect at once, in the world the fake keeps,
//               and only its answer is held back: an Orca that did what it was
//               asked and then went quiet, so a caller that gave up cannot
//               know whether it happened. With `since: "<other command>"` the
//               command answers at once until that other command has been
//               called more than `sinceFrom` times (0 if left out) in all, and
//               is held back every time after: an Orca that goes quiet once
//               something has been typed, say, and not before (#391).
//               `sinceFrom` counts the calls made before the hang was set, so
//               the ones a test's own setup made do not count.
//               With `after: n` the first n calls of the command answer at
//               once, and with `times: n` only n calls are held back, the
//               first n after those: one late answer among prompt ones. Both
//               count from `from`, the calls of the command made before the
//               hang was set (0 if left out).
//   slowAfter   { after, commands, ms, from } — each command named in
//               `commands` answers `ms` late (1500 if left out), as it would
//               have answered, from the world as it is when the wait is over,
//               once the command `after` has been called more than `from` times
//               (0 if left out) in all; before that it answers at once. `after`
//               itself is not slowed unless `commands` names it. Seen in the
//               review of #676: after a `worktree set`, each `terminal show` of
//               an orphaned tab in that project took about 1.5 s.
//   crash       { command, exitCode, stdout, stderr } — no JSON, a bad exit code
//   garbage     { command, text, since, sinceFrom } — output that is not JSON
//               at all. With `since: "<other command>"` the garbage starts
//               only once that other command has been called more than
//               `sinceFrom` times (0 if left out), as for `hang`: `{ command:
//               "agent list", since: "agent launch" }` breaks the read after a
//               launch and not a read before it (#870).
//               `hang`, `crash`, `garbage`, `hold`, `runDuring` and
//               `answerAs` take `with: "<flag>"` as `fail` does: aimed only at
//               a call of the command that carries that flag (#729).
//   answerAs    { command, result } — that command does what it does, and its
//               ok answer carries `result` in place of the fake's own: an Orca
//               that took the command and answered in a shape the kit does not
//               know (#730: a `send` that Orca queued, with no message id the
//               kit could read). A refusal is answered as ever.
//   orcaVersion  which Orca's orchestration commands the fake answers as
//               (#729). Left out, the fake answers as it always has: the full
//               records below, and a `--full` it is given is let through and
//               changes nothing. `status` gives it as the app's version. Two
//               kinds, read in Orca's source at tags v1.4.245, v1.4.246 and
//               v1.4.255 and in the 1.4.255 CLI bundle
//               (out/cli/handlers/orchestration/), and in part seen live on
//               the owner's 1.4.255 (2026-11-09, run-show, inbox, send):
//                 older than '1.4.246'  no orchestration command but `inbox`
//                               knows `--full`. `orchestration <cmd> ...
//                               --full` is refused by the CLI's flag check
//                               before it reaches the runtime, so nothing is
//                               done: `invalid_argument`, "Unknown flag
//                               --full for command: orchestration <cmd>",
//                               exit 1. `inbox --full` answers as without it.
//                               Everything else as the fake always answers.
//                 '1.4.246' and later  every orchestration command takes
//                               `--full`, which answers the full record as
//                               before, and without it prints a short "agent
//                               view" (Orca's agent-view.js,
//                               `printOrchestrationResult`): `run-create` and
//                               `run-use` give `{ runId, objective }`,
//                               `run-show` `{ runId, objective, removedWork }`
//                               (live), `send` `{ messageId }` (live), `check`
//                               `{ messages }` with each message `{ id, type,
//                               from, subject, body, priority }`, and `inbox`
//                               `{ messages }` with each `{ id, type, from,
//                               to, subject, handled, body }` (live), the body
//                               cut to 200 characters. No `run`, `message`,
//                               `from_handle`, `created_at`, `thread_id`,
//                               `read` or `delivered_at` in any of them. And a
//                               plain `check` acknowledges the batch it hands
//                               over, in the same step; `check --ack` then
//                               answers with no batch at all (see `check`).
//                 '1.4.272' and later  as 1.4.246, and a terminal that closes
//                               takes its Run off it (#858). Read in Orca's
//                               source at tag v1.4.272 (commit 910fe80ce8a,
//                               stablyai/orca#47135), and in part seen live on
//                               1.4.272 (2026-11-24): `terminal close
//                               --terminal H`, of the pane or with `--tab`,
//                               unbinds every Run H coordinated:
//                               `coordinator_handle` null, and
//                               `consumer_generation` one more (seen live:
//                               null after a close with `--tab`). Then every
//                               `check --run R`, a peek too, needs the reader
//                               (`--terminal`, or else the caller's own) to
//                               coordinate R, judged in this order, each
//                               refusal exit 1 with nothing done (run-scope.ts
//                               `resolveRunScope` and `unboundCallerError`):
//                                 no reader at all (a plain shell, no
//                                   `--terminal`): `run_required`, "No Run is
//                                   bound. A coordinator creates one with ...
//                                   A worker never binds a Run: ... No effects
//                                   were applied." Orca adds recovery data the
//                                   fake leaves out.
//                                 a reader with no live pane, a closed handle
//                                   or one Orca never issued:
//                                   `stable_pane_required`, "The coordinator
//                                   terminal has no stable pane identity."
//                                 a reader that coordinates R: read as before.
//                                 a reader bound to another Run B:
//                                   `consumer_fenced`, "This caller is bound
//                                   to Run B, not Run R. Nothing changed."
//                                 a reader bound to none: `consumer_fenced`,
//                                   "This caller does not coordinate Run R,
//                                   which has no coordinator now. Nothing
//                                   changed." when R has none, however it came
//                                   to have none, and "This caller is not
//                                   bound to Run R, which is bound to <H>.
//                                   Nothing changed." when H holds it.
//                               Not known: whether Orca's CLI finds a terminal
//                               for a caller with none before the runtime is
//                               asked (the fake asks the runtime as it is),
//                               and whether a closed handle still has a pane
//                               key (`getTerminalPaneKey`, not read through;
//                               the fake says it has none, as `--from` of a
//                               handle with no live pane is refused). A check
//                               with no `--run` is answered as before. A check
//                               replayed from a receipt is answered before
//                               all of that, as every replay is. `run-use` from a
//                               new tab binds the Run again (seen live: an
//                               unpause after a pause, a waiting letter
//                               delivered in the new tab). Not modelled: a
//                               terminal that ends with nothing left in its
//                               pane, which Orca unbinds the same way; and the
//                               fencing of a delivery left unacknowledged,
//                               which the fake keeps as it was. An Orca
//                               restart, a sleep or a lost host keeps the
//                               binding, and the fake has none of those.
//   runs      [{ id, objective, coordinator_handle, consumer_generation,
//               legacy, created_at, updated_at }] — the Run mailboxes
//               `orchestration run-create` has made, in the words `run-show`
//               answers with (Orca 1.4.209). The kit has no command to delete
//               a Run. From 1.4.262 Orca deletes one by itself, with the
//               letters in it, a day after its last write when no tab of it
//               is open (read in Orca's source at tag v1.4.263, #820); a test
//               does that here with helpers/run-deleted.js.
//               `coordinator_handle` is the terminal the Run is bound to, and the only one Orca writes
//               its notice into; null is a Run nobody coordinates, which live
//               was seen as an empty coordinator. `run-create` and `run-use`
//               bind the caller's own terminal (`ORCA_TERMINAL_HANDLE`), or the
//               one `--from` names instead, leaving the caller's own binding as
//               it was. On Orca 1.4.210 a caller inside a tab may name only its
//               own terminal: see "attestation" below. One terminal holds one
//               Run: binding it to a Run takes it off the Run it held before,
//               which is left with no coordinator; a new tab takes a Run over
//               from a closed one the same way.
//               A `--from` with no live pane is refused `stable_pane_required`,
//               and a caller with no terminal that names none is refused
//               `no_active_sender_terminal` (both seen live on 1.4.209; the
//               second is explained where it is answered). A read of one Run by
//               a terminal that coordinates another is refused
//               `consumer_fenced`; the reader is the terminal `check
//               --terminal` names, or the caller's own when it names none.
//               A read binds nothing: a reader must be the Run's coordinator,
//               and a closed tab stays one, so reading as its handle works. A
//               live tab that holds no Run, or a closed one the Run has been
//               bound away from, is refused `consumer_fenced`, and a handle
//               Orca never issued `stable_pane_required` (all seen live on
//               1.4.209, #249). Up to 1.4.271; from 1.4.272 a closed tab is
//               taken off its Run, and a Run with no coordinator cannot be
//               read at all (`orcaVersion`, #858).
//               `consumer_generation` stays 0 here, but for the one more that
//               a close on 1.4.272 or later counts: the rest of what Orca
//               counts in it was not measured, and nothing the kit does reads
//               it.
//               `legacy: true` (or 1, as Orca's own row has it) is a Run from
//               before Runs could be bound, which Orca keeps to be inspected:
//               `run-show` answers it, with `legacy` as it is, and `run-use`
//               refuses it. A Run not in `runs` at all, as on a new machine
//               whose Orca never made the Run a book names (#508), or one that
//               Orca 1.4.262 or later deleted (#820), is refused
//               by both, with code `run_not_found` and Orca 1.4.223's words
//               (read in its bundle, out/main/index.js): `run-show` says
//               "Run <id> was not found.", and `run-use` says "Run <id> was
//               not found or is inspect-only." for a missing Run and a legacy
//               one alike, so its refusal alone cannot tell the two apart. The
//               request id after it is as the refusal in #508 showed it.
//   worktreeSetLoads  true: a `worktree set` that goes through makes Orca's
//               window load that project's tabs, as it did live (#676): every
//               terminal at its path that was `orphaned: true` is listed as
//               made again (`orphaned: false`) from then on. Left out, the set
//               changes no tab, which is how a tab looks that stays orphaned.
//   worktrees   { "<path>": { displayName, comment, isUnread, workspaceStatus } }
//               — what `worktree set` was told about the worktree of a
//               project at that path, field by field, and nothing else.
//               Written by the fake, not by a test. A `worktree set` with no
//               field writes nothing here (see its handler).
//   closedHandles  [handle] — every terminal `terminal close` has closed:
//               handles Orca issued and a Run may still name. Written by the
//               fake, not by a test.
//   messages    [{ id, to, from, subject, body, type, priority, threadId,
//               at, acked }] — everything `orchestration send` has queued, in
//               the order it was sent. `acked` is what `check --ack` sets on
//               the messages of the delivery it acknowledges. Those are this
//               fake's own names, for a test to read; Orca's own words for the
//               same message are in `asOrca` below.
//   deliveries  [{ id, run, messageIds, acknowledged }] — the batches a plain
//               `check` has handed over, as Orca 1.4.209 keeps them (read in
//               its bundle, `getOrCreateRunDelivery` and
//               `acknowledgeMailboxDelivery`; the head-of-line part seen live
//               in #299). A Run has at most one outstanding delivery, and a
//               plain read replays it, the same messages under the same
//               `delivery_…` id, however much newer mail has come in since;
//               only when there is none does a read make a new one, of the
//               oldest unread messages, at most 50. Written by the fake; a test
//               may leave one outstanding to put a Run in that state.
//   receipts    { "<request id>": { input, full, short } } — what `check
//               --retry-request <id>` answered, kept under that id (#735). Read
//               in Orca's source at tags v1.4.245, v1.4.246 and v1.4.255
//               (orchestration-mutation-executor.ts, check-run.ts), not seen
//               live. A check that is not a `--peek` (a plain read or an
//               `--ack`) is a mutation to Orca, and given a request id, Orca
//               keeps its answer under it. From 1.4.246 the receipt is written
//               in the same step as the take; 1.4.245 writes it as the command
//               ends. Here it is written in the same save as what the check
//               changed, so a `hang` with `applied: true` keeps it, and a hang
//               without `applied` (a call that never reached Orca's runtime)
//               leaves none. Then:
//                 the same id, same input   answers the kept answer, and takes,
//                               acknowledges and records nothing: in full
//                               with `mutation: { requestId, replayed: true }`,
//                               or the kept short view. A first answer in full
//                               carries `mutation` with `replayed: false`.
//                 the same id, other input  refused `request_mismatch`,
//                               "Mutation request <id> was already used with
//                               different input.", with nothing done. The
//                               input is the command and its flags, in any
//                               order, without `--json`, `--full` and the id:
//                               they only choose how the CLI prints.
//                 an id with no receipt     runs as a new read, and keeps its
//                               answer under the id.
//                 a value that is not a UUID  refused by the CLI before the
//                               runtime: `invalid_argument`, in Orca's words
//                               ("--retry-request must be the UUID Orca
//                               reported ..."), with nothing done.
//               A `--peek` with an id is no mutation: it is answered as ever
//               and keeps nothing. A check refused (a `fail`, a fence, an
//               unknown flag) keeps nothing either. Orca keys a receipt by
//               the caller too, but every local CLI is the same caller, so
//               the fake keys it by the id alone. On 1.4.245 the kit's first
//               try with `--full` is refused by the flag check, keeps nothing,
//               and the same id without `--full` runs as new. Written by the
//               fake. Only `check` is modelled; a `terminal send` with an id
//               is typed as ever (see `terminals`).
//   retryRequestUnknown  true: an Orca whose CLI does not know
//               `--retry-request` on `orchestration check` (#735; not an Orca
//               seen anywhere: every tag from 1.4.205 to 1.4.255 has it). A
//               check that carries the flag is refused before the runtime,
//               as an unknown `--full` is on 1.4.245: `invalid_argument`,
//               "Unknown flag --retry-request for command: orchestration
//               check", exit 1, nothing done. When a call carries both
//               unknown flags, the first one given is named, as Orca's flag
//               check goes through them in order.
//   inbox       { "<run id>": [message, ...] } — what `orchestration inbox
//               --terminal run:<id>` answers for that Run, each message in
//               Orca's own words, as a test gives it (#630). Orca 1.4.225
//               answered every column of a message there (seen live,
//               2026-10-17): body, created_at, delivered_at,
//               delivery_contract, from_handle, id, payload,
//               pointer_enter_pending, pointer_process_incarnation,
//               pointer_pty_id, priority, read, run_id, sender_pane_key,
//               sequence, subject, thread_id, to_handle, type. `read` is 0 or
//               1, `delivered_at` null or a time like "2026-10-17T21:28:19Z",
//               newest first by `sequence`, at most `--limit` of them, and
//               Orca's schema puts no cap on `--limit` (any finite number;
//               review of PR #632). The
//               fake sorts and cuts the list it is given the same way, and
//               keeps it apart from `messages`: `orchestration send` and
//               `check` neither add to it nor change it. A Run with no entry
//               here answers no messages, as a Run with no mail did live;
//               what Orca answers for a Run it does not have was not seen,
//               and the fake answers it the same.
//   runDuring  { command, argv, env, on } — run `argv` to completion once,
//               before answering the `on`th call of `command` (the first by
//               default), so another writer really lands in the middle of a run
//               rather than after it. That is the only way to reach the case the
//               book's lock exists for: the kit is between two Orca calls,
//               holding what it read, while a hook writes the same file.
//               `ORCA_TAB_ID` is added to the child's environment as the tab of
//               the terminal the call names, which is the one thing a test
//               cannot know before the run. What to start is the harness chain
//               of helpers/cli.js, not the hook command on its own: a report
//               with no harness above it is not the session's and is ignored.
//   holdSteps   true: the fake leaves the mailbox step of a launch line for the
//               test to run. Left out, a `terminal send` whose text starts
//               `<cli> session mailbox …;` before `OBK_TAB_SHELL=` has that
//               step run by /bin/sh to completion before the send is answered,
//               the way the tab's own shell runs it (#317): in the tab's folder,
//               with the tab's own ORCA_TERMINAL_HANDLE and ORCA_TAB_ID and
//               none of the ORCA_* variables, OBK_CLI or OBK_TAB_SHELL of
//               whoever typed the line. Everything after the `;` is the harness,
//               a real program, and is never run. Each step run is written to
//               steps.log, one JSON line: { handle, tabId, step, status,
//               stdout, stderr }.
//   harnessUp   [{ worktree, session, argv, env }] — what the harness in a
//               session's tab does as it comes up (#792). The next launch line
//               the kit types into a tab of `worktree` whose title ends with
//               ` <session>` gives that tab the entry. At the next
//               `terminal wait` on that tab, before it is answered, `argv` is
//               run to completion once, the way a real harness writes its
//               record and runs the kit's hook while the kit takes its first
//               look. It runs with the tab's own variables (ORCA_TAB_ID,
//               ORCA_TERMINAL_HANDLE), none of the ORCA_*, OBK_CLI or
//               OBK_TAB_SHELL of whoever typed the line, `env`, and
//               OBK_TEST_LAUNCH_LINE, the line as it was typed. The run is
//               written to harness-up.log, one JSON line: { session, argv,
//               status, stdout, stderr }; never to ran-during.log, which is
//               `runDuring`'s alone. What
//               the harness does is helpers/cli.js `harnessComesUp`; the fake
//               only says when and where. Orca never lists it.
//   agents      [{ orcaSessionId, kind, agent, state, worktreeId, workspace,
//               repo, hostId, paneKey, title, updatedAt, handle, worktreePath }]
//               — the agents `agent launch` started, in the words `agent
//               list` answers with, and two keys of the fake's own, `handle`
//               and `worktreePath`, which the listing leaves out. Written by
//               the fake; a test may change one (its `orcaSessionId`, its
//               `state`) to put Orca in that state. `terminal close` of an
//               agent's terminal takes the agent off the list, as Orca 1.4.287
//               did (#870, seen live: after the close `agent list` no longer
//               listed it).
//   agentReports  false: an agent `agent launch` starts from then on has not
//               reported to Orca yet, so `agent list` gives it no
//               `orcaSessionId` until a test sets one. Left out, each agent
//               has an `orcaSessionId` of its own, a new UUID, from its
//               launch. Seen live on Orca 1.4.287 (#870): a terminal agent
//               shows no orcaSessionId until it first reports to Orca; the
//               probe's agent had reported by the time it was listed. How
//               soon an agent reports after its launch was not measured.
//   agentLaunches  [{ handle, tabId, agent, model, effort, prompt,
//               worktreePath }] — every `agent launch` the fake carried out,
//               in order, with what it was given (undefined left out). Written
//               by the fake, for a test to read; Orca never lists it.
//
// `agent launch` and `agent list`, as Orca 1.4.287 answered them in a live
// probe on 2026-12-03 (#870). The kit asks Orca to start an agy session with
//
//   agent launch --agent antigravity --surface terminal --worktree path:<p>
//                [--model <m>] [--effort <e>] --prompt <text> --json
//
// and Orca makes a new tab in that project and types the agy command line
// into it itself (seen live: the agy flag that skips permissions, the model,
// and the prompt as an interactive prompt). The fake types nothing into the
// tab: `typed` stays what the kit sent, and the kit sent nothing. The answer,
// key for key as live: `result.outcome` { kind: 'terminal', handle, paneKey },
// `worktreeId`, `receipt` { mode, preferred, reason, detail }, `prompt`
// { delivery: 'submit', outcome: 'handed-to-terminal' }, `placement`
// { groupId }, `operationId`. The paneKey is `<tabId>:<leafId>`; live the tab
// id and the leaf id were UUIDs and the handle `term_<uuid>`; here the tab id
// and the leaf id are UUIDs and the handle is `term_<n>`, as every handle of
// this fake is, because the fake `ps` numbers its pids by it. The new
// terminal is listed as live: `title: 'agy'`, `agentIdentity: 'antigravity'`,
// `connected: true`, `writable: true`, beside the fields every terminal here
// has, and its private `startedBy: 'antigravity'`, which no answer carries,
// tells the fake `ps` that agy is in front of it (helpers/fake-ps.js). A
// project the fake has no setup for is refused `selector_not_found`, as
// `terminal create` refuses it. The fake models only what the kit asks for:
// another `--agent` or `--surface` is refused `invalid_argument`. `--prompt`
// may be left out, as Orca 1.4.287's usage gives it (`[--prompt <text>]`); the
// launch then records no prompt. An `--effort` with no `--model` is refused
// `invalid_argument`: Orca's usage note says "--effort requires --model"
// (the refusal itself was not seen live). `fail`, `hang` and the rest apply
// as to any command.
//
// `agent list [--worktree path:<p>] --json` answers { agents, truncated:
// false, hostScope: { hostIds: ['local'], omittedHostIds: [] } }, every agent
// of `agents` whose terminal is still there, of that project when one is
// named. A project with no setup is refused as `terminal list` refuses it.
//
// Attestation, as Orca 1.4.210 does it (measured live on 2026-09-25, #317). A
// process in a tab carries that tab's handle in ORCA_TERMINAL_HANDLE, and Orca
// lets it act as that terminal and no other: `run-create --from H`, `run-use
// --id R --from H` and `check --run R --terminal H`, from a tab that is not H,
// are refused `consumer_fenced` and change nothing, whether H is a live tab or
// a closed one. The same calls naming the caller's own handle, or naming none,
// go through; `run-show` and `send` go through from any tab. What 1.4.210 says
// to a caller with no terminal at all, a plain shell outside Orca, naming
// `--from H` or `--terminal H` was not measured: the fake lets it through, as
// 1.4.209 did, and that part is unverified on 1.4.210.
//
// In `crash` and `garbage`, `command` may be "*" for every command. A command
// is its leading words: "status", "repo add", "terminal create", and so on.
//
// `terminal close` is the one call that takes something away, so it is the one
// the fake is strictest about. Real Orca takes either form:
//
//   terminal close --terminal <handle> [--tab]   one pane, or its whole tab
//   terminal close --worktree <selector> --all   every tab of a project
//
// The first is answered: the terminal leaves the fake's world, a tab at a time,
// because a tab here holds one terminal — at once, or after `closeLag` more
// listings when a test asked for a listing that lags, or refused, when the
// terminal carries a `refuseClose` for that form. The second is not
// answered at all —
// the fake falls over with a message, because it closes tabs the kit does not
// own and the kit must never call it. A handle the fake does not have is
// refused with `terminal_not_found`, as `rename`, `wait` and `send` refuse one.

import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import path from 'node:path';

import { foregroundOf, launchedIn, panePid, settingsFor } from './fake-ps.js';
import { CLAUDE_IDLE, CODEX_IDLE, PI_IDLE } from './screens.js';

const dir = process.env.OBK_FAKE_ORCA_DIR;
if (dir === undefined) {
  process.stderr.write('fake orca: OBK_FAKE_ORCA_DIR is not set\n');
  process.exit(70);
}

const stateFile = path.join(dir, 'state.json');
const args = process.argv.slice(2);
// `caller` goes unwritten for a process outside Orca: JSON leaves an undefined out.
appendFileSync(
  path.join(dir, 'calls.log'),
  `${JSON.stringify({ args, cwd: process.cwd(), caller: process.env.ORCA_TERMINAL_HANDLE })}\n`,
);
appendFileSync(path.join(dir, 'clock.log'), `${JSON.stringify({ args, at: Date.now() })}\n`);

let state = JSON.parse(readFileSync(stateFile, 'utf8'));
// Saved whole or not at all: written beside the file under a name of this
// call's own, then renamed over it. Two `up`s at once make calls side by side,
// and a plain write, which empties the file before it fills it, let another
// call read it half written, fail to parse it and answer nothing (#438).
const save = () => {
  const next = `${stateFile}.${process.pid}.tmp`;
  writeFileSync(next, `${JSON.stringify(state, null, 2)}\n`);
  renameSync(next, stateFile);
};

/** The leading words of the call: everything before the first flag. */
const words = [];
for (const arg of args) {
  if (arg.startsWith('-')) break;
  words.push(arg);
}
const command = words.join(' ');

/** The value after `--name`, or undefined when the flag is not there. */
function flag(name) {
  const at = args.indexOf(name);
  return at >= 0 && at + 1 < args.length ? args[at + 1] : undefined;
}

let answered = 0;
function write(answer) {
  answered += 1;
  writeAll(`${JSON.stringify(answer)}\n`);
}

/**
 * Write the whole answer before the process exits. On macOS a write to a pipe
 * through `process.stdout` is asynchronous, and `process.exit` right after it
 * cut an answer off at 64 KiB: an inbox of large letters came out as broken
 * JSON (#630). A pipe that is full answers EAGAIN, and the write waits a
 * moment and goes on.
 */
function writeAll(text) {
  const buffer = Buffer.from(text);
  let at = 0;
  while (at < buffer.length) {
    try {
      at += writeSync(1, buffer, at);
    } catch (error) {
      if (error.code !== 'EAGAIN') throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
  }
}

function ok(result) {
  // Whatever the command did is saved by now; only the answer is held back.
  if (hangsNow() && state.hang.applied === true) hangFor(state.hang.ms);
  // An Orca that did the command and answered in a shape of its own (`answerAs`).
  const answer = aimedHere(state.answerAs) ? state.answerAs.result : result;
  write({ id: `fake-${answered + 1}`, ok: true, result: answer, _meta: { durationMs: 1 } });
  process.exit(0);
}

function fail(code, message, data = {}) {
  write({ id: `fake-${answered + 1}`, ok: false, error: { code, message, data } });
  process.exit(1);
}

const aimedHere = (spec) => spec != null
  && (spec.command === undefined || spec.command === '*' || spec.command === command)
  && carries(spec);

/** Whether this call carries the flag a knob's `with` names, or the knob names none (#729). */
const carries = (spec) => spec.with === undefined || args.includes(spec.with);

/** Whether the `hang` is on for this call: aimed at it, and past its `since`. */
const hangsNow = () => {
  if (!aimedHere(state.hang)) return false;
  if (state.hang.since !== undefined && callsSoFar(state.hang.since) <= (state.hang.sinceFrom ?? 0)) return false;
  const nth = callsSoFar() - (state.hang.from ?? 0);
  const after = state.hang.after ?? 0;
  return nth > after && (state.hang.times === undefined || nth <= after + state.hang.times);
};

// Real Orca prints human text without --json, and the kit must never read that.
if (!args.includes('--json')) {
  process.stdout.write(`Orca ${command || '(no command)'}: human-readable output, not JSON\n`);
  process.exit(0);
}

// Which Orca's orchestration answers this fake gives (`orcaVersion`, #729).
// Left out, neither of the two below: the fake as it always was.
const modeled = state.orcaVersion;
/** Whether version `a` is older than version `b`, part by part as numbers. */
const olderThan = (a, b) => {
  const [x, y] = [String(a).split('.').map(Number), String(b).split('.').map(Number)];
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0);
  }
  return false;
};
/** An Orca of 1.4.245 or older, which knows no `--full` on any orchestration command but `inbox`. */
const knowsNoFull = modeled !== undefined && olderThan(modeled, '1.4.246');
/** An Orca of 1.4.246 or later, which answers its orchestration commands short unless given `--full`. */
const answersShort = modeled !== undefined && !knowsNoFull;
const full = args.includes('--full');
/** Whether this call gets the short agent view of 1.4.246 and later. */
const short = answersShort && !full;
/**
 * An Orca of 1.4.272 or later, which takes every Run off a terminal that
 * closes, and refuses every check of a Run with no coordinator (#858).
 */
const unbindsOnClose = modeled !== undefined && !olderThan(modeled, '1.4.272');

// Orca 1.4.245's CLI checks a command's flags before it calls the runtime, so
// an unknown `--full` is refused with nothing done (read in its source at tag
// v1.4.245; `inbox` alone had the flag). The same for `--retry-request` on
// `check` with `retryRequestUnknown` (#735). The CLI checks the flags in the
// order they are given and names the first it does not know (src/cli/args.ts).
const unknownFlags = [
  ...(knowsNoFull && command.startsWith('orchestration ') && command !== 'orchestration inbox' ? ['--full'] : []),
  ...(state.retryRequestUnknown === true && command === 'orchestration check' ? ['--retry-request'] : []),
];
const unknownFlag = args.find((arg) => unknownFlags.includes(arg));
if (unknownFlag !== undefined) {
  fail('invalid_argument', `Unknown flag ${unknownFlag} for command: ${command}`, {});
}

if (aimedHere(state.crash)) {
  process.stdout.write(state.crash.stdout ?? '');
  process.stderr.write(state.crash.stderr ?? 'orca: something went wrong\n');
  process.exit(state.crash.exitCode ?? 1);
}

if (aimedHere(state.garbage) && (state.garbage.since === undefined || callsSoFar(state.garbage.since) > (state.garbage.sinceFrom ?? 0))) {
  process.stdout.write(state.garbage.text ?? 'not json at all\n');
  process.exit(0);
}

/** Wait out a `hang`, as a process does that nothing wakes. */
const hangFor = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms ?? 60_000);

// An Orca slow to answer: the call waits, then goes on as it would have, on
// whatever the world holds by then. One that applies first waits in `ok`.
if (hangsNow() && state.hang.applied !== true) {
  hangFor(state.hang.ms);
  state = JSON.parse(readFileSync(stateFile, 'utf8'));
}

// An Orca slow to answer some commands once another has been called (`slowAfter`).
if (
  state.slowAfter != null
  && (state.slowAfter.commands ?? []).includes(command)
  && callsSoFar(state.slowAfter.after) > (state.slowAfter.from ?? 0)
) {
  hangFor(state.slowAfter.ms ?? 1500);
  state = JSON.parse(readFileSync(stateFile, 'utf8'));
}

// Another writer, run to completion before this call is answered. It sees the
// disk as the kit left it a moment ago, which is what makes the two overlap.
if (aimedHere(state.runDuring)) {
  const spec = state.runDuring;
  if (callsSoFar() === (spec.on ?? 1)) {
    const named = (state.terminals ?? []).find((entry) => entry.handle === flag('--terminal'));
    const [program, ...rest] = spec.argv;
    const ran = spawnSync(program, rest, {
      encoding: 'utf8',
      env: {
        ...process.env,
        ...(named === undefined ? {} : { ORCA_TAB_ID: named.tabId }),
        ...(spec.env ?? {}),
      },
    });
    appendFileSync(path.join(dir, 'ran-during.log'), `${JSON.stringify({
      command,
      argv: spec.argv,
      status: ran.status,
      stdout: ran.stdout,
      stderr: ran.stderr,
    })}\n`);

    // Whatever the child did to Orca's world, it did. Orca is one program with
    // one memory, so this call must answer from what is there now rather than
    // write the copy it read a moment ago back over the top — a fake that lost
    // the child's Run would make the kit look as though it had never made one.
    state = JSON.parse(readFileSync(stateFile, 'utf8'));
  }
}

// One call held until the test lets it go, so the test can kill the caller
// while the call is in progress (`hold`).
const holdsThis = (spec) => aimedHere(spec)
  && spec.gate !== undefined
  && callsSoFar() > (spec.from ?? 0)
  && Object.entries(spec.when ?? {}).every(([name, value]) => process.env[name] === value);

/** Claim `spec`'s one hold for this call: false when another call has it already. */
function claimed(spec) {
  try {
    writeFileSync(`${spec.gate}.held`, `${process.pid}\n`, { flag: 'wx' });
    return true;
  } catch (error) {
    if (error.code === 'EEXIST') return false;
    throw error;
  }
}

const held = (Array.isArray(state.hold) ? state.hold : [state.hold]).find((spec) => holdsThis(spec) && claimed(spec));
if (held !== undefined) {
  const { gate } = held;
  process.on('exit', () => writeFileSync(`${gate}.done`, `${process.pid}\n`));
  const until = Date.now() + (held.ms ?? 30_000);
  while (!existsSync(`${gate}.go`) && Date.now() < until) hangFor(10);
  if (!existsSync(`${gate}.go`) || held.then === 'drop') process.exit(1);
  state = JSON.parse(readFileSync(stateFile, 'utf8'));
}

const planned = (state.fail ?? {})[command];
if (
  planned
  && carries(planned)
  && callsSoFar() > (planned.after ?? 0)
  && (planned.times === undefined || callsSoFar() <= (planned.after ?? 0) + planned.times)
  && (planned.since === undefined || callsSoFar(planned.since) > (planned.sinceFrom ?? 0))
) {
  // A refused handle the test wants re-issued is handed out anew by the next listing.
  const refused = flag('--terminal');
  if (refused !== undefined && (state.reissue ?? {})[refused] !== undefined) {
    state.reissueDue = [...(state.reissueDue ?? []), refused];
    save();
  }
  fail(planned.code ?? 'orca_said_no', planned.message ?? 'orca said no', planned.data ?? {});
}

/** How many times `of` (this command, by default) has been called, this one included. */
function callsSoFar(of = command) {
  return readFileSync(path.join(dir, 'calls.log'), 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line).args)
    .filter((earlier) => {
      const words = [];
      for (const arg of earlier) {
        if (arg.startsWith('-')) break;
        words.push(arg);
      }
      return words.join(' ') === of;
    })
    .length;
}

const setupAt = (target) => (state.setups ?? []).find((setup) => setup.path === target);

/** `path:<p>` is the only selector the kit is allowed to use; the others are here to be recognised. */
function worktreePathOf(selector) {
  if (selector === undefined) return undefined;
  if (selector.startsWith('path:')) return selector.slice('path:'.length);
  if (selector.startsWith('id:')) return selector.slice(selector.indexOf('::') + 2);
  return undefined;
}

if (command === 'status') {
  if ('status' in state) {
    write(state.status);
    process.exit(state.status != null && state.status.ok === false ? 1 : 0);
  }
  ok({
    app: { running: true, version: modeled ?? '1.4.205' },
    runtime: { reachable: state.reachable !== false },
    capabilities: {},
  });
}

if (command === 'project setups') {
  ok({ setups: state.setups ?? [] });
}

/**
 * The top folder of the git repo `target` is in, as `git rev-parse
 * --show-toplevel` finds it there, spelled as `target` spells it; undefined
 * when `target` is in no git repo. git alone decides what a repository is:
 * a `.git` it does not take as one is passed over, as Orca passes it over.
 */
function topFolderOf(target) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  const found = spawnSync('git', ['-C', target, 'rev-parse', '--show-toplevel'], {
    encoding: 'utf8',
    env: { ...env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
  });
  const top = (found.stdout ?? '').replace(/\n$/, '');
  if (found.status !== 0 || top === '') return undefined;
  for (let at = path.resolve(target); ; at = path.dirname(at)) {
    try {
      if (realpathSync(at) === realpathSync(top)) return at;
    } catch {
      // A part of the path that is not there is not the top folder.
    }
    if (path.dirname(at) === at) return top;
  }
}

if (command === 'repo add') {
  const target = flag('--path');
  if (target === undefined) fail('missing_argument', 'repo add needs --path');

  // Orca 1.4.240 registers the git repo's top folder, not the folder given (#712).
  const registered = state.repoAddAsGiven === true ? target : topFolderOf(target);
  if (registered === undefined) fail('runtime_error', `Not a valid git repository: ${target}`);

  const already = setupAt(target) ?? setupAt(registered);
  if (already) ok({ repo: { id: already.repoId, path: already.path, displayName: already.displayName, kind: already.kind } });

  const n = state.nextId ?? 1;
  state.nextId = n + 1;
  const repo = {
    id: `repo_${n}`,
    path: registered,
    // Orca registers a folder inside a git repo as a git repo. The kit has to
    // correct that, or `terminal create` finds no worktree (slice interface, 1).
    kind: state.repoAddKind ?? 'git',
    displayName: path.basename(registered),
  };
  state.setups = [...(state.setups ?? []), {
    id: repo.id,
    projectId: `proj_${n}`,
    hostId: 'host_local',
    repoId: repo.id,
    path: repo.path,
    displayName: repo.displayName,
    kind: repo.kind,
    setupState: 'ready',
    setupMethod: 'repo-add',
  }];
  save();
  ok({ repo });
}

if (command === 'project setup-update') {
  const wanted = flag('--setup');
  const setup = (state.setups ?? []).find((entry) => entry.id === wanted);
  if (!setup) fail('setup_not_found', `no setup with id ${wanted}`);

  const kind = flag('--kind');
  if (kind !== undefined) {
    if (kind !== 'git' && kind !== 'folder') fail('invalid_argument', `--kind must be git or folder, got ${kind}`);
    setup.kind = kind;
  }
  const displayName = flag('--display-name');
  if (displayName !== undefined) setup.displayName = displayName;
  save();

  ok({
    result: {
      project: { id: setup.projectId },
      setup,
      repo: { id: setup.repoId, path: setup.path, kind: setup.kind, displayName: setup.displayName },
    },
  });
}

// Removes the setup, its project and its repo record in one call (tech notes,
// section 1). What happens to tabs still open in it is left as it is here: they
// stay in the fake's world, which is what makes a delete that came before the
// closes show up in a test. The shape of the answer was not recorded when the
// call was measured, so this one is the fake's own.
if (command === 'project setup-delete') {
  const forced = args.includes('--force');
  if (forced && state.forceUnknown === true) {
    fail('invalid_argument', 'Unknown flag --force for command: project setup-delete');
  }
  const wanted = flag('--setup');
  const setup = (state.setups ?? []).find((entry) => entry.id === wanted);
  if (!setup) fail('setup_not_found', `no setup with id ${wanted}`);

  if (!forced && state.deleteGuard != null && state.deleteGuard !== false) {
    const guard = state.deleteGuard === true ? {} : state.deleteGuard;
    const workspaces = guard.workspaces ?? 1;
    const terminals = (state.terminals ?? []).filter((terminal) => terminal.worktreePath === setup.path).length
      + (guard.terminals ?? 0);
    const parts = [
      ...(terminals > 0 ? [`${terminals} terminal${terminals === 1 ? '' : 's'} still open`] : []),
      ...(workspaces > 0 ? [`saved details for ${workspaces} workspace${workspaces === 1 ? '' : 's'}`] : []),
    ];
    if (parts.length > 0) {
      fail('runtime_error', `This project has ${parts.join(' and ')}. Removing it detaches those terminals from Orca and deletes the saved workspace details. Re-run with --force to remove it anyway.`);
    }
  }

  if (state.keepOnDelete !== true) {
    state.setups = state.setups.filter((entry) => entry !== setup);
    if (state.readdOnDelete === true) {
      const n = state.nextId ?? 1;
      state.nextId = n + 1;
      state.setups.push({ ...setup, id: `repo_${n}`, projectId: `proj_${n}`, repoId: `repo_${n}` });
    }
    save();
  }
  ok({ deleted: { setupId: setup.id, projectId: setup.projectId, repoId: setup.repoId, path: setup.path } });
}

// One worktree's record, by `--worktree path:<p>` (#676). Orca 1.4.225 writes
// the fields it was given and then tells its window `worktrees:changed` for
// the repo, which makes the window fetch that repo's worktrees and so load a
// new project's tabs (tech notes, section 1, #676). With no field given it
// writes an empty change, and the call is still made. The fake does not model
// the window: it changes no tab's `orphaned` here unless `worktreeSetLoads`
// says the window loads the tabs.
//
// The answer is the shape Orca 1.4.225 answered with live: `result.worktree`,
// its `id` `<repoId>::<path>`, with `repoId`, `path`, `displayName` and
// `isUnread`, and `projectId` and `projectHostSetupId` filled in (seen in the
// probes of #676). The other keys Orca's record carries were not written
// down; `comment`, `workspaceStatus` and `sortOrder` here are the fake's own.
// A path that is none of Orca's projects is refused `selector_not_found`, as
// `terminal list --worktree` refuses one.
if (command === 'worktree set') {
  const target = worktreePathOf(flag('--worktree'));
  const setup = target === undefined ? undefined : setupAt(target);
  if (!setup) fail('selector_not_found', `no worktree matches ${flag('--worktree')}`);

  const told = {};
  if (flag('--display-name') !== undefined) told.displayName = flag('--display-name');
  if (flag('--comment') !== undefined) told.comment = flag('--comment');
  if (flag('--workspace-status') !== undefined) told.workspaceStatus = flag('--workspace-status');
  if (args.includes('--read')) told.isUnread = false;
  if (args.includes('--unread')) told.isUnread = true;
  if (Object.keys(told).length > 0) {
    state.worktrees = { ...(state.worktrees ?? {}), [setup.path]: { ...((state.worktrees ?? {})[setup.path] ?? {}), ...told } };
    save();
  }
  // The window loads the project's tabs, when a test says it does.
  if (state.worktreeSetLoads === true) {
    const loaded = (state.terminals ?? []).filter((terminal) => terminal.worktreePath === setup.path && terminal.orphaned === true);
    for (const terminal of loaded) terminal.orphaned = false;
    if (loaded.length > 0) save();
  }
  const held = (state.worktrees ?? {})[setup.path] ?? {};
  ok({
    worktree: {
      id: `${setup.repoId}::${setup.path}`,
      repoId: setup.repoId,
      path: setup.path,
      displayName: held.displayName ?? setup.displayName,
      comment: held.comment ?? '',
      isUnread: held.isUnread ?? false,
      workspaceStatus: held.workspaceStatus ?? null,
      projectId: setup.projectId,
      projectHostSetupId: setup.id,
      sortOrder: 0,
    },
  });
}

/**
 * What Orca reports about a tab. What was typed into it is ours, and stays
 * ours, and so are the notices Orca wrote into it, how many more listings a
 * closed tab still shows up in, who a test put in front of it, the screen
 * a test gave it, which only `terminal read` shows, and what a send into it is
 * seen to do, which only `terminal send` answers.
 */
const asReported = (terminal) => {
  const { typed: _typed, notices: _notices, closingFor: _closingFor, closingAs: _closingAs, foreground: _foreground, screen: _screen, screenSource: _screenSource, screenAfterSend: _screenAfterSend, nextScreens: _nextScreens, tuiIdle: _tuiIdle, thenScreen: _thenScreen, readsBeforeThen: _readsBeforeThen, submit: _submit, refuseClose: _refuseClose, afterMail: _afterMail, draft: _draft, startedBy: _startedBy, ...rest } = terminal;
  return rest.orphaned === true
    ? { ...rest, ...identity(), ...connectedOf(terminal), tabId: `pty:${rest.ptyId}`, leafId: `pty:${rest.ptyId}`, orphaned: true }
    : { ...rest, ...identity(), ...connectedOf(terminal), orphaned: false };
};

/** How a closed terminal looks while `closeLag` keeps it listed: its own `closingAs`, or the state's (#733). */
const closingAsOf = (terminal) => (terminal.closingFor === undefined ? undefined : terminal.closingAs ?? state.closingAs);

/** The `connected` a closed terminal's `closingAs` gives it, or nothing, as before (#733). */
const connectedOf = (terminal) => {
  const connected = closingAsOf(terminal)?.connected;
  return connected === undefined ? {} : { connected };
};

/** The `agentIdentity` a test gave every tab, or nothing when each tab says its own. */
const identity = () => ('agentIdentity' in state ? { agentIdentity: state.agentIdentity } : {});

if (command === 'terminal list') {
  const target = worktreePathOf(flag('--worktree'));
  // Proven live: asked about a folder it has no project for, Orca refuses the
  // listing rather than answering an empty one (tech notes, `terminal list --worktree`).
  if (flag('--worktree') !== undefined && (target === undefined || !setupAt(target))) {
    fail('selector_not_found', `no worktree matches ${flag('--worktree')}`);
  }
  const shown = (state.terminals ?? [])
    .filter((terminal) => target === undefined || terminal.worktreePath === target);

  // A tab that was closed is reported for as many more listings as the test
  // asked for, and then it is gone. Only the listings that report it count: one
  // asked about another project says nothing about this tab either way.
  let caughtUp = false;
  for (const terminal of shown) {
    if (terminal.closingFor === undefined) continue;
    terminal.closingFor -= 1;
    if (terminal.closingFor <= 0) caughtUp = true;
  }
  if (caughtUp) state.terminals = state.terminals.filter((terminal) => (terminal.closingFor ?? 1) > 0);

  // A handle refused since the last listing, handed out under its new name.
  let reissued = false;
  for (const terminal of shown) {
    if (!(state.reissueDue ?? []).includes(terminal.handle)) continue;
    const old = terminal.handle;
    terminal.handle = state.reissue[old];
    state.reissueDue = state.reissueDue.filter((handle) => handle !== old);
    delete state.reissue[old];
    reissued = true;
  }
  if (reissued || shown.some((terminal) => terminal.closingFor !== undefined)) save();

  ok({ terminals: shown.map(asReported) });
}

if (command === 'terminal create') {
  const target = worktreePathOf(flag('--worktree'));
  const setup = target === undefined ? undefined : setupAt(target);
  // Proven live: a git-kind registration of a folder inside a git repo has no
  // worktree, and creating a terminal there fails exactly like this.
  if (!setup || setup.kind !== 'folder') {
    fail('selector_not_found', `no worktree matches ${flag('--worktree')}`);
  }

  const n = state.nextId ?? 1;
  state.nextId = n + 1;

  // Proven live, three times for each harness: a create whose --command is a
  // bare harness name never becomes live. Orca gives up waiting for the handle
  // and the tab it left behind never shows up in `terminal list`.
  const wanted = flag('--command');
  if (wanted === 'claude' || wanted === 'codex') {
    save();
    fail('runtime_error', 'Timed out waiting for terminal handle after creation');
  }

  // The shape Orca 1.4.207 answers with: the pane key is the tab and the leaf,
  // and the pty id names the setup and the folder, then eight hex digits.
  const terminal = {
    handle: `term_${n}`,
    tabId: `tab_${n}`,
    paneKey: `tab_${n}:leaf_${n}`,
    ptyId: `${setup.id}::${setup.path}@@${n.toString(16).padStart(8, '0')}`,
    leafId: `leaf_${n}`,
    worktreeId: `${setup.repoId}::${setup.path}`,
    worktreePath: setup.path,
    title: flag('--title') ?? '',
    agentIdentity: null,
    typed: [],
  };
  if (wanted !== undefined) terminal.startedWith = wanted;
  state.terminals = [...(state.terminals ?? []), terminal];
  save();

  ok({ terminal: asReported(terminal) });
}

// Orca starts an agent in a new tab of a project and types its command line
// itself (#870; see `agent launch` at the top of this file).
if (command === 'agent launch') {
  const target = worktreePathOf(flag('--worktree'));
  const setup = target === undefined ? undefined : setupAt(target);
  if (!setup) fail('selector_not_found', `no worktree matches ${flag('--worktree')}`);
  if (flag('--agent') !== 'antigravity') {
    fail('invalid_argument', `the fake answers agent launch only for --agent antigravity, got: ${flag('--agent')}`);
  }
  if (flag('--surface') !== 'terminal') {
    fail('invalid_argument', `the fake answers agent launch only for --surface terminal, got: ${flag('--surface')}`);
  }
  if (flag('--effort') !== undefined && flag('--model') === undefined) {
    fail('invalid_argument', 'an --effort for antigravity needs a --model');
  }

  const n = state.nextId ?? 1;
  state.nextId = n + 1;
  const tabId = randomUUID();
  const leafId = randomUUID();
  const terminal = {
    handle: `term_${n}`,
    tabId,
    paneKey: `${tabId}:${leafId}`,
    ptyId: `${setup.id}::${setup.path}@@${n.toString(16).padStart(8, '0')}`,
    leafId,
    worktreeId: `${setup.repoId}::${setup.path}`,
    worktreePath: setup.path,
    title: 'agy',
    agentIdentity: 'antigravity',
    connected: true,
    writable: true,
    typed: [],
    startedBy: 'antigravity',
  };
  state.terminals = [...(state.terminals ?? []), terminal];
  state.agents = [...(state.agents ?? []), {
    ...(state.agentReports === false ? {} : { orcaSessionId: randomUUID() }),
    kind: 'terminal',
    agent: 'antigravity',
    state: 'working',
    worktreeId: terminal.worktreeId,
    workspace: setup.displayName ?? path.basename(setup.path),
    repo: setup.displayName ?? path.basename(setup.path),
    hostId: 'local',
    paneKey: terminal.paneKey,
    title: 'agy',
    updatedAt: Date.now(),
    handle: terminal.handle,
    worktreePath: setup.path,
  }];
  state.agentLaunches = [...(state.agentLaunches ?? []), {
    handle: terminal.handle,
    tabId,
    agent: flag('--agent'),
    model: flag('--model'),
    effort: flag('--effort'),
    prompt: flag('--prompt'),
    worktreePath: setup.path,
  }];
  save();

  ok({
    outcome: { kind: 'terminal', handle: terminal.handle, paneKey: terminal.paneKey },
    worktreeId: terminal.worktreeId,
    receipt: { mode: 'terminal', preferred: 'terminal', reason: 'requested', detail: 'Started a terminal agent, as requested.' },
    prompt: { delivery: 'submit', outcome: 'handed-to-terminal' },
    placement: { groupId: randomUUID() },
    operationId: `${Date.now()}-${randomUUID().replaceAll('-', '')}`,
  });
}

// The agents Orca knows, by the terminal each runs in (#870).
if (command === 'agent list') {
  const target = worktreePathOf(flag('--worktree'));
  if (flag('--worktree') !== undefined && (target === undefined || !setupAt(target))) {
    fail('selector_not_found', `no worktree matches ${flag('--worktree')}`);
  }
  const live = new Set((state.terminals ?? []).filter((terminal) => terminal.closingFor === undefined).map((terminal) => terminal.handle));
  const shown = (state.agents ?? [])
    .filter((agent) => live.has(agent.handle))
    .filter((agent) => target === undefined || agent.worktreePath === target)
    .map(({ handle: _handle, worktreePath: _worktreePath, ...rest }) => rest);
  ok({ agents: shown, truncated: false, hostScope: { hostIds: ['local'], omittedHostIds: [] } });
}

if (command === 'terminal close') {
  // Orca's whole-project close. It is not a refusal the kit could handle and
  // report: it is a call the kit must never make, so the fake stops the run
  // where it stands rather than letting one pass quietly.
  if (args.includes('--all') || flag('--worktree') !== undefined) {
    process.stderr.write(`fake orca: ${args.join(' ')} closes every tab of a project, the user's own among them; the kit must never call it\n`);
    process.exit(70);
  }

  const terminal = (state.terminals ?? []).find((entry) => entry.handle === flag('--terminal'));
  if (!terminal) fail('terminal_not_found', `no terminal with handle ${flag('--terminal')}`);

  // A close Orca refuses for this tab alone, in the form the test named (#405).
  const refusal = terminal.refuseClose?.[args.includes('--tab') ? 'tab' : 'pane'];
  if (refusal !== undefined) fail(refusal.code, refusal.message);

  // A tab here holds one terminal, so the terminal goes either way; whether the
  // kit asked for the whole tab is in calls.log for a test to read. The answer
  // is the one the real call gave when it was measured (tech notes, section 1).
  //
  // With `closeLag` the answer comes back the same and the tab stays in the
  // listing a while longer, which is what Orca really does.
  const lag = state.closeLag ?? 0;
  // Orca issued this handle, and a Run may go on naming it: a read as it is
  // then fenced rather than refused as a handle nobody knows.
  state.closedHandles = [...(state.closedHandles ?? []), terminal.handle];
  // From 1.4.272 Orca takes every Run this terminal coordinated off it, a
  // pane closed as much as a tab, and counts one more consumer generation
  // (#858; see `orcaVersion` and `runs` at the top of this file).
  if (unbindsOnClose) {
    for (const run of state.runs ?? []) {
      if (run.coordinator_handle !== terminal.handle) continue;
      run.coordinator_handle = null;
      run.consumer_generation = (run.consumer_generation ?? 0) + 1;
    }
  }
  if (lag > 0) {
    terminal.closingFor = lag;
  } else {
    state.terminals = state.terminals.filter((entry) => entry !== terminal);
  }
  // The agent that ran in it is no longer listed (#870, seen live on 1.4.287).
  if (state.agents !== undefined) state.agents = state.agents.filter((agent) => agent.handle !== terminal.handle);
  save();
  ok({
    close: {
      handle: terminal.handle,
      tabId: terminal.tabId,
      closeMode: args.includes('--tab') ? 'tab' : 'pane',
      ptyKilled: false,
    },
  });
}

// One terminal by its handle. Proved live on 1.4.207: for a terminal `list`
// reports as `pty:<ptyId>`, `show` gives the real tab id, with `orphaned: true`
// still set. Only the listing substitutes the id.
if (command === 'terminal show') {
  const terminal = (state.terminals ?? []).find((entry) => entry.handle === flag('--terminal'));
  if (!terminal) fail('terminal_not_found', `no terminal with handle ${flag('--terminal')}`);
  const { typed: _typed, notices: _notices, closingFor: _closingFor, closingAs: _closingAs, foreground: _foreground, screen: _screen, screenSource: _screenSource, screenAfterSend: _screenAfterSend, nextScreens: _nextScreens, tuiIdle: _tuiIdle, thenScreen: _thenScreen, readsBeforeThen: _readsBeforeThen, submit: _submit, refuseClose: _refuseClose, afterMail: _afterMail, draft: _draft, startedBy: _startedBy, ...rest } = terminal;
  ok({ terminal: { ...rest, ...identity(), ...connectedOf(terminal), orphaned: terminal.orphaned === true } });
}

// What a tab shows. The answer is the one Orca 1.4.212 gave live, key for key
// (#329): the rendered rows in `tail` and where they came from in `source`.
// Its cursors here count rows. Orca's do not (15 rows came back with
// `nextCursor` 19, 10 with 2), what they count was not measured, and nothing
// the kit does reads them.
if (command === 'terminal read') {
  const terminal = (state.terminals ?? []).find((entry) => entry.handle === flag('--terminal'));
  if (!terminal) fail('terminal_not_found', `no terminal with handle ${flag('--terminal')}`);

  const tail = terminal.screen ?? settingsFor(state, terminal)?.screen ?? state.screen ?? ({ codex: CODEX_IDLE, pi: PI_IDLE }[launchedIn(terminal)] ?? CLAUDE_IDLE);
  // A screen that draws late moves on once its reads are used (`then`, under `nextScreens`).
  if (terminal.thenScreen !== undefined) {
    terminal.readsBeforeThen -= 1;
    if (terminal.readsBeforeThen <= 0) {
      terminal.screen = terminal.thenScreen;
      delete terminal.thenScreen;
      delete terminal.readsBeforeThen;
    }
    save();
  }
  const source = args.includes('--screen') ? (terminal.screenSource ?? state.screenSource ?? 'screen') : 'stream';
  ok({
    terminal: {
      handle: terminal.handle,
      status: 'running',
      tail,
      truncated: false,
      limited: false,
      oldestCursor: '0',
      nextCursor: String(tail.length),
      latestCursor: String(tail.length),
      returnedLineCount: tail.length,
      source,
      ...(terminal.draft === undefined ? {} : { draft: terminal.draft }),
    },
  });
}

if (command === 'terminal rename') {
  const terminal = (state.terminals ?? []).find((entry) => entry.handle === flag('--terminal'));
  if (!terminal) fail('terminal_not_found', `no terminal with handle ${flag('--terminal')}`);

  // Orca: omit --title or pass an empty string to reset to the auto title.
  terminal.title = flag('--title') ?? '';
  save();
  ok({ terminal: asReported(terminal) });
}

if (command === 'terminal wait') {
  let terminal = (state.terminals ?? []).find((entry) => entry.handle === flag('--terminal'));
  if (!terminal) fail('terminal_not_found', `no terminal with handle ${flag('--terminal')}`);
  // The harness comes up while the kit looks, and whatever it did to Orca's
  // world is the world this look answers from.
  if (harnessComesUpIn(terminal)) terminal = state.terminals.find((entry) => entry.handle === flag('--terminal')) ?? terminal;
  if (terminal.afterMail?.armed === true && terminal.afterMail.fired !== true) afterMailWait(terminal);
  else if (terminal.afterMail?.fired === true && terminal.afterMail.busyLeft !== undefined) turnGoesOn(terminal);

  // One answer per call when a test gave a list, so a tab can hold a TUI on
  // one look and none on the next; the last entry stands for every call after.
  const idle = terminal.tuiIdle !== undefined
    ? terminal.tuiIdle
    : Array.isArray(state.waitIdle)
      ? state.waitIdle[Math.min(Math.max(callsSoFar() - 1 - (state.waitIdleFrom ?? 0), 0), state.waitIdle.length - 1)]
      : state.waitIdle;

  // `tui-idle` asks about a TUI, not about a shell. Seen live: a tab with no
  // TUI in it — a clean zsh prompt — is refused with `timeout`, however long
  // the wait. And so is a harness that is busy (Orca 1.4.209, #232): a
  // timeout says nothing was idle, not that nothing was there.
  if (idle === false || idle === 'busy') fail('timeout', 'timeout');

  // A TUI that is up but has something to answer — a harness sitting on its
  // folder-trust question, which is the first run of every new bot. It is up,
  // so the harness started, and `satisfied` says nothing about that.
  //
  // 'quit' answers as an idle TUI does, and there is none: seen live after
  // Codex quit to the shell, the plain shell was ok and satisfied (#232).
  const blocked = idle === 'blocked';
  ok({
    status: blocked ? 'running' : 'idle',
    wait: {
      satisfied: !blocked,
      for: flag('--for') ?? 'tui-idle',
      timeoutMs: Number(flag('--timeout-ms') ?? 0),
      ...(blocked ? { blockedReason: state.blockedReason ?? 'agent-interactive-prompt' } : {}),
    },
  });
}

/**
 * One more `terminal wait` on a terminal armed with `afterMail`: at the
 * `waits`th, the receiver's turn is written to its record and the tab goes busy,
 * as the test asked, once (see `afterMail` at the top of this file).
 */
function afterMailWait(terminal) {
  const spec = terminal.afterMail;
  spec.seen += 1;
  if (spec.seen < (spec.waits ?? 2)) {
    save();
    return;
  }
  spec.fired = true;
  const text = spec.text === undefined || spec.text === 'notice' ? spec.notice : spec.text;
  if (spec.record != null && typeof text === 'string') {
    const at = new Date().toISOString();
    const line = spec.record.harness === 'codex'
      ? { timestamp: at, type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } }
      : { parentUuid: null, isSidechain: false, userType: 'external', type: 'user', message: { role: 'user', content: text }, uuid: randomUUID(), timestamp: at };
    try {
      appendFileSync(spec.record.file, `${JSON.stringify(line)}\n`);
    } catch {
      // A record that cannot be written to stays as it is: that is the test's point.
    }
  }
  if (spec.record != null && spec.spoil === 'remove') rmSync(spec.record.file, { force: true });
  if (spec.record != null && spec.spoil === 'mode000') chmodSync(spec.record.file, 0o000);
  if (spec.record != null && spec.spoil === 'folder') {
    rmSync(spec.record.file, { force: true });
    mkdirSync(spec.record.file);
  }
  if (spec.busy === true) terminal.tuiIdle = 'busy';
  if (spec.busy === true && Number.isInteger(spec.busyFor)) spec.busyLeft = spec.busyFor;
  save();
}

/**
 * One more look at a tab whose `afterMail` turn has `busyFor` looks left: it is
 * busy for those, and then idle again, its own `tuiIdle` taken away.
 */
function turnGoesOn(terminal) {
  const spec = terminal.afterMail;
  if (spec.busyLeft <= 0) {
    delete terminal.tuiIdle;
    delete spec.busyLeft;
  } else {
    spec.busyLeft -= 1;
  }
  save();
}

/**
 * The receipts Orca builds itself for a line it did not watch (see `submit` at
 * the top of this file), in its own words, as seen live (#394).
 */
const UNWATCHED = {
  unsupported: {
    provider: 'unsupported',
    warning: 'input was accepted, but this provider cannot report delivery. Inspect the terminal before retrying.',
  },
  'old-host': {
    provider: 'old-host',
    warning: 'this host predates durable prompt receipts. Update Orca on the execution host, and inspect the terminal before retrying an ambiguous send.',
  },
};

if (command === 'terminal send') {
  const terminal = (state.terminals ?? []).find((entry) => entry.handle === flag('--terminal'));
  if (!terminal) fail('terminal_not_found', `no terminal with handle ${flag('--terminal')}`);

  const text = flag('--text') ?? '';
  const enter = args.includes('--enter');
  const waitSubmit = flag('--wait-submit');
  const retryRequest = flag('--retry-request');
  terminal.typed = [...(terminal.typed ?? []), {
    text,
    enter,
    ...(waitSubmit === undefined ? {} : { waitSubmit }),
    ...(retryRequest === undefined ? {} : { retryRequest }),
  }];
  if (terminal.screenAfterSend !== undefined) {
    terminal.screen = terminal.screenAfterSend;
    delete terminal.screenAfterSend;
  } else if (Array.isArray(terminal.nextScreens) && terminal.nextScreens.length > 0) {
    const next = terminal.nextScreens.shift();
    delete terminal.thenScreen;
    delete terminal.readsBeforeThen;
    delete terminal.draft;
    if (Array.isArray(next)) {
      terminal.screen = next;
    } else {
      terminal.screen = next.screen;
      if (next.draft !== undefined) terminal.draft = next.draft;
      if (next.tuiIdle === undefined) delete terminal.tuiIdle;
      else terminal.tuiIdle = next.tuiIdle;
      if (next.then !== undefined) {
        terminal.thenScreen = next.then;
        terminal.readsBeforeThen = next.reads ?? 1;
      }
    }
  }
  // Orca learns which agent is in a tab once it runs there. The fake gives it
  // at once; a test that wants it late says so with `agentIdentity`.
  if (terminal.typed.length === 1 && launchedIn(terminal) !== undefined && terminal.agentIdentity == null) {
    terminal.agentIdentity = launchedIn(terminal);
  }
  givesHarnessUp(terminal, text);
  save();
  runMailboxStep(terminal, text);

  // `accepted: true` means the input was accepted, not that anything read it.
  // Whether the line started a turn is in the receipt, and only when Orca was
  // asked to watch for it (see `submit` at the top of this file).
  const requestId = retryRequest ?? randomUUID();
  // A harness busy mid-turn queues the line, and Orca sees no turn start
  // (#402). Busy as the last `terminal wait` found it, the way helpers/fake-ps.js
  // reads `waitIdle`.
  const idleNow = Array.isArray(state.waitIdle)
    ? state.waitIdle[Math.min(Math.max(callsSoFar('terminal wait') - 1 - (state.waitIdleFrom ?? 0), 0), state.waitIdle.length - 1)]
    : state.waitIdle;
  const busy = launchedIn(terminal) !== undefined && idleNow === 'busy';
  const submit = terminal.submit ?? state.submit ?? (busy ? 'unseen' : 'turn-started');
  const unwatched = UNWATCHED[submit];
  const seen = unwatched === undefined && waitSubmit !== undefined && submit === 'turn-started';
  const warnings = unwatched !== undefined
    ? [unwatched.warning]
    : waitSubmit !== undefined && !seen
      ? [`input was accepted but no turn start was observed, so the Enter may have been swallowed. Confirm delivery by reissuing the exact command with --retry-request ${requestId} --wait-submit <seconds>; the same request ID replays the receipt instead of sending the prompt again.`]
      : [];
  const prompt = unwatched !== undefined
    ? {
      requestId,
      stages: ['input_accepted'],
      provider: unwatched.provider,
      observation: 'unsupported',
      processIncarnation: `incarnation-${terminal.handle}`,
      generation: terminal.typed.length,
      baselineWorkingSequence: 0,
    }
    : {
      requestId,
      stages: seen ? ['input_accepted', 'turn_started'] : ['input_accepted'],
      provider: launchedIn(terminal) ?? null,
      observation: 'supported',
      processIncarnation: `incarnation-${terminal.handle}`,
      generation: terminal.typed.length,
      baselineWorkingSequence: 1,
      baselineExplicitWorkingStartedAt: null,
      baselinePermissionSequence: 1,
    };
  ok({
    send: {
      handle: terminal.handle,
      accepted: true,
      bytesWritten: Buffer.byteLength(text) + (enter ? 1 : 0),
      ...(enter ? { prompt } : {}),
    },
    mutation: { requestId, replayed: false },
    ...(warnings.length > 0 ? { warnings } : {}),
  });
}

/**
 * The first launch line typed into a tab gives it the `harnessUp` entry that
 * names its folder and its session and has no tab yet (#792): the harness that
 * line starts is the one that entry describes. A later line into the same tab
 * is a later launch, and the entry is spent by then.
 */
function givesHarnessUp(terminal, text) {
  if (!text.includes('OBK_TAB_SHELL=')) return;
  const entry = (state.harnessUp ?? []).find((one) => one.handle === undefined
    && sameFolder(one.worktree, terminal.worktreePath)
    && (terminal.title ?? '').endsWith(` ${one.session}`));
  if (entry !== undefined) Object.assign(entry, { handle: terminal.handle, line: text });
}

/** Two names of one folder, the one a link names and the real one alike. */
function sameFolder(left, right) {
  const real = (one) => {
    try {
      return realpathSync(one);
    } catch {
      return one;
    }
  };
  return typeof left === 'string' && typeof right === 'string' && real(left) === real(right);
}

/**
 * The harness of this tab comes up, once, at the kit's next look at it: the
 * `harnessUp` entry the tab's launch line was given is run to completion. Its
 * run is written down in a log of its own, and Orca's world is read again,
 * since what the harness ran (the kit's hook) may have called Orca. True when
 * it ran.
 */
function harnessComesUpIn(terminal) {
  const entry = (state.harnessUp ?? []).find((one) => one.handle === terminal.handle && one.ran !== true);
  if (entry === undefined) return false;
  entry.ran = true;
  save();

  // The tab's own variables, not those of whoever typed the line into it.
  const theirs = Object.entries(process.env)
    .filter(([name]) => !name.startsWith('ORCA_') && name !== 'OBK_CLI' && name !== 'OBK_TAB_SHELL');
  const [program, ...rest] = entry.argv;
  const ran = spawnSync(program, rest, {
    encoding: 'utf8',
    env: {
      ...Object.fromEntries(theirs),
      ...(entry.env ?? {}),
      ORCA_TAB_ID: terminal.tabId,
      ORCA_TERMINAL_HANDLE: terminal.handle,
      OBK_TEST_LAUNCH_LINE: entry.line,
    },
  });
  appendFileSync(path.join(dir, 'harness-up.log'), `${JSON.stringify({
    session: entry.session,
    argv: entry.argv,
    status: ran.status,
    stdout: ran.stdout,
    stderr: ran.stderr,
  })}\n`);
  state = JSON.parse(readFileSync(stateFile, 'utf8'));
  return true;
}

/**
 * What the tab's own shell does with the step in front of a launch line: it
 * runs it, in the tab, before the harness (#317). Only that step, and only one
 * that is the kit's mailbox step; the harness after the `;` is a real program
 * and the fake never starts it. Whatever the step did to Orca's world it did
 * through calls of its own, which this call must not write over, and nothing
 * here writes the state again.
 */
function runMailboxStep(terminal, text) {
  const step = /^(.*?)\s*;\s*OBK_TAB_SHELL=/s.exec(text)?.[1];
  if (step === undefined || !/\bsession mailbox\b/.test(step) || state.holdSteps === true) return;

  // The tab's own variables, not those of whoever typed the line into it.
  const theirs = Object.entries(process.env)
    .filter(([name]) => !name.startsWith('ORCA_') && name !== 'OBK_CLI' && name !== 'OBK_TAB_SHELL');
  const ran = spawnSync('/bin/sh', ['-c', step], {
    encoding: 'utf8',
    cwd: terminal.worktreePath !== undefined && existsSync(terminal.worktreePath) ? terminal.worktreePath : undefined,
    env: { ...Object.fromEntries(theirs), ORCA_TERMINAL_HANDLE: terminal.handle, ORCA_TAB_ID: terminal.tabId },
  });
  appendFileSync(path.join(dir, 'steps.log'), `${JSON.stringify({
    handle: terminal.handle,
    tabId: terminal.tabId,
    step,
    status: ran.status,
    stdout: ran.stdout,
    stderr: ran.stderr,
  })}\n`);
}

// What each pane costs, and the pid of the process each pane runs: the one
// place Orca gives a tab's pid (#232). The shape is the one Orca 1.4.209
// answered with, key for key: a worktree per project, and in each a session
// per pane whose `sessionId` is the tab's `ptyId`. The pid is the pane's own
// process — on macOS `/usr/bin/login`, with the shell under it — and the fake
// `ps` answers for it. What the app, host and totals carry was not written
// down, so their values here are the fake's own.
if (command === 'diagnostics memory') {
  const MEMORY = 12386304;
  const worktrees = [];
  for (const terminal of state.terminals ?? []) {
    let worktree = worktrees.find((one) => one.worktreePath === terminal.worktreePath);
    if (worktree === undefined) {
      const setup = setupAt(terminal.worktreePath);
      worktree = {
        worktreePath: terminal.worktreePath,
        worktreeId: terminal.worktreeId,
        worktreeName: path.basename(terminal.worktreePath ?? ''),
        repoId: setup?.repoId ?? null,
        repoName: setup?.displayName ?? null,
        cpu: 0,
        memory: 0,
        sessions: [],
        history: [],
      };
      worktrees.push(worktree);
    }
    if (foregroundOf(state, terminal, dir) === 'no-pid') continue;
    // A closed tab whose process has ended, while the listing still lags (`closingAs`, #733).
    if (closingAsOf(terminal)?.ptyLive === false) continue;
    worktree.memory += MEMORY;
    worktree.sessions.push({ sessionId: terminal.ptyId, paneKey: terminal.paneKey, pid: panePid(state, terminal), cpu: 0, memory: MEMORY });
  }
  const shown = worktrees.map(({ worktreePath: _path, ...rest }) => rest);
  const totalMemory = shown.reduce((sum, one) => sum + one.memory, 0);
  ok({
    app: { cpu: 0, memory: 0 },
    worktrees: shown,
    host: { cpu: 0, memory: 0 },
    processMemoryMetric: 'rss',
    totalCpu: 0,
    totalMemory,
    collectedAt: 1790251200000,
  });
}

// The mailbox. Everything below was proved live on 2026-09-21 and is written
// down in the tech notes, section 1: a Run is the only address that lasts, a
// send to a terminal handle is a legacy mailbox that dies with the tab, reading
// a Run is fenced to one bound reader, and a message is replayed until it is
// acked. A Run lasts until Orca deletes it: from 1.4.262 Orca deletes a Run
// with no open tab a day after its last write, with its letters (#820); the
// kit has no command to delete one. What the kit never does — `reply --id`,
// the broadcast groups, `orchestration reset` — this fake does not answer at
// all.

/**
 * The terminal the calling process runs in: its `ORCA_TERMINAL_HANDLE`, which
 * Orca sets in every pane. A plain shell outside Orca has none.
 */
const caller = process.env.ORCA_TERMINAL_HANDLE;

const runNamed = (id) => (state.runs ?? []).find((run) => run.id === id);

/** The Run a terminal is the coordinator of, if any: one terminal holds one Run. */
const runHeldBy = (handle) => (state.runs ?? []).find((run) => run.coordinator_handle === handle);

/**
 * The terminal a `run-create` or `run-use` binds: `--from` when it is given,
 * the caller's own otherwise. Both refusals are Orca's own, seen live on
 * 1.4.209. A handle with no live pane cannot coordinate anything. And a caller
 * with no terminal of its own that names none is refused rather than handed
 * one: Orca 1.4.205 once gave such a caller a handle, but 1.4.209 refuses it
 * whenever it cannot pick a terminal unambiguously, which on a machine with a
 * fleet's worth of tabs is always. So the fake refuses it every time. A fake
 * that went on binding a made-up terminal would pass a kit that leaves `--from`
 * off from a plain shell, and the real Orca would refuse that kit.
 */
function coordinatorFor() {
  const wanted = flag('--from') ?? caller;
  if (wanted === undefined) {
    fail(
      'no_active_sender_terminal',
      'Could not determine the sender terminal for this orchestration command. Pass --from with your own '
        + 'terminal\'s handle — another pane\'s handle would act on its mailbox — or run the command inside a '
        + 'live Orca terminal with ORCA_TERMINAL_HANDLE set.',
    );
  }
  if (!(state.terminals ?? []).some((terminal) => terminal.handle === wanted)) {
    fail(
      'stable_pane_required',
      'The coordinator terminal has no stable pane identity. Run this command inside a live Orca terminal.',
    );
  }
  return wanted;
}

/**
 * Make `handle` the coordinator of `run`. One terminal holds one Run, so the
 * Run it held before is left with no coordinator at all (seen live: `run-use
 * --id RB --from A` left RA's `coordinator_handle` empty and RB bound to A).
 */
function bind(run, handle) {
  for (const held of state.runs ?? []) {
    if (held.coordinator_handle === handle && held !== run) held.coordinator_handle = null;
  }
  run.coordinator_handle = handle;
  run.updated_at = STAMP;
}

/**
 * Orca 1.4.210's attestation (see the top of this file): a caller in a tab may
 * name no terminal but its own. Refused in Orca's own words, with nothing done.
 * A caller outside Orca is let through, which is 1.4.209's answer and was not
 * measured on 1.4.210.
 */
function attested(named) {
  if (caller === undefined || named === undefined || named === caller) return;
  fail(
    'consumer_fenced',
    `This terminal is attested as ${caller} and cannot act as ${named}. Orchestration mutation request ID: ${randomUUID()}.`,
    { effectsApplied: false },
  );
}

/** A fixed time for every Run: nothing the kit does reads it. */
const STAMP = '2026-09-24T12:00:00.000Z';

/** `run:<id>` is the durable address; a bare `term_…` is the legacy one. */
const runIn = (address) => (typeof address === 'string' && address.startsWith('run:') ? address.slice('run:'.length) : undefined);

if (command === 'orchestration run-create') {
  attested(flag('--from'));
  const coordinator = coordinatorFor();
  const n = state.nextId ?? 1;
  state.nextId = n + 1;
  // Orca's own record of a Run, field for field as `run-show` answers it.
  const run = {
    id: `run_${n}`,
    objective: flag('--objective') ?? '',
    coordinator_handle: null,
    consumer_generation: 0,
    legacy: false,
    created_at: STAMP,
    updated_at: STAMP,
  };
  state.runs = [...(state.runs ?? []), run];
  bind(run, coordinator);
  save();
  // 1.4.246 and later, without --full: the Run's own fields at the top, and no
  // `run` (run-handlers.js, `{ ...runFields(r.run), next: r.next }`). What
  // Orca puts in `next` was not written down, so it is left out here.
  if (short) ok(shortRun(run));
  ok({ run, terminal: coordinator });
}

/** A Run as the short agent view of 1.4.246 and later gives it (`runFields`). */
function shortRun(run) {
  return { runId: run.id, objective: run.objective, ...(run.legacy === true || run.legacy === 1 ? { legacy: true } : {}) };
}

if (command === 'orchestration run-use') {
  attested(flag('--from'));
  const wanted = runNamed(flag('--id'));
  if (wanted === undefined || wanted.legacy === true || wanted.legacy === 1) {
    fail(
      'run_not_found',
      `Run ${flag('--id')} was not found or is inspect-only. Orchestration mutation request ID: ${randomUUID()}.`,
    );
  }
  bind(wanted, coordinatorFor());
  save();
  if (short) ok(shortRun(wanted));
  ok({ run: wanted });
}

if (command === 'orchestration run-show') {
  const wanted = runNamed(flag('--id'));
  if (wanted === undefined) fail('run_not_found', `Run ${flag('--id')} was not found.`);
  // 1.4.246 and later answer `removedWork` beside the Run, short or full (seen
  // live on 1.4.255). What is in it was not written down, and the kit reads
  // nothing of it: here it is always empty. The short answer has no
  // `coordinator_handle` anywhere (live).
  if (short) ok({ ...shortRun(wanted), removedWork: [] });
  if (answersShort) ok({ run: wanted, removedWork: [] });
  ok({ run: wanted });
}

if (command === 'orchestration send') {
  const to = flag('--to');
  if (to === undefined) fail('missing_argument', 'send needs --to');

  const warnings = [];
  const run = runIn(to);
  if (run !== undefined) {
    if (runNamed(run) === undefined) fail('run_not_found', `no run with id ${run}`);
  } else if ((state.terminals ?? []).some((terminal) => terminal.handle === to)) {
    warnings.push({
      code: 'legacy_terminal_recipient',
      message: `${to} is a live terminal-only mailbox. Delivery is not durable after that terminal closes.`,
    });
  } else {
    fail('recipient_not_found', `${to} has no live pane or durable Run/Dispatch mailbox`);
  }

  const n = state.nextId ?? 1;
  state.nextId = n + 1;
  const message = {
    id: `msg_${n}`,
    to,
    from: flag('--from') ?? null,
    subject: flag('--subject') ?? '',
    body: flag('--body') ?? '',
    type: flag('--type') ?? 'status',
    priority: flag('--priority') ?? 'normal',
    threadId: flag('--thread-id') ?? null,
    at: `2026-09-21T12:00:0${n % 10}.000Z`,
    acked: false,
  };
  state.messages = [...(state.messages ?? []), message];

  // Orca's own notice goes into the coordinator terminal of the Run the mail
  // was sent to, and nowhere else; a Run with no coordinator gives none at all.
  // Live it also wants an idle agent in that tab, which the fake does not ask.
  const held = run === undefined ? undefined : runNamed(run).coordinator_handle;
  const coordinator = (state.terminals ?? []).find((terminal) => held != null && terminal.handle === held);
  if (coordinator !== undefined) {
    const waiting = state.messages.filter((entry) => entry.to === to && !entry.acked).length;
    coordinator.notices = [
      ...(coordinator.notices ?? []),
      `You have ${waiting} orchestration message. Run \`orca orchestration check --run ${run}\``,
    ];
    // The receiver's reaction to this mail, when a test gave it one (`afterMail`).
    if (coordinator.afterMail != null && coordinator.afterMail.fired !== true && coordinator.afterMail.armed !== true) {
      coordinator.afterMail = { ...coordinator.afterMail, armed: true, seen: 0, notice: coordinator.notices.at(-1) };
    }
  }
  save();

  // 1.4.246 and later, without --full: the message's id alone, and Orca's
  // warnings as plain strings (seen live on 1.4.255 for a send to a Run).
  if (short) ok({ messageId: message.id, ...(warnings.length > 0 ? { warnings: warnings.map((one) => one.message) } : {}) });
  ok({ message: asOrca(message), ...(warnings.length > 0 ? { warnings } : {}) });
}

/**
 * One message as Orca hands it over, rather than as this fake keeps it. The
 * field names are the ones the live check answered with on 2026-09-21; the
 * fake keeps its own shorter names so a test can read what is in the mailbox
 * without going through Orca's words for it.
 */
function asOrca(message) {
  return {
    id: message.id,
    to_handle: message.to,
    from_handle: message.from,
    subject: message.subject,
    body: message.body,
    type: message.type,
    priority: message.priority,
    thread_id: message.threadId,
    created_at: message.at,
  };
}

/**
 * Orca 1.4.255's words when `--ack` is given to a check that has acknowledged
 * its batch already (read in its source at tag v1.4.255).
 */
const ACK_NOT_NEEDED = 'A plain check already acknowledges the mail it shows, so --ack is not needed. Run check without --ack to read new mail.';

/** Acknowledge one delivery and the messages in it, and mark them delivered, as 1.4.246 and later do. */
function acknowledge(delivery) {
  for (const message of state.messages ?? []) {
    if (!delivery.messageIds.includes(message.id)) continue;
    message.acked = true;
    message.deliveredAt ??= new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  }
  delivery.acknowledged = true;
}

/** A sender's handle as the short agent view gives it: a `dispatch:` prefix cut. */
const shortHandle = (handle) => (typeof handle === 'string' && handle.startsWith('dispatch:') ? handle.slice('dispatch:'.length) : handle);

/**
 * One message in a check's short answer (1.4.246 and later, without --full):
 * no `from_handle`, `created_at` or `thread_id`, and `payload` only when there
 * is one, which a message this fake keeps never has.
 */
function shortMessage(message) {
  return {
    id: message.id,
    type: message.type,
    from: shortHandle(message.from),
    ...(message.subject ? { subject: message.subject } : {}),
    ...(message.body ? { body: message.body } : {}),
    priority: message.priority,
  };
}

/**
 * One message in a check's `--full` answer on 1.4.246 and later: every column
 * of Orca's row but `read`, `sequence`, `sender_pane_key`, `pointer_*` and
 * `answer_sender_snapshot` (read in its source at tag v1.4.255). What Orca
 * writes in `delivery_contract` was not written down; null stands in, and the
 * kit reads nothing of it.
 */
function fullRow(message) {
  return {
    id: message.id,
    run_id: runIn(message.to) ?? null,
    from_handle: message.from,
    to_handle: message.to,
    subject: message.subject,
    body: message.body,
    type: message.type,
    priority: message.priority,
    thread_id: message.threadId,
    payload: null,
    created_at: message.at,
    delivered_at: message.deliveredAt ?? null,
    delivery_contract: null,
  };
}

/**
 * The shape Orca's CLI takes as a request id, and its words for any other
 * value (read in its source at tag v1.4.255,
 * src/shared/orchestration/orchestration-retry-request-id.ts).
 */
const RETRY_REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RETRY_REQUEST_ID_GUIDANCE = '--retry-request must be the UUID Orca reported for the original request; pass it exactly as printed, or omit the flag to start a new request.';

/**
 * What Orca keeps a request id's input as: the command and its flags with
 * their values, in any order, without the CLI's own `--json` and `--full` and
 * without the id itself. Orca hashes the method and its parameters; `--json`
 * and `--full` only choose how the CLI prints the answer.
 */
function requestInput() {
  const given = [];
  for (let at = words.length; at < args.length; at += 1) {
    const name = args[at];
    let value = true;
    if (at + 1 < args.length && !args[at + 1].startsWith('--')) {
      value = args[at + 1];
      at += 1;
    }
    if (!['--json', '--full', '--retry-request'].includes(name)) given.push([name, value]);
  }
  given.sort(([a], [b]) => (a < b ? -1 : Number(a > b)));
  return JSON.stringify([command, given]);
}

if (command === 'orchestration check') {
  // A request id that is not a UUID is refused by the CLI before anything is
  // asked of the runtime (#735).
  const requestId = flag('--retry-request');
  if (requestId !== undefined && !RETRY_REQUEST_ID.test(requestId)) fail('invalid_argument', RETRY_REQUEST_ID_GUIDANCE);

  // The reader is the terminal `--terminal` names, or else the caller's own.
  // Seen live on 1.4.209: `--terminal S` reads and acks as S from another tab
  // or from a shell with no Orca terminal, and the fence is judged against S's
  // binding, not the caller's: S must be the Run's coordinator. A closed tab
  // stays its Run's coordinator, and reading as its handle works and binds
  // nothing (#249). A reader bound to another Run is fenced out; so is a live
  // tab that holds no Run, and a closed handle once the Run was bound to
  // another tab; a handle Orca never issued has no stable pane. What Orca says
  // to a reader with no terminal at all was never measured, so the fake lets
  // it read whatever Run it names. On 1.4.210 a caller in a tab that names
  // another terminal is refused before any of that (`attested`).
  attested(flag('--terminal'));

  // A check that is not a peek, given a request id, has its answer kept under
  // that id (`receipts`, #735). The same id again answers what was kept, and
  // takes and acknowledges nothing; with other input it is refused. Orca does
  // this before it reads the Run, so a kept answer comes back as it was.
  const keyed = requestId !== undefined && !args.includes('--peek');
  const input = keyed ? requestInput() : undefined;
  const kept = keyed ? (state.receipts ?? {})[requestId] : undefined;
  if (kept !== undefined) {
    if (kept.input !== input) fail('request_mismatch', `Mutation request ${requestId} was already used with different input.`);
    ok(short ? kept.short : { ...kept.full, mutation: { requestId, replayed: true } });
  }

  /**
   * Answer a check that took effect: in full, or `shortForm` for the short
   * view, with its receipt saved in the same write as what it changed. From
   * 1.4.246 Orca commits the receipt with the take; 1.4.245 writes it when the
   * command ends. Either way, a `hang` with `applied: true` holds back only the
   * answer, and the receipt is there.
   */
  const answerTaken = (fullForm, shortForm) => {
    if (keyed) state.receipts = { ...(state.receipts ?? {}), [requestId]: { input, full: fullForm, short: shortForm } };
    save();
    if (short) ok(shortForm);
    ok(keyed ? { ...fullForm, mutation: { requestId, replayed: false } } : fullForm);
  };

  const reader = flag('--terminal') ?? caller;
  const boundTo = reader === undefined ? undefined : runHeldBy(reader)?.id;
  const run = flag('--run') ?? boundTo;
  if (run === undefined) fail('no_run', 'this caller is bound to no run and none was named');
  if (runNamed(run) === undefined) fail('run_not_found', `no run with id ${run}`);

  // From 1.4.272 every check, a peek too, needs the caller to coordinate the
  // Run, judged in the order of run-scope.ts `resolveRunScope` and
  // `unboundCallerError` at tag v1.4.272 (#858): no caller handle at all; a
  // caller with no stable pane; a caller bound to another Run; and a caller
  // bound to none, told whether the Run has a coordinator. See `orcaVersion`
  // at the top of this file for what is read there and what is not known.
  if (unbindsOnClose) {
    if (reader === undefined) {
      fail(
        'run_required',
        'No Run is bound. A coordinator creates one with `orchestration run-create`, or resumes its own with '
          + '`orchestration run-use --id <run_id>`. A worker never binds a Run: its mail arrives through plain '
          + '`orchestration check`, and it reports with `orchestration send`. No effects were applied.',
      );
    }
    if (!(state.terminals ?? []).some((terminal) => terminal.handle === reader)) {
      fail('stable_pane_required', 'The coordinator terminal has no stable pane identity.');
    }
    const holder = runNamed(run).coordinator_handle ?? null;
    if (holder !== reader) {
      if (boundTo !== undefined) fail('consumer_fenced', `This caller is bound to Run ${boundTo}, not Run ${run}. Nothing changed.`);
      fail(
        'consumer_fenced',
        holder === null
          ? `This caller does not coordinate Run ${run}, which has no coordinator now. Nothing changed.`
          : `This caller is not bound to Run ${run}, which is bound to ${holder}. Nothing changed.`,
      );
    }
  }

  if (boundTo !== undefined && boundTo !== run) {
    fail('consumer_fenced', `This coordinator terminal is bound to ${boundTo}, not ${run}.`);
  }
  if (reader !== undefined && boundTo === undefined) {
    const issued = (state.terminals ?? []).some((terminal) => terminal.handle === reader)
      || (state.closedHandles ?? []).includes(reader);
    if (!issued) {
      fail(
        'stable_pane_required',
        'The coordinator terminal has no stable pane identity. Run this command inside a live Orca terminal.',
      );
    }
    fail('consumer_fenced', `This coordinator terminal is no longer bound to Run ${run}.`);
  }

  /** This Run's mail, oldest first. `--all` asks for the acknowledged ones too. */
  const mailIn = () => (state.messages ?? [])
    .filter((message) => message.to === `run:${run}` && (args.includes('--all') || !message.acked));

  // A peek lists every unread message, up to 100, whether or not it sits in a
  // delivery, names no delivery and changes nothing.
  if (args.includes('--peek')) {
    const waiting = mailIn().slice(0, 100);
    if (short) ok({ messages: waiting.map(shortMessage) });
    if (answersShort) ok({ runId: run, messages: waiting.map(fullRow), count: waiting.length, acknowledged: null });
    ok({ runId: run, messages: waiting.map(asOrca), count: waiting.length, acknowledged: null });
  }

  // Orca 1.4.246 and later (read in its source at tags v1.4.246 and v1.4.255):
  // a plain read takes a batch and acknowledges it in the same step, so a
  // reader that never acks is never handed the same mail twice. A delivery an
  // older Orca left outstanding is handed over first, as a replay, and that
  // handing over acknowledges it too. `--ack` acknowledges the delivery it
  // names, one already acknowledged as a duplicate and not an error, and
  // answers with no batch: newer mail waits for the next plain read. A
  // delivery that is not this Run's is refused `stale_delivery`.
  if (answersShort) {
    const wanted = flag('--ack');
    if (wanted !== undefined) {
      const named = (state.deliveries ?? []).find((delivery) => delivery.run === run && delivery.id === wanted);
      if (named === undefined) fail('stale_delivery', `${wanted} is not a delivery of ${run}`);
      acknowledge(named);
      answerTaken({
        runId: run,
        deliveryId: null,
        messages: [],
        count: 0,
        replayed: false,
        acknowledged: wanted,
        timedOut: false,
        cancelled: false,
        connectionLost: false,
        next: ACK_NOT_NEEDED,
      }, { messages: [], acknowledged: wanted, next: ACK_NOT_NEEDED });
    }

    let delivery = (state.deliveries ?? []).find((one) => one.run === run && !one.acknowledged);
    const replayed = delivery !== undefined;
    if (delivery === undefined) {
      const batch = mailIn().filter((message) => !message.acked).slice(0, 50);
      if (batch.length > 0) {
        const n = state.nextId ?? 1;
        state.nextId = n + 1;
        delivery = { id: `delivery_${n}`, run, messageIds: batch.map((message) => message.id), acknowledged: false };
        state.deliveries = [...(state.deliveries ?? []), delivery];
      }
    }
    if (delivery !== undefined) acknowledge(delivery);

    const handed = delivery === undefined
      ? []
      : delivery.messageIds.map((id) => (state.messages ?? []).find((message) => message.id === id));
    // Short: `deliveryId` is left out once the batch was acknowledged on read,
    // which is every plain read; `replayed` only when it was one.
    answerTaken({
      runId: run,
      deliveryId: delivery?.id ?? null,
      messages: handed.map(fullRow),
      count: handed.length,
      replayed,
      ...(delivery === undefined ? {} : { deliveryAcknowledged: true }),
      acknowledged: null,
      timedOut: false,
      cancelled: false,
      connectionLost: false,
    }, { messages: handed.map(shortMessage), ...(replayed ? { replayed: true } : {}) });
  }

  // A delivery is the batch a plain read hands over: at most one outstanding
  // per Run, replayed until it is acknowledged, so a reader that never acks is
  // given the same mail for ever, and newer mail waits behind it. `--ack`
  // takes exactly the outstanding delivery, by its own id — a message id is
  // stale — and answers with the next batch in the same call.
  const outstanding = () => (state.deliveries ?? []).find((delivery) => delivery.run === run && !delivery.acknowledged);
  let acknowledged = null;
  const wanted = flag('--ack');
  if (wanted !== undefined) {
    const delivery = outstanding();
    if (delivery?.id !== wanted) fail('stale_delivery', `${wanted} is not the outstanding delivery of ${run}`);
    for (const message of state.messages ?? []) {
      if (delivery.messageIds.includes(message.id)) message.acked = true;
    }
    delivery.acknowledged = true;
    acknowledged = wanted;
  }

  let delivery = outstanding();
  const replayed = delivery !== undefined;
  if (delivery === undefined) {
    const batch = (state.messages ?? []).filter((message) => message.to === `run:${run}` && !message.acked).slice(0, 50);
    if (batch.length > 0) {
      const n = state.nextId ?? 1;
      state.nextId = n + 1;
      delivery = { id: `delivery_${n}`, run, messageIds: batch.map((message) => message.id), acknowledged: false };
      state.deliveries = [...(state.deliveries ?? []), delivery];
    }
  }

  const handed = delivery === undefined
    ? []
    : delivery.messageIds.map((id) => (state.messages ?? []).find((message) => message.id === id));
  answerTaken({
    runId: run,
    deliveryId: delivery?.id ?? null,
    messages: handed.map(asOrca),
    count: handed.length,
    replayed,
    acknowledged,
  });
}

// A Run's newest mail, every column of it, read and unread alike (#630). Orca
// checks no reader for it and changes nothing: it answers from any tab, and
// from a shell outside Orca (seen live on 1.4.225, 2026-10-17). The envelope
// is the usual one. Only a Run's address is answered here, the one the kit
// reads; a `--terminal` that names no Run is refused in the fake's own words,
// since what Orca answers for a bare terminal handle was not written down.
if (command === 'orchestration inbox') {
  const run = runIn(flag('--terminal'));
  if (run === undefined) {
    fail('invalid_argument', `this fake reads the inbox of a Run only, --terminal run:<id>, got ${flag('--terminal')}`);
  }
  const limit = flag('--limit') === undefined ? Infinity : Number(flag('--limit'));
  const messages = [...((state.inbox ?? {})[run] ?? [])]
    .sort((a, b) => b.sequence - a.sequence)
    .slice(0, limit);
  // 1.4.246 and later, without --full (seen live on 1.4.255): each letter as
  // `{ id, type, from, to, subject, handled, body }`, the body cut to 200
  // characters, and no `count`. Here `handled` is true for a letter whose
  // `read` is 1; what else Orca counts in it was not written down.
  if (short) {
    ok({
      messages: messages.map((one) => ({
        id: one.id,
        type: one.type,
        from: shortHandle(one.from_handle),
        to: one.to_handle,
        ...(one.subject ? { subject: one.subject } : {}),
        handled: one.read === 1,
        ...(one.body ? { body: one.body.length > 200 ? `${one.body.slice(0, 200)}… (truncated; --full)` : one.body } : {}),
      })),
    });
  }
  ok({ messages, count: messages.length });
}

/**
 * The recurrence Orca writes for a daily trigger at HH:MM. Taken from a real
 * answer: 04:00 comes back as `FREQ=DAILY;BYHOUR=4;BYMINUTE=0`, the numbers
 * unpadded.
 */
const rruleFor = (time) => {
  const [hour, minute] = time.split(':');
  return `FREQ=DAILY;BYHOUR=${Number(hour)};BYMINUTE=${Number(minute)}`;
};

const automationWith = (id) => (state.automations ?? []).find((one) => one.id === id);

if (command === 'automations list') {
  ok({ automations: state.automations ?? [] });
}

if (command === 'automations create') {
  const name = flag('--name');
  if (name === undefined) fail('missing_argument', 'automations create needs --name');

  const target = worktreePathOf(flag('--workspace'));
  const setup = target === undefined ? undefined : setupAt(target);
  if (!setup) fail('selector_not_found', `no workspace matches ${flag('--workspace')}`);

  const trigger = flag('--trigger');
  if (trigger !== 'daily') fail('invalid_argument', `this fake only makes daily automations, got ${trigger}`);
  const time = flag('--time');
  if (time === undefined) fail('missing_argument', '--trigger daily needs --time');

  const n = state.nextId ?? 1;
  state.nextId = n + 1;
  const automation = {
    id: `auto_${n}`,
    name,
    enabled: !args.includes('--disabled'),
    rrule: rruleFor(time),
    provider: flag('--provider'),
    prompt: flag('--prompt'),
    runContext: { path: setup.path, projectId: setup.projectId, projectHostSetupId: setup.id },
  };
  // Nothing here looks at the name first: see the note on `automations` above.
  state.automations = [...(state.automations ?? []), automation];
  save();
  ok({ automation });
}

if (command === 'automations edit') {
  const automation = automationWith(flag('--id'));
  if (!automation) fail('automation_not_found', `no automation with id ${flag('--id')}`);
  if (args.includes('--enabled') && args.includes('--disabled')) {
    fail('invalid_argument', '--enabled and --disabled are opposites');
  }

  const time = flag('--time');
  if (time !== undefined) {
    // Orca's own refusal, word for word: a time needs something to hang on.
    if (flag('--trigger') === undefined && flag('--schedule') === undefined) {
      fail('invalid_argument', '--time requires --trigger or --schedule');
    }
    automation.rrule = rruleFor(time);
  }
  if (args.includes('--enabled')) automation.enabled = true;
  if (args.includes('--disabled')) automation.enabled = false;
  if (flag('--name') !== undefined) automation.name = flag('--name');
  if (flag('--prompt') !== undefined) automation.prompt = flag('--prompt');
  save();
  ok({ automation });
}

if (command === 'automations remove') {
  const automation = automationWith(flag('--id'));
  if (!automation) fail('automation_not_found', `no automation with id ${flag('--id')}`);
  state.automations = state.automations.filter((one) => one !== automation);
  save();
  ok({ removed: { id: automation.id, name: automation.name } });
}

fail('unknown_command', `orca has no "${command}" command in this fake`);
