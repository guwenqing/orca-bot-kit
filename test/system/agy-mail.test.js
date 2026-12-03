// A system test, and the live check for #870 that the tech notes (section 7,
// "Mail") mark unverified: an agy session gets its mailbox at its first
// `obk message check` in its own tab, and until then a letter to it is
// refused with a plain reason. It runs against the real Orca on this machine,
// and Orca starts a real Antigravity CLI session in one throwaway tab. Run it
// alone with `npm run test:system -- --yes test/system/agy-mail.test.js`;
// `npm test` cannot, and no CI machine could.
//
// The requirement (R1 of requests/agy-through-orca/request.md): "The kit
// types no launch line into an agy session's tab, so it cannot make the
// session's mailbox before the session starts. An agy session MUST get its
// mailbox at its first `obk message check` or `obk message send` in its own
// tab. Until then, a letter to it MUST be refused with a plain reason."
//
// What it shows, with one agy bot in a throwaway bots folder, its one session
// daily on gemini-4-neon-xhigh with no effort (the model of the probe in the
// tech notes), and a start prompt that tells the session to run one shell
// command, this checkout's `message check`, and then stop:
//
//   1. The bots folder is seeded as `obk init` seeds it, and no Bot Father is
//      brought up: that would open a second tab and start a second harness.
//      `obk bot create --harness agy` and `obk session add` write the bot.
//   2. a. Before `obk up`, a letter to the session is refused: exit 1,
//         `sent: false`, and a reason that names the session and its mailbox.
//         No Run for the session appears.
//      b. Right after `obk up`, before the session has run its check, a
//         letter to it is refused in the same way. When the session was
//         faster than the test and already has its mailbox, this step is
//         printed, not judged.
//      Both letters go from Bot Father's daily session, which has no mailbox:
//      so a letter that the kit takes past the receiver's check is refused for
//      the sender, and no letter can reach a Run in any case.
//   3. `obk up` asks Orca to start the session: one tab, the only tab at the
//      bot home. The test waits, bounded, until the book (sessions.yaml in the
//      bot home) holds a `mailbox` for the session. When the wait runs out,
//      the test fails with what the tab shows (`orca terminal read`) and what
//      Orca's agent list says of it, so a night run gives a finding either way.
//   4. Through Orca's public command line, read only: the Run that the book
//      names exists, and its coordinator is the session's own tab (the handle
//      `obk up` answered). The book holds that tab. The Run holds neither of
//      the refused letters. Then the kit's lookup, `obk message to`, which
//      sends nothing, names the road a letter to the session now takes: the
//      Orca mailbox, `run:<that id>`, with no reason to refuse it. No letter
//      is sent here: the only session with a mailbox is the receiver itself,
//      one tab at a time is the rule here, and a letter would let Orca type a
//      notice into the tab. The unit tests cover the send itself.
//   5. `obk retire` of the bot closes its tab through Orca. Orca then lists no
//      tab with its handle and no tab at the bot home. The teardown closes any
//      tab of the test's own that is left, deletes the throwaway projects, and
//      removes the bots folder. The runner (scripts/test-system.js) compares
//      the harness config backups as it does for every run.
//
// **Agy only through Orca** (the owner, #870). This test never runs agy or an
// agy command, never reads, lists or writes a folder or a file of agy's, and
// calls no interface of agy's. Orca alone starts the session (`obk up` asks
// Orca with `orca agent launch`) and stops it (`terminal close --tab`, by the
// kit's retire or by the tab guard). What the test knows of the session it
// reads through Orca: `terminal list`, `terminal read`, `agent list`, the
// Run and its inbox. And from the kit's book.
//
// **The night gate.** The owner's rule (2026-10-17): a test that makes a
// throwaway tab real in the owner's Orca window runs only in a run that names
// its file, between midnight and 6 am local time. test/helpers/system.js
// skips the test when it starts outside that gate. The test reads the gate
// again right before each kit command that can open a tab or make the window
// load a project (`obk up`, `obk message send`). When the night ended during
// the run, it opens nothing more and fails, and names the step that did not
// run.
//
// The machine it runs on is someone's working machine. So this test:
//
//   - works in a throwaway bots folder under the system temp directory;
//   - writes down every terminal and project Orca already had before it
//     creates anything;
//   - runs this checkout's `src/cli.js` by its full path, never the machine's
//     `obk`, outside any tab of its own caller;
//   - has one tab of its own at a time, and types into no tab;
//   - closes only its own tab, through the kit or the tab guard, then deletes
//     its own projects, whatever happened;
//   - signals no process.
//
// `orca terminal close --worktree … --all` is never run here, and the guard
// refuses it.
//
// **Nobody answers anything.** The tech notes saw no first-run screen for agy
// in a fresh folder. This test answers no screen and types nothing. A screen
// that waits for an answer shows in the failure of the bounded wait.
//
// The model calls: one agy conversation, the start prompt's turn, in which the
// session runs one command and stops. No letter reaches the session's Run, so
// Orca has no notice to type into its tab.
//
// What it cannot clean up, and says so: the Run that the session's check
// makes (Orca has no `run-delete`), and whatever agy and Orca keep of their
// own for the session. This test reads none of agy's own records.
//
// It takes about two to five minutes. TOTAL_MS bounds the whole test, its
// teardown not counted; every wait inside it is bounded by its own limit and
// by what is left of TOTAL_MS.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from '../helpers/system.js';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

