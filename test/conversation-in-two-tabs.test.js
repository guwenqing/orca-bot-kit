// A booked conversation reported from a tab no session of the book names
// (#862, then #884).
//
// Each booked session of a bot runs its conversation in the one Orca tab its
// book names (`sessions.<name>.tab`, `sessions.<name>.session`). Until #884 the
// kit's SessionStart hook told such a tab that it ran "a copy" of the
// conversation and must do no work (#862). On 2026-12-07 Orca 1.4.291 reopened
// sessions in its own tabs after the kit's tabs were gone; the notice then told
// the only live copy to stop, and mail did not work in the reopened tab. The
// owner's decision: take the copy notice out. What the hook does now, as the
// architect gave it (#884, 2026-12-07):
//
//   R1  The hook never tells a session to stop, to do no work, to close its tab
//       or to refuse mail, in any case. Every hook run here is held to it.
//   R2  Session S (daily) holds C in tab T1, and Orca has no tab T1 any more.
//       The hook runs in T0, which no session names, reports C from the tab's
//       own harness, and no other live process runs C. Then the book names T0
//       as S's tab, S keeps C and its history, and no other entry changes. The
//       hook answers as in a session's own tab: the main units for a Claude
//       Code bot, and on a clear the start prompt too. After that, `obk message
//       check` from T0 reads S's mail, with no `restart` or `up`.
//   R3  The guard: another live process, not the hook's own harness or one of
//       its ancestors, whose command line holds C as a word of its own. Then
//       the book does not change, and the hook prints one plain line that names
//       `<bot>/<S>` and T1, with no stop order, no start prompt and no main
//       units.
//   R4  The process table cannot be read (ps refused or missing): the book moves
//       as in R2.
//   R5  A retired session's last conversation in T0: nothing printed, the book
//       as it was.
//   R6  Unchanged: an id no session holds now (never seen, or only in a
//       history), no ORCA_TAB_ID, an empty one, or no session_id: nothing
//       printed, no book changed. A conversation booked to bot A, reported by
//       the hook of bot B: nothing printed, neither book changed. In T1 itself
//       the hook answers as today.
//   R7  The same for a Codex bot (R2 and R3).
//   R8  The hook makes no Orca call in any of these cases.
//   R9  A report in T0 from a harness the session started inside itself (the
//       "nested" chain) moves no book.
//   R10 (the review of PR #887) The hook moves the book only while it holds the
//       session's mailbox turn, which `obk message check` holds while it binds
//       the Run and reads (#321). It waits for the turn a short time only. When
//       the turn does not come, the book does not change, and the hook prints one
//       plain line that names `<bot>/<S>` and the tab the book keeps (T1), with
//       no stop order and no Orca call, and asks the session to have Bot Father
//       look at `<bot>/<S>`. It promises no later move: a clear in T0 then
//       reports a new id that no session holds, and the kit records nothing
//       (R6). When the turn comes, the book moves as in R2.
//
// The wording is not pinned beyond the names the requirement gives and the stop
// orders it forbids. Every quiet or unchanged case stands beside a case in the
// same sandbox where the book moves, so a hook that does nothing cannot pass.
//
// Everything runs in the sandbox (helpers/cli.js), with its own HOME and the
// fake Orca, set to answer as Orca 1.4.291 does. The guard of R3 is a real
// process this file starts, whose command line holds C: the hook reads the
// process table with the bare `ps` on PATH, which is the machine's own
// (helpers/fake-tools.js), and helpers/no-ps.js breaks that `ps` for R4. Each
// such process is stopped by its own pid when its test ends, and it exits by
// itself after two minutes in any case. Conversation ids are new UUIDs in each
// sandbox, so no process of another test can hold one.

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import {
  bookIn,
  bookOf,
  createSandbox,
  hooksIn,
  kitHooksIn,
  launchLineEnv,
  orcaCallsOf,
  recordSession,
  sessionIn,
  sessionStart,
  throughATab,
} from './helpers/cli.js';
import { refusingPs, withoutPs } from './helpers/no-ps.js';
import { hookContext, mainUnitsText } from './helpers/rules.js';

const BOT = 'api-bot';
const PROMPT = 'Read your AGENTS.md and keep the harbour ledger.';
const REVIEW_PROMPT = 'Review each pull request of the harbour ledger.';

/** The Orca of #884, which unbinds a closed tab's Run (#858) and reopened the sessions. */
const ORCA = '1.4.291';

/** The tab Orca opened by itself and resumed the conversation in: no session of the book names it. */
const T0 = 'tab_reopened_by_orca';
const T0_HANDLE = 'term_reopened_by_orca';

/** The subject of the letter left in daily's mailbox before its tab went away. */
const WAITING = 'the letter that waited while the tab was gone';

// ---------------------------------------------------------------- the world

/**
 * A bots folder on Orca 1.4.291 with `bot` on `harness` and two sessions,
 * review and daily, each with a start prompt, brought up. daily reported C_OLD
 * in its tab T1, then cleared to C, so its book entry holds C with C_OLD in its
 * history; review holds C_REVIEW. The ids are new in each sandbox.
 */
