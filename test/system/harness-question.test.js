// A system test: the mail interrupt and a harness's own question, against the real
// Codex in the real Orca on this machine (#329). Run it alone with
// `npm run test:system -- --yes test/system/harness-question.test.js`;
// `npm test` cannot, and no CI machine could.
//
// What it is the live check for. Codex 0.156.1 drew its update offer just as a
// line was typed into its tab with a return; the return took the default,
// "Update now", and Codex updated the machine. Orca did not report that screen:
// `terminal wait --for tui-idle` answered ok and satisfied, with no
// `blockedReason`, and the kit's nudge trusted only that. So the kit now reads
// the screen itself before it types, and a harness's own question on it stops
// the nudge. Since #555 the kit types no mail line; the one key mail types is
// the Escape of `obk message send --interrupt`, through the same gate, and an
// Escape into the menu is expected to close it (not seen live). So the send
// here asks for the interrupt.
//
// An update offer cannot be brought up on demand, so this uses a harness
// question the test can bring up in its own tab: Codex's `/new` menu, "Where
// should the new conversation run?", which Orca reports the same way, no reason
// and the tab idle (seen on a screen recording, session-identity.test.js).
// With the menu up, `obk message send --interrupt` to that session must answer
// that nothing was typed and why, and afterwards no line of the kit's is in the
// tab. Whether the menu is still up afterwards is printed, not judged: under R1
// of the request notice-idle-or-working (#859, #864), Orca does not hold its
// own notice while a Codex menu or question is on the screen, so Orca's notice
// can answer the menu. That is a known limit of Orca's, not a key of the kit's.
// Then the test answers its own menu when it is still up, and cleans up.
//
// Two things about today's Orca (1.4.212) shape how the test gets there, both
// seen live. After Codex's folder trust is answered, Orca goes on naming
// `agent-trust-workspace` for the tab until something redraws its screen, so
// the test's own wait goes by the screen and only reports Orca's reason. And
// while Orca names a reason it refuses any line sent with `--enter`, so the
// test presses keys instead: the text, then a return on its own.
//
// The fake Orca cannot say any of this: whether the kit's look at a real
// screen sees a real menu, and whether a line it held back really stayed out
// of the tab.
//
// The machine it runs on is someone's working machine, with their own tabs
// open. So this test, like the others beside it:
//
//   - works in a throwaway bots folder under the system temp directory;
//   - writes down every terminal and workspace Orca already had, before it
//     creates anything;
//   - touches only what it created, matched by handle and by workspace path;
//   - types only into its own Codex tab, and answers only the menu it brought
//     up itself;
//   - closes its own tabs one by one (`--terminal <handle> --tab`) and then
//     deletes its own workspaces, whatever happened, and checks afterwards that
//     it closed no tab it did not create.
//
// `orca terminal close --worktree … --all` is never run here, and the helper
// below refuses to run it at all.
//
// One thing it cannot clean up, as messaging.test.js says of itself: the Run
// mailboxes. Orca has no `run-delete`, so each run of this file leaves the Runs
// `up` made behind, named `obk <bot>/<session>`, holding the one message this
// test sent, for a bots folder that no longer exists.
//
// **Nobody answers anything by hand.** A bot folder nobody has opened before
// asks questions before the harness is running in it, and this test answers
// none of them but its own menu: answering them is the caller's job and not
// the kit's (PRD 6.5). It ran with nobody at the screen on 2026-11-24 and got
// past every first-run screen.
// The Codex session is given its folder's trust at launch (#240,
// test/helpers/codex-trust.js), so Codex asks neither its folder trust nor its
// hooks review, and writes nothing about this folder into the user's own
// ~/.codex/config.toml; its update offer is off for the run (#581). Bot
// Father's Claude tab asks its folder trust, which nothing here waits on. Every
// wait says what the tab is showing when it runs out of patience, so a run left
// alone names the screen that stopped it.
//
// It takes a minute or two: one real harness, one start prompt, one menu.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from '../helpers/system.js';
import { setTimeout } from 'node:timers/promises';