import { cliEntry } from '../helpers/cli.js';
import { inboxLetters } from '../helpers/inbox.js';
import { runRecord } from '../helpers/run-show.js';
import { tabGuard } from '../helpers/tab-guard.js';
import { deleteOwnProject, placesOf, projectsInBots } from '../helpers/own-project.js';
import { atNight, namedThisRun } from '../helpers/night-gate.js';
import { DAILY_SESSION, initBots } from '../../src/init.js';
import { RELOAD_LINE, reloadWindow } from '../../src/orca.js';

/** The Orca CLI that works for a normal user (tech notes, section 1). */
const ORCA = process.env.OBK_ORCA || '/Applications/Orca.app/Contents/Resources/bin/orca';

/** This file, as the runner names it in OBK_SYSTEM_NAMED. */
const THIS_FILE = fileURLToPath(import.meta.url);

/**
 * The night gate again, right before a kit command that can open a tab or
 * make the Orca window load a project (#687). When the night ended during the
 * run, the test opens nothing more and fails here, naming `step`.
 */
function gateStillOpen(step) {
  const now = new Date();
  const night = atNight(now);
  const named = namedThisRun(THIS_FILE);
  assert.ok(night && named, [
    `The night gate closed during this run: it is ${now.toTimeString().slice(0, 5)} local time${named ? '' : ', and this run does not name this file'}.`,
    `So this test opened nothing more: ${step} did not run, and no live step after it ran. This run is not a pass.`,
    `Run it again in a night run, between midnight and 6 am local time: npm run test:system -- --yes test/system/${path.basename(THIS_FILE)}`,
  ].join('\n'));
}

/** The longest the whole test may take, its teardown not counted. */
const TOTAL_MS = 900000;

/** How long the session is given, from `obk up`, to run its check and so get its mailbox. */
const MAILBOX_MS = 300000;

const BOT = 'agy-mail';
const SESSION = 'daily';

/** The model of the probe in the tech notes (section 7), with no effort. */
const MODEL = 'gemini-4-neon-xhigh';

/** The sender of the letters that must be refused: Bot Father's daily session, never brought up, so with no mailbox. */
const BOT_FATHER = 'bot-father';
const FATHER_SENDER = `${BOT_FATHER}/${DAILY_SESSION}`;

/** The subjects of the two letters that must be refused. Each is in no other text of this test. */
const BEFORE_UP = 'agy-mail letter before up GANNET-4417';
const BEFORE_CHECK = 'agy-mail letter before its check PETREL-5528';

