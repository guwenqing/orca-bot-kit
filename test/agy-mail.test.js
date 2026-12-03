// Fleet mail for a session on agy (Antigravity CLI) (#870, R1 of
// requests/agy-through-orca/request.md), part B. This file covers:
//
//   B6  The kit types no launch line into an agy tab, so it cannot make the
//       session's mailbox before the session starts. So:
//       - `obk message send` to an agy session that has no mailbox yet is
//         refused with a plain reason, and sends nothing;
//       - `obk message check` run in the agy session's own tab (ORCA_TAB_ID
//         the book's tab, ORCA_TERMINAL_HANDLE its handle, nothing of the
//         kit's launch line) makes its mailbox there, with an `orchestration
//         run-create` from that tab, and writes it to the book; after that,
//         `obk message send` to it goes to `run:<that id>`;
//       - `obk message send` from the agy session in its own tab, before it
//         has a mailbox, makes its mailbox first in the same way, and the
//         letter goes from it;
//       - only its own tab makes it: Orca binds a new Run to the tab that
//         makes it, so a mailbox made anywhere else would be bound to the
//         wrong tab. `obk message check --bot agy-bot --session daily` run
//         from another session's tab, from no tab at all, or with the agy
//         tab's ORCA_TAB_ID but another tab's ORCA_TERMINAL_HANDLE, makes no
//         Run and writes no mailbox; from another session's tab it says the
//         session has no mailbox yet. Each beside the control: the check in
//         the agy tab itself makes one.
//   B9  In every run here, the fake `agy` first on the sandbox's PATH is
//       never called.
//
// Each refusal has a control beside it: the same send to a Claude session
// goes. Today the kit refuses `--harness agy` as an unknown harness, so each
// test here fails at its first agy command, in its setup.
//
// Every run is in the sandbox (helpers/cli.js): its own HOME, a fake Orca, and
// a fake `agy` that records any call. Nothing here runs agy, reaches the real
// Orca, or touches a file of agy's.

import assert from 'node:assert/strict';
import { describe, it as test } from 'node:test';

import { createSandbox, orcaCallsOf, orcaCommand, sessionIn } from './helpers/cli.js';
import {
  assertAgyNeverRan,
  assertPlainRefusal,
  callCount,
  callsSince,
  fakeAgy,
  inAgyTab,
  liveTab,
  ok,
  PROMPT,
} from './helpers/agy.js';

const AGY_BOT = 'agy-bot';

/** Bot Father, writer on Claude Code and agy-bot on agy, each with a session daily, all brought up. */
async function fleet(box) {
  const agy = await fakeAgy(box);
  await ok(box, ['init', '--bots', 'bots', '--harness', 'claude']);
  await ok(box, ['bot', 'create', '--bots', 'bots', '--name', 'writer', '--harness', 'claude']);
  await ok(box, ['session', 'add', '--bots', 'bots', '--bot', 'writer', '--name', 'daily', '--prompt', 'You write the release notes.']);
  await ok(box, ['bot', 'create', '--bots', 'bots', '--name', AGY_BOT, '--harness', 'agy']);
  await ok(box, ['session', 'add', '--bots', 'bots', '--bot', AGY_BOT, '--name', 'daily', '--prompt', PROMPT]);
  await ok(box, ['up', '--bots', 'bots']);
  const bots = box.path('bots');
  return { agy, bots, tab: await liveTab(box, bots, AGY_BOT, 'daily') };
}

/** The mailbox address of one session, as a send writes it. */
async function mailboxOf(bots, bot, session = 'daily') {
  const mailbox = (await sessionIn(bots, bot, session))?.mailbox;
  assert.equal(typeof mailbox, 'string', `${bot}/${session} should have a mailbox, got: ${JSON.stringify(await sessionIn(bots, bot, session))}`);
  return `run:${mailbox}`;
}

/** `obk message send`, plain output; the letters it queued and the Orca calls it made. */
async function send(box, { to, from, subject = 'the staging host', text = 'It is down again.', env } = {}) {
  const before = (await box.orca.messages()).length;
  const fromCall = await callCount(box);
  const result = await box.run([
    'message', 'send', '--bots', 'bots', '--to', to, ...(from === undefined ? [] : ['--from', from]),
    '--subject', subject, '--text', text,
  ], env === undefined ? {} : { env });
  return { ...result, added: (await box.orca.messages()).slice(before), calls: await callsSince(box, fromCall) };
}

/** Exit 0, and exactly one letter queued, from `from` to `to` (mailbox addresses). */
function assertPosted(result, { from, to }) {
  assert.equal(result.code, 0, `the send should have gone:\n${result.stdout}${result.stderr}`);
  assert.equal(result.added.length, 1, `one letter should be queued, got: ${JSON.stringify(result.added)}`);
  assert.equal(result.added[0].to, to, `into the receiver's own mailbox, got: ${JSON.stringify(result.added[0])}`);
  assert.equal(result.added[0].from, from, `from the sender's own mailbox, got: ${JSON.stringify(result.added[0])}`);
}