import { cliEntry } from '../helpers/cli.js';
import { codexTrustArgs } from '../helpers/codex-trust.js';
import { waitingOn } from '../helpers/screens.js';
import { tabGuard } from '../helpers/tab-guard.js';
import { withBotFatherOff } from '../helpers/remote-control-off.js';
import { deleteOwnProject, placesOf, projectsInBots } from '../helpers/own-project.js';
import { RELOAD_LINE, reloadWindow } from '../../src/orca.js';

/**
 * Remove the throwaway bots folder and everything the kit made beside it:
 * `<bots>.prompts`, where a session's start prompt goes, is a sibling of the
 * bots folder and not a child of it (PRD 6.3).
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

/** The Orca CLI that works for a normal user (tech notes, section 1). */
const ORCA = process.env.OBK_ORCA || '/Applications/Orca.app/Contents/Resources/bin/orca';

/**
 * How long a tab is given to be ready for a line. A first run has screens on it
 * and a person answering them, so this waits rather than races.
 */
const READY_MS = 180000;

/**
 * How long the test watches the tab after the send before it looks for a line
 * of the kit's and whether the menu is still up. A line the kit had typed would
 * be in the tab by the time `obk` answered; this is for the screen to catch up
 * with it.
 */
const SETTLE_MS = 5000;

/**
 * Ask Orca something and read its JSON. Never the blanket close, on any road.
 * Every tab it closes is counted as this test's, for the check at the end (#246).
 */
const guard = tabGuard(ORCA);
const { orca } = guard;

/** Every terminal Orca knows about right now. */
function allTerminals() {
  const answer = orca(['terminal', 'list']);
  assert.equal(answer.ok, true, `orca terminal list failed: ${JSON.stringify(answer.error)}`);
  return answer.result.terminals;
}

/** The terminals in one workspace, by the path they were opened in. */
const terminalsAt = (home) => allTerminals().filter((terminal) => terminal.worktreePath === home);

/**
 * The tabs Orca lists at `home` once it has caught up with what was closed:
 * `terminal close` answers ok before `terminal list` stops reporting the tab,
 * so the listing is read again until the closed tabs are out of it. By handle,
 * which stays the same while Orca lists a tab as orphaned (#187).
 */
async function terminalsAfterClosing(home, closed, within = 5000) {
  const until = Date.now() + within;
  let left = terminalsAt(home);
  while (left.some((terminal) => closed.includes(terminal.handle)) && Date.now() < until) {
    await setTimeout(250);
    left = terminalsAt(home);
  }
  return left;
}

/** Every workspace Orca knows about right now. */
function allSetups() {
  const answer = orca(['project', 'setups']);
  assert.equal(answer.ok, true, `orca project setups failed: ${JSON.stringify(answer.error)}`);
  return answer.result.setups;
}

/**
 * Run this checkout's `obk`, by its full path. The `obk` on PATH is the
 * published release this machine uses, not the code under test (#217).
 */
function obk(args) {
  const done = spawnSync(process.execPath, [cliEntry, ...args], { encoding: 'utf8', cwd: os.tmpdir() });
  assert.equal(done.error, undefined, `could not run \`obk\`: ${done.error?.message}`);
  // The owner reads this output. Orca's word for a workspace must not be in it.
  assert.ok(!/worktree/i.test(done.stdout + done.stderr), `obk said "worktree": ${done.stdout}${done.stderr}`);
  return done;
}

/** Run `obk ... --json` and read the answer it printed. */
function obkJson(args) {
  const done = obk([...args, '--json']);
  assert.equal(done.status, 0, `obk ${args.join(' ')} failed: ${done.stdout}${done.stderr}`);
  try {
    return guard.openedByKit(JSON.parse(done.stdout));
  } catch {
    assert.fail(`obk ${args.join(' ')} --json did not print JSON: ${done.stdout}`);
  }
}

/** The entry for one tab in an `obk --json` answer. */
function tabOf(answer, name) {
  const found = (answer.tabs ?? []).filter((entry) => entry.name === name);
  assert.equal(found.length, 1, `one entry should be the ${name} tab, got: ${JSON.stringify(answer.tabs)}`);
  return found[0];
}