/** The body of each letter: nothing to do. */
const BODY = 'A letter from a system test. There is nothing to do.';

/** Every close goes through the guard, which counts it for the check at the end (#246). */
const guard = tabGuard(ORCA);
const { orca } = guard;

/** When the whole test runs out of time: set when the test starts. */
let deadline = Date.now() + TOTAL_MS;

// ------------------------------------------------------------- Orca and the kit

/** Every terminal Orca knows about right now. */
function allTerminals() {
  const answer = orca(['terminal', 'list']);
  assert.equal(answer.ok, true, `orca terminal list failed: ${JSON.stringify(answer.error)}`);
  return answer.result.terminals;
}

/** The terminals in one project, by the path they were opened in. */
const terminalsAt = (home) => allTerminals().filter((terminal) => terminal.worktreePath === home);

/** The tabs Orca lists at `home` once it has caught up with what was closed (#187). */
async function terminalsAfterClosing(home, closed, within = 5000) {
  const stop = Date.now() + within;
  let left = terminalsAt(home);
  while (left.some((terminal) => closed.includes(terminal.handle)) && Date.now() < stop) {
    await setTimeout(250);
    left = terminalsAt(home);
  }
  return left;
}

/** Every project Orca knows about right now. */
function allSetups() {
  const answer = orca(['project', 'setups']);
  assert.equal(answer.ok, true, `orca project setups failed: ${JSON.stringify(answer.error)}`);
  return answer.result.setups;
}

/** The Runs Orca lists, newest first: as many as one listing gives (scripts/test-system.js). */
function allRuns() {
  const answer = orca(['orchestration', 'run-list', '--limit', '100']);
  assert.equal(answer.ok, true, `orca orchestration run-list failed: ${JSON.stringify(answer.error)}`);
  return answer.result.runs ?? [];
}

/** The objective the kit gives a session's Run: `obk <bot>/<session>` (src/orca.js makeMailbox). */
const OBJECTIVE = `obk ${BOT}/${SESSION}`;

/** The Runs for this test's session that were not there before it. */
const newRunsOfSession = (before) => allRuns().filter((run) => !before.has(run.id) && run.objective === OBJECTIVE);

/**
 * Remove the throwaway bots folder and everything the kit made beside it:
 * `<bots>.prompts`, `<bots>.locks` and the rest are siblings of it (PRD 6.3).
 */
async function removeBotsFolderAndSiblings(bots) {
  const parent = path.dirname(bots);
  const mine = path.basename(bots);
  const ours = async () => (await readdir(parent)).filter((name) => name === mine || name.startsWith(`${mine}.`));
  for (const name of await ours()) {
    await rm(path.join(parent, name), { recursive: true, force: true });
  }
  assert.deepEqual(await ours(), [], `this test left folders behind in ${parent}`);
}

/**
 * The environment of wherever this test was started, without anything that
 * names an Orca tab or the kit's launch line: the test may itself run in an
 * Orca tab, and a command of the kit's must not take that tab for its caller.
 */
const outsideAnyTab = Object.fromEntries(Object.entries(process.env)
  .filter(([name]) => !name.startsWith('ORCA_') && name !== 'OBK_CLI' && name !== 'OBK_TAB_SHELL'));

/** Run this checkout's `obk`, by its full path (#217, #220), outside any tab. */
function obk(args) {
  const done = spawnSync(process.execPath, [cliEntry, ...args], { encoding: 'utf8', cwd: os.tmpdir(), env: outsideAnyTab });
  assert.equal(done.error, undefined, `could not run \`obk\`: ${done.error?.message}`);
  assert.ok(!/worktree/i.test(done.stdout + done.stderr), `obk said "worktree": ${done.stdout}${done.stderr}`);
  return done;
}

/**
 * Run `obk ... --json`, check that it exited `status`, and read the answer it
 * printed. Every tab it says it opened is counted as this test's.
 */
