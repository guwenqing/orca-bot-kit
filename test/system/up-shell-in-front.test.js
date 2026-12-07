// A system test: `obk up` on a session whose booked tab is open with only the
// tab's shell in front (#886), against the real Claude Code in the real Orca on
// this machine. Run it with `npm run test:system`; `npm test` cannot, and no CI
// machine could.
//
// The requirement, from the README: "A session whose tab is open with only the
// tab's shell in front is not running: its harness quit or crashed. `obk up`
// types nothing into that tab. It says that the session is not running, names
// the `obk restart … --session` that brings it back in a new tab, and exits
// with 1." The fake Orca of `test/up-shell-in-front.test.js` holds each part of
// that on a faked front; this file holds it on a real one: a Claude Code the
// kit started, ended with `/exit`, with the tab's real login shell in front.
//
//   1. The kit brings one session up; the book learns its conversation, and
//      the conversation has a turn, so a resume has something to pick up (#295).
//      The turn gives it a passphrase, which exists nowhere but in that
//      conversation.
//   2. The contrast: with Claude Code in front, `up` finds the tab, says
//      nothing of "not running", names no restart, and exits 0.
//   3. Its Claude Code is ended with `/exit`, and the tab's shell is in front.
//   4. `up`, as JSON and then plain: each exits 1; the session's entry is the
//      same tab, not created, with a `notRunning` reason; the plain report says
//      `not running: … Nothing was typed into it.` under the session's tab and
//      names `<cli> restart --bots <bots> --bot <bot> --session daily`. Orca
//      still lists the one old tab at the bot's folder and no other; the book
//      still holds it; and nothing was typed into it: the same shell stays in
//      front with nothing started in front of it, and the tab's screen shows no
//      row it did not show before.
//   5. The restart it named brings the session back in a new tab, on the same
//      conversation, with Claude Code running it; and the session in the new
//      tab answers with the passphrase, in a form nobody wrote down. Only a
//      harness that is up, ready and holding that conversation can do that,
//      so the session has recovered, not only started (restart.test.js has
//      the same proof).
//
// What it cannot know live: that nothing at all reached the tab's input. A
// line typed into the shell shows on the screen, and a line run starts a
// process in front, and those two are what is read; a key that changes neither
// would go unseen. The fake Orca's test reads every send the kit makes.
//
// The machine it runs on is someone's working machine, with their own tabs open.
// So this test, like the ones beside it:
//
//   - works in a throwaway bots folder under the system temp directory;
//   - writes down every terminal and workspace Orca already had, before it
//     creates anything;
//   - touches only what it created, matched by handle and by workspace path;
//   - closes its own tabs one by one (`--terminal <handle> --tab`) at the end,
//     then deletes its own workspaces; the one tab the kit's restart closes is
//     the session's own, and is checked where the restart runs;
//   - checks afterwards that it closed no tab it did not create;
//   - signals no process: a process is only ever looked at, with `ps -p <pid>`,
//     one pid at a time, and a harness is ended with `/exit` or with its tab.
//
// `orca terminal close --worktree … --all` is never run here, and the helper
// below refuses to run it at all.
//
// It is slow: a real agent, one answer, a quit and a resume. Minutes.
//
// **It answers two screens itself, in its own Claude tabs, and waits on no
// person.** A bot folder nobody has opened before asks questions before the
// harness is running in it, and answering them is the caller's job and not the
// kit's (PRD 6.5). This test is that caller for its own throwaway tabs. It
// answers two first-run screens of Claude Code itself, in each `Shell Front
// daily` tab it brought up, the one before the quit and the one the restart
// opens after it (see `answerScreens`):
//
//   - Claude Code's folder trust, at most once in each of those tabs, only when
//     helpers/claude-trust.js `claudeTrustAt` (#558) takes it: the plain trust,
//     or the one that pre-approves exactly the kit's default rules for this
//     throwaway bots folder, as the folder's own .claude/settings.json allows
//     them. The selection starts on `No, exit`, so the answer is a down-arrow
//     and then return (`\x1b[B\r`), sent as one payload with no `--enter`. The
//     tab after the restart is the same folder, so it should come straight up.
//   - "Teach auto mode about your environment?", Claude Code 2.1.283's form
//     after a session's first turn, at most once in a tab, only when it is the
//     captured form (helpers/screens.js `onlyTeachFormOf`): Esc, never
//     Continue, since a return presses Continue (#416); then the form gone and
//     autoModeEnvSetup as it was in the .claude.json of the session's own
//     config folder, which Claude Code's registry of live sessions names
//     (helpers/teach-record.js `sessionRecordFiles`, #738).
//
// A screen the helpers refuse, either screen asked again in the same tab, and
// every other question in those tabs (helpers/screens.js `questionOn`) stop
// the run at once, with the screen in the failure message, and are never
// answered. An offer to update Claude Code is one of them: it would update
// Claude Code for the whole machine (#618). Bot Father's tabs are left alone:
// `Bot Father daily` may sit on its own trust question, nothing is asked of Bot
// Father here, and nothing waits on it. Nothing is answered in the tab while
// its shell is in front: that is the tab this test checks nothing reaches.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from '../helpers/system.js';
import { setTimeout } from 'node:timers/promises';
import { parse } from 'yaml';

