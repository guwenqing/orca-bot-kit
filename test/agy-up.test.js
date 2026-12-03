// A long-lived session on agy (Antigravity CLI), started, stopped and ended
// only through Orca (#870, R1 of requests/agy-through-orca/request.md), part
// B. This file covers:
//
//   B2  `obk up` of an agy session calls `orca agent launch` exactly once,
//       with `--agent antigravity`, `--surface terminal`, `--worktree
//       path:<bot home>`, the session's `--model` and `--effort` when set
//       (neither when not), and `--prompt` carrying the start prompt as
//       bot.yaml gives it (a prompt or a prompt file; with a work dir, the
//       kit's work-dir note below it, as on the other harnesses). No
//       `terminal create` and no `terminal send` for that session, and no
//       word of an agy command anywhere the kit types. The book then holds
//       the tab of the launched agent, and the session Orca reports for it. A
//       second `obk up` while the tab is live launches nothing. And, from the
//       same requirement: an agent that has not reported to Orca yet leaves
//       the book with its tab and no session; a tab the user closed is
//       launched again by `up`, and the book keeps the earlier session.
//   B2  The session Orca reports late, and a failed read after a launch
//       (review of PR #875). Orca lists an agent's orcaSessionId only once
//       the agent has reported, which can be after `agent launch` returns.
//       - An agent that reports after `up`: a second `up`, with the tab
//         still live, writes that session into the book and launches
//         nothing.
//       - The same, with the first `message check` in the agy tab after the
//         report: it makes the mailbox, leaves the book holding that session,
//         and launches nothing.
//       - `agent list` refused, or answering no JSON, after a good launch,
//         or `terminal list` refused after it (the launch answer's paneKey
//         is `<tabId>:<leafId>`, so the tab is known without a list): `up`
//         leaves the book holding the launched tab (its exit code and words
//         are the kit's choice, but no stack trace). A second `up` with the
//         list working again launches nothing, so there is one `agent
//         launch` in all, and it writes the session Orca reports.
//       - A mail check stays inside its time budget (twenty seconds for each
//         Orca call, forty for the whole check, as message-check-retry.test.js
//         gives them): with the agy session up and no session in the book,
//         and `agent list` held back a minute, the first check in the agy
//         tab ends well before the minute is out.
//   B3  `obk pause` closes the agy session's tab through `terminal close
//       --tab`. `obk unpause` and `obk restart` launch it again through
//       `agent launch` with its start prompt, and their answer says that agy
//       cannot resume, so it starts a new conversation. The book keeps the
//       earlier session in its history, as Orca had reported one.
//   B4  `obk retire` of an agy session, or of a whole bot with one, closes its
//       tab through `terminal close --tab`, and the session is off bot.yaml
//       and on the book's retired list, as for the other harnesses.
//   B9  In every run here, the fake `agy` first on the sandbox's PATH is
//       never called.
//
// The session Orca reports for an agy tab is the agent's `orcaSessionId` in
// `orca agent list`, matched to the tab by its pane key
// (helpers/fake-orca.js). The book holds it where it holds every session's
// conversation: `session`.
//
// Today the kit refuses `--harness agy` as an unknown harness, so each test
// here fails at its first agy command, in its setup.
//
// Every run is in the sandbox (helpers/cli.js): its own HOME, a fake Orca, and
// a fake `agy` that records any call. Nothing here runs agy, reaches the real
// Orca, or touches a file of agy's.

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, it as test } from 'node:test';
import { parse } from 'yaml';

import {
  bookIn,
  botHomeOf,
  cliOnLine,
  createSandbox,
  harnessPartOf,
  orcaCallsOf,
  orcaFlag,
  sessionIn,
  TAB_SHELL,
  typedInto,
} from './helpers/cli.js';
import {
  agentIn,
  agentLaunches,
  assertAgyLaunch,
  assertAgyNeverRan,
  callCount,
  callsSince,
  EFFORT,
  fakeAgy,
  inAgyTab,
  launchesIn,
  liveTab,
  MODEL,
  NAMES_AGY,
  RUNS_AGY,
  ok,
  PROMPT,
} from './helpers/agy.js';

const BOT = 'agy-bot';

const exists = (file) => stat(file).then(() => true, () => false);

/**
 * Bot Father, and agy-bot on agy with its session daily added with `daily`
 * (a model, an effort and PROMPT, unless told otherwise), and, with
 * `review`, a Claude Code session review beside it. Nothing of agy-bot is up.
 */