/**
 * Keep asking until `look` gives something other than undefined, or the time
 * runs out. `note` is added to the message when it does, so a run left alone
 * says which screen was waiting rather than only that it waited.
 */
async function until(what, within, look, note = () => '') {
  const stop = Date.now() + within;
  for (;;) {
    const found = await look();
    if (found !== undefined) return found;
    assert.ok(Date.now() < stop, `gave up waiting for ${what} after ${within}ms.${note()}`);
    await setTimeout(1000);
  }
}

/** Everything the tab is rendering right now, as one piece of text to look through. */
function screenOf(handle) {
  const answer = orca(['terminal', 'read', '--terminal', handle, '--screen']);
  return answer.ok === true ? JSON.stringify(answer.result) : '';
}

/**
 * What the tab is showing, for the message of a wait that ran out: Orca's own
 * word for whatever is waiting to be answered when it gave one, and then the
 * screen itself.
 */
function whatIsUp(handle) {
  const answer = orca(['terminal', 'wait', '--terminal', handle, '--for', 'tui-idle', '--timeout-ms', '2000']);
  const blocked = answer.ok === true ? answer.result?.wait?.blockedReason : undefined;
  return [
    blocked === undefined ? '' : ` Orca says the tab is waiting on: ${blocked}.`,
    ' This test answers nothing a tab asks but its own menu; answer it in Orca and run again.',
    `\n  orca terminal read --terminal ${handle} --screen\n  ${screenOf(handle).slice(0, 2000)}`,
  ].join('');
}

/**
 * Wait until the tab will take a line: a TUI is up, and its screen shows no
 * question of the harness's own (helpers/screens.js, `waitingOn`). The screen
 * decides; what Orca names is only reported when the wait runs out.
 *
 * Seen live on Orca 1.4.212 with Codex 0.157.1: once Codex's folder trust was
 * answered, `tui-idle` went on naming `agent-trust-workspace` through the idle
 * input line and a finished turn, and let go only when `/new` redrew the
 * screen. A wait that trusted that reason never passed, with nothing on the
 * screen but the idle input line. Codex's first-run screens are numbered lists
 * the screen check sees, Orca's reason or not; one it would not see is for the
 * person attending this run.
 */
async function readyForAQuestion(handle, within = READY_MS) {
  await until(
    `${handle} to be past the questions of its own`,
    within,
    async () => {
      const answer = orca(['terminal', 'wait', '--terminal', handle, '--for', 'tui-idle', '--timeout-ms', '5000']);
      if (answer.ok !== true) return undefined;
      return waitingOn(orca, handle) === undefined ? true : undefined;
    },
    () => `${waitingOn(orca, handle) ?? ''}${whatIsUp(handle)}`,
  );
}

/** How long the tab is given to take a key in before the return that goes after it. */
const KEY_GAP_MS = 1000;

/**
 * Press keys in the test's own tab: `text`, then a return as a send of its own,
 * neither with `--enter`. Orca's gate refuses a line sent with `--enter` while
 * it names a reason, stale or not (`agent_prompt_blocked`, seen live), and
 * lets through one sent without it. On Codex a return inside the text lands in
 * the draft rather than sending it, so the return goes alone, a moment later.
 * Seen live on Codex 0.157.1: `/new`, then a return, brought up its menu.
 */
async function pressIn(handle, text) {
  for (const keys of [text, '\r']) {
    const sent = orca(['terminal', 'send', '--terminal', handle, '--text', keys]);
    assert.equal(sent.ok, true, `typing ${JSON.stringify(keys)} into ${handle} failed: ${JSON.stringify(sent.error)}.${whatIsUp(handle)}`);
    await setTimeout(KEY_GAP_MS);
  }
}

/**
 * What Codex asks as soon as `/new` is typed, before the new conversation
 * starts: seen on a screen recording on 0.156.1 (quoted in
 * session-identity.test.js), and captured on 0.157.1 with a footer under it
 * (helpers/screens.js, CODEX_NEW_MENU):
 *
 *       Where should the new conversation run?
 *     › 1. Current checkout  Keep using the current working directory
 *       2. New worktree      Create an isolated managed checkout
 *       enter select · esc back
 */
const WHERE_TO_RUN = 'Where should the new conversation run?';