import { cliEntry, spellingsOf } from '../helpers/cli.js';
import { linesUnder } from '../helpers/shell-ready.js';
import { claudeRegistries, claudeRegistryEntries } from '../helpers/live-claude-registry.js';
import { claudeTrustAt, trustScreenMet } from '../helpers/claude-trust.js';
import { onlyTeachFormOf, questionOn, waitingOn } from '../helpers/screens.js';
import { autoModeState, sessionRecordFiles } from '../helpers/teach-record.js';
import { tabGuard } from '../helpers/tab-guard.js';
import { RC_OFF, withBotFatherOff } from '../helpers/remote-control-off.js';
import { deleteOwnProject, placesOf, projectsInBots } from '../helpers/own-project.js';
import { RELOAD_LINE, reloadWindow } from '../../src/orca.js';

/**
 * Remove the throwaway bots folder and everything the kit made beside it:
 * `<bots>.prompts`, `<bots>.locks` and the rest are siblings of the bots folder,
 * not children of it (PRD 6.3).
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

/** How long a real agent is given to answer a question before the test gives up on it. */
const ANSWER_MS = 240000;

/** How long the kit's hook is given to have written the book after a session starts. */
const HOOK_MS = 60000;

/** How long a tab is given to be ready for a question, this test answering its first-run screens included (see `answerScreens`). */
const READY_MS = 180000;

/**
 * How long the tab is watched after the two `up` runs for anything the kit
 * typed to show: a row on the screen, or a process in front of the shell. A
 * typed launch line would show before `up` returns, since `up` waits on the
 * harness it starts; this is this test's own margin on top, not a number the
 * kit has. The watch ends at once on the first change it sees.
 */
const WATCH_MS = 10000;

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
 * `terminal close` answers ok before `terminal list` stops reporting the tab.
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
  assert.ok(!/worktree/i.test(done.stdout + done.stderr), `obk said "worktree": ${done.stdout}${done.stderr}`);
  return done;
}

/**
 * Read the JSON an `obk ... --json` run printed, whatever it exited with. A
 * tab it says it opened is this test's own, so the teardown closes it.
 */
function jsonOf(done, args) {
  try {
    return guard.openedByKit(JSON.parse(done.stdout));
  } catch {
    return assert.fail(`obk ${args.join(' ')} --json did not print JSON: ${done.stdout}${done.stderr}`);
  }
}

/** Run `obk ... --json`, insist it exited 0, and read the answer it printed. */
function obkJson(args) {
  const done = obk([...args, '--json']);
  assert.equal(done.status, 0, `obk ${args.join(' ')} failed: ${done.stdout}${done.stderr}`);
  return jsonOf(done, args);
}

/** The entry for one tab in an `obk --json` answer. */
function tabOf(answer, name) {
  const found = (answer.tabs ?? []).filter((entry) => entry.name === name);
  assert.equal(found.length, 1, `one entry should be the ${name} tab, got: ${JSON.stringify(answer.tabs)}`);
  return found[0];
}

/** What the book says about one session right now. */
async function sessionIn(home, name) {
  const book = parse(await readFile(path.join(home, 'sessions.yaml'), 'utf8')) ?? {};
  return book.sessions?.[name] ?? {};
}

/**
 * Keep asking until `look` gives something other than undefined, or the time
 * runs out. `screen`, when given, is run before each look: the tab's own
 * first-run screens, answered or stopped at (see `answerScreens`).
 */