async function agyBot(box, { daily = ['--model', MODEL, '--effort', EFFORT, '--prompt', PROMPT], review = false } = {}) {
  const agy = await fakeAgy(box);
  await ok(box, ['init', '--bots', 'bots', '--harness', 'claude']);
  await ok(box, ['bot', 'create', '--bots', 'bots', '--name', BOT, '--harness', 'agy']);
  await ok(box, ['session', 'add', '--bots', 'bots', '--bot', BOT, '--name', 'daily', ...daily]);
  if (review) await ok(box, ['session', 'add', '--bots', 'bots', '--bot', BOT, '--name', 'review', '--harness', 'claude', '--prompt', 'You review the pull requests.']);
  const bots = box.path('bots');
  return { agy, bots, home: botHomeOf(bots, BOT) };
}

/** `obk up --bot agy-bot`, which must work; the Orca calls it made. */
async function upBot(box) {
  const from = await callCount(box);
  await ok(box, ['up', '--bots', 'bots', '--bot', BOT]);
  return callsSince(box, from);
}

/** agy-bot brought up: its daily tab, and the session Orca reported for it. */
async function agyUp(box, options) {
  const fleet = await agyBot(box, options);
  await upBot(box);
  const tab = await liveTab(box, fleet.bots, BOT, 'daily');
  const reported = (await agentIn(box, tab.handle))?.orcaSessionId;
  assert.equal(typeof reported, 'string', `the premise: Orca has a session for the agy tab, got: ${JSON.stringify(await agentIn(box, tab.handle))}`);
  assert.equal((await sessionIn(fleet.bots, BOT, 'daily'))?.session, reported, 'the premise: the book holds the session Orca reported');
  return { ...fleet, tab, reported };
}

/** The `terminal close` calls among `calls`. */
const closesIn = (calls) => orcaCallsOf(calls, 'terminal close');

/** Exactly one close among `calls`: of `handle`, the whole tab, by its own handle. */
function assertClosedTab(calls, handle, what) {
  const closes = closesIn(calls);
  assert.deepEqual(closes.map((call) => orcaFlag(call, '--terminal')), [handle], `${what}: one close, of the agy tab by its own handle, got: ${JSON.stringify(closes.map((call) => call.args))}`);
  assert.ok(closes[0].args.includes('--tab'), `${what}: the close takes the whole tab, --tab, got: ${JSON.stringify(closes[0].args)}`);
  assert.equal(orcaFlag(closes[0], '--worktree'), undefined, `${what}: never a close by project`);
  assert.ok(!closes[0].args.includes('--all'), `${what}: never --all`);
}

/** The conversation ids a session's history holds, whether written as entries or as plain strings. */
const historyIds = (entry) => [].concat(entry?.history ?? []).map((was) => (typeof was === 'string' ? was : was?.session));

/** The new tab and session after a relaunch: one agent launch among `calls`, carried out by the fake. */
async function relaunched(box, bots, calls, what) {
  const launches = launchesIn(calls);
  assert.equal(launches.length, 1, `${what}: one agent launch, got: ${JSON.stringify(launches.map((call) => call.args))}`);
  const launch = assertAgyLaunch(launches[0], bots, BOT, { model: MODEL, effort: EFFORT });
  assert.equal(launch.prompt, PROMPT, `${what}: with its start prompt, got: ${JSON.stringify(launch.prompt)}`);
  const last = (await agentLaunches(box)).at(-1);
  const entry = await sessionIn(bots, BOT, 'daily');
  assert.equal(entry?.tab, last.tabId, `${what}: the book holds the new tab, got: ${JSON.stringify(entry)}`);
  return { entry, now: (await agentIn(box, last.handle))?.orcaSessionId };
}

/** The answer says agy cannot resume, so the session starts a new conversation. */
function assertSaysNewConversation(result, what) {
  const said = result.stdout + result.stderr;
  assert.match(said, NAMES_AGY, `${what}: the answer names agy, got:\n${said}`);
  assert.match(said, /resum/i, `${what}: it says agy cannot resume, got:\n${said}`);
  assert.match(said, /\bnew\b/i, `${what}: and that it starts a new conversation, got:\n${said}`);
}

// =================================================================== B2 up