async function booked(box, { bot = BOT, harness = 'claude' } = {}) {
  await box.orca.set({ orcaVersion: ORCA });
  const ok = async (args) => {
    const result = await box.run(args);
    assert.equal(result.code, 0, `obk ${args.join(' ')}: ${result.stdout}${result.stderr}`);
    return result;
  };
  await ok(['init', '--bots', 'bots', '--harness', 'claude']);
  await ok(['bot', 'create', '--bots', 'bots', '--name', bot, '--harness', harness]);
  await ok(['session', 'add', '--bots', 'bots', '--bot', bot, '--name', 'review', '--prompt', REVIEW_PROMPT]);
  await ok(['session', 'add', '--bots', 'bots', '--bot', bot, '--name', 'daily', '--prompt', PROMPT]);
  const up = await ok(['up', '--bots', 'bots', '--bot', bot, '--json']);
  const bots = box.path('bots');
  const tabs = Object.fromEntries(JSON.parse(up.stdout).tabs.map((entry) => [entry.name, entry.tabId]));
  const ids = { C: randomUUID(), C_OLD: randomUUID(), C_REVIEW: randomUUID() };

  for (const [tab, session, source] of [[tabs.daily, ids.C_OLD, 'startup'], [tabs.daily, ids.C, 'clear'], [tabs.review, ids.C_REVIEW, 'startup']]) {
    const ran = await recordSession(box, { bots, bot, tab, session, source });
    assert.equal(ran.code, 0, ran.stderr);
  }
  const daily = await sessionIn(bots, bot, 'daily');
  assert.equal(daily.session, ids.C, `the premise: the book holds C for daily, got: ${JSON.stringify(daily)}`);
  assert.equal(daily.tab, tabs.daily, 'the premise: daily\'s booked tab is T1');
  assert.deepEqual(daily.history.map((old) => old.session), [ids.C_OLD], 'the premise: C_OLD is only in daily\'s history');
  assert.equal((await sessionIn(bots, bot, 'review')).session, ids.C_REVIEW, 'the premise: review holds its own conversation');
  const named = Object.values((await bookIn(bots, bot)).sessions).map((entry) => entry.tab);
  assert.ok(!named.includes(T0), `the premise: no session of the book names ${T0}, got: ${JSON.stringify(named)}`);
  return { bots, bot, harness, t1: tabs.daily, review: tabs.review, ...ids };
}

/** Run the fake Orca as Orca itself would be run, from a plain shell, and give back its envelope. */
function orcaItself(box, args) {
  const done = spawnSync(box.orca.cli, [...args, '--json'], { cwd: box.cwd, env: box.env, encoding: 'utf8' });
  assert.equal(done.stderr, '', `the fake Orca should not have complained: ${done.stderr}`);
  return JSON.parse(done.stdout);
}

/**
 * #884's world: Orca closes daily's tab T1 by itself (on 1.4.291 that also
 * takes daily's Run off it, #858), and opens T0 in the same project, a Claude
 * Code or Codex tab of its own with nothing of the kit's typed into it.
 * `closeT1: false` opens T0 while T1 is still there (R10: a check that T1's
 * session started is still in flight).
 */
async function orcaReopens(box, world, { closeT1 = true } = {}) {
  const t1 = (await box.orca.terminals()).find((terminal) => terminal.tabId === world.t1);
  assert.ok(t1 !== undefined, `the premise: Orca has daily's tab ${world.t1} before it goes`);
  if (closeT1) {
    const closed = orcaItself(box, ['terminal', 'close', '--terminal', t1.handle, '--tab']);
    assert.equal(closed.ok, true, `the premise: Orca closes T1: ${JSON.stringify(closed)}`);
  }

  const { typed: _typed, notices: _notices, startedWith: _startedWith, ...shape } = t1;
  const t0 = {
    ...shape,
    handle: T0_HANDLE,
    tabId: T0,
    paneKey: `${T0}:leaf_reopened`,
    leafId: 'leaf_reopened',
    ptyId: `${String(t1.ptyId).replace(/@@[0-9a-f]+$/, '')}@@000000ff`,
    title: world.harness,
    agentIdentity: world.harness,
    environment: 'orca',
    typed: [],
  };
  await box.orca.set({ terminals: [...await box.orca.terminals(), t0] });

  const tabIds = (await box.orca.terminals()).map((terminal) => terminal.tabId);
  assert.ok(tabIds.includes(T0), `the premise: Orca has T0, got: ${JSON.stringify(tabIds)}`);
  if (!closeT1) return t1;
  assert.ok(!tabIds.includes(world.t1), `the premise: Orca has no tab T1 now, got: ${JSON.stringify(tabIds)}`);
  const { mailbox } = await sessionIn(world.bots, world.bot, 'daily');
  const run = (await box.orca.runs()).find((one) => one.id === mailbox);
  assert.equal(run?.coordinator_handle, null, `the premise: on Orca ${ORCA} daily's Run has no coordinator once T1 is gone, got: ${JSON.stringify(run)}`);
  return t1;
}