function obkJson(args, status = 0) {
  const done = obk([...args, '--json']);
  assert.equal(done.status, status, `obk ${args.join(' ')} should exit ${status}, and exited ${done.status}: ${done.stdout}${done.stderr}`);
  try {
    return guard.openedByKit(JSON.parse(done.stdout));
  } catch {
    return assert.fail(`obk ${args.join(' ')} --json did not print JSON: ${done.stdout}${done.stderr}`);
  }
}

/** The entry for one tab in an `obk --json` answer. */
function tabOf(answer, name) {
  const found = (answer.tabs ?? []).filter((entry) => entry.name === name);
  assert.equal(found.length, 1, `one entry should be the ${name} tab, got: ${JSON.stringify(answer.tabs)}`);
  return found[0];
}

/** What the book says about one session right now; nothing when the book is not there yet. */
function sessionIn(home, name) {
  const file = path.join(home, 'sessions.yaml');
  if (!existsSync(file)) return {};
  return (parse(readFileSync(file, 'utf8')) ?? {}).sessions?.[name] ?? {};
}

/**
 * Keep asking until `look` gives something other than undefined, or the time
 * runs out: `within`, or what is left of TOTAL_MS, whichever ends first.
 * `note` says what was seen.
 */
async function until(what, within, look, note = () => '') {
  const stop = Math.min(Date.now() + within, deadline);
  for (;;) {
    const found = await look();
    if (found !== undefined) return found;
    if (Date.now() >= stop) {
      const why = stop === deadline ? `the test's total time limit of ${TOTAL_MS}ms ran out` : `${within}ms`;
      assert.fail(`gave up waiting for ${what} after ${why}.${note()}`);
    }
    await setTimeout(1000);
  }
}

/** What the tab shows now, read only: its rendered rows, or the end of what Orca read of it. */
function shownIn(handle) {
  const screen = orca(['terminal', 'read', '--terminal', handle, '--screen']);
  const shown = screen.ok === true ? screen.result?.terminal : undefined;
  if (shown?.source === 'screen' && Array.isArray(shown.tail)) return shown.tail.map(String).join('\n    ');
  const read = orca(['terminal', 'read', '--terminal', handle]);
  if (read.ok !== true) return `(Orca did not read the tab: ${JSON.stringify(read.error ?? null)})`;
  return `(no rendered screen; the end of what Orca read)\n    ${JSON.stringify(read.result ?? null).slice(-2000)}`;
}

/** What Orca's agent list says of the agents at `home`, short, read only. */
function agentsAt(home) {
  const answer = orca(['agent', 'list', '--worktree', `path:${home}`]);
  if (answer.ok !== true) return `(Orca did not list the agents: ${JSON.stringify(answer.error ?? null)})`;
  return JSON.stringify((answer.result?.agents ?? []).map((agent) => ({
    agent: agent.agent,
    state: agent.state,
    paneKey: agent.paneKey,
    orcaSessionId: agent.orcaSessionId,
    lastAssistantMessage: String(agent.lastAssistantMessage ?? '').slice(0, 500),
  })));
}

/** The tab as Orca lists it now, in words: whether it is real, and which agent Orca says runs in it. */
function listedWords(handle) {
  const entry = allTerminals().find((terminal) => terminal.handle === handle);
  if (entry === undefined) return 'not listed by Orca at all';
  return `listed with orphaned: ${entry.orphaned}, tab id ${entry.tabId}, agentIdentity ${JSON.stringify(entry.agentIdentity ?? null)}, title ${JSON.stringify(entry.title ?? null)}`;
}

/** Everything the test can read of the session, for the message of a wait that ran out. */
function whatIsUp(home, handle) {
  return [
    '',
    `  The book holds for ${SESSION}: ${JSON.stringify(sessionIn(home, SESSION))}`,
    `  The tab ${handle} is ${listedWords(handle)}.`,
    `  orca agent list --worktree path:${home}: ${agentsAt(home)}`,
    `  orca terminal read --terminal ${handle}:`,
    `    ${shownIn(handle)}`,
  ].join('\n');
}