/** How long one `/new` is given to bring its menu up before the test tries again. */
const MENU_MS = 10000;

/**
 * Bring up Codex's `/new` menu in the test's own tab, and come back once it is
 * on the screen.
 *
 * Codex refuses `/new` while a turn is running: seen live on 0.157.1, typed
 * while the start prompt's turn was still going, it answered "'/new' is
 * disabled while a task is in progress" and cleared its input line. And Orca's
 * `tui-idle` answered ok all the while, as it can for a busy Codex (tech notes,
 * section 1), so nothing here can tell that the turn is over before trying. So
 * it tries: `/new`, then up to MENU_MS to see the menu, and again while it has
 * not come. It presses nothing while the menu is up, since a return would
 * answer it, nor while another question of Codex's own is on the screen, which
 * is for the person attending this run.
 */
async function bringUpNewMenu(handle) {
  await readyForAQuestion(handle);
  const asking = () => screenOf(handle).includes(WHERE_TO_RUN);
  let tries = 0;
  let lastTry = 0;
  await until(
    `${handle} to ask where the new conversation should run`,
    READY_MS,
    async () => {
      if (asking()) return true;
      if (Date.now() < lastTry + MENU_MS || waitingOn(orca, handle) !== undefined) return undefined;
      await pressIn(handle, '/new');
      tries += 1;
      lastTry = Date.now();
      return undefined;
    },
    () => ` \`/new\` was tried ${tries} times. This needs Codex's \`/new\` menu, seen on 0.156.1 and 0.157.1; a Codex`
      + ` that starts the new conversation without asking cannot run this test.${waitingOn(orca, handle) ?? ''}${whatIsUp(handle)}`,
  );
}

/** The Codex bot the test brings up, and the kit's word for a tab showing a harness's own question. */
const BOT = { name: 'question-codex', display: 'Question Codex' };
const QUESTION = 'question-on-screen';

/**
 * A word only the message's subject carries. Seen anywhere on the screen after
 * the send, it means a line of the kit's went in.
 */
const SUBJECT_WORD = 'KESTREL-5150';