describe('B2 up of an agy session', { concurrency: 4 }, () => {
  test('B2 up calls agent launch once, in the bot\'s home, with the model, the effort and the start prompt; the Claude sibling gets its tab and launch line, the agy session neither', async (t) => {
    const box = await createSandbox(t);
    const { agy, bots, home } = await agyBot(box, { review: true });

    const calls = await upBot(box);

    const launches = launchesIn(calls);
    assert.equal(launches.length, 1, `one agent launch, for daily, got: ${JSON.stringify(launches.map((call) => call.args))}`);
    const launch = assertAgyLaunch(launches[0], bots, BOT, { model: MODEL, effort: EFFORT });
    assert.equal(launch.prompt, PROMPT, 'the start prompt as bot.yaml gives it');

    const [launched] = await agentLaunches(box);
    const creates = orcaCallsOf(calls, 'terminal create').filter((call) => orcaFlag(call, '--worktree') === `path:${home}`);
    assert.equal(creates.length, 1, `one tab made with terminal create in the bot's home, review's, got: ${JSON.stringify(creates.map((call) => call.args))}`);
    assert.ok(String(orcaFlag(creates[0], '--title')).endsWith(' review'), `and it is review's, got: ${JSON.stringify(creates[0].args)}`);
    const sends = orcaCallsOf(calls, 'terminal send');
    assert.deepEqual(sends.filter((call) => orcaFlag(call, '--terminal') === launched.handle).map((call) => call.args), [], 'nothing is typed into the agy tab');

    // The control: the Claude session beside it is started by its launch line, as ever.
    const review = await liveTab(box, bots, BOT, 'review');
    const [line] = typedInto(review);
    assert.ok(harnessPartOf(line ?? '').startsWith(`${TAB_SHELL} ${cliOnLine(box.cli)} claude `), `review's tab gets a Claude launch line, got: ${line}`);

    const typed = (await box.orca.terminals()).flatMap((terminal) => typedInto(terminal));
    assert.deepEqual(typed.filter((text) => RUNS_AGY.test(text)), [], 'no word of an agy command is typed into any tab');
    const entry = await sessionIn(bots, BOT, 'daily');
    assert.equal(entry?.tab, launched.tabId, `the book holds the tab Orca launched daily in, got: ${JSON.stringify(entry)}`);
    assert.equal(entry?.session, (await agentIn(box, launched.handle))?.orcaSessionId, `and the session Orca reports for it, got: ${JSON.stringify(entry)}`);
    await assertAgyNeverRan(agy);
  });

  test('B2 an agy session with no model and no effort is launched with neither', async (t) => {
    const box = await createSandbox(t);
    const { agy, bots } = await agyBot(box, { daily: ['--prompt', PROMPT] });

    const calls = await upBot(box);

    const launches = launchesIn(calls);
    assert.equal(launches.length, 1, `got: ${JSON.stringify(launches.map((call) => call.args))}`);
    assert.equal(assertAgyLaunch(launches[0], bots, BOT).prompt, PROMPT);
    await assertAgyNeverRan(agy);
  });

  test('B2 a start prompt from a prompt file is the launch\'s --prompt', async (t) => {
    const box = await createSandbox(t);
    const agy = await fakeAgy(box);
    await ok(box, ['init', '--bots', 'bots', '--harness', 'claude']);
    await ok(box, ['bot', 'create', '--bots', 'bots', '--name', BOT, '--harness', 'agy']);
    const bots = box.path('bots');
    const duty = 'You keep the release notes.\n\n- every merged pull request\n- every breaking change';
    await writeFile(path.join(botHomeOf(bots, BOT), 'daily.md'), `${duty}\n`);
    await ok(box, ['session', 'add', '--bots', 'bots', '--bot', BOT, '--name', 'daily', '--prompt-file', 'daily.md']);

    const calls = await upBot(box);

    const launches = launchesIn(calls);
    assert.equal(launches.length, 1, `got: ${JSON.stringify(launches.map((call) => call.args))}`);
    assert.equal(assertAgyLaunch(launches[0], bots, BOT).prompt, duty, 'the file\'s text, trimmed at its ends');
    await assertAgyNeverRan(agy);
  });

  test('B2 with a work dir, the prompt is the start prompt, a blank line, and the kit\'s one-sentence note naming the work dir', async (t) => {
    const box = await createSandbox(t);
    const { agy, bots, home } = await agyBot(box, { daily: ['--prompt', PROMPT, '--work-dir', 'work/api'] });

    const calls = await upBot(box);

    const launches = launchesIn(calls);
    assert.equal(launches.length, 1, `got: ${JSON.stringify(launches.map((call) => call.args))}`);
    const { prompt } = assertAgyLaunch(launches[0], bots, BOT);
    assert.ok(prompt.startsWith(`${PROMPT}\n\n`), `the start prompt first, the note a blank line below it, got: ${JSON.stringify(prompt)}`);
    const note = prompt.slice(PROMPT.length + 2);
    assert.ok(note.includes(path.join(home, 'work', 'api')), `the note names the work dir, got: ${JSON.stringify(note)}`);
    assert.ok(!note.trim().includes('\n'), `the note is one line, got: ${JSON.stringify(note)}`);
    await assertAgyNeverRan(agy);
  });

  test('B2 a second up while the agy tab is live launches nothing and makes no tab', async (t) => {
    const box = await createSandbox(t);
    const { agy, bots, tab } = await agyUp(box);

    const calls = await upBot(box);

    assert.deepEqual(launchesIn(calls).map((call) => call.args), [], 'no agent launch');
    assert.deepEqual(orcaCallsOf(calls, 'terminal create').map((call) => call.args), [], 'no tab made');
    assert.equal((await sessionIn(bots, BOT, 'daily'))?.tab, tab.tabId, 'the book still holds the same tab');
    await assertAgyNeverRan(agy);
  });

  test('B2 an agent that has not reported to Orca yet: up goes through, and the book holds its tab and no session', async (t) => {
    const box = await createSandbox(t);
    const { agy, bots } = await agyBot(box);
    await box.orca.set({ agentReports: false });

    const calls = await upBot(box);

    assert.equal(launchesIn(calls).length, 1);
    const [launched] = await agentLaunches(box);
    const entry = await sessionIn(bots, BOT, 'daily');
    assert.equal(entry?.tab, launched.tabId, `the book holds the tab, got: ${JSON.stringify(entry)}`);
    assert.equal(entry?.session ?? undefined, undefined, `and no session, since Orca has none for it yet, got: ${JSON.stringify(entry)}`);
    await assertAgyNeverRan(agy);
  });

  test('B2 up after the user closed the agy tab launches it again with its start prompt, and the book keeps the earlier session in its history', async (t) => {
    const box = await createSandbox(t);
    const { agy, bots, tab, reported } = await agyUp(box);
    await box.orca.set({ terminals: (await box.orca.terminals()).filter((one) => one.tabId !== tab.tabId) });

    const calls = await upBot(box);

    const { entry, now } = await relaunched(box, bots, calls, 'up after the close');
    assert.notEqual(entry.tab, tab.tabId, 'a new tab');
    assert.equal(entry.session, now, 'the book holds the session Orca reports for the new tab');
    assert.ok(historyIds(entry).includes(reported), `the earlier session is in the history, got: ${JSON.stringify(entry)}`);
    await assertAgyNeverRan(agy);
  });
});

