Status: accepted

<!-- ADR-64 choice supersedes:ADR-57 decides:KIT-17,KIT-22,KIT-28,KIT-36,orca-native-bots/R1 source:orca-native-bots/R1,https://github.com/guwenqing/orca-bot-kit/issues/900,https://github.com/guwenqing/orca-bot-kit/issues/224,https://github.com/guwenqing/orca-bot-kit/issues/232,https://github.com/guwenqing/orca-bot-kit/issues/261,https://github.com/guwenqing/orca-bot-kit/issues/298,https://github.com/guwenqing/orca-bot-kit/issues/329,https://github.com/guwenqing/orca-bot-kit/issues/343,https://github.com/guwenqing/orca-bot-kit/issues/555,https://github.com/guwenqing/orca-bot-kit/issues/575,https://github.com/guwenqing/orca-bot-kit/issues/755 -->

# ADR 0064: Orca is the host, the kit is built again as add-ons to Orca's own bots, and the bots move to them one at a time

Date: 2026-12-07.
Status: accepted.
Decided by: the owner on 2026-12-06 and 2026-12-07 for the move to Orca's own bots with no lost feature or scenario, one press for each new bot, the loss of the kit's trim of Claude's system prompt, and repos that neither Orca nor the new kit manages, and on the evening of 2026-12-07 for a new kit built first, in a new repo, with plugin-like add-ons as the form the owner prefers, for the move of one bot at a time, and for the take-down of the old kit after the last move (#900), in sign-off S1 of `requests/archive/orca-native-bots/` ("yes", 2026-12-07 22:41 EST, to R1 version 3); the owner on 2026-12-07 ("as you wish") for the architect's advice that the kit's layer for temporary sessions is not carried into the new kit (#900); the architect, for #900, for the shape of this record and the sentences marked so, where the owner may overrule. Carried over from [ADR 0057](0057-orca-is-the-host.md) for obk until the last bot moves: the owner, in his design session of 2026-09-19, and on 2026-09-20 for the plain folder; the architect, for #232 and PR #260; the owner on 2026-09-24 for calling Orca's runtime through Orca's own client (#224), with the architect deciding how the user is told; the architect, for #329, for the kit's own reading of a tab's screen; the architect, for #298, for asking Orca's runtime who is in front of a tab where `ps` cannot read it; the owner on 2026-09-26 for Orca's own Force Reload after a removal (#343), with the architect deciding how the menu item is found; the architect, for #261, for the launch mark; the owner on 2026-10-11 for fleet mail that types no line into the receiver's tab, with one Escape for urgent mail (#555), as [ADR 0063](0063-messaging-transport.md) records; the architect, for #575; the owner on 2026-11-14 for Claude Code's Remote Control on every Claude Code session the kit starts (#755), as [ADR 0058](0058-remote-control-is-on-for-every-claude-code-session.md) records. The owner may overrule the architect's sentences. Consulted: kit-dev/architect's study "Orca native bot move, report 5" (2026-12-07), with its feature map, scenario map and messaging study, which a GPT model reviewed in four rounds; kit-dev/comms-live, for the live messaging checks. A sentence marked (proposed) is not decided yet.
Supersedes: [ADR 0057](0057-orca-is-the-host.md).

## Context

### What the kit is today

The kit (obk) builds a fleet of long-lived role bots on the Orca desktop app.
Since the owner's design session of 2026-09-19, "bot = project, and session =
tab": a bot is an Orca project backed by a plain folder in the bots repo, and a
session is a tab that the kit starts, books and brings back. The first version
used Codex desktop projects as the host, and it failed on manual steps,
approval prompts under a "Full Access" label, and projects that other devices
could not see (#9, 2026-09-13).

Orca is MIT-licensed and releases almost daily, with no stated promise that
its CLI stays stable. A bot's folder can host tabs only as a folder workspace:
registered as a git repo, it gets no worktree and cannot host tabs (Orca
1.4.205, 2026-09-20; #65).

To run sessions in tabs, the kit carries machinery of its own. The facts behind
each part are in the tech notes, section 1, and in the record this one replaces:

- Orca's own answers do not tell a harness from a shell. The foreground process
  group of the tab's terminal, read with `ps` from the pane pid that `orca
  diagnostics memory` gives, was right in every run measured (#232).
- Inside Codex's sandbox `ps` does not start. Orca's runtime method
  `terminal.inspectProcess`, which its CLI does not expose, reads the same thing
  from inside Orca (#298). A Claude Code session that runs a command makes that
  answer `unverifiable` (`tty_boundary`), an Orca bug reported as
  stablyai/orca#23245.
- A harness under another name, such as `node`, is told apart by the launch
  mark that the kit's launch line sets (#261).
- Orca's word on whether a question waits on a tab's screen missed Codex's
  update offer, and Codex updated itself on the owner's machine (#329). The
  kit reads the rendered screen itself before it types.
- Orca's window does not read its projects again after the calls the kit makes
  them with, and a re-read does not drop a removed project's row. The kit calls
  the runtime method `project.update` through Orca's own client after a make or
  a rename, and has macOS System Events click Orca's menu item Force Reload
  after a removal (#224, #343).
- Since 2026-10-11 the kit types no mail nudge: Orca's own notice tells the
  receiver (#555, [ADR 0063](0063-messaging-transport.md)).
- Since 2026-11-14 every Claude Code session that the kit starts has Claude
  Code's own Remote Control on (#755,
  [ADR 0058](0058-remote-control-is-on-for-every-claude-code-session.md)).

On 2026-12-06 the owner met four faults in the part of obk that keeps
long-lived sessions: a Codex resume that was refused, a start prompt that was
copied, empty shell tabs, and one conversation opened two times. All four are
in `obk up`, `obk restart` and the resume of a conversation (report 5, section
11).

### What Orca offers now

Orca now has bots of its own (seen in Orca 1.4.291's source and Orca 1.4.294's
bot docs; Orca 1.4.295 is installed on 2026-12-07):

- A bot has a home folder that Orca keeps under `~/.orca/bots`, in a hidden
  Bots project group. It holds the bot's `SOUL.md`, `MEMORY.md` and memory
  folder. Orca writes the bot's `AGENTS.md`, `CLAUDE.md` and `bot.json` itself,
  and writes `AGENTS.md` and `CLAUDE.md` again over a change.
- A bot talks in a Home Chat, and in side chats that share its `SOUL.md` and
  `MEMORY.md`. `/clear` becomes a new Home Chat, and the old one stays in the
  history.
- A bot starts workers under itself, each with its own agent (23 agents), model
  and effort. A worker can start workers of its own, to a depth of 4 by default.
  Orca closes a worker about 2 minutes after it reports, and keeps its record.
- A bot has scheduled jobs (automations), each with its own agent, model and
  effort, and each run in a new chat. The reason of #223 against Orca's
  automations, that one could not carry a model or an effort of its own, no
  longer holds for them.
- Mail between bots, between the chats of one bot, and between a bot and its
  workers works by Orca's code. Plain chat text never travels: only `orca
  orchestration reply` or a send carries an answer.
- Every `orca` CLI call on this machine counts as an agent's (Orca 1.4.291,
  `rpc-caller-identity.ts`). A bot cannot create a bot. So each new bot needs
  the owner's own press of Create.
- Orca 1.4.295 adds a "Bound project" for a bot. Seen in its source: the repo
  skills of a bound project are linked into the bot's chats. Shared
  instructions from the project are not seen wired for bots.
- Orca has a plugin system of its own (seen in Orca 1.4.295's docs, the
  "Plugins" section of its settings page and its `orca-plugin-authoring`
  guide). A plugin can add panels, commands and worker commands that run code
  on this computer, and a user can add a git marketplace as a source. Not seen:
  whether a plugin can act on bots.

### The study

Kit-dev's study, "Orca native bot move, report 5" (2026-12-07), mapped each obk
feature and each fleet scenario to a road on Orca's own bots:

- 70 features: 21 Orca gives itself, 14 come from files that Orca or the agent
  reads, 33 need a thin tool of an add-on, 1 is a gap, and 1 is a loss the owner
  accepted (the trim of Claude's system prompt).
- 91 scenarios of the 9 bots: 41 Orca gives itself, 45 need an add-on (4 of
  them are the owner's one press of Create), 4 are gaps, and 1 is the accepted
  loss.
- Four gaps stay, each with a way around it:
  1. The Home Chat's effort, a change of agent in place, and a rename need a
     click in the app. Orca accepts these changes but has no public command for
     them. The Home Chat's model can perhaps come from the Claude settings in
     the bot's folder (not yet checked live).
  2. Whether a Codex bot reads rules of its own is not known. The kit saw
     Codex read a bot folder's `.codex/rules` (tech notes, section 3); a trial
     inside Orca saw only the global rules.
  3. A Codex or agy worker often cannot send its "done" report (the sandbox or
     an approval stops it). In a live trial one of two Codex workers and the one
     agy worker did not report. The new kit reads the worker's output in its
     place.
  4. Orca has no public command to pause a bot, and no card to delete one. A
     "soft" pause turns off a bot's jobs and patrol and marks it paused in its
     `SOUL.md`; a soft retire also exports the bot's folder to git. The bot
     still shows in the sidebar.
- Other limits seen in the study: Orca's default permission for a new chat is
  full access, and only the app can set it to "Approve for me". Pi and Auggie
  have no approval levels, so Orca runs them with full access always. A worker
  on another agent can get a level other than its starter's. Two runs of one
  scheduled job can overlap. Claude's Remote Control was not seen in a bot chat.
  Orca adds Claude Code's preset and about 30,000 characters of its own
  instructions to every Claude bot chat.

The study lists 28 live checks for the add-ons' parts (report 5, section 9),
and 8 for messaging (L1 to L8). Of the messaging checks, on 2026-12-07
(kit-dev/comms-live, Orca 1.4.295, obk 0.44.1):

- Seen: a raw `orca orchestration send --to bot:<name>` from an obk tab reaches
  a bot (L1, steps 1 and 2).
- Seen: the bot's first command stopped on an approval card, and Orca's
  automatic notice "ended its turn without answering" came back to the obk
  session's Run mailbox, where `obk message check` read it. The bot's own
  question and the obk session's reply (L1, steps 3 to 6) did not run. A
  reply from a bot to an obk session was seen earlier, in trial 3 (messaging
  study, section 3.5).
- Different from the study (L6): obk 0.44.1 carries no mail between two Claude
  sessions of one approval class through Orca, and names Claude Code's own
  messaging for them.
- Not yet run: the rest of L1, and L2 to L5, L7 and L8. The two test bots run in
  "Ask for approval", and each of their commands waits for the owner.

### The owner's words

- 2026-12-06: move the fleet to Orca's own bots with no loss of any obk feature
  or scenario: "loss的部分我们补上，当然我们可以换个方式" ("we fill in the parts
  that are lost; of course we can do it another way"). "我不会轻易试点，我想要的是完整的equivilant的addon都做好了，然后我搬迁过去"
  ("I will not readily do a pilot; I want the complete, equivalent add-on built
  first, and then I move over"; report 5, section 1). "press once is
  acceptable". "The kit trims Claude's system prompt - -that is ok".
- 2026-12-06, on repos: "仓库归我们的插件管 - 我们也不管" ("our add-on manages
  repos - no, we do not manage them either"); "你给每个启动的东西一个prompt，告诉他需要什么地方clone就好了"
  ("give each thing you start a prompt that tells it where to clone").
- 2026-12-07: "as you wish", to the architect's advice: native first; the
  kit's layer for temporary sessions comes back only for what live checks show
  that Orca cannot do.
- 2026-12-07, on the bound project: "new version see bound project, so I think
  oiur idea holds".
- 2026-12-07 evening, to correct a first draft of this record, which read the
  words of 2026-12-06 as one move of the whole fleet with no pilot:
  "你理解错了，理解的非常错误，没有说所有的fleet的东西都要全部都一次一次的搬过去。我的意思是说，你先把需要弥补的部分做好。我们整个kit就直接变成dependent on新的东西，你可以新建一个raple成总新重新整个来。如果你觉得更方便的话，然后测试通过了，没问题了，我们一个个搬。"
  ("You understood it wrong, very wrong. I did not say that everything in the
  fleet must all move over at once. I mean: first build the parts that must be
  filled in. The whole kit then depends directly on the new thing. You can make
  a new repo and do the whole thing again from the start, if you think that is
  easier. Then, when the tests pass and nothing is wrong, we move them one at a
  time.")
- 2026-12-07 evening: "我觉得还是考虑考虑是不是新建一个reportory，然后在那边把需要的部分给建好，你觉得呢？然后再一个个搬，然后再把旧的东西给下架。"
  ("I think we should consider making a new repository and building the needed
  parts there. What do you think? Then move them one at a time, and then take
  the old things down.") The architect answered yes to a new repo.
- 2026-12-07 evening: "我比较希望于把那个缺的部分做成像是一个pug in的东西。"
  ("I would rather make the missing parts into something like a plugin.") Then:
  "我的意思就是说，如果说有不同的部分需要做成多个，我们就做成多个。" ("What I
  mean is: if different parts need to be made into several, we make several.")

## Decision

### Where the kit goes

Orca stays the host. The owner's fleet moves from obk's bots to Orca's own
bots. The kit is built again for them first: a new kit that depends directly on
Orca's own bots and gives every obk feature and every fleet scenario that
Orca's bots lack, in the same way or in another way (the owner, 2026-12-06 and
2026-12-07, #900).

The new kit is built in a new repo, from the start. While the bots move one at
a time, the bots that moved and the bots that did not run side by side on one
machine, so the old kit and the new kit must both work at the same time (the
owner's suggestion, with the architect's yes, 2026-12-07).

The new kit should give the missing parts as plugin-like add-ons, and as
several add-ons where the parts differ. This is the owner's preference, not a
must (2026-12-07: "我比较希望于", "I would rather"). How the parts are cut,
what form an add-on takes (an Orca plugin or another form), the new repo's
name and the order in which the bots move are for the design in the new repo.

On Orca's own bots, a bot is an Orca bot, and its home is the folder that Orca
keeps for it. The kit makes no folder project for it. A bot's long-lived work
runs in its chats, its temporary work in Orca workers under it, and its
scheduled work in its Orca automations.

How the roles map to chats, bots and workers, where a worker runs, and how the
new kit guards a scheduled run are for the new kit's design, with the study's
live checks. That design, its parts and its requirements come in the new repo
after this record. The new kit covers each row of the study's feature map and
scenario map that Orca does not give itself, or names the loss the owner
accepted for it.

### The move

The new kit is built and tested first. When its tests pass and nothing is
wrong, the bots move to Orca's own bots one at a time (the owner, 2026-12-07:
"我们一个个搬", "we move them one at a time"). Each bot keeps running on obk as
it does now until it moves.

After the last bot moves, the old kit is taken down (the owner, 2026-12-07:
"把旧的东西给下架", "take the old things down"). The take-down cannot be
undone, so it gets the owner's yes at that time. Nothing in the bots repo is
deleted for a move without the owner's yes. The steps of each move are for the
design.

### Repos

Neither Orca nor the new kit manages the repos that the bots work on (the
owner, 2026-12-06). The start prompt of every bot chat, worker and scheduled
job names the folder where it clones and works, outside the fleet repo. The
rest is the bot's own work, as it is now. The kit does not use Orca's worktrees
or multi-repo projects for this, because they need Orca to know the repos.
Clones of online skill sources are part of the way of working, not such repos:
the new kit keeps them beside the fleet repo, at a pinned version, as obk does.
Whether and how a bot uses Orca's bound project is for the new kit's design;
the owner saw that it fits this decision (2026-12-07).

### The kit's layer for temporary sessions

The kit's layer for temporary sessions (`obk temp make` in a folder project)
is not carried into the new kit. It comes back there, for that part alone, only
where the live checks show that Orca's bots cannot do what a role needs (the
owner, 2026-12-07: "as you wish"). Until a bot moves, obk keeps the layer for
it as now.

### Costs the owner accepted

- Each new bot costs the owner one press of Create.
- The kit's trim of Claude's system prompt
  ([ADR 0055](0055-the-kit-trims-what-a-claude-code-session-is-sent.md)) is
  lost on Orca's bots. A Claude bot chat gets Claude Code's preset and Orca's
  own instructions, which costs tokens and no function.
- Orca's limits in the study stay until Orca changes: the clicks of gap 1,
  the soft pause and retire of gap 4, the Codex rules of gap 2 until a live
  check settles it, and the Codex and agy reports of gap 3, which the new kit
  reads around.

### What still holds of ADR 0057

Orca is the host. Naming, ordering, phone and remote access are Orca's, with
one exception: every Claude Code session that the kit starts has Claude Code's
own Remote Control on, unless the user set it off for that session, as
[ADR 0058](0058-remote-control-is-on-for-every-claude-code-session.md) records
(the owner, 2026-11-14, #755). A chat of Orca's own bots is reached from the
phone through Orca.

For each bot until it moves, obk works as before, with no change from this
record:

- A bot is an Orca project, backed by a plain folder. A session is a tab. The
  kit drives Orca through its CLI (proposed).
- To learn whether a harness runs in a tab, the kit reads the tab's
  foreground process group with `ps`, from the pane pid in `orca diagnostics
  memory`. It only reads, and it never kills. The kit types into a session's
  tab, a line or the interrupt's Escape, only when the process that leads that
  group is the harness that Orca names in `agentIdentity`, and Orca sees nothing
  on screen that waits for an answer. A process under another name counts as
  that harness when `ps` shows it with this tab's `ORCA_TAB_ID` and an
  `OBK_TAB_SHELL` equal to its own parent's pid, and only where Orca names an
  agent. A tab that Orca restored by itself carries no mark and keeps the name
  rule. Anything that cannot be read is "cannot tell", and the kit types
  nothing. (The architect, #232, PR #260 and #261; the owner may overrule.)
- A command made to answer one known question of a harness reads that screen
  with checks of its own: `obk temp trust-hooks` and `obk session trust-hooks`
  on Codex's hooks review, and `obk session clear` on Codex's "Where should the
  new conversation run?".
- Where `ps` cannot read the tab, as inside Codex's sandbox, the kit asks
  Orca's runtime `terminal.inspectProcess` through Orca's own client. Only the
  verdict `live` counts. A process named there is the program in front; no
  process named and no child in front is the shell; anything else is "cannot
  tell". The call has at most 3 seconds and is not tried again. Where `ps`
  reads the tab, the runtime is not asked. (The architect, #298; the owner may
  overrule.)
- The kit types no mail nudge. A send queues the letter, and Orca's own notice
  tells the receiver. Only a sender's `--interrupt` presses one Escape into a
  busy receiver's tab, through the rules above, as
  [ADR 0063](0063-messaging-transport.md) says. A Codex bot's
  `.codex/hooks.json` holds no nudge hook of the kit's, and `up` takes the old
  entry out. Where a send from inside Codex's sandbox cannot tell, it presses
  nothing, and the letter still goes.
- Before the kit types a line into a tab with a harness in it, it reads the
  tab's rendered screen with `terminal read --screen`. When the lowest row that
  starts with the harness's pointer is on a numbered choice, with another
  numbered choice lined up beside it, the kit types nothing and says the tab
  waits on a question. The kit keeps no list of screens. A screen that cannot
  be read is "cannot tell". `up` and `restart` report the same question on a
  tab that they have just started. (The architect, #329; the owner may
  overrule.)
- Where Orca's CLI has no call for what the kit needs, the kit calls Orca's
  runtime through Orca's own client, loaded from the installed app and run by
  Orca's own binary the way Orca's `bin/orca` runs its CLI. After a run makes a
  bot's project, or turns a registration into its folder project, the kit calls
  `project.update` with no changes on that project, once, in at most 3 seconds,
  and passes over any failure in silence. This is the owner's yes of
  2026-09-24: "can be as dirty as it is, try to be protective in case orca
  changes". Every Orca call lives in `src/orca.js`.
- After `retire` has removed a bot's project, and Orca's list no longer has it,
  the kit has macOS System Events click Orca's menu item Force Reload, only when
  Orca is the front app, and never brings Orca to the front. The item is the one
  named "Force Reload" or drawn with ⌘⇧R, in any of Orca's menus but the Apple
  menu, of the Orca that the kit talks to. It is tried once, in at most 5
  seconds, and any failure is passed over in silence. The kit makes no
  `project.update` call after a removal. The system tests do the same after they
  remove their projects. (The owner, 2026-09-26, #343; the architect for how the
  item is found; the owner may overrule.)
- After any run that made or renamed a project, the kit prints one line: "If
  Orca's sidebar does not show it, reload the window with Cmd+Shift+R." It
  stays until the owner has seen the window read again with no reload. After a
  removal it prints the same line only when the Force Reload was not done, and
  otherwise says that it reloaded Orca's window. (The architect, #224 and #343;
  the owner may overrule.)
- Scheduled work of obk's bots does not use an Orca automation, as PRD 6.8 says
  (the owner, #223).

## Alternatives considered

### For the move

- **Stay on obk's bots.** Not chosen. The faults of 2026-12-06 are in the part
  of obk that keeps long-lived sessions, and Orca now gives chats that keep
  their history, a bot's memory, workers and scheduled jobs itself. obk would
  go on carrying machinery that rests on what Orca does not publish (the
  runtime client, `inspectProcess`, the menu item), and Orca marked Codex's
  resume in a terminal as an old way and refused it (report 5, section 11).
- **Carry the kit's layer for temporary sessions into the new kit now.**
  Long-lived sessions would go to Orca's bots, and the new kit would still start
  temporary sessions in a work folder project, with its launch line, its
  approval levels, its cap on sessions and Codex's rules for each folder. Not
  chosen now: a bot chat cannot run `obk temp make`, which accepts only a
  caller in one of the fleet's tabs, so the kit would need a new entry for a
  native caller, a new command and a call for the owner. Mail between an obk
  session and a bot needs raw Orca commands and five small obk changes
  (messaging study, gaps G1 to G5). The temporary session still goes through
  the book and the same launch code. Inside Orca's own bots, mail already
  works. The layer comes back only for what the live checks show Orca cannot
  do, so no part of it is built for nothing. This was the architect's first
  advice, changed after the messaging study and its review.
- **Move all the bots at once**, when the new kit is complete. Not chosen: the
  owner did not ask for one move ("没有说所有的fleet的东西都要全部都一次一次的搬过去"),
  and wants the bots moved one at a time ("我们一个个搬"). A first draft of
  this record read "我不会轻易试点" ("I will not readily do a pilot") as one
  move. After the owner's correction, the architect reads it as no move on
  half-built add-ons: the add-ons are complete and tested before the first bot
  moves.
- **Move one bot first on a part of the add-ons, as a pilot.** Not chosen: the
  owner wants the complete add-ons built before any bot moves ("我不会轻易试点").
- **Build the add-ons in this repo, as a new major version of obk.** Not
  chosen: while the bots move one at a time, the bots that moved and the bots
  that did not run side by side on one machine, so they need two kits at the
  same time. (The architect, 2026-12-07.)
- **One add-on for all the missing parts.** Not chosen: the owner prefers
  several where the parts differ (2026-12-07).
- **Wait until Orca closes the gaps** (a public command to change a bot, to
  pause one, a Codex config for each bot). Not chosen: each gap has a way
  around it in the new kit or a press that the owner accepted, and the move
  would wait on another project's releases.
- **Orca's own way of working on repos**: a new worktree on a repo that Orca
  knows, under the bot, cleaned up when done, or Orca 1.4.292's multi-repo
  projects. Not chosen: the owner does not want Orca to manage repos (2026-12-06).
- **The new kit manages the repos** (clones them and cleans them up). Not
  chosen: the owner's words, "我们也不管" ("we do not manage them either").
- **The bot's rules in its `AGENTS.md` or `CLAUDE.md`.** Not possible: Orca
  writes those two files itself, and writes them again over a change.
- **A bot that creates bots with no press.** Not possible on Orca 1.4.291:
  every local `orca` call counts as an agent's, and a bot cannot create a bot.
  The owner accepted one press for each bot.

### Carried over from ADR 0057, for obk

- **Codex desktop projects**, the first version's host. Left for manual steps,
  approval prompts under a "Full Access" label, and projects that other
  devices could not see.
- **ChatGPT web Projects.** Ruled out, because the work runs on the user's own
  computer (#9). No other host was recorded as considered.
- **A bot folder registered as a git repo.** Not possible: Orca gives it no
  worktree and it cannot host tabs (#65).
- **Orca's `tui-idle` alone, or `agentIdentity` alone, to tell a harness from a
  shell.** Not chosen: a busy harness answers `tui-idle` like a shell, a shell
  that Codex left answers like an idle harness, and `agentIdentity` comes late
  and can name a harness that has quit (#232).
- **`terminal.inspectProcess` for every tab, in place of `ps`.** Not chosen:
  `ps` is what #232 measured, it rests on no unpublished method, and it needs no
  second process (#298).
- **Orca's `terminal.isRunningAgent` or `terminal.agentStatus`.** Not chosen:
  both guess from the title, the output, hooks and the process name, and
  `isRunningAgent` timed out on a `node` program in front (#298).
- **Opening Codex's sandbox further, or changing the user's Codex config.**
  Out: any further opening is the owner's call (#298).
- **A Codex sender's `PostToolUse` hook that decides a nudge.** Replaced: since
  #555 the kit types no nudge.
- **On `tty_boundary`, taking the tab as the harness's when Orca's hook status
  says one runs there**, or taking an `unverifiable` answer's
  `foregroundProcess` as the program in front. Not chosen: the first is a guess
  from hooks, and the second is the kernel's short name, which for a native
  Claude Code is its version file.
- **Orca's hook state from `orca worktree ps` or `terminal show`.** Not enough:
  a resumed Codex has no entry until its first prompt, and nothing in it covers
  Codex's update offer (#232, #329).
- **Any program in front with an identity counts as the harness**, or **a
  program with no identity counts as not up.** Not chosen: after Codex quit,
  `less` in front still carried the identity `codex`; and a program with no
  identity is as often a harness seconds into its launch (PR #260 review).
- **Orca's `blockedReason` alone to tell whether a question is up**, or **a
  list of the known screens.** Not chosen: Orca's text match missed Codex
  0.156.1's update offer and has nothing for Claude Code's menus, and a list
  that grows with every screen is what
  [ADR 0016](0016-no-kit-owned-expert-systems.md) rules out (#329).
- **Any choice list, numbered or not.** Not chosen: Codex's idle input line has
  a status row lined up under it, which reads as the same shape (#329).
- **Waiting for Orca to match the new footer.** Outside the repo, and the next
  footer would open the same gap (#329).
- **The launch mark alone, without its parent; the mark where Orca names no
  agent; or the name rule loosened with no mark.** Not chosen: a program that
  the harness starts inherits the mark; a harness that Orca has not named may
  not be ready for a line; and `less` after the harness quit would be typed
  into (#261).
- **An Orca CLI command that sends `repos:changed`.** None does (#224).
- **Only the reload line, with no call.** Not chosen: every user would reload
  by hand after every new bot.
- **Reloading the window by keystroke, or through Orca's computer-use helper.**
  Not chosen: it types into the user's window and takes their screen (#224).
- **Force Reload after a make or a rename too**, or **the `project.update` call
  after a removal as well.** Not chosen: the call is enough after a make, as
  far as the owner has seen, and after a removal it leaves a row that reads
  "Unknown" (#343).
- **Bringing Orca to the front for the click.** Not chosen for now: it takes
  the user's screen, and what they type then lands in Orca's focused tab (#343).
- **The menu item by its English name alone, or by its place.** Not chosen:
  Orca localizes it, and a menu that Orca reorders would get the wrong item
  clicked (#343).
- **Speaking Orca's runtime protocol from the kit's own code.** Not chosen: the
  transport and its authentication would be the kit's to keep up with.
- **Waiting for Orca to send the event from `setup-update` and
  `setup-delete`.** The real fix, and outside the repo; the kit carries the
  call until then.

## Consequences

- Good: the owner talks to Bot Father, and Bot Father does the rest through the
  new kit, with one press for each new bot. The faults of 2026-12-06 in obk's
  long-lived sessions leave the fleet's daily path, because Orca keeps the
  chats.
- Good: one rules file, one set of skills and one way of working stay in git,
  and the new kit writes them into each bot. A template is a folder in git.
- Good: repos stay out of Orca and out of the new kit. A bot or worker knows
  from its start prompt where to clone.
- Good: the bots move one at a time, so a fault that a move shows touches one
  bot, and the bots that did not move keep working on obk.
- Bad: the fleet depends on Orca's bots, a new and fast-moving part of Orca.
  Orca can change a bot's files, its chats or its rules for workers in any
  release. The new kit's design has to find such drift after each Orca update.
- Bad: the owner presses Create for each bot as it moves, about 12 times in
  all, and once for each new bot after that. Gap 1's changes need a click
  each time.
- Bad: the trim of Claude's system prompt is lost on Orca's bots, so each Claude
  bot chat costs more tokens.
- Bad: until the live checks settle them, four things stay open: whether a
  Codex bot follows rules of its own (gap 2), whether a worker in the bot's
  workspace follows the bot folder's settings, whether a side chat finds its
  role by its title, and whether chats resume after an Orca restart. Each has a
  fallback in report 5, section 9; some fallbacks cost a press or a separate
  bot.
- Bad: a soft pause is not Orca's pause. Mail still comes in, and Orca does not
  show the bot as paused. A soft retire leaves the bot in the sidebar until the
  owner removes it.
- Bad: for the time of the move there are two kits on one machine, in two
  repos. obk keeps its tab machinery, its runtime client, its Force Reload and
  its tests until the last bot moves. Then it is taken down, with the owner's
  yes. What ADR 0057 said of them holds until then:
  - obk depends on Orca's CLI, which changes often, and keeps its Orca calls in
    one small module.
  - obk reads the operating system's process table as well as Orca, and
    `diagnostics memory` may change. A harness under another name in a tab that
    Orca restored, or for a sender inside a sandbox, is "cannot tell".
  - From inside a sandbox, the reading rests on `terminal.inspectProcess`,
    which Orca does not publish. A Claude receiver that runs a command is
    "cannot tell" there, so a Codex sender's `--interrupt` presses nothing, and
    the letter waits for Orca's notice (#350, #555).
  - The window call and the Force Reload rest on what Orca does not publish
    (the client file, `project.update`, the menu item and its shortcut). When
    they fail, the user reloads by hand. Each `retire` redraws Orca's window,
    and a removal made while another app is in front leaves its row.
  - One more Orca call comes before every typed line. A numbered list that the
    user typed under the harness's pointer is taken for a question. A harness
    that draws a question another way is not caught by the kit's reading.
    Claude Code's unnumbered trust list is kept from a typed line only because
    Orca names no agent in that tab.
- Bad: a native bot and an obk session talk only through raw Orca commands
  (messaging study, gaps G1 to G4), so while the bots move one at a time, a
  pair of a moved bot and a bot on obk needs care.
- Revisit if: a live check shows that Orca's bots cannot do what a role needs
  (then the kit's layer for temporary sessions comes back for that part); the
  new kit cannot close a row of the feature or scenario maps; Orca adds public
  commands to change, pause or delete a bot, or a Codex config for each bot (then
  the new kit's workaround goes); Orca removes or changes its bots in a way that
  breaks the new kit; or the kit has to run where Orca does not. For obk until
  the last bot moves: Orca offers a supported way to tell whether a harness runs in
  a tab; its `setup-update` and `setup-delete` send the event themselves; its
  window drops a removed project's row on a re-read (stablyai/orca#20102,
  stablyai/orca#23224); or a harness draws its questions another way.
  Confidence: high that Orca's bots can carry the fleet, from the study's source
  reading and the live trials of report 4; low on the four open points above
  until their live checks run. For obk: high for Orca as the host and for the
  process-group reading; low for the window call until the window has been seen
  to read again.
- Checked by: for the move, the live checks of report 5, section 9, and L1 to
  L8, run before the first bot moves; the new kit's own tests and drift check,
  in the new repo. For obk: `test/harness-in-tab.test.js`,
  `test/node-harness-interrupt.test.js`, `test/front-without-ps.test.js`,
  `test/gate-bounded.test.js`, `test/question-on-screen.test.js`,
  `test/orca-window.test.js`, and the system tests that drive the real Orca,
  `test/system/harness-question.test.js` and
  `test/system/mail-interrupt.test.js` among them.

## History

- 2026-09-19, [ADR 0001](0001-orca-is-the-host.md): decided by the owner in his
  design session: Orca is the host, a bot is a project and a session is a tab,
  with the plain folder and driving Orca through its CLI both marked proposed.
- 2026-09-20: the plain folder was proven on Orca and decided (#65, #66).
  ADR 0001 kept its mark.
- 2026-09-24, [ADR 0001](0001-orca-is-the-host.md): a section added after
  acceptance recorded reading the tab's foreground process group (#232, PR
  #260).
- 2026-09-24: the owner decided that scheduled work does not use an Orca
  automation (#223, PRD 6.8).
- 2026-09-24, [ADR 0011](0011-orca-is-the-host.md): nothing decided changed. It
  stated the #232 rule as it was merged and replaced ADR 0001 (#262).
- 2026-09-24, [ADR 0021](0021-orca-is-the-host.md): the kit calls Orca's
  runtime through Orca's own client where the CLI has no call, and prints a
  reload line after a change to a project (#224). It replaced ADR 0011.
- 2026-09-26, [ADR 0023](0023-orca-is-the-host.md): the kit reads the tab's
  rendered screen before it types (#329). It replaced ADR 0021.
- 2026-09-26, [ADR 0024](0024-orca-is-the-host.md): where `ps` cannot read a
  tab, the kit asks Orca's runtime `terminal.inspectProcess` (#298). It
  replaced ADR 0023.
- 2026-09-26, [ADR 0025](0025-orca-is-the-host.md): after a removal, Orca's
  window force-reloads itself through its menu when Orca is in front (#343). It
  replaced ADR 0024.
- 2026-09-28, [ADR 0031](0031-orca-is-the-host.md): a harness under another
  name is recognised by the kit's launch mark (#261). It replaced ADR 0025.
- 2026-10-03, [ADR 0034](0034-orca-is-the-host.md): a nudge that a Codex sender
  cannot decide inside its sandbox is left for its own `PostToolUse` hook
  (#350). It replaced ADR 0031.
- 2026-10-11: the kit's mail nudge and the Codex nudge hook went, the owner's
  decision for #555, recorded in [ADR 0042](0042-messaging-transport.md).
  ADR 0034 was not changed.
- 2026-10-16, [ADR 0046](0046-orca-is-the-host.md): nothing decided changed;
  the nudge and the hook were taken out of the record (#575). It replaced
  ADR 0034.
- 2026-11-14, [ADR 0057](0057-orca-is-the-host.md): every Claude Code session
  that the kit starts has Claude Code's own Remote Control on unless the user
  set it off, the owner's decision for #755. It replaced ADR 0046.
- 2026-12-07, this record: the kit is built again first, in a new repo, for
  Orca's own bots, with plugin-like add-ons as the form the owner prefers, and
  the bots then move to them one at a time; after the last move the old kit is taken down, with the owner's yes
  at that time. One press for each new bot, the trim of Claude's system prompt
  given up, repos that neither Orca nor the new kit manages, and no layer of
  the kit's for temporary sessions in the new kit for now (#900). What ADR 0057
  decided holds for obk until the last bot moves. The record replaces ADR
  0057.