test('a mail interrupt types nothing into a tab whose harness is asking its own question, and says so', async (t) => {
  const before = {
    handles: new Set(allTerminals().map((terminal) => terminal.handle)),
    setups: new Set(allSetups().map((setup) => setup.id)),
  };

  const bots = await realpath(await mkdtemp(path.join(os.tmpdir(), 'obk-system-question-')));
  const homeOf = (bot) => path.join(bots, 'bots', bot);
  const homes = ['bot-father', BOT.name].map(homeOf);

  // Registered before anything is created, so it runs however this test ends.
  t.after(async () => {
    // Only this test's own tabs are closed. A tab it did not create at one of
    // its homes is not its to close: that project and the bots folder stay
    // where they are, and the test fails naming the tab (#426).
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
    // Orca's sidebar keeps a deleted project's row until its window is
    // rebuilt (#343): the kit's own reload, as after a retire.
    if (deleted > 0 && !(await reloadWindow())) t.diagnostic(RELOAD_LINE);
    assert.deepEqual(foreign, [], `tabs this test did not create are open at its homes, so it closed only its own and left those projects and ${bots} in place`);
    await removeBotsFolderAndSiblings(bots);

    // The point of all the care above: this test closed no tab but its own. A
    // tab open before it and gone now that it did not close was closed by
    // someone else on this shared machine, so that is said, not failed (#246).
    const { closedNotOurs, goneElsewhere } = guard.verdict(before.handles);
    assert.deepEqual(closedNotOurs, [], 'this test closed tabs it did not create');
    if (goneElsewhere.length > 0) t.diagnostic(`tabs open before this test and closed elsewhere meanwhile: ${goneElsewhere.join(', ')}`);
    for (const home of homes) {
      assert.deepEqual(await terminalsAfterClosing(home, closed), [], `this test left tabs behind in ${home}`);
    }
    assert.deepEqual(failedDeletes, [], 'projects this test could not remove, left in Orca');
  });

  obkJson(withBotFatherOff(['init', '--bots', bots, '--harness', 'claude']));
  obkJson([
    'bot', 'create', '--bots', bots, '--name', BOT.name, '--harness', 'codex',
    '--charter', `${BOT.display} exists for one system test run and owns nothing.`,
  ]);
  obkJson([
    'session', 'add', '--bots', bots, '--bot', BOT.name, '--name', 'daily',
    '--prompt=You are a system test\'s bot and you own nothing. Do not run any command, read or write'
    + ' any file, or use any tool. Say nothing now and wait.',
    ...codexTrustArgs(bots),
  ]);

  const entry = tabOf(obkJson(['up', '--bots', bots, '--bot', BOT.name]), 'daily');
  assert.equal(entry.created, true);
  assert.equal(
    entry.harnessStarted,
    true,
    `no codex came up in ${entry.title}: look at it with \`orca terminal read --terminal ${entry.terminal} --screen\``,
  );
  const handle = entry.terminal;

  // 1. The question, brought up by the test in its own tab, once the tab is
  //    past its first-run screens and its start prompt.
  await bringUpNewMenu(handle);

  // The premise: Orca names no reason for this menu, as it named none for the
  // update offer. With a reason from Orca, the kit's old guard would have held
  // the interrupt back too, and this run would show nothing about the new one.
  const look = orca(['terminal', 'wait', '--terminal', handle, '--for', 'tui-idle', '--timeout-ms', '5000']);
  assert.equal(
    look.result?.wait?.blockedReason,
    undefined,
    `the premise: Orca should name no reason for the menu, and named ${look.result?.wait?.blockedReason}.${whatIsUp(handle)}`,
  );

  // 2. Mail for the session while its menu is up, with --interrupt. It is
  //    queued, no Escape goes into the tab, and the answer says why.
  const sent = obkJson([
    'message', 'send', '--bots', bots, '--to', `${BOT.name}/daily`, '--from', 'bot-father/daily',
    '--subject', `the question guard ${SUBJECT_WORD}`, '--text', 'Nothing to do; this only checks the interrupt.', '--interrupt',
  ]);
  assert.equal(sent.sent, true, `the message should be in the mailbox: ${JSON.stringify(sent)}`);
  assert.equal(sent.interrupted, false, `no Escape should have been typed into a tab with a menu up: ${JSON.stringify(sent)}`);
  assert.ok(
    typeof sent.interruptTrouble === 'string' && sent.interruptTrouble.includes(QUESTION),
    `the answer should say the tab is waiting on a question: ${JSON.stringify(sent)}`,
  );

  // 3. No line of the kit's is in the tab: the message's subject is nowhere on
  //    the screen. Whether the menu is still up is printed, not judged: Orca's
  //    own notice can answer it (R1 of notice-idle-or-working, a known limit).
  //    Orca's notice names no subject, so it cannot put the word there.
  await setTimeout(SETTLE_MS);
  const screen = screenOf(handle);
  assert.ok(!screen.includes(SUBJECT_WORD), `no line of the kit's should be in the tab: ${screen.slice(0, 3000)}`);
  t.diagnostic(screen.includes(WHERE_TO_RUN)
    ? `after ${SETTLE_MS} ms the menu was still up: nothing answered it`
    : `after ${SETTLE_MS} ms the menu was gone: the kit typed nothing (interrupted: false), so Orca's own notice is the likely key (R1, a known limit). The screen:\n  ${screen.slice(0, 3000)}`);

  // 4. The test answers its own menu with keys, as it brought it up, when it is
  //    still up: `1`, then a return on its own. Should the `1` already take the
  //    choice, the return lands in the new conversation's empty input line,
  //    which should send nothing (not seen live). Then it waits for the menu to
  //    go. When the menu is gone already, it presses nothing: a `1` and a
  //    return would go to Codex as a line of its own.
  if (screenOf(handle).includes(WHERE_TO_RUN)) {
    await pressIn(handle, '1');
    await until(
      `${handle} to start the new conversation`,
      READY_MS,
      async () => (screenOf(handle).includes(WHERE_TO_RUN) ? undefined : true),
      () => whatIsUp(handle),
    );
  } else {
    t.diagnostic('the menu was gone before the test answered it, so the test pressed nothing');
  }
});