// =================================================================== B2 a late report, a failed read

/** The agent in the terminal `handle` reports to Orca: it gets an orcaSessionId, a new UUID, which it answers. */
async function report(box, handle) {
  const id = randomUUID();
  const { agents = [] } = await box.orca.state();
  assert.ok(agents.some((agent) => agent.handle === handle), `the premise: Orca has an agent in ${handle}`);
  await box.orca.set({ agents: agents.map((agent) => (agent.handle === handle ? { ...agent, orcaSessionId: id } : agent)) });
  return id;
}

/** agy-bot up while its agent has not reported to Orca: the launched tab, and the book with that tab and no session. */
async function upNotReported(box) {
  const fleet = await agyBot(box);
  await box.orca.set({ agentReports: false });
  await upBot(box);
  const [launched] = await agentLaunches(box);
  const entry = await sessionIn(fleet.bots, BOT, 'daily');
  assert.equal(entry?.tab, launched.tabId, `the premise: the book holds the launched tab, got: ${JSON.stringify(entry)}`);
  assert.equal(entry?.session ?? undefined, undefined, `the premise: and no session yet, got: ${JSON.stringify(entry)}`);
  const tab = await liveTab(box, fleet.bots, BOT, 'daily');
  return { ...fleet, tab };
}

/**
 * `obk up` while `agent list` breaks after the launch (the knob `broken`
 * sets on the fake): the one launch, and the book holding its tab. Then,
 * with the list working again (`mended`), a second `up` that launches
 * nothing and writes the session Orca reports.
 */