/** The `orchestration run-create` calls among `calls` made from the terminal `handle`. */
const runCreatesFrom = (calls, handle) => orcaCallsOf(calls, 'orchestration run-create').filter((call) => call.caller === handle);

/** The session's mailbox is a Run made from its own tab and bound to it, as the book says. */
async function assertMailboxMadeInTab(box, bots, calls, tab, what) {
  const made = runCreatesFrom(calls, tab.handle);
  assert.equal(made.length, 1, `${what}: one run-create, from the agy tab, got: ${JSON.stringify(orcaCallsOf(calls, 'orchestration run-create').map((call) => ({ args: call.args, caller: call.caller })))}`);
  const mailbox = (await sessionIn(bots, AGY_BOT, 'daily'))?.mailbox;
  assert.equal(typeof mailbox, 'string', `${what}: the book holds the agy session's mailbox, got: ${JSON.stringify(await sessionIn(bots, AGY_BOT, 'daily'))}`);
  const run = (await box.orca.runs()).find((one) => one.id === mailbox);
  assert.ok(run, `${what}: Orca has the Run the book names, got: ${JSON.stringify(await box.orca.runs())}`);
  assert.equal(run.coordinator_handle, tab.handle, `${what}: the Run is bound to the agy tab, so Orca's notice goes there`);
  return mailbox;
}

