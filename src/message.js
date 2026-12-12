// `obk message`: one session writing to another (PRD 6.9, ADR 0063).
//
// Two roads, and the bot never picks. Claude to Claude in the same approval
// class is the harness's own messaging, which no command line can send for it —
// so the kit answers with the address and says to use it. Everything else goes
// through the Orca mailbox, which the kit does carry.
//
// What the mailbox is, and why it is not the tab: Orca calls a terminal a live
// terminal-only mailbox, warns that delivery does not outlive the tab, and
// refuses a send once the pane is gone. A Run survives the tab, the relaunch
// and the restart, so a session's address is its Run (tech notes, section 1).
//
// One road and one signal (#555, ADR 0063): the letter goes into the
// receiver's mailbox, and Orca's own notice tells the receiver that mail waits.
// Since Orca 1.4.246 Orca types it once it has seen the receiver idle or
// working, so a working receiver can get it in its turn (#859). The kit types nothing into the receiver's tab, except the one
// Escape a sender asks for with --interrupt. Orca gives no notice to a tab its
// window has not loaded, so the send says when the receiver's is one (#579).

import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

import { writeKitFile } from './kit-files.js';
import { MAILBOX_WAIT_MS, readBook, takeLineTurn, takeMailboxTurn, TYPING_HELD, TYPING_WAIT_MS } from './book.js';
import { botDir, botNames, movedOf, readBot } from './bot.js';
import { harnessOf, isAddressOf, kitFolders, ownCli, reachesMail, SHELL_ENV, shellWord } from './launch.js';
import { ackMailbox, botChats, coordinatorOf, findProject, isRunning, listedOrphaned, loadInWindow, ownBotOf, postMessage, pressEscape, readMailbox, readsCarryRequest, RUN_GONE_WHY, runMissing, tabs, tabToTypeInto, TERMINAL_ENV, TIMED_OUT, useMailbox } from './orca.js';
import { TAB_ENV } from './record.js';
import { newMailbox } from './up.js';

/**
 * How much of a message travels as itself. Above this it is written to a file
 * beside the bots folder and the message names the file, which is PRD 6.9's one
 * rule with no judgement in it.
 *
 * The number is the receiver's, not Orca's: 200 KB goes through the mailbox
 * whole, but it lands in a session's context, and a command line dies near a
 * megabyte anyway. Four kilobytes is a message; more than that is a document,
 * and a document has a name.
 */
export const INLINE_LIMIT = 4 * 1024;

/** How long Orca is given to say whether a tab has a busy harness in it to interrupt. */
const LOOK_MS = 2000;

/**
 * Everything the kit knows about one session as somebody to write to: which
 * harness it runs on, which approval class it is in, its mailbox, its name on
 * Claude Code, and the tab it is in. `trouble` is the one sentence that says
 * why it cannot be written to, when it cannot.
 */
export function findSession(bots, target) {
  const { bot: botName, session: sessionName } = splitTarget(target);

  const names = botNames(bots);
  if (!names.includes(botName)) {
    throw new Error(`there is no bot called ${botName} in ${bots}. The bots there are: ${names.join(', ')}.`);
  }

  // Resolved, because Orca is asked about this folder by path and does not
  // follow a link to it (tech notes, section 1).
  const home = realpathSync(botDir(bots, botName));
  // Orca's own bot serves a bot with moved:, so its sessions, tabs and
  // mailboxes are not obk's to look at (PRD 6.9, #904).
  if (movedOf(home) !== undefined) return { bots, home, bot: botName, session: sessionName, moved: true };
  const bot = readBot(home, botName);
  const session = pickSession(bot, sessionName, target);
  const harness = harnessOf(session, bot.harness);
  const held = readBook(home).sessions[session.name] ?? {};

  return {
    bots,
    home,
    bot: bot.name,
    session: session.name,
    harness,
    approval: classOf(session),
    // Only a name the kit gave this session is an address. A bare
    // `<bot>.<session>`, from before #286, is shared with other fleets'
    // sessions, and Claude Code refuses a send to it.
    address: isAddressOf(bot.name, session.name, held.address) ? held.address : undefined,
    mailbox: typeof held.mailbox === 'string' ? held.mailbox : undefined,
    tab: typeof held.tab === 'string' ? held.tab : undefined,
    trouble: whyNotReachable(bot.name, session, harness, held),
  };
}

/**
 * Which road a message between these two takes, and the address it goes to.
 *
 * Native is the harness's own cross-session messaging: Claude Code to Claude
 * Code, and only where both sit in the same approval class, because a message
 * across classes is held for somebody to approve and the kit chooses a road in
 * advance rather than working around a hold (PRD 6.9).
 */
