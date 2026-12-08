Status: accepted

<!-- ADR-63 choice supersedes:ADR-62 decides:KIT-36,KIT-56,native-road-only-when-listed/R1,mail-no-open-tab/R1,notice-idle-or-working/R1 source:https://github.com/guwenqing/orca-bot-kit/pull/51,https://github.com/guwenqing/orca-bot-kit/issues/394,https://github.com/guwenqing/orca-bot-kit/issues/555,https://github.com/guwenqing/orca-bot-kit/issues/700,https://github.com/guwenqing/orca-bot-kit/issues/820,https://github.com/guwenqing/orca-bot-kit/issues/841,https://github.com/guwenqing/orca-bot-kit/issues/859,https://github.com/guwenqing/orca-bot-kit/issues/864 -->

# ADR 0063: Native messaging Claude to Claude; the Orca mailbox for everything else

Date: 2026-12-03.
Status: accepted.
Decided by: the owner, in his design session of 2026-09-19 and on 2026-09-19 in #51; the coordinator, for the sentences marked as the coordinator's, where the owner was told and may overrule; the architect, for #394, for the sentences marked so, where the owner may overrule; the owner on 2026-10-11 for one road and one signal for each fleet mail, Orca's own notice, and an interrupt for urgent mail (#555); the owner on 2026-10-25 for the native road only to a session the sender's own Claude Code lists (#700), in sign-off S1 of `requests/archive/native-road-only-when-listed/` ("I am good for the requirement"); the owner on 2026-11-19 for what the kit says, and does not do, for a letter to a session with no open tab (#841), in sign-off S1 of `requests/archive/mail-no-open-tab/`, after the study of #820; the owner on 2026-12-03 for what the kit says of Orca's notice since Orca 1.4.246 and of its known limits (#859, #864), in sign-off S1 of `requests/archive/notice-idle-or-working/` ("第二个问题选1", "for the second question, option 1"). Consulted: the slice 08 developer and reviewer, whose runs the Orca road rests on. A sentence marked (proposed) is not decided yet.
Supersedes: [ADR 0062](0062-messaging-transport.md).

## Context

Sessions and bots must talk, by default in a "good enough" way that does not
disturb normal work. The owner asked for native messaging within one harness
when it is supported and Orca across harnesses, for interrupts to be "used in
caution", and for no over-broadcasting (the owner's design session,
2026-09-19, not in the repo).