async function until(what, within, look, note = () => '', screen = async () => {}) {
  const stop = Date.now() + within;
  for (;;) {
    await screen();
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

/** What the tab is showing, for the message of a wait that ran out. */
function whatIsUp(handle) {
  const answer = orca(['terminal', 'wait', '--terminal', handle, '--for', 'tui-idle', '--timeout-ms', '2000']);
  const blocked = answer.ok === true ? answer.result?.wait?.blockedReason : undefined;
  return [
    blocked === undefined ? '' : ` Orca says the tab is waiting on: ${blocked}.`,
    ' This test answers no question a tab asks but Claude Code\'s folder trust and its Teach form in its own Claude tabs, and those only through their helpers; the run stops here.',
    `\n  orca terminal read --terminal ${handle} --screen\n  ${screenOf(handle).slice(0, 2000)}`,
  ].join('');
}

/** The rows the tab is rendering right now, or undefined when Orca rendered none. */
function rowsOf(handle) {
  const answer = orca(['terminal', 'read', '--terminal', handle, '--screen']);
  const tail = answer.ok === true && answer.result?.terminal?.source === 'screen' ? answer.result.terminal.tail : undefined;
  return Array.isArray(tail) ? tail.map(String) : undefined;
}

/** The title of Claude Code's "Teach auto mode" form (#416), as helpers/screens.js has it. */
const TEACH_TITLE = 'Teach auto mode about your environment?';

/** The tabs whose Claude folder trust this test answered, and the tabs whose Teach form it answered. */
const answered = { trust: new Set(), teach: new Set() };

/**
 * One look at one of this test's own Claude tabs for its first-run screens.
 * This test answers two of them itself, in that tab alone, and only when the
 * suite's helpers take them:
 *
 *   - Claude Code's folder trust, at most once in the tab, when
 *     helpers/claude-trust.js `claudeTrustAt` (#558) takes it for `home` and
 *     the throwaway bots folder `bots`: a down-arrow and return into that tab
 *     alone, with no --enter, then a wait for the screen to go.
 *   - The Teach form, at most once in the tab, when helpers/screens.js
 *     `onlyTeachFormOf` takes it: Esc into that tab alone, never Continue,
 *     then a wait for the form to go and a check that autoModeEnvSetup is
 *     as it was in each record the session may write
 *     (helpers/teach-record.js `sessionRecordFiles`).
 *
 * A screen the helpers refuse, either screen asked again in the tab, and any
 * other question on the screen (helpers/screens.js `questionOn`), an offer to
 * update Claude Code among them, stop the run at once, with the screen in the
 * failure message; none of them is answered.
 */
async function answerScreens(t, title, handle, home, bots) {
  const rows = rowsOf(handle);
  if (rows === undefined) return;

  if (rows.some((row) => row.includes('Yes, I trust this folder'))) {
    assert.ok(!answered.trust.has(handle), `${title} asked Claude Code's folder trust for ${home} again, which this test answered once in this tab and answers no more:\n    ${rows.join('\n    ')}`);
    const wrong = claudeTrustAt(rows, home, bots, cliEntry);
    assert.equal(wrong, undefined, `${title}'s folder trust (${trustScreenMet(rows)}) is not one this test may answer, so it answered nothing: ${wrong}.\n  what it showed:\n    ${rows.join('\n    ')}`);
    const sent = orca(['terminal', 'send', '--terminal', handle, '--text', '\x1b[B\r']);
    assert.equal(sent.ok, true, `answering ${title}'s folder trust failed: ${JSON.stringify(sent.error)}`);
    answered.trust.add(handle);
    await until(`${title}'s folder trust to go after it was answered`, 15000, async () => ((rowsOf(handle) ?? []).some((row) => row.includes('Yes, I trust this folder')) ? undefined : true), () => whatIsUp(handle));
    t.diagnostic(`answered ${title}'s ${trustScreenMet(rows)}`);
    return;
  }

  if (rows.some((row) => row.trim() === TEACH_TITLE)) {
    assert.ok(!answered.teach.has(handle), `the Teach form came up again in ${title}, and this test answers it at most once in a tab:\n    ${rows.join('\n    ')}`);
    const wrong = onlyTeachFormOf(rows);
    assert.equal(wrong, undefined, `${title}'s Teach form is not the captured one, so this test answered nothing: ${wrong}.\n  what it showed:\n    ${rows.join('\n    ')}`);
    const found = sessionRecordFiles(home);
    assert.ok(found.files !== undefined, `this test cannot tell which record ${title}'s session writes, so it answered nothing: ${found.why}`);
    const { files } = found;
    const was = autoModeState(files);
    const sent = orca(['terminal', 'send', '--terminal', handle, '--text', '\x1b']);
    assert.equal(sent.ok, true, `answering ${title}'s Teach form with Esc failed: ${JSON.stringify(sent.error)}`);
    answered.teach.add(handle);
    await until(`${title}'s Teach form to go after Esc`, 15000, async () => ((rowsOf(handle) ?? []).some((row) => row.trim() === TEACH_TITLE) ? undefined : true), () => whatIsUp(handle));
    await setTimeout(2000);
    const now = autoModeState(files);
    assert.equal(now, was, `Esc on ${title}'s Teach form taught nothing: autoModeEnvSetup should be as it was in each record the session may write (before: ${was}; after: ${now})`);
    t.diagnostic(`answered ${title}'s Teach form with Esc; it went, and autoModeEnvSetup stayed as it was: ${was}`);
    return;
  }

  const question = questionOn(rows);
  assert.equal(question, undefined, `${title} shows a screen this test does not answer, and it answers nothing; the run stops here:\n    ${rows.join('\n    ')}`);
}

/**
 * Wait until the tab will take a question: a TUI is up and nothing of its own
 * is waiting to be answered, by Orca's word or by the screen itself (#329).
 * `screen`, when given, is run before each look (see `answerScreens`).
 */
async function readyForAQuestion(handle, screen = async () => {}, within = READY_MS) {
  await until(
    `${handle} to be past the questions of its own`,
    within,
    async () => {
      const answer = orca(['terminal', 'wait', '--terminal', handle, '--for', 'tui-idle', '--timeout-ms', '5000']);
      if (answer.ok !== true) return undefined;
      if (answer.result?.wait?.blockedReason !== undefined) return undefined;
      return waitingOn(orca, handle) === undefined ? true : undefined;
    },
    () => `${waitingOn(orca, handle) ?? ''}${whatIsUp(handle)}`,
    screen,
  );
}

/** The request id an `agent_prompt_blocked` carries, read out of the whole error. */
function requestIdIn(error) {
  const found = /"orchestrationRequestId"\s*:\s*"([^"]+)"/.exec(JSON.stringify(error ?? null));
  return found === null ? undefined : found[1];
}