/** A letter from Bot Father's session to `bot`/daily, sent from a plain shell, left unread. */
async function letterFor(box, world) {
  const sent = await box.run([
    'message', 'send', '--bots', 'bots', '--to', `${world.bot}/daily`, '--from', 'bot-father/daily',
    '--subject', WAITING, '--text', 'Please look at the staging host.',
  ]);
  assert.equal(sent.code, 0, `the premise: the letter is sent: ${sent.stdout}${sent.stderr}`);
  const { mailbox } = await sessionIn(world.bots, world.bot, 'daily');
  assert.ok(
    (await box.orca.messages()).some((message) => message.to === `run:${mailbox}` && message.subject === WAITING && !message.acked),
    'the premise: the letter waits, unread, in daily\'s mailbox',
  );
}

/**
 * A live process that is not the hook's harness and holds `words` on its
 * command line, as `claude --resume C` or `codex resume C` would in another
 * tab. The machine's own `ps` shows it. Stopped by its own pid when the test
 * ends, or by `stop`; it exits by itself after two minutes.
 */
async function liveProcess(t, box, words) {
  const script = path.join(box.root, 'holder.cjs');
  await writeFile(script, 'setTimeout(() => {}, 120000);\n');
  const child = spawn(process.execPath, [script, ...words], { stdio: 'ignore' });
  await once(child, 'spawn');
  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, 'exit');
    child.kill();
    await exited;
  };
  t.after(stop);
  const seen = spawnSync('ps', ['-ww', '-o', 'command=', '-p', String(child.pid)], { encoding: 'utf8' });
  assert.ok(
    words.every((word) => hasWord(seen.stdout, word)),
    `the premise: the machine's ps shows the process ${child.pid} with ${words.join(' ')}, got: ${seen.stdout}${seen.stderr}`,
  );
  return { stop };
}

// ---------------------------------------------------------------- running the hook

const bookText = (bots, bot = BOT) => readFile(bookOf(bots, bot), 'utf8');
const callCount = async (box) => (await box.orca.calls()).length;

/** The kit's own hook command line, as the bot's hook file holds it. */
async function hookCommandOf(world) {
  const found = kitHooksIn(await hooksIn(world.bots, world.bot, world.harness));
  assert.equal(found.length, 1, `one hook command should be installed, got: ${JSON.stringify(found)}`);
  return found[0];
}

/** The orders the old copy notice gave, and any other order to stop (R1). */
const STOP_ORDERS = [
  /\bdo no work\b/i,
  /\brun no commands?\b/i,
  /\bclose (?:this|the|that|your) tab\b/i,
  /\ba copy\b/i,
  /\bstop\b/i,
  /\b(?:do not|don't|never) (?:work|read|check)\b/i,
];

/** R1: nothing the hook printed tells the session to stop, do no work, close its tab or refuse mail. */
function assertNoStopOrder(text, label) {
  for (const order of STOP_ORDERS) {
    assert.doesNotMatch(text, order, `${label}: R1, the hook never gives a stop order, got:\n${text}`);
  }
}

/**
 * Run the kit's hook in `tab` for `world`'s bot (or `bot`), reporting
 * `session` with `source`:
 *
 *   via 'chain'   the harness chain of helpers/cli.js, OBK_TAB_SHELL set, the
 *                 harness carrying `line` (the words Orca resumed it with;
 *                 'typed' for the launch line the kit typed into `tab`)
 *   via 'nested'  the same chain, with a harness the session started inside
 *                 its own
 *   via 'tab'     the ancestry of a tab Orca opened by itself, with nothing of
 *                 the kit's launch line: no OBK_TAB_SHELL (helpers/cli.js
 *                 throughATab); `shape` bends it
 *
 * Every run is held to R1 (no stop order) and R8 (no Orca call), and never
 * fails the session: exit 0, nothing on stderr.
 */
async function hook(box, world, { via = 'chain', tab, session, source = 'resume', event, line = null, env, shape, bot = world.bot, stdin, label }) {
  const what = label ?? `${via} in ${tab}, ${source}`;
  const calls = await callCount(box);
  let ran;
  if (via === 'tab') {
    ran = await throughATab(box, await hookCommandOf(world), {
      tab, harness: world.harness, shape, env, stdin: stdin ?? sessionStart({ session, source, event }),
    });
  } else {
    ran = await recordSession(box, {
      bots: world.bots, bot, tab, env, line: line === 'typed' ? undefined : line, stdin, nested: via === 'nested', session, source, ...(event === undefined ? {} : { event }),
    });
  }
  assert.equal(await callCount(box), calls, `${what}: R8, the hook makes no Orca call`);
  assert.equal(ran.code, 0, `${what}: the hook never fails the session it runs in: ${ran.stderr}`);
  assert.equal(ran.stderr, '', `${what}: nothing on the user's screen, got: ${ran.stderr}`);
  assertNoStopOrder(ran.stdout, what);
  return ran;
}

/** The text of the one JSON line the hook printed, about `event`. */
function answerOf(ran, label, event = 'SessionStart') {
  assert.notEqual(ran.stdout, '', `${label}: the hook printed nothing`);
  assert.ok(ran.stdout.endsWith('\n') && !ran.stdout.slice(0, -1).includes('\n'), `${label}: the answer is exactly one line, got: ${JSON.stringify(ran.stdout)}`);
  let answer;
  try {
    answer = JSON.parse(ran.stdout);
  } catch (error) {
    assert.fail(`${label}: the hook's answer must be the JSON the harness reads, got: ${ran.stdout} (${error.message})`);
  }
  assert.deepEqual(Object.keys(answer), ['hookSpecificOutput'], `${label}: the envelope and nothing else, got: ${ran.stdout}`);
  assert.deepEqual(Object.keys(answer.hookSpecificOutput).sort(), ['additionalContext', 'hookEventName'], `${label}: got: ${ran.stdout}`);
  assert.equal(answer.hookSpecificOutput.hookEventName, event, `${label}: the answer is about the event it was sent`);
  assert.equal(typeof answer.hookSpecificOutput.additionalContext, 'string', `${label}: got: ${ran.stdout}`);
  return answer.hookSpecificOutput.additionalContext;
}

/** A run that printed nothing. */
function assertQuiet(ran, label) {
  assert.equal(ran.stdout, '', `${label}: nothing to say, so nothing printed, got: ${ran.stdout}`);
}

/** Whether `text` holds `word` as a word of its own: not as a part of a longer id or name. */
function hasWord(text, word) {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^A-Za-z0-9_-])${escaped}(?![A-Za-z0-9_-])`).test(text);
}

/**
 * R2: the book names T0 as daily's tab, daily keeps C and its history, and no
 * other entry, live or retired, changes.
 */
async function assertMovedToT0(world, before, label) {
  const after = await bookIn(world.bots, world.bot);
  const daily = after.sessions?.daily;
  assert.equal(daily?.tab, T0, `${label}: the book names T0 as daily's tab now, got: ${JSON.stringify(daily)}`);
  assert.equal(daily.session, world.C, `${label}: daily's conversation stays C`);
  assert.deepEqual(daily.history, before.sessions.daily.history, `${label}: daily's history is as it was`);
  assert.deepEqual(Object.keys(after.sessions).sort(), Object.keys(before.sessions).sort(), `${label}: the same sessions`);
  for (const name of Object.keys(before.sessions).filter((one) => one !== 'daily')) {
    assert.deepEqual(after.sessions[name], before.sessions[name], `${label}: ${name}'s entry is as it was`);
  }
  assert.deepEqual(after.retired, before.retired, `${label}: the retired list is as it was`);
}

