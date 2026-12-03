// What the kit does not do yet for a session on agy (Antigravity CLI)
// (#870, R1 of requests/agy-through-orca/request.md), part B. This file
// covers:
//
//   B7  `obk session clear`, `obk session compact`, `obk temp answer` and
//       `obk message send --interrupt` for an agy session type nothing into
//       its tab, exit non-zero, and say that the kit does not do this on agy
//       yet. The request: "The kit does not yet clear, compact or interrupt
//       an agy session, or answer a first-run screen in its tab, and it MUST
//       say so where a user tries it."
//   B9  In every run here, the fake `agy` first on the sandbox's PATH is
//       never called.
//
// Each has a control beside it, on a Claude Code session in the same fleet:
// the same command gets as far as typing into the Claude tab. So a kit that
// refuses every session, or types into none, does not pass.
//
// The controls lean on the screens a Claude tab shows while a command is
// typed (helpers/screens.js), as test/session-clear.test.js and
// test/temp-answer.test.js do: a clear and a compact whose slash menu never
// comes up are typed and taken back; the Teach auto mode form that goes at
// Esc is answered.
//
// Today the kit refuses `--harness agy` as an unknown harness, so each test
// here fails at its first agy command, in its setup.
//
// Every run is in the sandbox (helpers/cli.js): its own HOME, a fake Orca, and
// a fake `agy` that records any call. Nothing here runs agy, reaches the real
// Orca, or touches a file of agy's.

import assert from 'node:assert/strict';
import { describe, it as test } from 'node:test';

import { createSandbox, harnessComesUp, kitLaunchMark, orcaCallsOf, orcaFlag, sessionIn } from './helpers/cli.js';
import {
  assertAgyNeverRan,
  assertPlainRefusal,
  callCount,
  callsSince,
  fakeAgy,
  inAgyTab,
  liveTab,
  NAMES_AGY,
  ok,
  PROMPT,
  typedByTab,
} from './helpers/agy.js';
import { CLAUDE_ANSWERED, CLAUDE_CLEAR_NO_MENU, CLAUDE_IDLE, CLAUDE_TEACH_FORM, whileTyping } from './helpers/screens.js';

const AGY_BOT = 'agy-bot';
const API_BOT = 'api-bot';

/** `/compact` typed into Claude Code's input line with no menu above the box: test/session-clear.test.js's reconstruction. */
const CLAUDE_COMPACT_NO_MENU = CLAUDE_CLEAR_NO_MENU.map((row) => (row === '❯ /clear' ? '❯ /compact' : row));

/**
 * Bot Father; api-bot on Claude Code with daily and review, each with a
 * conversation its harness reported as it came up; agy-bot on agy with daily.
 * All brought up.
 */
async function fleet(box) {
  const agy = await fakeAgy(box);
  await ok(box, ['init', '--bots', 'bots', '--harness', 'claude']);
  await ok(box, ['bot', 'create', '--bots', 'bots', '--name', API_BOT, '--harness', 'claude']);
  for (const name of ['daily', 'review']) await ok(box, ['session', 'add', '--bots', 'bots', '--bot', API_BOT, '--name', name, '--prompt', PROMPT]);
  await ok(box, ['bot', 'create', '--bots', 'bots', '--name', AGY_BOT, '--harness', 'agy']);
  await ok(box, ['session', 'add', '--bots', 'bots', '--bot', AGY_BOT, '--name', 'daily', '--prompt', PROMPT]);
  const bots = box.path('bots');
  for (const name of ['daily', 'review']) await harnessComesUp(box, { bots, bot: API_BOT, session: name, id: `sess-${name}` });
  await ok(box, ['up', '--bots', 'bots']);
  assert.equal((await sessionIn(bots, API_BOT, 'daily'))?.session, 'sess-daily', 'the premise: the book holds the Claude session\'s conversation');
  return {
    agy,
    bots,
    agyTab: await liveTab(box, bots, AGY_BOT, 'daily'),
    claudeTab: await liveTab(box, bots, API_BOT, 'daily'),
  };
}

/** Change one of Orca's terminals, found by its tab id. */
async function changeTab(box, tabId, change) {
  await box.orca.set({ terminals: (await box.orca.terminals()).map((one) => (one.tabId === tabId ? { ...one, ...change } : one)) });
}

/** What was typed since `before` (from `typedByTab`), by tab id, for the tabs that got anything. */
async function typedSince(box, before) {
  const typed = {};
  for (const [tab, texts] of Object.entries(await typedByTab(box))) {
    const since = texts.slice((before[tab] ?? []).length);
    if (since.length > 0) typed[tab] = since;
  }
  return typed;
}

/**
 * B7: refused, nothing typed into any tab, and the words say the kit does not
 * do this on agy yet. Answers what it said.
 */
async function assertNotYetOnAgy(box, run, what) {
  const before = await typedByTab(box);
  const said = assertPlainRefusal(await run(), what);
  assert.deepEqual(await typedSince(box, before), {}, `${what}: nothing is typed into any tab`);
  assert.match(said, NAMES_AGY, `${what}: the answer says it is about agy, got:\n${said}`);
  assert.match(said, /\byet\b/i, `${what}: and that the kit does not do this on agy yet, got:\n${said}`);
  return said;
}

/** The control: `run` typed something into the Claude tab `tabId`. */
async function assertTypedInto(box, tabId, run, what) {
  const before = await typedByTab(box);
  await run();
  const typed = await typedSince(box, before);
  assert.ok((typed[tabId] ?? []).length > 0, `${what}: the control types into the Claude tab, got: ${JSON.stringify(typed)}`);
}