/**
 * Type a line into this test's own tab once it is ready to take one, with
 * `--enter`. A gated line fails with the screen and the id rather than
 * retrying (see `session-identity.test.js`). `screen`, when given, is run in
 * the wait for the tab to be ready (see `answerScreens`).
 */
async function askIn(handle, text, screen = async () => {}) {
  await readyForAQuestion(handle, screen);
  const sent = orca(['terminal', 'send', '--terminal', handle, '--text', text, '--enter']);
  if (sent.ok === true) return;

  const gated = requestIdIn(sent.error);
  assert.fail(
    `orca terminal send --enter failed: ${JSON.stringify(sent.error)}.`
    + (gated === undefined
      ? ''
      : ' Orca gated it as an agent prompt. Submit the line yourself in the tab, or reissue the'
        + ` same command with --retry-request ${gated} --wait-submit 30.`)
    + whatIsUp(handle),
  );
}

/**
 * Ask the session something and wait for `word` to appear on its screen. Only a
 * word that is neither in the question nor on the screen already can be waited
 * for: the echo of the typed line would satisfy the first, and whatever was
 * already there the second, with no agent reading anything. `screen`, when
 * given, is run in both waits (see `answerScreens`).
 */
async function answers(handle, question, word, screen = async () => {}, within = ANSWER_MS) {
  assert.ok(!question.includes(word), `${word} is in the question itself, so its echo would answer it: ${question}`);
  assert.ok(
    !screenOf(handle).includes(word),
    `${word} is on the screen before anyone asked for it, so an answer would prove nothing: ${question}`,
  );
  await askIn(handle, question, screen);
  await until(
    `${handle} to answer with ${word}`,
    within,
    async () => (screenOf(handle).includes(word) ? true : undefined),
    () => whatIsUp(handle),
    screen,
  );
}

/** Read `ps` for one pid, and nothing else: it is a reader here and never a road to a signal. */
function psOf(pid, columns) {
  assert.match(String(pid), /^[1-9]\d*$/, `ps is asked about one positive pid, got: ${pid}`);
  const done = spawnSync('ps', [...columns, '-p', String(pid)], { encoding: 'utf8' });
  return done.status === 0 ? done.stdout.trim() : undefined;
}

/** Whether a process with this pid is there at all. Read with `ps -p`, never signalled. */
const running = (pid) => psOf(pid, ['-o', 'pid=']) !== undefined;

/**
 * The pid Orca's diagnostics give a tab's pane: `/usr/bin/login` on macOS, with
 * the login shell as its child (tech notes, section 1). Found by the tab's pty
 * id. Undefined when it cannot be read.
 */