async function assertFailedReadKeepsTheTab(box, broken, mended, what, failing = 'agent list') {
  const { agy, bots } = await agyBot(box);
  await box.orca.set(broken);

  const from = await callCount(box);
  const first = await box.run(['up', '--bots', 'bots', '--bot', BOT]);
  const firstCalls = await callsSince(box, from);

  const said = `${first.stdout}${first.stderr}`;
  assert.equal(launchesIn(firstCalls).length, 1, `${what}: the first up launches once, got:\n${said}`);
  assert.ok(orcaCallsOf(firstCalls, failing).length > 0, `the premise: the first up calls ${failing} after the launch, got: ${JSON.stringify(firstCalls.map((call) => call.args))}`);
  const [launched] = await agentLaunches(box);
  const entry = await sessionIn(bots, BOT, 'daily');
  assert.equal(entry?.tab, launched.tabId, `${what}: the book holds the tab Orca started, so a later up does not start a second agy, got: ${JSON.stringify(entry)}\nup said (exit ${first.code}):\n${said}`);
  assert.ok(!/^\s+at /m.test(said), `${what}: a message, not a crash:\n${said}`);

  await box.orca.set(mended);
  const calls = await upBot(box);

  assert.deepEqual(launchesIn(calls).map((call) => call.args), [], `${what}: the second up launches nothing`);
  assert.equal((await agentLaunches(box)).length, 1, `${what}: one agent launch in all`);
  assert.deepEqual(orcaCallsOf(calls, 'terminal create').map((call) => call.args), [], `${what}: the second up makes no tab`);
  const now = await sessionIn(bots, BOT, 'daily');
  assert.equal(now?.tab, launched.tabId, `${what}: the book still holds the launched tab, got: ${JSON.stringify(now)}`);
  const reported = (await agentIn(box, launched.handle))?.orcaSessionId;
  assert.equal(typeof reported, 'string', 'the premise: Orca has a session for the agy tab');
  assert.equal(now?.session, reported, `${what}: the second up writes the session Orca reports, got: ${JSON.stringify(now)}`);
  await assertAgyNeverRan(agy);
}

/** How long Orca holds back its answer to `agent list`: far past the kit's twenty seconds for a call and its forty for a check. */
const HANG_MS = 60_000;

/** The case's own limit: the kit's forty seconds, the setup, and a busy machine. */
const CASE_MS = 150_000;