const sessionCommand = (box, verb, bot) => box.run(['session', verb, '--bots', 'bots', '--bot', bot, '--session', 'daily']);

describe('B7 what the kit does not do on agy yet', { concurrency: 4 }, () => {
  test('B7 session clear of an agy session types nothing, exits non-zero, and says the kit does not clear an agy session yet; on Claude Code it types', async (t) => {
    const box = await createSandbox(t);
    const { agy, claudeTab } = await fleet(box);

    await assertNotYetOnAgy(box, () => sessionCommand(box, 'clear', AGY_BOT), 'session clear on agy');

    await changeTab(box, claudeTab.tabId, { nextScreens: [...whileTyping('claude', '/clear'), CLAUDE_CLEAR_NO_MENU, CLAUDE_IDLE] });
    await assertTypedInto(box, claudeTab.tabId, () => sessionCommand(box, 'clear', API_BOT), 'session clear on Claude Code');
    await assertAgyNeverRan(agy);
  });

  test('B7 session compact of an agy session types nothing, exits non-zero, and says the kit does not compact an agy session yet; on Claude Code it types', async (t) => {
    const box = await createSandbox(t);
    const { agy, claudeTab } = await fleet(box);

    await assertNotYetOnAgy(box, () => sessionCommand(box, 'compact', AGY_BOT), 'session compact on agy');

    await changeTab(box, claudeTab.tabId, { nextScreens: [...whileTyping('claude', '/compact'), CLAUDE_COMPACT_NO_MENU, CLAUDE_IDLE] });
    await assertTypedInto(box, claudeTab.tabId, () => sessionCommand(box, 'compact', API_BOT), 'session compact on Claude Code');
    await assertAgyNeverRan(agy);
  });

  test('B7 message send --interrupt to a busy agy session types nothing, exits non-zero, and says the kit does not interrupt an agy session yet; to a busy Claude session it presses Escape', async (t) => {
    const box = await createSandbox(t);
    const { agy, agyTab, claudeTab } = await fleet(box);
    // The agy session's mailbox, made in its own tab, so the send is not refused for want of one.
    await ok(box, ['message', 'check', '--bots', 'bots'], { env: inAgyTab(box, agyTab) });
    assert.equal(typeof (await sessionIn(box.path('bots'), AGY_BOT, 'daily'))?.mailbox, 'string', 'the premise: the agy session has its mailbox');
    for (const tab of [agyTab, claudeTab]) await changeTab(box, tab.tabId, { tuiIdle: 'busy' });
    const interrupt = (to) => box.run(['message', 'send', '--bots', 'bots', '--to', to, '--from', `${API_BOT}/review`, '--subject', 'the staging host', '--text', 'It is down again.', '--interrupt']);

    await assertNotYetOnAgy(box, () => interrupt(`${AGY_BOT}/daily`), 'send --interrupt to agy');

    // The control: the same to the busy Claude session presses one Escape in its tab.
    const from = await callCount(box);
    const result = await interrupt(`${API_BOT}/daily`);
    assert.equal(result.code, 0, `the control should go:\n${result.stdout}${result.stderr}`);
    const sends = orcaCallsOf(await callsSince(box, from), 'terminal send');
    assert.deepEqual(sends.map((call) => [orcaFlag(call, '--terminal'), orcaFlag(call, '--text')]), [[claudeTab.handle, '\x1b']], 'one Escape into the Claude tab');
    await assertAgyNeverRan(agy);
  });

  test('B7 temp answer of an agy temporary session types nothing, exits non-zero, and says the kit does not answer a screen in an agy tab yet; on a Claude temporary session it answers', async (t) => {
    const box = await createSandbox(t);
    const { agy, bots, claudeTab } = await fleet(box);
    await ok(box, ['permission', 'approval', '--bots', 'bots', '--bot', API_BOT, '--temps', '--approval', 'dangerously-skip']);
    const maker = { env: { ...box.env, ORCA_TERMINAL_HANDLE: claudeTab.handle, ORCA_TAB_ID: claudeTab.tabId, ...kitLaunchMark(box, claudeTab) } };
    await ok(box, ['temp', 'make', '--bots', 'bots', '--name', 'scout', '--prompt', 'Read the open pull request.', '--harness', 'agy'], maker);
    await ok(box, ['temp', 'make', '--bots', 'bots', '--name', 'drafter', '--prompt', 'Read the open pull request.', '--harness', 'claude'], maker);
    // Both tabs show the Teach auto mode form that goes at Esc: what a kit
    // that read the agy tab as Claude Code's would find and answer.
    const scout = await liveTab(box, bots, API_BOT, 'scout');
    const drafter = await liveTab(box, bots, API_BOT, 'drafter');
    for (const tab of [scout, drafter]) await changeTab(box, tab.tabId, { screen: CLAUDE_TEACH_FORM, screenAfterSend: CLAUDE_ANSWERED });
    const answer = (name) => box.run(['temp', 'answer', '--bots', 'bots', '--name', name], maker);

    await assertNotYetOnAgy(box, () => answer('scout'), 'temp answer on agy');

    // The control: the Claude temporary session's form is answered with Esc.
    const before = await typedByTab(box);
    const result = await answer('drafter');
    assert.equal(result.code, 0, `the control should go:\n${result.stdout}${result.stderr}`);
    assert.deepEqual(await typedSince(box, before), { [drafter.tabId]: ['\x1b'] }, 'Esc into the Claude temporary session\'s tab alone');
    await assertAgyNeverRan(agy);
  });
});