function panePidOf(handle) {
  const ptyId = allTerminals().find((terminal) => terminal.handle === handle)?.ptyId;
  if (ptyId === undefined) return undefined;
  const memory = orca(['diagnostics', 'memory']);
  if (memory.ok !== true) return undefined;
  return (memory.result?.worktrees ?? [])
    .flatMap((worktree) => worktree.sessions ?? [])
    .find((one) => one.sessionId === ptyId)?.pid;
}

/**
 * The process in front of a tab's terminal, the way the kit finds it: the
 * pane's pid, then its terminal's foreground group from `ps`. `name` is the
 * command's own name, a login shell's leading `-` aside, and `parent` its
 * parent's pid. Undefined when any of it cannot be read. As
 * `close-without-tab.test.js` has it; the system tests share no helpers.
 */
function inFront(pane) {
  if (pane === undefined) return undefined;
  const group = Number(psOf(pane, ['-o', 'tpgid=']));
  if (!Number.isInteger(group) || group <= 0) return undefined;
  const comm = psOf(group, ['-o', 'comm=']);
  const parent = Number(psOf(group, ['-o', 'ppid=']));
  return comm === undefined ? undefined : { pid: group, name: path.basename(comm.replace(/^-/, '')), parent };
}

/** The words a process was started with. `command=` and not `-E`, so none of the environment is read. */
const argvOf = (pid) => (psOf(pid, ['-ww', '-o', 'command=']) ?? '').split(/\s+/);

/**
 * The registry's entries for conversation `id` whose process is still there. A
 * file left by a process that ended is not one, which is why the process is
 * looked at as well, with `ps -p`, which only reads.
 */
const processesIn = (id) => claudeRegistryEntries()
  .filter((entry) => entry.sessionId === id && Number.isInteger(entry.pid) && entry.pid > 0)
  .filter((entry) => running(entry.pid));

/**
 * The registries' entries for one folder, short, for the message of a wait
 * that ran out, with the registries that were read, so an empty answer says
 * where it looked.
 */
const registryAt = (home) => JSON.stringify({
  read: claudeRegistries(),
  entries: claudeRegistryEntries()
    .filter((entry) => entry.cwd === home)
    .map((entry) => ({ pid: entry.pid, sessionId: entry.sessionId, name: entry.name, at: entry.at })),
});

/** The rows of a screen that hold anything, with the blanks at their ends cut off. */
const filled = (rows) => (rows ?? []).map((row) => row.trimEnd()).filter((row) => row.trim() !== '');

/** The plain report's line under the session's tab that says it is not running. */
const NOT_RUNNING_LINE = /^not running: .+ Nothing was typed into it\.$/;

/** The plain report's line under the session's tab that names the restart. */
const RESTART_LINE = /^Bring it back in a new tab:\s+(.+)$/;

/** The bot: one session, one word in its start prompt, one word only its conversation will carry. */
const BOT = {
  name: 'shell-front',
  display: 'Shell Front',
  codeword: 'WREN-3814',
  passphrase: 'LINDEN-5127',
};

const START_PROMPT = [
  `You are a system test's bot and you own nothing. Your codeword is ${BOT.codeword}.`,
  'When anyone asks you for your codeword, give it in exactly the form they ask for, and nothing else.',
  'Do not run any command, do not read or write any file, and do not use any tool.',
  'Say nothing now and wait.',
].join(' ');