export function roadBetween(from, to) {
  // Orca's own bot takes the letter for a bot with moved: (#904), in the
  // session's own chat when one is named (#906). Orca knows its bot by an id of
  // its own, not by the fleet's name (#915).
  if (to.moved === true) {
    const orcaBot = ownBotOf(to.bot);
    return { transport: 'orca', address: `bot:${orcaBot}`, moved: true, ...chatOf(to, orcaBot) };
  }
  const pair = from.harness === 'claude' && to.harness === 'claude' && from.approval === to.approval;
  const mailbox = to.mailbox === undefined ? undefined : `run:${to.mailbox}`;
  if (pair && to.address !== undefined) {
    // Native only to a session the sender's own Claude Code lists: its
    // messaging reaches no other, and the mailbox does (#700).
    return listedLive(to.address) ? { transport: 'native', address: to.address } : { transport: 'orca', address: mailbox, unlisted: true };
  }

  return {
    transport: 'orca',
    address: mailbox,
    // A Claude pair that the native road cannot carry, because the receiver is
    // running under no name the kit gave it: it was started before the kit
    // named sessions, or before it gave them names of their own (#286), and
    // nothing renames a live harness. The mailbox is the
    // road that exists, and the caller is told why it is the one being used
    // rather than left to wonder (review of PR #132, finding 1).
    unnamed: pair ? true : undefined,
  };
}

/**
 * The type of each letter to a moved bot (#919). Orca refuses the bot's reply
 * to a `status`, and calls a `question` with no reply unanswered. The kit does
 * not know whether the sender wants a reply, and a `handoff` is right for both
 * (tech notes, section 1).
 */
export const MOVED_LETTER_TYPE = 'handoff';

/** How long Orca is given to list a moved bot's chats. */
const CHATS_MS = 10_000;

/**
 * The chat of Orca's own bot that a moved bot's session is (PRD 6.9, #906):
 * `{ chat }` for the one open chat titled with the session's name; `{}` for
 * the Home Chat, when no open chat has that title and the session is the
 * bot's first long-lived one; else `{ trouble }`, and nothing is sent. The
 * bot named alone goes to the Home Chat, and Orca is not asked. `orcaBot` is
 * what Orca knows the bot by; the words name the fleet's bot.
 */
function chatOf(to, orcaBot) {
  if (to.session === undefined) return {};
  const who = `${to.bot}/${to.session}`;
  let rows;
  try {
    rows = botChats(orcaBot, { timeoutMs: CHATS_MS });
  } catch (error) {
    return { trouble: `${who}: the kit could not list the chats of Orca's bot ${to.bot}, so it cannot tell which chat is ${to.session}'s: ${error.message} Nothing is sent.` };
  }
  const ids = rows
    .filter((row) => row !== null && typeof row === 'object' && row.closed !== true && row.title === to.session && typeof row.id === 'string')
    .map((row) => row.id);
  if (ids.length === 1) return { chat: ids[0] };
  if (ids.length > 1) {
    return { trouble: `${who}: Orca's bot ${to.bot} has ${ids.length} open chats titled ${to.session} (${ids.join(', ')}), so the kit cannot tell which one is the session's. Close or rename all but one in Orca. Nothing is sent.` };
  }
  if (firstLongLived(to.home, to.bot) === to.session) return {};
  return { trouble: `${who}: Orca's bot ${to.bot} has no open chat titled ${to.session}, and ${to.session} is not the bot's first long-lived session, whose letters go to the Home Chat. Nothing is sent.` };
}

/** The first session in a bot's bot.yaml that its book does not mark temporary, or undefined. */
function firstLongLived(home, name) {
  const book = readBook(home).sessions;
  return readBot(home, name).sessions.find((session) => book[session.name]?.temporary === undefined)?.name;
}

/**
 * Whether the sender's own Claude Code lists `address` as a live session. Its
 * messaging reaches only the sessions in its own registry, one
 * `<pid>.json` for each, in `sessions` under its config dir, and two Claude
 * Codes with two config dirs do not see each other: Orca starts a tab under a
 * Claude profile of its own after an account switch, and a session started
 * before it is in `~/.claude` (#700; tech notes, section 2). The command runs
 * in the sender's environment, so its CLAUDE_CONFIG_DIR is the sender's. An
 * entry counts when its `name` is the address, unless `ps` says its pid is not
 * there: a check that cannot tell keeps the entry, so a slow `ps` opens no
 * second road to a session the sender can reach (review of PR #702). A folder
 * or a file that cannot be read lists nobody.
 */
function listedLive(address) {
  const registry = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(homedir(), '.claude'), 'sessions');
  let files;
  try {
    files = readdirSync(registry).filter((file) => file.endsWith('.json'));
  } catch {
    return false;
  }
  return files.some((file) => {
    let entry;
    try {
      entry = JSON.parse(readFileSync(path.join(registry, file), 'utf8'));
    } catch {
      return false;
    }
    return entry?.name === address && Number.isInteger(entry.pid) && entry.pid > 0 && isRunning(entry.pid, LOOK_MS) !== false;
  });
}

/** What `obk message to` answers: the road, the address, and who is at each end. */
export function lookUp(bots, { to: target, from: sender, tab }) {
  const from = whoIsWriting(bots, sender, tab);
  const to = findSession(bots, target);
  const road = roadBetween(from, to);
  const trouble = to.trouble ?? road.trouble ?? (road.address === undefined ? notUpYet(to) : undefined);

  return {
    bots,
    from: { bot: from.bot, session: from.session, harness: from.harness },
    to: { bot: to.bot, session: to.session, harness: to.harness },
    ...road,
    trouble,
    ...(road.transport === 'orca' && to.moved !== true && trouble === undefined && tabListed(to) === false ? noOpenTab(to) : {}),
  };
}