/** The hook's answer in a Claude Code session's own tab on a resume: the bot's main units alone. */
const mainOf = (world) => mainUnitsText(world.bots, world.bot);

/**
 * The positive half each quiet case stands beside: in the same sandbox, C
 * reported in T0 from the tab's own harness moves daily to T0 and is answered
 * with the main units (Claude Code).
 */
async function assertC0Moves(box, world, label = 'C in T0, the contrast') {
  const before = await bookIn(world.bots, world.bot);
  const ran = await hook(box, world, { tab: T0, session: world.C, line: ['--resume', world.C], label });
  assert.equal(answerOf(ran, label), await mainOf(world), `${label}: answered as in daily's own tab, the main units alone`);
  await assertMovedToT0(world, before, label);
}

/** R3: the one plain line the guard prints, naming `<bot>/daily` and T1, and nothing of daily's duty. */
async function assertGuardLine(ran, world, label) {
  const text = answerOf(ran, label);
  assert.ok(!text.includes('\n'), `${label}: one plain line, got:\n${text}`);
  assert.ok(hasWord(text, `${world.bot}/daily`), `${label}: the line names ${world.bot}/daily as a word of its own, got:\n${text}`);
  assert.ok(hasWord(text, world.t1), `${label}: the line names T1, ${world.t1}, as a word of its own, got:\n${text}`);
  assert.ok(!text.includes(PROMPT), `${label}: no start prompt in the line, got:\n${text}`);
  if (world.harness === 'claude') {
    const main = await mainOf(world);
    for (const section of main.split(/\n\n(?=## )/)) {
      assert.ok(!text.includes(section.split('\n')[0]), `${label}: no main unit in the line (${section.split('\n')[0]}), got:\n${text}`);
    }
  }
}

// ---------------------------------------------------------------- R2

test('R2 #884: T1 is gone and C is resumed in T0: the book names T0 for daily, the main units are the answer, and message check from T0 reads daily\'s letter', async (t) => {
  const box = await createSandbox(t);
  const world = await booked(box);
  await letterFor(box, world);
  await orcaReopens(box, world);
  const before = await bookIn(world.bots, BOT);

  // The tab's own harness, as Orca resumed it: `claude --resume C`.
  const ran = await hook(box, world, { tab: T0, session: world.C, line: ['--resume', world.C] });

  assert.equal(answerOf(ran, 'C in T0'), await mainOf(world), 'answered as in daily\'s own tab: the main units alone');
  await assertMovedToT0(world, before, 'C in T0');

  // The session then reads its mail from T0, as Orca sets the tab's variables there.
  const from = await callCount(box);
  const checked = await box.run(['message', 'check', '--bots', 'bots', '--bot', BOT, '--session', 'daily'], {
    env: { ...box.env, ORCA_TAB_ID: T0, ORCA_TERMINAL_HANDLE: T0_HANDLE },
  });
  assert.equal(checked.code, 0, `message check from T0 should work:\n${checked.stdout}${checked.stderr}`);
  assert.ok(checked.stdout.includes(WAITING), `message check from T0 shows the letter that waited in daily's mailbox, got:\n${checked.stdout}${checked.stderr}`);
  const since = (await box.orca.calls()).slice(from);
  for (const command of ['terminal create', 'terminal close']) {
    assert.deepEqual(orcaCallsOf(since, command), [], `no ${command}: the mail is read in T0, with no restart or up`);
  }
  assert.ok((await box.orca.terminals()).some((terminal) => terminal.tabId === T0), 'T0 is still open');
});

test('R2 #884 in a tab Orca opened by itself (no OBK_TAB_SHELL): the book moves to T0 on the resume, and a clear in T0 after it gets the start prompt and the main units', async (t) => {
  const box = await createSandbox(t);
  const world = await booked(box);
  await orcaReopens(box, world);
  const before = await bookIn(world.bots, BOT);
  const main = await mainOf(world);

  const resumed = await hook(box, world, { via: 'tab', tab: T0, session: world.C, source: 'resume' });

  assert.equal(answerOf(resumed, 'C resumed in T0'), main, 'answered as in daily\'s own tab: the main units alone');
  await assertMovedToT0(world, before, 'C resumed in T0');

  // The session works in T0 from then on: a clear there is daily's own clear.
  const C2 = randomUUID();
  const cleared = await hook(box, world, { via: 'tab', tab: T0, session: C2, source: 'clear' });

  assert.equal(answerOf(cleared, 'a clear in T0'), hookContext(PROMPT, main), 'the start prompt, then the main units');
  const daily = await sessionIn(world.bots, BOT, 'daily');
  assert.equal(daily.tab, T0, 'daily stays in T0');
  assert.equal(daily.session, C2, 'daily runs the new conversation');
  assert.deepEqual(daily.history.map((old) => old.session), [world.C_OLD, world.C], 'and C went into its history');
});

test('R2 #884 on startup and on a clear reporting C in T0: the book moves to T0; startup gets the main units, a clear the start prompt and the main units', async (t) => {
  for (const [source, answer] of [
    ['startup', (main) => main],
    ['clear', (main) => hookContext(PROMPT, main)],
  ]) {
    const box = await createSandbox(t);
    const world = await booked(box);
    await orcaReopens(box, world);
    const before = await bookIn(world.bots, BOT);

    const ran = await hook(box, world, { tab: T0, session: world.C, source, line: ['--resume', world.C] });

    assert.equal(answerOf(ran, `C in T0 on ${source}`), answer(await mainOf(world)), `on ${source}: answered as in daily's own tab`);
    await assertMovedToT0(world, before, `C in T0 on ${source}`);
  }
});

// ---------------------------------------------------------------- R3

test('R3 another live process runs `claude --resume C`: the book is as it was and one plain line names api-bot/daily and T1; with it gone, the book moves', async (t) => {
  const box = await createSandbox(t);
  const world = await booked(box);
  await orcaReopens(box, world);
  const holder = await liveProcess(t, box, ['claude', '--resume', world.C]);
  const before = await bookText(world.bots);

  for (const [label, run] of [
    ['through the harness chain, its own harness also on `--resume C`', { tab: T0, session: world.C, line: ['--resume', world.C] }],
    ['in a tab Orca opened by itself', { via: 'tab', tab: T0, session: world.C }],
    ['on startup', { tab: T0, session: world.C, source: 'startup', line: ['--resume', world.C] }],
  ]) {
    const ran = await hook(box, world, { ...run, label });
    await assertGuardLine(ran, world, label);
    assert.equal(await bookText(world.bots), before, `${label}: the book is not changed at all, byte for byte`);
  }

  // A process whose command line holds C only inside a longer word does not run C.
  await holder.stop();
  await liveProcess(t, box, ['claude', '--resume', `${world.C}9`]);
  await assertC0Moves(box, world, 'with only C9 live elsewhere');
});

// ---------------------------------------------------------------- R4

test('R4 the process table cannot be read: the book moves to T0 as in R2, though another process runs C', async (t) => {
  for (const [label, run] of [
    ['ps refused', async (box) => ({ env: await refusingPs(box, { name: 'ps-refused' }) })],
    ['no ps on PATH', async (box) => ({ env: await withoutPs(box) })],
    ['ps refused, in a tab Orca opened by itself', async (box) => ({ via: 'tab', env: await refusingPs(box, { name: 'ps-refused-tab' }) })],
  ]) {
    const box = await createSandbox(t);
    const world = await booked(box);
    await orcaReopens(box, world);
    await liveProcess(t, box, ['claude', '--resume', world.C]);
    const before = await bookIn(world.bots, BOT);

    await hook(box, world, { tab: T0, session: world.C, line: ['--resume', world.C], ...await run(box), label });

    await assertMovedToT0(world, before, label);
  }
});

// ---------------------------------------------------------------- R5

const RC = randomUUID();
const RC_OLD = randomUUID();

/**
 * booked(), with a third session, old, that reported RC_OLD and then cleared
 * to RC in its tab TR, and was then retired: its entry moved to the book's
 * `retired` list, holding TR, RC, and RC_OLD in its history.
 */
async function withRetired(box) {
  const world = await booked(box);
  const { bots } = world;
  const added = await box.run(['session', 'add', '--bots', 'bots', '--bot', BOT, '--name', 'old', '--prompt', 'Keep the old ledger.']);
  assert.equal(added.code, 0, added.stderr);
  const up = await box.run(['up', '--bots', 'bots', '--bot', BOT]);
  assert.equal(up.code, 0, up.stderr);
  const tr = (await sessionIn(bots, BOT, 'old'))?.tab;
  assert.equal(typeof tr, 'string', 'the premise: old has a tab');
  for (const [session, source] of [[RC_OLD, 'startup'], [RC, 'clear']]) {
    const ran = await recordSession(box, { bots, bot: BOT, tab: tr, session, source });
    assert.equal(ran.code, 0, ran.stderr);
  }
  const retired = await box.run(['retire', '--bots', 'bots', '--bot', BOT, '--session', 'old']);
  assert.equal(retired.code, 0, `the retirement this test stands on did not happen: ${retired.stdout}${retired.stderr}`);

  const book = await bookIn(bots, BOT);
  assert.equal(book.sessions.old, undefined, 'the premise: old is off the live sessions');
  const entry = (book.retired ?? []).find((one) => one?.name === 'old');
  assert.ok(entry, `the premise: old is in the retired list, got: ${JSON.stringify(book.retired)}`);
  assert.equal(entry.tab, tr, 'the premise: the retired entry keeps its tab TR');
  assert.equal(entry.session, RC, 'the premise: the retired entry keeps its conversation RC');
  assert.deepEqual((entry.history ?? []).map((old) => old.session), [RC_OLD], 'the premise: RC_OLD is only in the retired entry\'s history');
  const named = Object.values(book.sessions).map((one) => one.tab);
  assert.ok(!named.includes(T0) && !named.includes(tr), `the premise: no live session names T0 or TR, got: ${JSON.stringify(named)}`);
  return { ...world, tr };
}

test('R5 a retired session\'s last conversation in T0: nothing printed and the book as it was, beside C in T0, which moves daily', async (t) => {
  const box = await createSandbox(t);
  const world = await withRetired(box);
  await orcaReopens(box, world);
  const before = await bookText(world.bots);

  for (const [label, run] of [
    ['RC in T0, on resume', { tab: T0, session: RC, line: ['--resume', RC] }],
    ['RC in T0, on startup', { tab: T0, session: RC, source: 'startup', line: ['--resume', RC] }],
    ['RC in a tab Orca opened by itself', { via: 'tab', tab: T0, session: RC }],
    ['RC_OLD, only in the retired entry\'s history, in T0', { tab: T0, session: RC_OLD, line: ['--resume', RC_OLD] }],
  ]) {
    const ran = await hook(box, world, { ...run, label });
    assertQuiet(ran, label);
    assert.equal(await bookText(world.bots), before, `${label}: the book is as it was`);
  }

  // RC in the retired session's own old tab: R1 holds there too, and nothing revives it.
  await hook(box, world, { tab: world.tr, session: RC, line: ['--resume', RC], label: 'RC in TR' });
  assert.equal(await bookText(world.bots), before, 'RC in TR: the book is as it was');

  await assertC0Moves(box, world);
});

// ---------------------------------------------------------------- R6

test('R6 in T0, an id no session holds now, or no tab id, or no session id: nothing printed and no book changed, beside C in T0, which moves daily', async (t) => {
  const box = await createSandbox(t);
  const world = await booked(box);
  await orcaReopens(box, world);
  const before = await bookText(world.bots);

  for (const [label, run] of [
    ['an id no session has ever held', { tab: T0, session: randomUUID() }],
    ['an id only in daily\'s history, on resume', { tab: T0, session: world.C_OLD, line: ['--resume', world.C_OLD] }],
    ['an id only in daily\'s history, on startup', { tab: T0, session: world.C_OLD, source: 'startup' }],
    ['no ORCA_TAB_ID', { session: world.C }],
    ['an empty ORCA_TAB_ID', { tab: '', session: world.C }],
    ['no session_id in the event', { tab: T0, stdin: `${JSON.stringify({ hook_event_name: 'SessionStart', source: 'resume', cwd: '/nowhere' })}\n` }],
  ]) {
    const ran = await hook(box, world, { ...run, label });
    assertQuiet(ran, label);
    assert.equal(await bookText(world.bots), before, `${label}: the book is as it was`);
  }

  await assertC0Moves(box, world);
});

test('R6 C is booked to bot A; the hook run for bot B in T0 prints nothing and changes neither book, beside C in T0 for bot A, which moves daily', async (t) => {
  const box = await createSandbox(t);
  const world = await booked(box);
  for (const args of [
    ['bot', 'create', '--bots', 'bots', '--name', 'web-bot', '--harness', 'claude'],
    ['session', 'add', '--bots', 'bots', '--bot', 'web-bot', '--name', 'daily', '--prompt', 'Keep the web pages up.'],
    ['up', '--bots', 'bots', '--bot', 'web-bot'],
  ]) {
    const result = await box.run(args);
    assert.equal(result.code, 0, `obk ${args.join(' ')}: ${result.stdout}${result.stderr}`);
  }
  await orcaReopens(box, world);
  const theirs = Object.values((await bookIn(world.bots, 'web-bot')).sessions ?? {}).map((entry) => entry.tab);
  assert.ok(theirs.length === 1 && !theirs.includes(T0), `the premise: web-bot's book does not name ${T0}, got: ${JSON.stringify(theirs)}`);
  const books = { a: await bookText(world.bots), b: await bookText(world.bots, 'web-bot') };

  for (const source of ['resume', 'startup']) {
    const ran = await hook(box, world, { bot: 'web-bot', tab: T0, session: world.C, source, line: ['--resume', world.C], label: `bot B on ${source}` });
    assertQuiet(ran, `bot B on ${source}`);
  }
  assert.equal(await bookText(world.bots), books.a, 'bot A\'s book is as it was');
  assert.equal(await bookText(world.bots, 'web-bot'), books.b, 'bot B\'s book is as it was');

  await assertC0Moves(box, world);
  assert.equal(await bookText(world.bots, 'web-bot'), books.b, 'and bot B\'s book is still as it was');
});

test('R6 C in its own booked tab T1 is answered as today, the main units alone, with the book as it was; then, T1 gone, C in T0 moves daily', async (t) => {
  const box = await createSandbox(t);
  const world = await booked(box);
  const before = await bookText(world.bots);
  const main = await mainOf(world);

  for (const source of ['resume', 'startup']) {
    const ran = await hook(box, world, { tab: world.t1, session: world.C, source, line: 'typed', label: `C in T1 on ${source}` });
    assert.equal(answerOf(ran, `C in T1 on ${source}`), main, `on ${source} in its own tab, C gets the main units alone, as today`);
    assert.equal(await bookText(world.bots), before, `on ${source}: the book is as it was`);
  }

  await orcaReopens(box, world);
  await assertC0Moves(box, world);
});

// ---------------------------------------------------------------- R7

test('R7 a Codex bot, #884\'s case: Codex resumed in T0 moves daily to T0 and is answered as in its own tab; a new conversation in T0 after it gets the start prompt', async (t) => {
  const box = await createSandbox(t);
  const world = await booked(box, { bot: 'codex-bot', harness: 'codex' });
  const found = kitHooksIn(await hooksIn(world.bots, world.bot, 'codex'));
  assert.equal(found.length, 1, `the premise: one kit hook command in the bot's Codex hook file, got: ${JSON.stringify(found)}`);
  // How the hook answers C in daily's own tab today, on a resume: the answer T0 should get.
  const own = await hook(box, world, { tab: world.t1, session: world.C, line: 'typed', label: 'Codex C in T1' });
  await orcaReopens(box, world);
  const before = await bookIn(world.bots, world.bot);

  const resumed = await hook(box, world, { via: 'tab', tab: T0, session: world.C, source: 'resume', label: 'Codex C resumed in T0' });

  assert.equal(resumed.stdout, own.stdout, 'answered as in daily\'s own tab');
  await assertMovedToT0(world, before, 'Codex C resumed in T0');

  // Codex's /new: the next prompt arrives as a start with the new id.
  const C2 = randomUUID();
  const renewed = await hook(box, world, { via: 'tab', tab: T0, session: C2, source: 'startup', label: 'a new Codex conversation in T0' });

  assert.equal(answerOf(renewed, 'a new Codex conversation in T0'), PROMPT, 'a Codex session gets its start prompt, and no main units');
  const daily = await sessionIn(world.bots, world.bot, 'daily');
  assert.deepEqual([daily.tab, daily.session], [T0, C2], 'daily runs the new conversation in T0');
});

test('R7 a Codex bot, the guard: another live process runs `codex resume C`: the book is as it was and one plain line names codex-bot/daily and T1; with it gone, the book moves', async (t) => {
  const box = await createSandbox(t);
  const world = await booked(box, { bot: 'codex-bot', harness: 'codex' });
  await orcaReopens(box, world);
  const holder = await liveProcess(t, box, ['codex', 'resume', world.C]);
  const before = await bookText(world.bots, world.bot);

  for (const [label, run] of [
    ['through the harness chain, its own harness also on `resume C`', { tab: T0, session: world.C, line: ['resume', world.C] }],
    ['in a Codex tab Orca opened by itself', { via: 'tab', tab: T0, session: world.C }],
  ]) {
    const ran = await hook(box, world, { ...run, label });
    await assertGuardLine(ran, world, label);
    assert.equal(await bookText(world.bots, world.bot), before, `${label}: the book is not changed at all, byte for byte`);
  }

  await holder.stop();
  const moved = await bookIn(world.bots, world.bot);
  await hook(box, world, { via: 'tab', tab: T0, session: world.C, label: 'with no other process on C' });
  await assertMovedToT0(world, moved, 'with no other process on C');
});

// ---------------------------------------------------------------- R9

test('R9 C reported in T0 by a harness the session started inside itself moves no book, beside the tab\'s own harness, which moves daily', async (t) => {
  const box = await createSandbox(t);
  const world = await booked(box);
  await orcaReopens(box, world);
  const before = await bookText(world.bots);

  for (const [label, run] of [
    ['nested under the harness chain', { via: 'nested', tab: T0, session: world.C }],
    ['nested in a tab Orca opened by itself', { via: 'tab', shape: 'nested', tab: T0, session: world.C }],
    ['nested, on startup', { via: 'nested', tab: T0, session: world.C, source: 'startup' }],
  ]) {
    await hook(box, world, { ...run, label });
    assert.equal(await bookText(world.bots), before, `${label}: the book is as it was`);
  }

  await assertC0Moves(box, world);
});

// ---------------------------------------------------------------- R10

/** Wait, a bounded time, until `file` is there. */
async function untilThere(file, ms, what) {
  const deadline = Date.now() + ms;
  while (!existsSync(file)) {
    assert.ok(Date.now() < deadline, what);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

test('R10 a message check of daily holds the mailbox turn: the hook in T0 leaves the book as it was and names api-bot/daily, T1 and Bot Father, the check binds the Run to the tab the book names, a clear in T0 then records nothing; once it is done, C in T0 moves daily', async (t) => {
  const box = await createSandbox(t);
  const world = await booked(box);
  await letterFor(box, world);
  // Orca has opened T0 and resumed C there, while daily's own check, started in
  // T1, is still in flight.
  const t1 = await orcaReopens(box, world, { closeT1: false });
  const { mailbox } = await sessionIn(world.bots, BOT, 'daily');

  // The check's bind is held in the fake Orca until the test lets it go, the
  // way the reviewer's probe held it: the next `orchestration run-use` from T1.
  // 30 s is longer than any wait the hook may use within its 10 s timeout; the
  // test lets it go as soon as the hook has answered.
  const gate = path.join(box.root, 'mail-gate');
  const runUses = orcaCallsOf(await box.orca.calls(), 'orchestration run-use').length;
  await box.orca.set({ hold: { command: 'orchestration run-use', gate, from: runUses, when: { ORCA_TERMINAL_HANDLE: t1.handle }, ms: 30_000 } });
  let released = false;
  const release = async () => {
    if (released) return;
    released = true;
    await writeFile(`${gate}.go`, 'go\n');
  };
  t.after(release);
  const checking = box.run(['message', 'check', '--bots', 'bots', '--bot', BOT, '--session', 'daily'], {
    env: { ...box.env, ORCA_TAB_ID: t1.tabId, ORCA_TERMINAL_HANDLE: t1.handle, ...launchLineEnv(box) },
  });
  await untilThere(`${gate}.held`, 20_000, 'the premise: daily\'s check reached its bind of the Run (orchestration run-use) from T1');
  const before = await bookText(world.bots);

  const ran = await hook(box, world, { tab: T0, session: world.C, line: ['--resume', world.C], label: 'C in T0 while the check holds the turn' });

  assert.ok(!existsSync(`${gate}.done`), 'the premise: the check was held for the whole of the hook\'s run');
  assert.equal(await bookText(world.bots), before, 'R10: the turn did not come, so the book is not changed at all, byte for byte');
  await assertGuardLine(ran, world, 'C in T0 while the check holds the turn');

  await release();
  const checked = await checking;
  assert.equal(checked.code, 0, `the premise: daily's check finishes once it is let go:\n${checked.stdout}${checked.stderr}`);
  const kept = await sessionIn(world.bots, BOT, 'daily');
  const run = (await box.orca.runs()).find((one) => one.id === mailbox);
  const holder = (await box.orca.terminals()).find((terminal) => terminal.tabId === kept.tab);
  assert.equal(run?.coordinator_handle, holder?.handle, `R10: mail and book agree: the Run is bound to the tab the book names (${kept.tab}), got: ${JSON.stringify(run)}`);

  // What a clear in T0 does then: it reports a new id that no session holds,
  // so nothing is printed and nothing recorded. The line cannot promise that a
  // clear moves the book; it sends the session to Bot Father instead.
  const C2 = randomUUID();
  const cleared = await hook(box, world, { tab: T0, session: C2, source: 'clear', line: ['--resume', world.C], label: 'a clear in T0 after the turn did not come' });
  assertQuiet(cleared, 'a clear in T0 after the turn did not come');
  assert.equal(await bookText(world.bots), before, 'a clear in T0 after the turn did not come: the book still names T1 and C, and C2 is not recorded');

  // The contrast: the turn is free now, and the report of C moves daily to T0.
  await assertC0Moves(box, world, 'C in T0 once the check is done');

  const line = answerOf(ran, 'C in T0 while the check holds the turn');
  assert.match(line, /(?:^|[^A-Za-z])Bot Father(?![A-Za-z])/, `R10: the line asks the session to have Bot Father look at api-bot/daily, and names Bot Father, got:\n${line}`);
});