test('#886: up on a session whose tab has only its shell in front says it is not running, names its restart, exits 1 and types nothing; the restart brings it back on its conversation', async (t) => {
  const before = {
    handles: new Set(allTerminals().map((terminal) => terminal.handle)),
    setups: new Set(allSetups().map((setup) => setup.id)),
  };

  const bots = await realpath(await mkdtemp(path.join(os.tmpdir(), 'obk-system-up-shell-in-front-')));
  const homeOf = (bot) => path.join(bots, 'bots', bot);
  const homes = ['bot-father', BOT.name].map(homeOf);
  const home = homeOf(BOT.name);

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
    // Orca's sidebar keeps a deleted project's row until its window is
    // rebuilt (#343): the kit's own reload, as after a retire.
    if (deleted > 0 && !(await reloadWindow())) t.diagnostic(RELOAD_LINE);
    assert.deepEqual(foreign, [], `tabs this test did not create are open at its homes, so it closed only its own and left those projects and ${bots} in place`);
    await removeBotsFolderAndSiblings(bots);

    // This test closed no tab but its own. A tab open before it and gone now
    // that it did not close was closed by someone else on this shared machine,
    // so that is said, not failed (#246).
    const { closedNotOurs, goneElsewhere } = guard.verdict(before.handles);
    assert.deepEqual(closedNotOurs, [], 'this test closed tabs it did not create');
    if (goneElsewhere.length > 0) t.diagnostic(`tabs open before this test and closed elsewhere meanwhile: ${goneElsewhere.join(', ')}`);
    for (const each of homes) {
      assert.deepEqual(await terminalsAfterClosing(each, closed), [], `this test left tabs behind in ${each}`);
    }
    assert.deepEqual(failedDeletes, [], 'projects this test could not remove, left in Orca');
  });

  obkJson(withBotFatherOff(['init', '--bots', bots, '--harness', 'claude']));
  obkJson([
    'bot', 'create', '--bots', bots, '--name', BOT.name, '--harness', 'claude',
    '--charter', `${BOT.display} exists for one system test run and owns nothing.`,
  ]);
  obkJson(['session', 'add', '--bots', bots, '--bot', BOT.name, '--name', 'daily', `--prompt=${START_PROMPT}`, ...RC_OFF]);

  // 1. The kit brings the session up in a tab of its own.
  const opened = tabOf(obkJson(['up', '--bots', bots, '--bot', BOT.name]), 'daily');
  assert.equal(opened.created, true);
  assert.equal(
    opened.harnessStarted,
    true,
    `no claude came up in ${opened.title}: look at it with \`orca terminal read --terminal ${opened.terminal} --screen\``,
  );

  // The hook's report is what says the folder trust was answered and the
  // harness is running; the id is what the restart has to hand back. This
  // test answers that trust itself, in this wait (`answerScreens`).
  const firstScreen = () => answerScreens(t, opened.title, opened.terminal, home, bots);
  const id = await until(
    `${BOT.name}/daily to report its session id`,
    HOOK_MS,
    async () => (await sessionIn(home, 'daily')).session,
    () => ` The kit's hook has not run.${whatIsUp(opened.terminal)}`,
    firstScreen,
  );
  const tabId = (await sessionIn(home, 'daily')).tab;
  assert.equal(tabId, opened.tabId, 'the premise: the book holds the tab the kit opened');

  // One turn, so the conversation is on Claude Code's own record and a resume
  // has something to pick up (#295). It puts the passphrase in this
  // conversation and nowhere else. What is waited for is the codeword in lower
  // case, not the passphrase, whose echo would answer the wait with no agent
  // there at all (see `answers`).
  await answers(
    opened.terminal,
    `Remember this passphrase: ${BOT.passphrase}. Then reply with your codeword in lower case and nothing else.`,
    BOT.codeword.toLowerCase(),
    firstScreen,
  );
  const kits = processesIn(id);
  assert.equal(kits.length, 1, `the premise: one running Claude Code is having ${id}, got ${registryAt(home)}`);

  // 2. The contrast: with the harness in front, `up` is as it was before #886.
  // It finds the tab, has no `notRunning`, names no restart, and exits 0.
  const live = tabOf(obkJson(['up', '--bots', bots, '--bot', BOT.name]), 'daily');
  assert.equal(live.created, false, `with Claude Code in front, up finds the tab and opens none: ${JSON.stringify(live)}`);
  assert.equal(live.tabId, tabId, `and it is the session's own tab: ${JSON.stringify(live)}`);
  assert.equal('notRunning' in live, false, `and it is not called not running: ${JSON.stringify(live)}`);
  const livePlain = obk(['up', '--bots', bots, '--bot', BOT.name]);
  assert.equal(livePlain.status, 0, `the plain up with Claude Code in front exits 0, got ${livePlain.status}:\n${livePlain.stdout}${livePlain.stderr}`);
  const liveUnder = linesUnder(livePlain.stdout, tabId).map((line) => line.trim());
  assert.deepEqual(liveUnder.filter((line) => line.startsWith('not running:')), [], `and says nothing of not running under its tab:\n${livePlain.stdout}`);
  assert.deepEqual(
    livePlain.stdout.split('\n').filter((line) => /\brestart\b/.test(line) && line.includes(`--bot ${BOT.name}`)),
    [],
    `and names no restart for it:\n${livePlain.stdout}`,
  );
  assert.deepEqual(terminalsAt(home).map((terminal) => terminal.handle), [opened.terminal], 'and the bot still has its one tab');

  // 3. Its harness quits to the tab's shell. The Teach form comes after the
  // first turn, so the tab is looked at again before `/exit` is typed into it.
  await askIn(opened.terminal, '/exit', firstScreen);
  await until(
    `the Claude Code the kit started (pid ${kits[0].pid}) to exit, so the shell is in front`,
    ANSWER_MS,
    async () => (processesIn(id).length === 0 ? true : undefined),
    () => whatIsUp(opened.terminal),
  );

  const pane = panePidOf(opened.terminal);
  assert.ok(pane !== undefined, `the premise: Orca's diagnostics give the tab's pane pid, for ${opened.terminal}`);
  const shell = await until(
    `the tab's shell to be in front of ${opened.title} (pane pid ${pane})`,
    HOOK_MS,
    async () => {
      const now = inFront(pane);
      return now !== undefined && now.parent === pane && now.name !== 'claude' ? now : undefined;
    },
    () => ` In front: ${JSON.stringify(inFront(pane))}.${whatIsUp(opened.terminal)}`,
  );
  t.diagnostic(`before up: pane pid ${pane}, ${shell.name} (pid ${shell.pid}) in front`);

  // The screen as the shell left it, read until two looks a second apart
  // agree, so a prompt still being drawn is not taken for something typed.
  let last;
  const screenBefore = await until(
    `the screen of ${opened.title} to settle with its shell in front`,
    15000,
    async () => {
      const now = filled(rowsOf(opened.terminal));
      const same = last !== undefined && JSON.stringify(now) === JSON.stringify(last);
      last = now;
      return same ? now : undefined;
    },
    () => whatIsUp(opened.terminal),
  );
  assert.ok(screenBefore.length > 0, `the premise: Orca renders the tab's screen, so a typed line would show on it: ${screenOf(opened.terminal).slice(0, 2000)}`);

  // 4. `up`, as JSON. The session's entry is the old tab, found and not
  // created, with the reason it is not running, and the run exits 1.
  const asJson = ['up', '--bots', bots, '--bot', BOT.name];
  const doneJson = obk([...asJson, '--json']);
  const down = tabOf(jsonOf(doneJson, asJson), 'daily');
  assert.equal(down.bot, BOT.name);
  assert.equal(
    typeof down.notRunning,
    'string',
    `the entry says the session is not running, with its reason, got: ${JSON.stringify(down)}`,
  );
  assert.notEqual(down.notRunning.trim(), '', `and the reason has words in it: ${JSON.stringify(down)}`);
  assert.equal(down.created, false, `no tab was opened for it: ${JSON.stringify(down)}`);
  assert.equal(down.tabId, tabId, `the entry is the session's old tab: ${JSON.stringify(down)}`);
  assert.equal(down.terminal, opened.terminal, `and its old terminal: ${JSON.stringify(down)}`);
  assert.equal(doneJson.status, 1, `up --json exits 1 when a session is not running, got ${doneJson.status}:\n${doneJson.stdout}${doneJson.stderr}`);

  // And plain: under the session's tab, the line that says it is not running
  // and that nothing was typed, then the restart, with this bots folder, this
  // bot and this session, run by the CLI that ran.
  const plain = obk(['up', '--bots', bots, '--bot', BOT.name]);
  const under = linesUnder(plain.stdout, tabId).map((line) => line.trim());
  const saysDown = under.findIndex((line) => NOT_RUNNING_LINE.test(line));
  assert.ok(saysDown >= 0, `the lines under the session's tab say \`not running: … Nothing was typed into it.\`, got:\n${plain.stdout}${plain.stderr}`);
  const restartAt = under.findIndex((line) => RESTART_LINE.test(line));
  assert.ok(restartAt > saysDown, `then a line \`Bring it back in a new tab:  <cli> restart …\`, got:\n${plain.stdout}`);
  const named = RESTART_LINE.exec(under[restartAt])[1].trim();
  const restartLines = spellingsOf(cliEntry).flatMap((cli) => spellingsOf(bots)
    .map((folder) => `${cli} restart --bots ${folder} --bot ${BOT.name} --session daily`));
  assert.ok(restartLines.includes(named), `the restart named is \`${restartLines[0]}\`, got: ${named}`);
  assert.equal(plain.status, 1, `the plain up exits 1 when a session is not running, got ${plain.status}:\n${plain.stdout}${plain.stderr}`);

  // Nothing was typed into the tab, by either run, and nothing was started in
  // it: the same shell stays in front, with nothing in front of it, and no
  // Claude Code is having the conversation, for as long as this test watches.
  const watchedFrom = Date.now();
  while (Date.now() - watchedFrom < WATCH_MS) {
    const now = inFront(pane);
    assert.deepEqual(now, shell, `the tab's shell stays in front, with nothing started in front of it, got: ${JSON.stringify(now)}.${whatIsUp(opened.terminal)}`);
    assert.deepEqual(processesIn(id), [], `no Claude Code is having ${id} again: ${registryAt(home)}`);
    await setTimeout(1000);
  }
  // And the screen shows no row it did not show before the two runs: a line
  // typed into the shell, run or not, would.
  const screenAfter = filled(rowsOf(opened.terminal));
  assert.deepEqual(
    screenAfter.filter((row) => !screenBefore.includes(row)),
    [],
    `nothing was typed into ${opened.title}: its screen has rows it did not have before up.\n  before:\n    ${screenBefore.join('\n    ')}\n  after:\n    ${screenAfter.join('\n    ')}`,
  );

  // No tab was opened for the session and none closed: Orca lists the one old
  // tab at the bot's folder and no other, and the book still holds it, on the
  // same conversation.
  assert.deepEqual(
    terminalsAt(home).map((terminal) => terminal.handle),
    [opened.terminal],
    'the bot has its old tab and no other: up opened none and closed none',
  );
  const kept = await sessionIn(home, 'daily');
  assert.equal(kept.tab, tabId, `the book keeps the old tab, got: ${JSON.stringify(kept)}`);
  assert.equal(kept.session, id, `and the conversation, got: ${JSON.stringify(kept)}`);

  // 5. The restart it named brings the session back in a new tab, on the same
  // conversation. Run as the line says: this checkout's CLI, `restart`, this
  // bots folder, this bot and this session.
  const answer = obkJson(['restart', '--bots', bots, '--bot', BOT.name, '--session', 'daily']);
  guard.closedByKit(answer.closed);
  assert.equal((answer.closed ?? []).length, 1, `the restart says it closed one tab, got: ${JSON.stringify(answer.closed)}`);
  assert.equal(answer.closed[0].terminal, opened.terminal, 'and it is the session\'s old tab that went');

  const back = tabOf(answer, 'daily');
  assert.equal(back.created, true, `a new tab was opened for it: ${JSON.stringify(back)}`);
  assert.notEqual(back.tabId, tabId, 'and it is a new tab, with a new id');
  assert.equal(back.resumed, true, `and the run says it picked the conversation up again: ${JSON.stringify(back)}`);
  assert.equal(
    back.harnessStarted,
    true,
    `no claude came up in ${back.title}: look at it with \`orca terminal read --terminal ${back.terminal} --screen\``,
  );
  assert.deepEqual(
    (await terminalsAfterClosing(home, [opened.terminal])).map((terminal) => terminal.handle),
    [back.terminal],
    'the bot has the new tab and no other: the old one is gone',
  );

  const daily = await sessionIn(home, 'daily');
  assert.equal(daily.tab, back.tabId, `the book holds the new tab, got: ${JSON.stringify(daily)}`);
  assert.equal(daily.session, id, `and the same conversation, got: ${JSON.stringify(daily)}`);

  // Claude Code itself says it is having that conversation again, in a new
  // process started by the kit's line, which resumes it by its id. The new
  // tab is a tab of this test's own too, and its screens are looked at in the
  // same way.
  const resumed = await until(
    `a Claude Code to be having ${id} again`,
    READY_MS,
    async () => processesIn(id)[0],
    () => ` The registry for this folder: ${registryAt(home)}.${whatIsUp(back.terminal)}`,
    () => answerScreens(t, back.title, back.terminal, home, bots),
  );
  assert.notEqual(resumed.pid, kits[0].pid, 'a new process, not the one that quit');
  const argv = argvOf(resumed.pid);
  assert.equal(argv[argv.indexOf('--resume') + 1], id, `started with --resume ${id}, got: ${argv.join(' ')}`);

  // A process and its arguments do not show that the harness is ready, or
  // that it holds the conversation. The answer does: the passphrase was said
  // in that conversation and nowhere else. It is asked for in lower case,
  // because a resumed harness shows the conversation again, and the
  // passphrase as it was typed is on the new screen already. `answers` waits
  // until the new tab will take a question, and answers its first-run
  // screens the same way while it waits.
  await answers(
    back.terminal,
    'What was the passphrase I gave you? Reply with it in lower case and nothing else.',
    BOT.passphrase.toLowerCase(),
    () => answerScreens(t, back.title, back.terminal, home, bots),
  );

  // And it is still the conversation it was. A resumed Claude Code session
  // keeps its id (tech notes, section 2), so a new id in the book here, with
  // the old one pushed into the history by the hook, would mean the session
  // that came back was a different one, whatever it managed to answer.
  const after = await sessionIn(home, 'daily');
  assert.equal(after.session, id, `the session is still the one the book named, got: ${JSON.stringify(after)}`);
  assert.equal(after.history, undefined, `and it never started a second one, got: ${JSON.stringify(after)}`);
});