describe('B2 the session Orca reports late, and a failed read after a launch', { concurrency: 4 }, () => {
  test('B2 an agent that reports after up: a second up, with the tab still live, writes the session Orca now reports into the book and launches nothing', async (t) => {
    const box = await createSandbox(t);
    const { agy, bots, tab } = await upNotReported(box);
    const reported = await report(box, tab.handle);

    const calls = await upBot(box);

    assert.deepEqual(launchesIn(calls).map((call) => call.args), [], 'no second agent launch');
    assert.deepEqual(orcaCallsOf(calls, 'terminal create').map((call) => call.args), [], 'no tab made');
    const entry = await sessionIn(bots, BOT, 'daily');
    assert.equal(entry?.tab, tab.tabId, `the book still holds the same tab, got: ${JSON.stringify(entry)}`);
    assert.equal(entry?.session, reported, `the book holds the session Orca now reports for the tab, got: ${JSON.stringify(entry)}`);
    await assertAgyNeverRan(agy);
  });

  test('B2 an agent that reports after up: the first message check in the agy tab makes the mailbox, leaves the book holding the session Orca now reports, and launches nothing', async (t) => {
    const box = await createSandbox(t);
    const { agy, bots, tab } = await upNotReported(box);
    const reported = await report(box, tab.handle);

    const from = await callCount(box);
    await ok(box, ['message', 'check', '--bots', 'bots'], { env: inAgyTab(box, tab) });
    const calls = await callsSince(box, from);

    assert.deepEqual(launchesIn(calls).map((call) => call.args), [], 'no agent launch');
    const entry = await sessionIn(bots, BOT, 'daily');
    assert.equal(typeof entry?.mailbox, 'string', `the premise: the first check made the mailbox, got: ${JSON.stringify(entry)}`);
    assert.equal(entry?.tab, tab.tabId, `the book still holds the same tab, got: ${JSON.stringify(entry)}`);
    assert.equal(entry?.session, reported, `the book holds the session Orca now reports for the tab, got: ${JSON.stringify(entry)}`);
    await assertAgyNeverRan(agy);
  });

  test('B2 agent list refused after a good launch: up leaves the book holding the launched tab; a second up with the list working launches nothing and writes the session', async (t) => {
    const box = await createSandbox(t);
    await assertFailedReadKeepsTheTab(
      box,
      { fail: { 'agent list': { since: 'agent launch', code: 'runtime_error', message: 'the agent list could not be read' } } },
      { fail: {} },
      'agent list refused',
    );
  });

  test('B2 agent list answering no JSON after a good launch: up leaves the book holding the launched tab; a second up with the list working launches nothing and writes the session', async (t) => {
    const box = await createSandbox(t);
    await assertFailedReadKeepsTheTab(
      box,
      { garbage: { command: 'agent list', since: 'agent launch', text: 'not json at all\n' } },
      { garbage: null },
      'agent list with no JSON',
    );
  });

  test('B2 terminal list refused after a good launch: up leaves the book holding the launched tab; a second up with the list working launches nothing and writes the session', async (t) => {
    const box = await createSandbox(t);
    await assertFailedReadKeepsTheTab(
      box,
      { fail: { 'terminal list': { since: 'agent launch', code: 'runtime_error', message: 'the terminal list could not be read' } } },
      { fail: {} },
      'terminal list refused',
      'terminal list',
    );
  });

  test('B2 a check in the agy tab, with no session in the book and agent list held back a minute, ends within the check\'s budget', { timeout: CASE_MS }, async (t) => {
    const box = await createSandbox(t);
    const { agy, tab } = await upNotReported(box);
    const lists = orcaCallsOf(await box.orca.calls(), 'agent list').length;
    await box.orca.set({ hang: { command: 'agent list', ms: HANG_MS, from: lists } });
    const from = await callCount(box);

    const started = Date.now();
    const ran = await box.run(['message', 'check', '--bots', 'bots'], { env: inAgyTab(box, tab) });
    const took = Date.now() - started;

    const said = `${ran.stdout}${ran.stderr}`;
    const calls = await callsSince(box, from);
    assert.ok(orcaCallsOf(calls, 'agent list').length > 0, `the premise: the check asked Orca for agent list, which is held back, got: ${JSON.stringify(calls.map((call) => call.args))}`);
    assert.ok(took < HANG_MS, `the check ends within its budget, not when Orca's late answer comes, took ${took} ms (exit ${ran.code}):\n${said}`);
    assert.ok(!/^\s+at /m.test(said), `a message, not a crash:\n${said}`);
    assert.deepEqual(launchesIn(calls).map((call) => call.args), [], 'no agent launch');
    await assertAgyNeverRan(agy);
  });
});

// =================================================================== B3 pause, unpause, restart