describe('B6 mail for an agy session', { concurrency: 3 }, () => {
  test('B6 a send to an agy session with no mailbox yet is refused with a plain reason, and nothing is queued, posted or typed; the same send to a Claude session goes', async (t) => {
    const box = await createSandbox(t);
    const { agy, bots } = await fleet(box);
    assert.equal((await sessionIn(bots, AGY_BOT, 'daily'))?.mailbox, undefined, 'the premise: up gave the agy session no mailbox');

    const result = await send(box, { to: `${AGY_BOT}/daily`, from: 'bot-father/daily' });

    const said = assertPlainRefusal(result, 'a send to an agy session with no mailbox');
    assert.ok(said.includes(AGY_BOT) || said.includes('daily'), `the reason names the session, got:\n${said}`);
    assert.match(said, /mailbox/i, `and says it has no mailbox yet, got:\n${said}`);
    assert.deepEqual(result.added, [], 'nothing is queued');
    const wrote = result.calls.map(orcaCommand).filter((command) => ['orchestration send', 'terminal send', 'orchestration run-create'].includes(command));
    assert.deepEqual(wrote, [], 'nothing is posted, typed or made');

    // The control: the same send to the Claude session goes.
    assertPosted(await send(box, { to: 'writer/daily', from: 'bot-father/daily' }), { from: await mailboxOf(bots, 'bot-father'), to: await mailboxOf(bots, 'writer') });
    await assertAgyNeverRan(agy);
  });

  test('B6 message check in the agy session\'s own tab makes its mailbox there and writes it to the book; a send to it then goes to run:<that id>, and a second check makes no second Run', async (t) => {
    const box = await createSandbox(t);
    const { agy, bots, tab } = await fleet(box);
    const from = await callCount(box);

    await ok(box, ['message', 'check', '--bots', 'bots'], { env: inAgyTab(box, tab) });

    const mailbox = await assertMailboxMadeInTab(box, bots, await callsSince(box, from), tab, 'the first check');
    const result = await send(box, { to: `${AGY_BOT}/daily`, from: 'writer/daily' });
    assertPosted(result, { from: await mailboxOf(bots, 'writer'), to: `run:${mailbox}` });
    assert.deepEqual(orcaCallsOf(result.calls, 'terminal send').map((call) => call.args), [], 'nothing is typed: Orca tells the tab itself');

    const again = await callCount(box);
    await ok(box, ['message', 'check', '--bots', 'bots'], { env: inAgyTab(box, tab) });
    assert.deepEqual(orcaCallsOf(await callsSince(box, again), 'orchestration run-create').map((call) => call.args), [], 'a second check makes no second Run');
    assert.equal((await sessionIn(bots, AGY_BOT, 'daily'))?.mailbox, mailbox, 'and the book keeps the same mailbox');
    await assertAgyNeverRan(agy);
  });

  test('B6 message check in the agy tab reads the letter sent to it once it has its mailbox', async (t) => {
    const box = await createSandbox(t);
    const { agy, bots, tab } = await fleet(box);
    await ok(box, ['message', 'check', '--bots', 'bots'], { env: inAgyTab(box, tab) });
    assertPosted(await send(box, { to: `${AGY_BOT}/daily`, from: 'writer/daily', subject: 'for agy', text: 'the queue is long' }), { from: await mailboxOf(bots, 'writer'), to: await mailboxOf(bots, AGY_BOT) });

    const result = await ok(box, ['message', 'check', '--bots', 'bots'], { env: inAgyTab(box, tab) });

    assert.ok(result.stdout.includes('for agy') && result.stdout.includes('the queue is long'), `its own letter, got:\n${result.stdout}`);
    assert.deepEqual((await box.orca.messages()).map((message) => message.acked), [true], 'and it is acknowledged');
    await assertAgyNeverRan(agy);
  });

  test('B6 a send from the agy session in its own tab, before it has a mailbox, makes its mailbox there first, and the letter goes from it', async (t) => {
    const box = await createSandbox(t);
    const { agy, bots, tab } = await fleet(box);
    const from = await callCount(box);

    const result = await send(box, { to: 'writer/daily', env: inAgyTab(box, tab) });

    const mailbox = await assertMailboxMadeInTab(box, bots, await callsSince(box, from), tab, 'the send');
    assertPosted(result, { from: `run:${mailbox}`, to: await mailboxOf(bots, 'writer') });
    await assertAgyNeverRan(agy);
  });

  /** No Run was made among `calls`, by anybody, and the book holds no mailbox for the agy session. */
  async function assertNoMailboxMade(bots, calls, what) {
    assert.deepEqual(
      orcaCallsOf(calls, 'orchestration run-create').map((call) => ({ args: call.args, caller: call.caller })),
      [],
      `${what}: no Run is made`,
    );
    assert.equal((await sessionIn(bots, AGY_BOT, 'daily'))?.mailbox, undefined, `${what}: the book holds no mailbox for the agy session, got: ${JSON.stringify(await sessionIn(bots, AGY_BOT, 'daily'))}`);
  }

  /** `obk message check` for agy-bot/daily, named, run with `env`. */
  const checkAgy = (box, env) => box.run(['message', 'check', '--bots', 'bots', '--bot', AGY_BOT, '--session', 'daily'], { env });

  /** The control: the check in the agy tab itself makes the mailbox there. */
  async function assertOwnTabMakesIt(box, bots, tab) {
    const from = await callCount(box);
    await ok(box, ['message', 'check', '--bots', 'bots'], { env: inAgyTab(box, tab) });
    await assertMailboxMadeInTab(box, bots, await callsSince(box, from), tab, 'the control, the check in the agy tab');
  }

  test('B6 a check for the agy session run from another session\'s tab makes no Run, writes no mailbox, and says the session has no mailbox yet; in the agy tab it makes one', async (t) => {
    const box = await createSandbox(t);
    const { agy, bots, tab } = await fleet(box);
    const writer = await liveTab(box, bots, 'writer', 'daily');
    const from = await callCount(box);

    const result = await checkAgy(box, { ...box.env, ORCA_TAB_ID: writer.tabId, ORCA_TERMINAL_HANDLE: writer.handle });

    await assertNoMailboxMade(bots, await callsSince(box, from), 'a check from the Claude session\'s tab');
    const said = result.stdout + result.stderr;
    assert.ok(!/^\s+at /m.test(said), `a message, not a crash:\n${said}`);
    assert.ok(said.includes('daily'), `it names the session, got:\n${said}`);
    assert.match(said, /mailbox/i, `and says it has no mailbox yet, got:\n${said}`);
    await assertOwnTabMakesIt(box, bots, tab);
    await assertAgyNeverRan(agy);
  });

  test('B6 a check for the agy session run from no tab at all makes no Run and writes no mailbox; in the agy tab it makes one', async (t) => {
    const box = await createSandbox(t);
    const { agy, bots, tab } = await fleet(box);
    const from = await callCount(box);

    const result = await checkAgy(box, box.env);

    await assertNoMailboxMade(bots, await callsSince(box, from), 'a check from no tab');
    assert.ok(!/^\s+at /m.test(result.stdout + result.stderr), `a message, not a crash:\n${result.stdout}${result.stderr}`);
    await assertOwnTabMakesIt(box, bots, tab);
    await assertAgyNeverRan(agy);
  });

  test('B6 a check with the agy tab\'s ORCA_TAB_ID but another tab\'s ORCA_TERMINAL_HANDLE makes no Run and writes no mailbox; in the agy tab it makes one', async (t) => {
    const box = await createSandbox(t);
    const { agy, bots, tab } = await fleet(box);
    const writer = await liveTab(box, bots, 'writer', 'daily');
    const from = await callCount(box);

    const result = await checkAgy(box, { ...box.env, ORCA_TAB_ID: tab.tabId, ORCA_TERMINAL_HANDLE: writer.handle });

    await assertNoMailboxMade(bots, await callsSince(box, from), 'a check with the agy tab id and the Claude tab\'s handle');
    assert.ok(!/^\s+at /m.test(result.stdout + result.stderr), `a message, not a crash:\n${result.stdout}${result.stderr}`);
    await assertOwnTabMakesIt(box, bots, tab);
    await assertAgyNeverRan(agy);
  });
});