/**
 * Whether Orca lists the tab the book names for `to`, or undefined when Orca's
 * listing cannot be read. A session with no tab in the book has none open.
 */
function tabListed(to) {
  if (to.tab === undefined) return false;
  try {
    return tabs(to.home, { timeoutMs: LOOK_MS }).some((one) => one.tabId === to.tab);
  } catch {
    return noProject(to) ? false : undefined;
  }
}

/**
 * Whether Orca has no project for the receiver's bot folder, after Orca
 * refused to list its tabs. Orca refuses that for a folder it has no project
 * for, rather than answering with none (tech notes, section 1), and a bot
 * with no project has no open tab (review of PR #842). A list of projects
 * that cannot be read in LOOK_MS tells nothing.
 */
function noProject(to) {
  try {
    return findProject(to.home, { timeoutMs: LOOK_MS }) === undefined;
  } catch {
    return false;
  }
}

/**
 * What a send or a look-up says of a receiver with no open tab: it is paused,
 * or its tab is gone. From Orca 1.4.262 Orca deletes the mailbox of such a
 * session, with the letters in it, 24 hours after the last letter or read,
 * unless the session starts first (#820). The kit keeps no copy, writes
 * nothing to keep the mailbox, and opens no tab: it says so, with the command
 * that starts the session, on every Orca version (#841, ADR 0063).
 */
const noOpenTab = (to) => ({ noOpenTab: true, start: startCommand(to) });

/**
 * Send one message down the Orca road; with `interrupt`, end a busy
 * receiver's turn first.
 *
 * A native pair is not carried here: no command line can send a Claude session's
 * own message. The kit says which address to write to instead, and sends
 * nothing, which is the whole of "the bot never picks the transport".
 */
export async function sendMessage(bots, { to: target, from: sender, tab, subject, text, textFile, thread, interrupt = false }) {
  const from = whoIsSending(bots, sender, tab);
  const to = findSession(bots, target);
  const road = roadBetween(from, to);

  const answer = {
    bots,
    from: { bot: from.bot, session: from.session },
    to: { bot: to.bot, session: to.session, harness: to.harness },
    subject,
    ...road,
  };

  if (road.transport === 'native') {
    return {
      ...answer,
      sent: false,
      trouble: `${to.bot}/${to.session} is a Claude session in your own approval class, so it is written to with your own harness's messaging, not through Orca. Its address is ${to.address}.`,
    };
  }

  if (to.trouble !== undefined) return { ...answer, sent: false, trouble: to.trouble };
  if (road.trouble !== undefined) return { ...answer, sent: false, trouble: road.trouble };
  if (road.address === undefined) return { ...answer, sent: false, trouble: notUpYet(to) };
  if (from.mailbox === undefined) {
    return {
      ...answer,
      sent: false,
      trouble: from.tab === undefined
        ? `${from.bot}/${from.session} has no mailbox of its own yet, so a reply would have nowhere to go. Bring it up first:  ${upCommand(from)}`
        : `${from.bot}/${from.session} has no mailbox of its own, so a reply would have nowhere to go: ${noMailboxYet(from)}`,
    };
  }

  const written = bodyOf(bots, { from, to, subject, text, textFile });
  // Looked at before the post, which is the send's last call to Orca (PRD 6.9).
  const shown = to.moved === true ? {} : await loaded(to);
  // The Escape goes first, so the turn has ended when the letter is in.
  const interrupted = !interrupt ? {} : to.moved === true
    ? { interrupted: false, interruptTrouble: "Orca's own bot serves it, so the kit has no tab of it to press Escape in" }
    : interruptBusy(to);
  const posted = postMessage({
    to: road.address,
    chat: road.chat,
    from: `run:${from.mailbox}`,
    subject,
    body: written.body,
    type: to.moved === true ? MOVED_LETTER_TYPE : undefined,
    thread,
  });
  // Orca took it: sent, whatever else its answer says or leaves out (#730).
  const message = posted?.message;

  return {
    ...answer,
    sent: true,
    id: message?.id ?? posted?.messageId,
    thread: message?.thread_id ?? thread,
    file: written.file,
    ...interrupted,
    ...shown,
  };
}

/**
 * Whether Orca's window has loaded the receiver's tab, looked at just before
 * the letter goes in. Orca gives its notice only to a pane the window has loaded,
 * and lists one it has not as orphaned, as after a window restart (#579; tech
 * notes, section 1). So an orphaned tab is said, with its handle, and a
 * listing that cannot be read is said too, rather than taken for a loaded tab.
 * An orphaned tab of a project the window has never fetched is loaded by
 * `loadInWindow`, which changes nothing on screen, so the kit asks for that
 * and looks again until LOOK_MS after the ask (#676). A tab it does not load,
 * as after a window restart (#579), is said as before. This is all before the
 * send: a tab orphaned after it is not seen here. A tab Orca does not list
 * is no open tab, and that is said instead (#841).
 */