Claude Code has documented cross-session messaging addressed by session name;
a busy receiver reads between tool calls and an idle one wakes. It has two
classes, bypassing and prompting; within a class it delivers without asking,
and from a bypassing sender to a prompting receiver it holds the message for
approval (from its documentation, Claude Code 2.1.224 on). A name given at
launch survives a closed tab and a resume (Claude Code 2.1.278, 2026-09-21).
Its messaging reaches only the sessions in the sender's own registry of live
sessions, `sessions/` under its config folder (`CLAUDE_CONFIG_DIR`, or
`~/.claude`). After a Claude account switch on 2026-10-25, Orca started each
new Claude tab under a config folder of its own, so the sessions started before
the switch and those started after it could not list or reach each other: a
send answered "No agent named '<address>' is reachable", and `obk message send`
refused the mailbox for the pair, so the sender had no road at all (live,
Claude Code 2.1.310, Orca 1.4.238, #700; tech notes).
Codex's `codex queue` has no official docs, seems to need a shared daemon, has
no delivery receipt or sender identity, and left a message undelivered for a
week on this machine (2026-09-19).

The Orca mailbox is pull-only: a message addressed to a session never reaches
the harness in its tab. Orca types a notice line of its own, "You have N
orchestration message(s). Run `orca orchestration check --run <run>`", into
the tab of the Run's coordinator. On Orca 1.4.223 it does so only once that tab
reads idle and settled, never while an earlier delivery to that mailbox is
still open, and tries again when the tab's title turns idle and on a timer of
about 3 s. Each message gets one notice, and Orca marks it delivered then.
Nothing turns the notice off. Orca does not check that its notice started a
turn, and it presses Enter on a tab that reads working too. A Codex tab reads
idle only through the `Codex ready` title Orca's own Codex hook writes, and
with that hook in place Orca's notice did reach an idle kit-made Codex tab, at
once after the send (live, 2026-10-09, #509). A tab
may not read another tab's mailbox, so a sender cannot see whether the notice
went (read in the 1.4.223 bundle, 2026-10-09, #509; tech notes). Orca's
`check` shows the subject and not the body, and leaves the delivery open,
which holds back the next notice (1.4.214, #402). A terminal handle is not durable: Orca warns that
delivery does not outlive the tab, and refuses a send once the pane is gone. A
Run outlives its tab, and the kit cannot delete one. Up to Orca 1.4.261 nothing
deletes a Run. From Orca 1.4.262 Orca deletes a settled Run, with every letter
in it, once none of its parties is live and nothing has written to it for 24
hours: a letter to it, a read of it, or a new binding. A kit session whose tab
is closed (paused, or closed in a crash) has no live party, so its Run goes a
day after the last write, unless the session starts first. Orca then refuses
the id `run_not_found`, as for a Run it never had (read in Orca's source at tag
v1.4.263, not run, #820; tech notes). Orca's own `reply` files the reply under the
replier's Run (Orca 1.4.205 to 1.4.209, 2026-09-21 to 2026-09-24; tech notes).
Both harnesses take a line typed while they are busy, and Orca's
receipt for it shows no turn start, the same as for a line that was lost
(#394). Claude Code holds such a line in its input box and sends it when the
turn ends, which can be after the mail it announces was read, or never, when
the tab is closed first. Codex takes it into the running turn at once as a
steer, which also ends its sleep tool (#432). A line typed into a busy Claude
tab therefore outlived its mail, and the owner asked for one signal for each
mail, with the second "only when the first way is not received" (#509).
Both harnesses run a `Stop` hook at a turn end that can answer with a reason
the session then goes on with, typing nothing into the tab; Codex drops that
answer from an `async` hook, and a new or changed Codex hook entry puts every
Codex session on its "Hooks need review" screen (read in the Codex 0.162.0
source, #509). Whether a tab
holds a harness at all is read from its foreground process
([ADR 0034](0034-orca-is-the-host.md) (superseded, now [ADR 0065](0065-the-fleet-moves-to-orcas-own-bots.md))).

A probe on Orca 1.4.224 (2026-10-11, #555), with the raw `orca orchestration
send` and no line of the kit's, showed that Orca parks its notice for a busy
receiver and offers it again once the receiver is idle. A busy Codex got it
about 75 s after its turn ended, an idle one at once, and a Claude Code
session about 3.5 min after its turn ended. After one Escape into a busy tab,
the notice came about 1 s (Claude Code) or 2 s (Codex) later. A live run
for #555 saw the same for a Claude Code session in a tool call: the notice
came 3 s after the send with `--interrupt` (tech notes). Orca rings no
more for a mailbox while a delivery is open: its notice text names `orca
orchestration check`, which does not acknowledge, and `obk message check`
does. The owner judged the kit's line, its watch and its hook too much for a
simple thing, and asked to rely on Orca's own notice, with one interrupt for
urgent mail (#555).

From Orca 1.4.246 (stablyai/orca#36137, tag of 2026-11-02), Orca types its
notice into a tab whose agent it has seen live as idle or as working: "Agents
queue or steer text typed mid-turn". Its holds are Claude Code's own dialogs,
permission prompts, an exited agent and a pane that has not settled. No hold
covers a Codex menu or question. The notice starts with a newline, and Orca
presses Enter 500 ms after it (read in Orca's source at v1.4.272, not run,
#859). On Orca 1.4.272 (live, 2026-11-24, #855) a busy Codex took the notice
into its running turn, about at once after the letter. A busy Claude Code
queued it, and wrote it as a user turn at the Escape of `--interrupt`. With
Codex's `/new` menu on its screen, the notice went into the tab, and the menu
was gone 5 s later; the kit typed nothing. "Seen live" comes from a new title
of the agent, or from Orca's restore after a reattach. After Orca restarted on
1.4.272, an idle Codex in a tab of an older Orca terminal host (1.4.255)
got no notice for 25 minutes. Orca can ask a program to repaint only on a
newer host, and Codex at rest does not repaint by itself. A second send, with
`--interrupt`, took the receiver as busy and pressed Escape; the first mail was
delivered at the time of that send, and Codex started a turn a second later.
That the kit's own idle look, `tui-idle`, timed out for the same reason, and
that the Escape made Codex write to its screen, is worked out, not seen
(records and Orca's source, 2026-11-25, #864). The owner chose to change the kit's words to what
Orca does, with the Codex menu and the restart as known limits, and not to
hold letters in the kit or to report it to Orca (2026-12-03, #859).

## Decision

Claude to Claude in the same approval class uses native messaging; sessions
are launched with a stable name that is also their address (proposed;
confirmed for slice 08 by the coordinator, 2026-09-21). The native road is
named only where the sender's own registry lists the receiver's address with a
process that runs; otherwise that pair takes the Orca mailbox, which `obk
message to` names and `obk message send` carries, and the answer says why
(the owner, 2026-10-25, #700). The kit reads the registry from the sender's own
environment, as Claude Code does, and anything it cannot read lists nobody. Codex to Codex,
cross-harness and mixed-approval pairs use the Orca orchestration mailbox. The
bot never picks the transport: it looks the target up and the skill tells it
which to use (proposed; confirmed for slice 08 by the coordinator,
2026-09-21). Messages are queued and non-interrupting by default, avoid
over-broadcasting, expect a reply only when asked, and interrupt only with
caution.

The kit sets no message-acceptance override. Two `auto` sessions are in the
same class, so Claude Code delivers between them without asking. Mixed pairs
use the Orca mailbox, chosen in advance. A message the receiver's approval
rule has held or refused is not re-sent by another route. ("Chosen in
advance" and the last sentence are the coordinator's, after a peer audit,
#109.)

On the Orca road a send is the message queued in the receiver's mailbox, and
nothing else: the letter goes into the receiver's Orca mailbox, and Orca's own
notice tells the receiver that mail waits. Since Orca 1.4.246, Orca types that
notice into the receiver's tab when it has seen the receiver idle or working
since Orca last started. A working Claude Code session takes it at its next
step, and a working Codex session takes it into its running turn. The kit
types nothing else into the receiver's tab, and the send says which road it
took (the owner, #555 and #859).

For urgent mail the sender asks for an interrupt: `obk message send
--interrupt`. Where the receiver's harness is in its tab and working, the kit
presses Escape once there, to end its turn, and then queues the letter. Never
by default. The Escape goes through the gate
every key the kit types goes through: a tab with something on screen waiting
to be answered, a tab with its shell in front, or one the kit cannot tell
about gets no Escape, and the letter still goes, with the send saying why
(the owner, #555; the gate as [ADR 0034](0034-orca-is-the-host.md) (superseded, now [ADR 0065](0065-the-fleet-moves-to-orcas-own-bots.md)) reads a
tab). After an Escape, Codex keeps a command it was running as a background
terminal, and the send says so for a Codex receiver.

The kit states two known limits, and does nothing more about them (the owner,
2026-12-03, #859, #864). Orca does not hold its notice while a Codex menu or
question is on the screen, so the notice can answer it. After Orca restarts,
it may not see a quiet receiver in a tab an older Orca opened until that
receiver writes to its screen again. Until then the notice waits, and
`--interrupt` takes the receiver as working and presses Escape.

A receiver answers Orca's notice with `obk message check`, which
acknowledges, and never with a bare `orca orchestration check`, which leaves
the delivery open, so Orca rings no more. The kit's rules say so to every bot
(#555).

A session's address on the Orca road is a Run (`run:<id>`), made once when the
session is first brought up and kept in the book. A terminal handle is not an
address. A reply is an ordinary send back to the sender's `run:<id>` with a
thread id; the kit does not use Orca's own `reply`. Codex bots reach the
mailbox only with the sandbox switch in
[ADR 0015](0015-three-approval-levels-auto-by-default.md). (The coordinator,
for slice 08, 2026-09-21; the owner was told and may overrule.)

A letter to a session with no open tab (it is paused, or its tab is gone)
waits in its mailbox for at least 24 hours after the last letter, on Orca
1.4.262 and later. The kit does not promise that it waits until the session
starts. When the receiver of `obk message to` or `obk message send` has no open
tab, the answer says that Orca can delete its mailbox, with the letters in it,
24 hours after the last letter or read, unless the session starts first, and
names the command that starts it. The letter still goes, by the same road as
before. `obk health` names each session with no open tab whose mailbox holds
unread letters, with how many wait (at least that many) and the earliest time
Orca may delete them: 24 hours after the newest letter. Orca's inbox answer
carries each letter whole, since the call has no way to leave the text out.
Health uses only each letter's read flag and its times, and it keeps, shows and
logs no subject and no body. "No open tab" is read
from Orca's listing of the bot's tabs: the book names a tab for the session,
and Orca does not list it. The kit gives these words on every Orca version, and
names Orca 1.4.262 in them, so it does not read the version of Orca. The kit
keeps no copy of a letter, does not write to a mailbox to keep it alive, and
does not open a tab to keep it alive (the owner, 2026-11-19, #841).

## Alternatives considered

- **`codex queue` for Codex to Codex.** Not trusted: no docs, a daemon, no
  receipt, no sender, a week undelivered. Deferred rather than rejected: it is
  to be retested during the build, and the kit switches if it proves reliable.
  The retest has not been done.
- **Native messaging for every pair.** Not possible: no native road crosses
  harnesses, and Claude Code holds a message between a bypassing and a
  prompting session.
- **The Orca mailbox as the record of every message, with a native nudge.**
  The coordinator's first pick in the design session, replaced after its own
  research by the table of transports above.
- **A message-acceptance override**, so unattended bots accept incoming native
  messages without a prompt. Proposed as security-relevant and awaiting the
  owner. The owner: two `auto` sessions deliver to each other without a
  prompt, so the kit sets nothing (#51).
- **Re-sending a held or refused message by the Orca road.** Not chosen: the
  receiver's approval rule said no, and another route would go around it
  (#109).
- **`obk message send` carrying a Claude pair whenever the sender says its
  native send was not reachable** (#700). Not chosen: the kit cannot tell
  "not reachable" from a refusal, so only the rule text would then stop a
  second road after a refusal. Reading the registry keeps the kit's own refusal
  for every receiver the sender's messaging can reach.
- **Keeping every kit session in one config folder**, by a launch line that
  sets or clears `CLAUDE_CONFIG_DIR`. Not chosen: the config folder carries the
  user's Claude account and login, which are not the kit's to change.
- **Terminal handles as addresses.** Not chosen: they do not outlive the tab.
  The cost of a Run was that a retired session left an inert one behind. From
  Orca 1.4.262 Orca deletes it, a day after its last write.
- **A store of the kit's own for a letter to a session with no open tab**,
  posted into its mailbox when the session starts (#820, candidate B). Not
  chosen by the owner (#841): it reverses one road for each letter and no
  record of unread mail in the kit (#555), it keeps letter text in the bots
  folder, and the letters already in the mailbox when the tab closed are still
  at risk.
- **A write that keeps a mailbox alive**, for example a letter of the kit's
  once a day (#820, candidate C). Not chosen by the owner (#841): it rests on
  Orca's internals, which Orca does not promise, it needs something that runs
  every day while sessions are down, and it fills every mailbox with letters a
  bare `orca orchestration check` shows.
- **A tab that keeps a mailbox alive**, a plain shell tab for each paused
  session (#820, candidate D). Not chosen by the owner (#841): a paused session
  then keeps a tab, which is what a pause removes.
- **A request to Orca for a Run that is kept** (#820, candidate E). Not made,
  by the owner's decision (#841).
- **Orca's own `reply`.** Not used: the recipient's check does not look under
  the replier's Run, where Orca files it.
- **Relying on Orca to deliver into the tab.** Not possible: the mailbox is
  pull-only. Orca's notice is the signal.
- **The kit's line on every receiver beside Orca's notice** (#402).
  Replaced: a Claude receiver got two signals for one message, and a line
  typed into a busy Claude tab waited in its input box (#509).
- **The kit's line as a fallback after an 8 s watch, a Claude turn-end hook
  for mail still unread, and a hint of unread mail in the temp folder**
  ([ADR 0035](0035-messaging-transport.md), #509). Replaced: too much for a
  simple thing, the owner said; Orca's notice reaches a busy receiver once it
  is idle by itself, as the probe showed (#555).
- **An Escape on every send to a busy receiver.** Not chosen: mail is queued
  and not an interruption by default (PRD 6.9).
- **The kit holds a letter until the receiver is idle**, and only then puts it
  in the mailbox, so that Orca's notice cannot come in a turn or over a
  question (#859, option 3). Not chosen by the owner (2026-12-03): it brings
  back a watch of the kit's and a store of unread letters, which #555 took
  out, and the kit's idle look fails in the same restart case as Orca's.
- **A report to Orca**, to ask for a hold on a Codex question or on a working
  receiver (#859, option 2). Not made, by the owner's decision (2026-12-03).
- **Broadcast groups.** Not used, to avoid over-broadcasting.
- One transport for every pair, Orca's mailbox included: not recorded as
  considered.

## Consequences

- Bad: two transports to keep working. Retest `codex queue` during the build
  and switch if it proves reliable.
- Grooming reads both the Orca mailbox and the Claude transcripts to see
  traffic.
- Up to Orca 1.4.261 the kit cannot delete a Run, so a retired session leaves
  an inert Run behind, which is the price of an address that survives a closed
  tab. Good: from Orca 1.4.262, Orca deletes it a day after its last write.
- Bad: on Orca 1.4.262 and later, the letters to a session with no open tab are
  lost when the session does not start within 24 hours of the last letter or
  read. The kit says so at the send and in `obk health`, so the loss is not
  silent. The sender still holds what it sent, so it can start the receiver or
  send again later.
- Bad: a letter that was sent while the receiver's tab was open, and is still
  unread when the tab closes, gets no word at the send. Only `obk health` shows
  it (the owner knows this gap, #841).
- Bad: the kit gives the words on every Orca version, so on Orca 1.4.261 and
  earlier they warn of a deletion that does not come.
- Bad: no run on this machine (Orca 1.4.255) shows the deletion. The fake Orca
  of the tests deletes a Run since #826, and a live check waits until a fleet
  runs Orca 1.4.262 or later.
- Good: one signal for each message, Orca's own, and nothing the kit types
  into a tab unless the sender asks for an interrupt.
- Good: on Orca 1.4.246 and later, a busy receiver learns of its mail in its
  turn: a Codex session at once, a Claude Code session at its next step.
- Bad: the notice reaches a working receiver in its turn, so a busy session is
  told of mail it may not want yet. Its turn does not end.
- Bad: Orca's notice can answer a Codex menu or question on the screen, as a
  line typed over Codex's update offer once updated the machine (#329). The
  kit's Escape gate does not cover Orca's typing, and the kit has no way to
  hold Orca's notice.
- Bad: after Orca restarts, a quiet receiver in a tab an older Orca opened can
  wait for its notice until it writes to its screen again, and `--interrupt`
  then presses Escape into a receiver that is idle (#864).
- Bad: a receiver that reads its mail with a bare `orca orchestration check`
  gets no further notice for that mailbox until the mail is read with `obk
  message check`.
- Bad: an Escape can meet a turn that ends between the kit's look and the key;
  it then falls on an idle harness.
- Bad: `obk up` takes the kit's old Codex nudge entry out of a bot's
  `.codex/hooks.json`. A hook of the user's after it in the same event then
  moves to another place, and Codex asks once to review it again. A bot with
  only the kit's hooks keeps its trust.
- Bad: a system test cannot see Orca's notice reach a Claude Code tab in a
  throwaway project that Orca's window has not loaded: the tab is orphaned,
  and Orca delivers it no notice at all (tech notes). So
  `test/system/mail-interrupt.test.js` checks the Claude interrupt there, and
  not the notice that follows it. The notice was seen live on a tab the
  window had loaded (2026-10-11).
- Good: nobody's approval rule is widened or gone around to deliver a message.
- Good: a sender whose Claude Code cannot list the receiver still has a road,
  the mailbox, and a receiver it can list still gets no second road (#700).
- Bad: the road rests on Claude Code's registry, which its documentation names
  but does not describe field by field. A send can still fail to a session the
  registry lists, for a reason the registry does not show; the kit then still
  refuses the mailbox for that pair.
- Revisit if: `codex queue` proves reliable, Orca delivers into a harness by
  itself, Orca's notice stops reaching an idle or working receiver, Orca holds
  its notice for a Codex question or again for a working receiver, Orca
  keeps a Run whose tab is closed or says which Runs it deleted, or Claude
  Code's classes change. Confidence: high for the Orca road,
  proven live; low for `codex queue`, which is untested since 2026-09-19.
  (Proposed in #262; not recorded when it was decided.)
- Checked by: `test/message-road-listed.test.js`, `test/message-send.test.js`, `test/harness-in-tab.test.js`,
  `test/message-to.test.js`, and the tests #555 adds for the interrupt and
  what it removes, `test/message-no-open-tab.test.js` and
  `test/health-mail-no-open-tab.test.js` for a session with no open tab
  (#841), with `test/system/messaging.test.js`,
  `test/system/mail-interrupt.test.js` and
  `test/system/harness-question.test.js` live.

## History

- 2026-09-19, [ADR 0008](0008-messaging-transport.md): decided by the owner in
  his design session, with the stable launch name and the kit choosing the
  transport marked proposed, and a consequence that an acceptance setting for
  incoming native messages awaited the owner.
- 2026-09-19, [ADR 0008](0008-messaging-transport.md): the owner dropped the
  acceptance setting; the kit sets no override and mixed pairs use the Orca
  mailbox (#51).
- 2026-09-20, [ADR 0008](0008-messaging-transport.md): mixed pairs "chosen in
  advance", and a held or refused message not re-sent by another route, by the
  coordinator after a peer audit (#109).
- 2026-09-21, [ADR 0008](0008-messaging-transport.md): a section added after
  acceptance set out how the Orca road works (the nudge, Runs as addresses,
  replies by send) and confirmed the two proposed sentences for slice 08, the
  coordinator's decision on the slice 08 runs (#132, #133).
- 2026-09-24: the nudge was changed to read the tab's foreground process, the
  architect's decision for #232, recorded in ADR 0001 (PR #260); ADR 0008 was
  not changed.
- 2026-09-24, [ADR 0018](0018-messaging-transport.md): nothing decided
  changes. The later sections move into the Decision with their attribution,
  "not up" and "cannot tell" are said as #232 left them, and the record
  replaces ADR 0008 (#262).
- 2026-09-27: the send says a tab was told to look only when Orca saw the line
  start a turn, the architect's decision for #394 (PR #403); ADR 0018 was not
  changed.
- 2026-09-27, [ADR 0030](0030-messaging-transport.md): the kit's line stays
  on both harnesses beside Orca's own notice, the architect's decision for
  #402 on its finding, and #394's rule is recorded; the record replaces ADR
  0018.
- 2026-10-09, [ADR 0035](0035-messaging-transport.md): one signal for each fleet mail, Orca's notice
  first and the kit's line a fallback, the owner's decision for #509, with the
  architect's rulings on the watch, the Claude hook, Codex and the retire;
  [ADR 0035](0035-messaging-transport.md) replaces ADR 0030.
- 2026-10-11, [ADR 0042](0042-messaging-transport.md): one road and one signal, Orca's own notice, and an
  interrupt for urgent mail, the owner's decision for #555; the kit's line,
  its watch, the Claude hook and the hint of unread mail are gone; [ADR 0042](0042-messaging-transport.md)
  replaces ADR 0035.
- 2026-10-25, [ADR 0053](0053-messaging-transport.md): the native road only to
  a session the sender's own Claude Code lists live, and the mailbox otherwise,
  the owner's decision for #700 after an account switch split the registry;
  [ADR 0053](0053-messaging-transport.md) replaces ADR 0042.
- 2026-11-19, [ADR 0062](0062-messaging-transport.md): a Run is no longer a
  mailbox that lasts, since Orca 1.4.262 deletes the Run of a session with no
  open tab a day after its last write (#820). The kit says so at the send and
  in `obk health`, and keeps no copy of a letter, the owner's decision for
  #841; [ADR 0062](0062-messaging-transport.md) replaces ADR 0053.
- 2026-12-03, this record: since Orca 1.4.246, Orca types its notice when it
  has seen the receiver idle or working, not once it is idle. The kit's words
  say so, with a Codex question on the screen and an Orca restart as known
  limits, the owner's decision for #859 and #864; the record replaces ADR
  0062.