describe('B3 pause, unpause and restart of an agy session', { concurrency: 4 }, () => {
  test('B3 pause closes the agy tab through terminal close --tab, by its own handle, and launches nothing', async (t) => {
    const box = await createSandbox(t);
    const { agy, bots, tab } = await agyUp(box);
    const from = await callCount(box);

    await ok(box, ['pause', '--bots', 'bots', '--bot', BOT, '--session', 'daily']);

    const calls = await callsSince(box, from);
    assertClosedTab(calls, tab.handle, 'pause');
    assert.deepEqual(launchesIn(calls).map((call) => call.args), [], 'a pause launches nothing');
    assert.equal((await box.orca.terminals()).some((one) => one.handle === tab.handle), false, 'the agy tab is gone');
    // A paused session stays closed at the next up.
    assert.deepEqual(launchesIn(await upBot(box)).map((call) => call.args), [], 'up leaves a paused agy session closed');
    assert.equal(typeof (await sessionIn(bots, BOT, 'daily'))?.session, 'string', 'the book keeps the session');
    await assertAgyNeverRan(agy);
  });

  test('B3 unpause launches the agy session again with its start prompt, says agy cannot resume so it starts a new conversation, and the book keeps the earlier session in its history', async (t) => {
    const box = await createSandbox(t);
    const { agy, bots, tab, reported } = await agyUp(box);
    await ok(box, ['pause', '--bots', 'bots', '--bot', BOT, '--session', 'daily']);
    const from = await callCount(box);

    const result = await ok(box, ['unpause', '--bots', 'bots', '--bot', BOT, '--session', 'daily']);

    const calls = await callsSince(box, from);
    const { entry, now } = await relaunched(box, bots, calls, 'unpause');
    assert.notEqual(entry.tab, tab.tabId, 'a new tab');
    assert.deepEqual(orcaCallsOf(calls, 'terminal send').map((call) => call.args), [], 'nothing is typed');
    assertSaysNewConversation(result, 'unpause');
    assert.equal(entry.session, now, 'the book holds the session Orca reports for the new tab');
    assert.ok(historyIds(entry).includes(reported), `the earlier session is in the history, got: ${JSON.stringify(entry)}`);
    await assertAgyNeverRan(agy);
  });

  test('B3 restart closes the agy tab through terminal close --tab and launches it again with its start prompt, says agy cannot resume, and the book keeps the earlier session in its history', async (t) => {
    const box = await createSandbox(t);
    const { agy, bots, tab, reported } = await agyUp(box);
    const from = await callCount(box);

    const result = await ok(box, ['restart', '--bots', 'bots', '--bot', BOT, '--session', 'daily']);

    const calls = await callsSince(box, from);
    assertClosedTab(calls, tab.handle, 'restart');
    const { entry, now } = await relaunched(box, bots, calls, 'restart');
    assert.notEqual(entry.tab, tab.tabId, 'a new tab');
    assert.equal((await box.orca.terminals()).some((one) => one.handle === tab.handle), false, 'the old agy tab is gone');
    assert.deepEqual(orcaCallsOf(calls, 'terminal send').map((call) => call.args), [], 'nothing is typed');
    assertSaysNewConversation(result, 'restart');
    assert.equal(entry.session, now, 'the book holds the session Orca reports for the new tab');
    assert.ok(historyIds(entry).includes(reported), `the earlier session is in the history, got: ${JSON.stringify(entry)}`);
    await assertAgyNeverRan(agy);
  });
});

// =================================================================== B4 retire

describe('B4 retire of an agy session and of an agy bot', { concurrency: 4 }, () => {
  test('B4 retire of an agy session closes its tab through terminal close --tab; it is off bot.yaml and the book\'s live list, and on its retired list; its Claude sibling stays', async (t) => {
    const box = await createSandbox(t);
    const { agy, bots, home } = await agyBot(box, { review: true });
    await upBot(box);
    const tab = await liveTab(box, bots, BOT, 'daily');
    const review = await liveTab(box, bots, BOT, 'review');
    const from = await callCount(box);

    await ok(box, ['retire', '--bots', 'bots', '--bot', BOT, '--session', 'daily']);

    assertClosedTab(await callsSince(box, from), tab.handle, 'retire');
    const names = (parse(await readFile(path.join(home, 'bot.yaml'), 'utf8')).sessions ?? []).map((one) => one?.name);
    assert.deepEqual(names, ['review'], 'daily is off bot.yaml, review is still there');
    const book = await bookIn(bots, BOT);
    assert.equal(book.sessions?.daily, undefined, `daily is off the book's live list, got: ${JSON.stringify(book.sessions)}`);
    assert.equal((book.retired ?? []).filter((one) => one?.name === 'daily').length, 1, `and on its retired list once, got: ${JSON.stringify(book.retired)}`);
    assert.equal(book.sessions?.review?.tab, review.tabId, 'the control: review keeps its tab');
    await assertAgyNeverRan(agy);
  });

  test('B4 retire of an agy bot closes the agy tab through terminal close --tab, then deletes its project and moves its folder to retired/', async (t) => {
    const box = await createSandbox(t);
    const { agy, bots, home, tab } = await agyUp(box);
    const from = await callCount(box);

    await ok(box, ['retire', '--bots', 'bots', '--bot', BOT]);

    const calls = await callsSince(box, from);
    assertClosedTab(calls, tab.handle, 'retire of the bot');
    const deletes = orcaCallsOf(calls, 'project setup-delete');
    assert.equal(deletes.length, 1, `its project is deleted, got: ${JSON.stringify(calls.map((call) => call.args))}`);
    assert.ok(calls.indexOf(closesIn(calls)[0]) < calls.indexOf(deletes[0]), 'the tab goes first, the project after');
    assert.equal(await exists(home), false, 'the bot is gone from bots/');
    assert.equal(await exists(path.join(bots, 'retired', BOT, 'bot.yaml')), true, 'and is in retired/');
    await assertAgyNeverRan(agy);
  });
});