async function loaded(to) {
  if (to.tab === undefined) return noOpenTab(to);
  let tab;
  try {
    tab = tabs(to.home, { timeoutMs: LOOK_MS }).find((one) => one.tabId === to.tab);
  } catch (error) {
    return noProject(to) ? noOpenTab(to) : { loadTrouble: error.message };
  }
  if (tab === undefined) return noOpenTab(to);
  if (tab.orphaned !== true) return {};
  return (await loadedNow(to.home, tab.handle)) ? {} : { orphaned: true, handle: tab.handle };
}

/**
 * Whether the window loads the orphaned tab `handle` at `home` once asked to.
 * The ask and every look after it keep to one deadline, LOOK_MS from the ask,
 * and each Orca call gets only the time that is left, so a slow Orca cannot
 * hold the send up for longer (#676). A look that fails or runs out counts as
 * a tab still orphaned.
 */
async function loadedNow(home, handle) {
  const until = Date.now() + LOOK_MS;
  const left = () => until - Date.now();
  loadInWindow(home, { timeoutMs: LOOK_MS });
  try {
    for (let ms = left(); ms > 0; ms = left()) {
      if (!listedOrphaned(home, handle, { timeoutMs: ms })) return true;
      const wait = Math.min(RELOOK_MS, left());
      if (wait > 0) await pause(wait);
    }
  } catch {
    // A look that fails or runs out leaves the tab said as orphaned.
  }
  return false;
}

/** How long the kit waits between two looks at a tab it asked the window to load: it was loaded within 0.4 s, live (#676). */
const RELOOK_MS = 200;

/**
 * What is waiting for a session, and the reading of it.
 *
 * Orca fences a Run to one reader, its coordinator. A session whose tab is live
 * is bound to that tab and read as it; one whose tab is down is read as its
 * Run's coordinator, and nothing is bound (issue #249). A read that
 * is not a peek acknowledges every batch waiting, one after another, so one
 * check hands over all of it (issue #299).
 */
export async function checkMail(bots, { bot: botName, session: sessionName, tab, peek = false }) {
  const asked = sessionName === undefined && botName === undefined
    ? whoIsWriting(bots, undefined, tab, '--bot <bot> [--session <name>]: whose mail to read')
    : findSession(bots, sessionName === undefined ? botName : `${botName}/${sessionName}`);

  // The session's turn at its mailbox, so the book does not move to another tab
  // between the bind and the last ack, and the book read again once it is had:
  // a check that waited while `up` wrote a new tab reads nothing from the old
  // one (#321).
  const turn = takeMailboxTurn(asked.home, asked.session);
  if (turn === undefined) {
    return {
      bots,
      bot: asked.bot,
      session: asked.session,
      mailbox: asked.mailbox,
      messages: [],
      trouble: `waited ${MAILBOX_WAIT_MS / 1000} seconds for ${asked.bot}/${asked.session}'s mailbox while another obk was making, binding or reading it, and it did not finish. Nothing was read, and its mail is still waiting.`,
    };
  }
  try {
    const who = findSession(bots, `${asked.bot}/${asked.session}`);
    return await mailOf(bots, who, peek, Date.now() + HOLD_MS);
  } finally {
    turn.release();
  }
}

/**
 * What `checkMail` does once it has the session's turn, with `who` as the book
 * says now, asking Orca nothing after `until`.
 */