/** A letter to the session from `from`, the kit's own way, with --json, which must exit `status`: the kit's answer. */
function send(bots, from, subject, status) {
  return obkJson(['message', 'send', '--bots', bots, '--to', `${BOT}/${SESSION}`, '--from', from, '--subject', subject, '--text', BODY], status);
}

/** The letters in the Run `id` with one of `subjects`, read only. */
const lettersWith = (id, subjects) => inboxLetters(ORCA, { terminal: `run:${id}`, limit: 50 }).filter((letter) => subjects.includes(letter.subject));

// ------------------------------------------------------------- the test

test('an agy session gets its mailbox at its first message check in its own tab, and a letter to it is refused until then', async (t) => {
  deadline = Date.now() + TOTAL_MS;
  const before = {
    handles: new Set(allTerminals().map((terminal) => terminal.handle)),
    setups: new Set(allSetups().map((setup) => setup.id)),
    runs: new Set(allRuns().map((run) => run.id)),
  };

  const bots = await realpath(await mkdtemp(path.join(os.tmpdir(), 'obk-system-agy-mail-')));
  const homeOf = (bot) => path.join(bots, 'bots', bot);
  const homes = [BOT_FATHER, BOT].map(homeOf);
  const home = homeOf(BOT);

  // Registered before anything is created, so it runs however this test ends.
  t.after(async () => {
    // Only this test's own tabs are closed. A tab it did not create at one of
    // its homes is not its to close: that project and the bots folder stay
    // where they are, and the test fails naming the tab (review of PR #425).
    const { closed, foreign } = guard.closeOwnAt(placesOf(homes, allSetups(), bots));
    const held = new Set(foreign.map((one) => one.home));
    let deleted = 0;
    const failedDeletes = [];
    for (const setup of projectsInBots(allSetups(), bots)) {
      if (before.setups.has(setup.id) || held.has(setup.path)) continue;
      try {
        await deleteOwnProject(setup, bots);
        deleted += 1;
      } catch (error) {
        failedDeletes.push(`${setup.path}: ${error.message}`);
      }
    }
    // Orca's sidebar keeps a deleted project's row until its window is rebuilt (#343).
    if (deleted > 0 && !(await reloadWindow())) t.diagnostic(RELOAD_LINE);
    assert.deepEqual(foreign, [], `tabs this test did not create are open at its homes, so it closed only its own and left those projects and ${bots} in place`);
    await removeBotsFolderAndSiblings(bots);

    const { closedNotOurs, goneElsewhere } = guard.verdict(before.handles);
    assert.deepEqual(closedNotOurs, [], 'this test closed tabs it did not create');
    if (goneElsewhere.length > 0) t.diagnostic(`tabs open before this test and closed elsewhere meanwhile: ${goneElsewhere.join(', ')}`);
    for (const each of homes) {
      assert.deepEqual(await terminalsAfterClosing(each, closed), [], `this test left tabs behind in ${each}`);
    }
    assert.deepEqual(failedDeletes, [], 'projects this test could not remove, left in Orca');
  });

  // ---------------------------------------------------------------------------
  // 1. The fleet: the folder seeded as `obk init` seeds it, with no Bot Father
  // brought up, and one agy bot with one session. Its start prompt names the
  // one command it runs: this checkout's own check, by full paths.
  for (const [what, value] of [['node', process.execPath], ['the kit\'s CLI', cliEntry], ['the bots folder', bots]]) {
    assert.ok(!/[\s'"\\$`]/.test(value), `the premise: the path of ${what} has no space or quote, so the start prompt can name it as it is: ${value}`);
  }
  const check = `${process.execPath} ${cliEntry} message check --bots ${bots}`;
  const prompt = 'You are a session of a system test and you own nothing.'
    + ` Run exactly this one shell command, once, and wait for it to finish: ${check}`
    + ' Then stop. Run no other command, read or write no file, and say nothing more.';

  initBots(bots, 'claude');
  obkJson(['bot', 'create', '--bots', bots, '--name', BOT, '--harness', 'agy', '--charter', `${BOT} exists for one system test run and owns nothing.`]);
  obkJson(['session', 'add', '--bots', bots, '--bot', BOT, '--name', SESSION, '--model', MODEL, `--prompt=${prompt}`]);
  assert.equal(sessionIn(home, SESSION).mailbox, undefined, 'the premise: the book holds no mailbox for the session before it is up');

  // ---------------------------------------------------------------------------
  // 2a. Before `obk up`: a letter to the session is refused, with a reason that
  // names the session and its mailbox. No Run for the session appears.
  gateStillOpen('the letter before obk up');
  const beforeUp = send(bots, FATHER_SENDER, BEFORE_UP, 1);
  t.diagnostic(`step 2a: the letter before obk up was answered: ${JSON.stringify(beforeUp)}`);
  assert.equal(beforeUp.sent, false, `step 2a: the letter before obk up is not sent: ${JSON.stringify(beforeUp)}`);
  assert.ok(String(beforeUp.trouble ?? '').includes(`${BOT}/${SESSION}`), `step 2a: the reason names the session ${BOT}/${SESSION}: ${JSON.stringify(beforeUp.trouble)}`);
  assert.match(String(beforeUp.trouble ?? ''), /mailbox/i, `step 2a: the reason names the session's mailbox: ${JSON.stringify(beforeUp.trouble)}`);
  assert.deepEqual(newRunsOfSession(before.runs), [], `step 2a: no Run with the objective ${OBJECTIVE} appeared`);
  assert.equal(sessionIn(home, SESSION).mailbox, undefined, 'step 2a: and the book still holds no mailbox for the session');

  // ---------------------------------------------------------------------------
  // 3. `obk up`: Orca is asked to start the session, in one tab.
  gateStillOpen(`obk up of ${BOT}/${SESSION}`);
  const upAt = Date.now();
  const upAnswer = obkJson(['up', '--bots', bots, '--bot', BOT, '--session', SESSION]);
  const up = tabOf(upAnswer, SESSION);
  assert.equal(up.created, true, `step 3: obk up opened the session's tab: ${JSON.stringify(up)}`);
  const handle = up.terminal;
  const tabId = up.tabId;
  assert.equal(typeof handle, 'string', `step 3: obk up named the tab's terminal: ${JSON.stringify(up)}`);

  // 2b. Right after `obk up`, before the session has run its check: refused
  // the same way, unless the session was faster than the test.
  const heldAtUp = sessionIn(home, SESSION);
  if (typeof heldAtUp.mailbox === 'string') {
    t.diagnostic(`step 2b: NOT JUDGED. The book already held the mailbox ${heldAtUp.mailbox} when obk up had answered, so no letter was sent before the session's check.`);
  } else {
    gateStillOpen('the letter right after obk up');
    const beforeCheck = send(bots, FATHER_SENDER, BEFORE_CHECK, 1);
    t.diagnostic(`step 2b: the letter right after obk up, ${Date.now() - upAt} ms after obk up began, was answered: ${JSON.stringify(beforeCheck)}`);
    assert.equal(beforeCheck.sent, false, `step 2b: the letter before the session's check is not sent: ${JSON.stringify(beforeCheck)}`);
    const said = String(beforeCheck.trouble ?? '');
    const heldNow = sessionIn(home, SESSION);
    if (!said.includes(`${BOT}/${SESSION}`) && typeof heldNow.mailbox === 'string') {
      t.diagnostic(`step 2b: NOT JUDGED. The session got its mailbox ${heldNow.mailbox} while the letter went, so the kit refused it for the sender instead: ${said}`);
    } else {
      assert.ok(said.includes(`${BOT}/${SESSION}`), `step 2b: the reason names the session ${BOT}/${SESSION}: ${JSON.stringify(said)}`);
      assert.match(said, /mailbox/i, `step 2b: the reason names the session's mailbox: ${JSON.stringify(said)}`);
    }
  }

  // One tab, and it is the session's: the only tab Orca lists at the bot home.
  const atHome = terminalsAt(home);
  t.diagnostic(`step 3: the tab ${handle}: ${listedWords(handle)}`);
  assert.deepEqual(atHome.map((terminal) => terminal.handle), [handle], `step 3: the session's tab is the only tab at ${home}: ${JSON.stringify(atHome)}`);

  // The session runs its check in its own tab, and the book then holds its mailbox.
  const mailbox = await until(
    `step 3: the book to hold a mailbox for ${BOT}/${SESSION}, which the session's own check in its tab makes`,
    MAILBOX_MS,
    async () => {
      const held = sessionIn(home, SESSION).mailbox;
      return typeof held === 'string' && held !== '' ? held : undefined;
    },
    () => whatIsUp(home, handle),
  );
  const held = sessionIn(home, SESSION);
  t.diagnostic(`step 3: the book held the mailbox ${mailbox} ${Math.round((Date.now() - upAt) / 1000)} s after obk up began; the book's entry: ${JSON.stringify(held)}`);
  t.diagnostic(`step 3: the tab once the mailbox was there:\n    ${shownIn(handle)}`);

  // ---------------------------------------------------------------------------
  // 4. The Run, through Orca, read only: it exists, and its coordinator is the
  // session's own tab, which the book holds.
  assert.equal(held.tab, tabId, `step 4: the book holds the session's tab ${tabId}, which obk up answered: ${JSON.stringify(held)}`);
  const run = runRecord(ORCA, mailbox);
  t.diagnostic(`step 4: orca orchestration run-show --id ${mailbox}: objective ${JSON.stringify(run.objective ?? null)}, coordinator_handle ${JSON.stringify(run.coordinator_handle ?? null)}`);
  assert.equal(run.id, mailbox, `step 4: Orca has the Run ${mailbox}: ${JSON.stringify(run)}`);
  assert.equal(run.coordinator_handle, handle, `step 4: the Run ${mailbox} is bound to the session's own tab ${handle}: ${JSON.stringify(run)}`);

  // Nothing that was refused reached it.
  assert.deepEqual(lettersWith(mailbox, [BEFORE_UP, BEFORE_CHECK]).map((letter) => letter.subject), [], `step 4: the Run ${mailbox} holds none of the letters that were refused`);

  // The road a letter to the session now takes, by the kit's lookup, which
  // reads the book and sends nothing: the Orca mailbox, to that Run.
  const road = obkJson(['message', 'to', '--bots', bots, '--to', `${BOT}/${SESSION}`, '--from', FATHER_SENDER]);
  t.diagnostic(`step 4: obk message to answered: ${JSON.stringify(road)}`);
  assert.equal(road.trouble, undefined, `step 4: the lookup gives no reason to refuse a letter to the session now: ${JSON.stringify(road)}`);
  assert.equal(road.transport, 'orca', `step 4: a letter to the session goes by the Orca mailbox: ${JSON.stringify(road)}`);
  assert.equal(road.address, `run:${mailbox}`, `step 4: to the session's Run, the one the book names: ${JSON.stringify(road)}`);

  // ---------------------------------------------------------------------------
  // 5. The bot retired: the kit has Orca close its tab. No tab of the test's
  // is left in Orca's list.
  const retired = obkJson(['retire', '--bots', bots, '--bot', BOT]);
  guard.closedByKit(retired.closed);
  t.diagnostic(`step 5: obk retire closed ${JSON.stringify(retired.closed ?? null)}; processes ${JSON.stringify(retired.processes ?? null)}`);
  const left = await terminalsAfterClosing(home, [handle]);
  assert.deepEqual(left.map((terminal) => terminal.handle), [], `step 5: Orca lists no tab at ${home} after the retire`);
  assert.equal(allTerminals().some((terminal) => terminal.handle === handle), false, `step 5: Orca lists the session's tab ${handle} nowhere after the retire: ${listedWords(handle)}`);
});