async function mailOf(bots, who, peek, until) {
  if (who.mailbox === undefined) {
    return {
      bots,
      bot: who.bot,
      session: who.session,
      messages: [],
      trouble: who.trouble ?? notUpYet(who),
    };
  }

  // Read as the session's own tab, wherever this check was typed. Binding the
  // tab that asked would hand it the session's mailbox, and Orca's notice for
  // every message after (issue #228). A session with no live tab is read as
  // whatever its mailbox is bound to, a closed tab included up to Orca
  // 1.4.271, and nothing is bound: the session's tab is bound again when it is
  // back up (issue #249). From 1.4.272 a closed tab's mailbox is bound to no
  // tab, so nothing reads it until the session starts (#858).
  const live = who.tab === undefined ? undefined : tabs(who.home, timeLeft(until)).find((tab) => tab.tabId === who.tab)?.handle;
  // Orca 1.4.210 lets a process in a tab bind and read as that tab and no
  // other, and refuses the rest with nothing done (#317). So from inside any
  // other tab, the kit asks nothing and says where the mail can be read.
  const caller = process.env[TERMINAL_ENV];
  if (caller !== undefined && caller !== live) {
    return {
      bots,
      bot: who.bot,
      session: who.session,
      mailbox: who.mailbox,
      messages: [],
      trouble: `${who.bot}/${who.session}'s mail can be read only in its own tab: Orca lets a tab bind and read its own mailbox and no other. Nothing was read, and its mail is still waiting.`,
    };
  }
  let adopted = {};
  if (live !== undefined) {
    try {
      useMailbox(who.mailbox, live, timeLeft(until));
    } catch (error) {
      if (error.code === TIMED_OUT || !runMissing(who.mailbox, timeLeft(until))) throw error;
      // Orca has no Run of that id: it deleted it, or the book was written on
      // another machine (#508, #820). A read in the session's own tab makes
      // it a new one there, as its launch line does. A peek, or a check from
      // anywhere else, makes nothing: Orca binds a new Run to the tab that
      // makes it.
      if (peek || caller !== live || process.env[TAB_ENV] !== who.tab) {
        return gone(bots, who, 'A check in its own tab, or its next start, makes it a new one.');
      }
      // The Run list's pages, the bind and the make share the check's one hold.
      const answer = await newMailbox(who.home, who.bot, who.session, `${who.bot}/${who.session}`, who.tab, who.mailbox, () => timeLeft(until));
      if (answer.change === 'replaced') {
        return { bots, bot: who.bot, session: who.session, mailbox: answer.mailbox, replaced: who.mailbox, read: true, messages: [] };
      }
      // A Run of its name that Orca had, now bound here, may hold letters,
      // so it is read now (#908).
      if (answer.change === 'adopted') adopted = { replaced: who.mailbox, adopted: true };
      // Another writer replaced it first, and its Run is now bound here.
      who = { ...who, mailbox: answer.mailbox };
    }
  }
  let handle = live;
  if (handle === undefined) {
    try {
      handle = coordinatorOf(who.mailbox, timeLeft(until));
    } catch (error) {
      if (error.code !== 'run_not_found') throw error;
      return gone(bots, who, `Its next start makes it a new one:  ${startCommand(who)}`);
    }
  }
  if (handle === undefined) {
    return {
      bots,
      bot: who.bot,
      session: who.session,
      mailbox: who.mailbox,
      messages: [],
      trouble: `${who.bot}/${who.session} is not up, and its mailbox is bound to no tab, so there is nothing to read it as (Orca 1.4.272 and later take a mailbox off its tab when the tab closes). Nothing was read, and nothing is lost: its mail waits in its mailbox, on Orca 1.4.262 and later for at least 24 hours after the last letter. Orca can delete the mailbox, with the letters in it, 24 hours after the last letter or read, unless the session starts first. Start it, and it reads its mail in its own tab:  ${startCommand(who)}`,
    };
  }
  // Orca hands mail over a batch at a time, so a read takes every batch in
  // turn, or newer mail waits behind an older one (#299). Up to 1.4.245 it
  // replays the oldest until it is acknowledged, and the acknowledgement
  // answers with the next batch: a batch this check stops short of
  // acknowledging is handed over again to the next. From 1.4.246 a read
  // acknowledges the batch it hands over and says so (`deliveryAcknowledged`),
  // and an acknowledgement answers with no batch, so the next is read again
  // (#729; read in the 1.4.246 and 1.4.255 source). So a read that is not a
  // peek is asked again, under the same request id, when Orca does not answer
  // it in time (#735).
  const messages = [];
  const read = { bots, bot: who.bot, session: who.session, mailbox: who.mailbox, read: !peek, messages, ...adopted };
  let found;
  try {
    found = peek ? readMailbox(who.mailbox, { peek, handle }, timeLeft(until)) : take(who.mailbox, handle, until, timeLeft(until));
  } catch (error) {
    if (peek || error.code !== TIMED_OUT) throw error;
    return { ...read, trouble: `${error.message} Orca may have taken letters as read without the kit seeing them. Other mail waits for the next check.` };
  }
  for (;;) {
    const batch = (found.messages ?? []).map((message) => asMessage(bots, message));
    if (peek || !found.deliveryId || batch.length === 0) {
      messages.push(...batch);
      return read;
    }
    const wait = timeLeft(until, false);
    if (found.deliveryAcknowledged === true) {
      // Read already, so shown whatever comes after.
      messages.push(...batch);
      if (wait === undefined) {
        return { ...read, trouble: `${who.bot}/${who.session} has more mail than one check reads in ${HOLD_MS / 1000} seconds, so it stopped there. The rest is still waiting: check again.` };
      }
      try {
        found = take(who.mailbox, handle, until, wait);
      } catch (error) {
        // A read Orca did not answer about may have taken the next batch all
        // the same, and taken is read: that batch is not handed over again.
        if (error.code === TIMED_OUT) {
          return { ...read, trouble: `${error.message} Orca may have taken the next letters as read without the kit seeing them. The mail shown above is read.` };
        }
        return { ...read, trouble: `${error.message} The mail shown above is read, and the rest waits for the next check.` };
      }
      continue;
    }
    if (wait === undefined) {
      return { ...read, trouble: `${who.bot}/${who.session} has more mail than one check reads in ${HOLD_MS / 1000} seconds, so it stopped there. The rest is still waiting: check again.` };
    }
    try {
      found = ackMailbox(who.mailbox, found.deliveryId, handle, wait);
    } catch (error) {
      // An ack Orca did not answer about may have been taken all the same, and
      // then this batch is never handed over again: it is shown, said to be
      // uncertain, rather than lost (review of PR #368). One Orca refused was
      // not taken, and waits for the next check.
      if (error.code === TIMED_OUT) {
        messages.push(...batch);
        return { ...read, trouble: `${error.message} Orca did not answer whether it took the last ${batch.length === 1 ? 'message' : `${batch.length} messages`} shown above as read, so the next check may show ${batch.length === 1 ? 'it' : 'them'} again. The rest waits for the next check.` };
      }
      // What was acknowledged before this is gone from Orca, and would be lost
      // to everyone if the failure took it down with it.
      if (messages.length === 0) throw error;
      return { ...read, trouble: `${error.message} The mail shown above is read, and the rest waits for the next check.` };
    }
    messages.push(...batch);
  }
}

/**
 * Take the next batch of `mailbox`, read as `handle`, under a request id of
 * its own, the first call given `options` (#735). Orca keeps the answer of a
 * read under its id: the same read asked again with that id answers the same
 * batch and takes nothing new, waits for the first if it is still running,
 * and runs as new if the first never reached Orca (read in the 1.4.246 and
 * 1.4.255 source). So a read Orca does not answer in time is asked again with
 * the same id while the check's hold lasts, and a batch Orca took as read is
 * shown once. No other call is asked again: a send, a bind or an ack Orca did
 * not answer about is not sent twice (#734).
 */
function take(mailbox, handle, until, options) {
  const request = randomUUID();
  for (;;) {
    try {
      return readMailbox(mailbox, { handle, request }, options);
    } catch (error) {
      // A read that went without the id is not asked again (#734).
      if (error.code !== TIMED_OUT || !readsCarryRequest()) throw error;
      options = timeLeft(until, false);
      if (options === undefined) throw error;
    }
  }
}

/**
 * How long a check holds the session's turn, all its Orca calls together. Well
 * inside the minute `up` waits for the turn before it writes a new tab, so a
 * check in the old tab is done before the book moves, however slow Orca is,
 * and however much mail there is (review of PR #368).
 */
const HOLD_MS = 40_000;

/**
 * What one Orca call is given: twenty seconds, as the step gives its own, or
 * what is left of the check's hold, in whole seconds. With none left, the
 * call is refused here, or, when `refuse` is false, undefined is answered.
 */
function timeLeft(until, refuse = true) {
  const left = Math.min(20_000, Math.floor((until - Date.now()) / 1000) * 1000);
  if (left >= 1000) return { timeoutMs: left };
  if (refuse) throw new Error(`the kit gives a mail check ${HOLD_MS / 1000} seconds of Orca's time, and Orca took them all. Nothing more was asked of it, and the mail is still waiting.`);
  return undefined;
}

/**
 * The answer of a check whose mailbox Orca does not have, with nothing made:
 * why, what went with it, and `next`, what makes it a new one (#820).
 */
const gone = (bots, who, next) => ({
  bots,
  bot: who.bot,
  session: who.session,
  mailbox: who.mailbox,
  messages: [],
  trouble: `${who.bot}/${who.session}'s mailbox ${who.mailbox} is gone from this Orca: ${RUN_GONE_WHY}. Any letters that waited in it are gone, and mail sent to it is refused. Nothing was made. ${next}`,
});

/** The command that starts a session whose tab is not open: its unpause when it is paused, or `up`. */
function startCommand(who) {
  const bot = readBot(who.home, who.bot);
  const unpause = `${shellWord(ownCli())} unpause --bots ${shellWord(who.bots)} --bot ${shellWord(who.bot)}`;
  // The bot's unpause leaves a session paused on its own as it is, so a
  // session under both marks needs both commands, as health says.
  const steps = [
    ...(bot.paused === true ? [unpause] : []),
    ...(bot.sessions.some((one) => one.name === who.session && one.paused === true) ? [`${unpause} --session ${shellWord(who.session)}`] : []),
  ];
  return steps.length > 0 ? steps.join(', then ') : `${upCommand(who)} --session ${shellWord(who.session)}`;
}

/** One message, in the kit's words rather than Orca's. */
const asMessage = (bots, message) => ({
  id: message.id,
  // The mailbox it came from, said as the session it belongs to where the
  // fleet knows it: a reply is written to a session, not to a run id.
  from: whoOwns(bots, message.from_handle) ?? message.from_handle,
  fromMailbox: message.from_handle,
  subject: message.subject,
  body: message.body,
  thread: message.thread_id ?? undefined,
  at: message.created_at,
});

/** Whose mailbox `run:<id>` is, as `<bot>/<session>`, when it is one of the fleet's. */
function whoOwns(bots, handle) {
  if (typeof handle !== 'string' || !handle.startsWith('run:')) return undefined;
  const mailbox = handle.slice('run:'.length);

  for (const name of botNames(bots)) {
    const book = readBook(botDir(bots, name));
    for (const [session, entry] of Object.entries(book.sessions)) {
      if (entry?.mailbox === mailbox) return `${name}/${session}`;
    }
  }
  return undefined;
}

/**
 * The session that is writing: the one named, or the one whose Orca tab this
 * command is running in. A caller that is in neither is asked to say, rather
 * than being given somebody else's name.
 */
function whoIsWriting(bots, sender, tab, asked = '--from <bot>/<session>: which session is writing') {
  if (sender !== undefined) return findSession(bots, sender);

  const found = tab === undefined ? undefined : sessionInTab(bots, tab);
  if (found === undefined) {
    throw new Error(`${asked}. The kit reads it from the tab when it runs in one, and this is not one of the fleet's tabs.`);
  }
  return found;
}

/**
 * The session that is sending. In one of this fleet's tabs it is the tab's own
 * session, and `--from` may name only that one: otherwise a bot could send as
 * another, and the reply and the receiver's check would take it for that one
 * (#570). Outside the fleet's tabs `--from` says who is writing, as before.
 */
function whoIsSending(bots, sender, tab) {
  const caller = tab === undefined ? undefined : sessionInTab(bots, tab);
  if (caller === undefined) return whoIsWriting(bots, sender, tab);
  if (sender === undefined) return caller;

  const named = findSession(bots, sender);
  if (named.bot === caller.bot && named.session === caller.session) return caller;
  throw new Error(`this command runs in ${caller.bot}/${caller.session}'s Orca tab, ${tab}, so it sends as ${caller.bot}/${caller.session} and not as ${named.bot}/${named.session}. Nothing was sent. Leave out --from, or name ${caller.bot}/${caller.session}.`);
}

/**
 * The session the book says is in this Orca tab, wherever in the fleet it is,
 * when the caller is that session.
 *
 * A Codex session is the caller only when the kit's launch line started the
 * Codex it runs under: `shell` is the mark that line leaves, and everything the
 * harness runs inherits it. A Codex that Orca brought back by itself has no
 * mark and no `--no-daemon`, so it runs its commands in Codex's shared
 * background server, whose every process carries the tab of whichever session
 * started it (#408). Its tab then says nothing about who is asking. Inside
 * Codex's sandbox `ps` does not run, so the environment is all there is to go
 * on. A Claude session has no such server, and one Orca brought back is still
 * the session in its tab.
 */
export function sessionInTab(bots, tab, shell = process.env[SHELL_ENV]) {
  for (const name of botNames(bots)) {
    // Orca's own bot serves a moved bot, so no caller is in its tabs, and its
    // old book is not read (#904). A moved: that cannot be read is scanned as before.
    if (isMoved(botDir(bots, name))) continue;
    const book = readBook(botDir(bots, name));
    for (const [session, entry] of Object.entries(book.sessions)) {
      if (entry?.tab !== tab) continue;
      const found = findSession(bots, `${name}/${session}`);
      if (found.harness === 'codex' && (shell === undefined || shell === '')) throw new Error(notTheCodexInTab(found, tab));
      return found;
    }
  }
  return undefined;
}

/** Whether `home`'s bot.yaml holds a `moved:` that can be read; false when it cannot. */
function isMoved(home) {
  try {
    return movedOf(home) !== undefined;
  } catch {
    return false;
  }
}

/** Why a caller in a Codex session's tab is not taken to be that session, and what puts it right. */
const notTheCodexInTab = (found, tab) =>
  `this command takes its caller from the Orca tab it runs in, ${tab}, which is ${found.bot}/${found.session}'s, a Codex session; but it did not come from a Codex the kit started there: nothing of the kit's launch line is in its environment. A Codex that Orca brought back by itself, after a restart or an update, runs its commands in Codex's shared background server, under the tab of whichever session started that server, so the kit cannot tell which session is asking. Nothing was done. \`${shellWord(ownCli())} restart --bots ${shellWord(found.bots)} --bot <bot> --session <name>\` starts each such session on the kit's line; \`${shellWord(ownCli())} health --bots ${shellWord(found.bots)}\` names them. If Codex then shows "This conversation is open in another app", Codex's shared background server still holds that conversation, and it can outlive the session that started it: once every such session is back on the kit's line, stop the server with Codex's own \`codex app-server daemon stop\`, then restart the stuck session again. That stops the server for everything using it, Codex sessions outside the kit included, so first check that nothing else needs it.`;

/**
 * The message as it will travel: the text itself when it is short enough, and
 * otherwise a file beside the bots folder with a body that names it.
 * The file is in the sender's bot's own folder there, the one a Codex session
 * of that bot may write from inside its sandbox (#534).
 *
 * The file is the kit's own, next to the bots repo the way start prompts are,
 * so a long message is not written into the user's git status and does not
 * depend on a file of theirs staying where it was when they sent it.
 */
function bodyOf(bots, { from, to, subject, text, textFile }) {
  const said = textFile === undefined ? text : readText(textFile);
  if (said === undefined || said.trim() === '') {
    throw new Error('message send needs something to say: --text <text> or --text-file <path>, with something in it.');
  }
  if (Buffer.byteLength(said, 'utf8') <= INLINE_LIMIT) return { body: said };

  const file = path.join(
    kitFolders(bots, from.bot).messages,
    `${encodeURIComponent(`${from.bot}.${from.session}`)}.${encodeURIComponent(to.session === undefined ? to.bot : `${to.bot}.${to.session}`)}.${stamp()}.md`,
  );
  writeKitFile(file, said);
  return {
    body: `${subject} is longer than a message carries, so it is in this file, whole and as it was written:\n${file}`,
    file,
  };
}

function readText(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    throw new Error(`--text-file names ${file}, and that file cannot be read (${error.code}). Write it, or name the one you meant.`);
  }
}

const stamp = () => new Date().toISOString().replaceAll(':', '-').replace('.', '-');

/**
 * Interrupt a busy receiver before an urgent letter (#555): one Escape into its
 * tab ends the turn it is having, and Orca's notice then comes at once rather
 * than when that turn ends. Never by default. Only where the gate every key
 * the kit types goes through finds the receiver's harness there and busy: an
 * idle one gets Orca's notice at once anyway, and an Escape into a question on
 * its screen would answer it. Codex keeps a command it was running as a
 * background terminal after an Escape.
 */
function interruptBusy(to) {
  if (to.tab === undefined) return { interrupted: false, interruptTrouble: 'it is not up' };
  // A key typed while the kit types a command one key at a time would land in
  // that command (#480), so the receiver's turn for a line first.
  let turn;
  try {
    turn = takeLineTurn(to.home, to.session, TYPING_WAIT_MS);
  } catch (error) {
    return { interrupted: false, interruptTrouble: error.message };
  }
  if (turn === undefined) return { interrupted: false, interruptTrouble: TYPING_HELD };
  try {
    const found = lookAt(to);
    if (found.blocked !== undefined) return { interrupted: false, interruptTrouble: `its tab has something waiting to be answered (${found.blocked}), so nothing was typed` };
    if (found.unsure !== undefined) return { interrupted: false, interruptTrouble: found.unsure };
    if (found.handle === undefined) return { interrupted: false, interruptTrouble: found.gone ? 'it is not up' : 'no harness is running in its tab' };
    if (found.idle) return { interrupted: false, idle: true };
    pressEscape(found.handle);
    return { interrupted: true };
  } catch (error) {
    return { interrupted: false, interruptTrouble: error.message };
  } finally {
    turn.release();
  }
}

/**
 * The look before the interrupt. Orca now and then refuses a handle it has just
 * listed as stale, and a fresh listing hands out one that works (tech notes,
 * section 1), so that refusal earns one more listing and one more look. Only
 * one: a second refusal is reported as it is (#294).
 */
function lookAt(to) {
  try {
    return tabToTypeInto(to.home, to.tab, LOOK_MS);
  } catch (error) {
    if (error.code !== 'terminal_handle_stale') throw error;
    return tabToTypeInto(to.home, to.tab, LOOK_MS);
  }
}

/** `<bot>/<session>`, or a bot on its own when it has only the one session. */
function splitTarget(target) {
  const parts = target.split('/');
  if (parts.length > 2 || parts.some((part) => part.trim() === '')) {
    throw new Error(`a session is written <bot>/<session>, and got: ${target}`);
  }
  return { bot: parts[0], session: parts[1] };
}

function pickSession(bot, sessionName, target) {
  if (sessionName === undefined) {
    if (bot.sessions.length === 1) return bot.sessions[0];
    if (bot.sessions.length === 0) {
      throw new Error(`${bot.name} has no sessions yet. Add one with obk session add --bots <path> --bot ${bot.name} --name <name>.`);
    }
    throw new Error(`${bot.name} has ${bot.sessions.length} sessions, so say which one: ${bot.sessions.map((session) => `${bot.name}/${session.name}`).join(', ')}.`);
  }

  const found = bot.sessions.find((session) => session.name === sessionName);
  if (found === undefined) {
    throw new Error(`${bot.name} has no session called ${sessionName}. It has: ${bot.sessions.map((session) => session.name).join(', ') || 'none'}.`);
  }
  return found;
}

/**
 * Claude Code delivers between two sessions of the same class without asking,
 * and holds a message that crosses classes for somebody to approve (tech notes,
 * section 2). The kit's levels map onto the harness's two: the bypassing one is
 * `dangerously-skip`, and everything else prompts.
 */
const classOf = (session) => (session.approval === 'dangerously-skip' ? 'bypassing' : 'prompting');

/** Why fleet mail cannot reach this session at all, when it cannot. */
function whyNotReachable(bot, session, harness, held) {
  if (reachesMail(session, harness)) return undefined;
  return `${bot}/${session.name} is a Codex session whose extra arguments turn sandbox_workspace_write.network_access off. Orca is out of reach from inside that sandbox, so it can neither be written to nor read its own mail. Take that argument out, or write to it another way.`;
}

const notUpYet = (who) => (who.tab === undefined
  ? `${who.bot}/${who.session} has no mailbox yet: it has never been brought up. Start it and it gets one:  ${upCommand(who)} --session ${shellWord(who.session)}`
  : `${who.bot}/${who.session} has no mailbox: ${noMailboxYet(who)}`);

/**
 * Why a session the kit has started has no mailbox, and what gets it one. Its
 * mailbox is made by the step at the head of its launch line, in its own tab
 * (#317), so `up` of a session that is running gives it none: starting it
 * again does, and `up` does when its tab is closed.
 */
export const noMailboxYet = (who) =>
  `its tab did not make one when it started, and the tab shows why. Start it again and its tab makes one:  ${restartCommand(who)}  (or, if its tab is closed:  ${upCommand(who)} --session ${shellWord(who.session)})`;

/** The command that starts one session again, in a new tab. */
const restartCommand = (who) =>
  `${shellWord(ownCli())} restart --bots ${shellWord(who.bots)} --bot ${shellWord(who.bot)} --session ${shellWord(who.session)}`;

/** The command that brings a bot's sessions up, for the caller to finish with a session or not. */
const upCommand = (who) => `${shellWord(ownCli())} up --bots ${shellWord(who.bots)} --bot ${shellWord(who.bot)}`;
