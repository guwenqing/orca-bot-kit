// `obk up` and a book that moved while it was at work (#889).
//
// A session's booked tab T1 is gone, and Orca reopens its conversation C in a
// tab of its own, T0 (the case of #884). The kit's SessionStart hook, run in
// T0, moves the book to T0 (#884, conversation-in-two-tabs.test.js R2). An
// `obk up` that read the book before that move must not start a second harness
// of C. What the requirement asks:
//
//   A1  `up` is held at `terminal create` for the new tab T2, after it read the
//       book. The hook in T0 reports C, and the book moves to T0. Released,
//       `up` types nothing into T2 (no launch line, no resume of C), the book
//       still names T0 with C, T2 is closed (no longer listed), and `up`
//       reports the session as found in T0 and says that it closed the tab it
//       opened. Text: `found      <title>  tab T0  terminal <handle>`, then
//       `             the book moved to this tab while up was at work, so up
//       typed nothing into the tab it opened (T2) and closed it.` --json:
//       `created: false`, `tabId: T0`, `moved: { opened: T2, closed: true }`.
//       Exit status 0.
//   A2  The same when the move comes after `up` wrote T2 into the book, while
//       it waits for T2's shell to be ready (`terminal show` for T2).
//   A3  The move comes while `up` works on another session A of the same bot,
//       and T0 was not in `up`'s first listing. Then `up` opens no tab for S
//       and types nothing for S: S is found in T0, the book names T0. A is
//       brought up as usual.
//   A4  As A1, and Orca refuses to close T2. Nothing typed into T2, the book
//       names T0; the report says it could not close T2, gives Orca's reason
//       and the command to close it by hand (`<orca> terminal close --terminal
//       <T2's handle>`). --json: `moved: { opened: T2, closed: false, why }`.
//       Exit status 1.
//   Contrast  With no move, the same held `up` opens T2, writes T2 into the
//       book and types the resume of C into T2, as today. It stands beside A1
//       and A2, so a run that does nothing cannot pass, and it shows that the
//       hold alone changes nothing.
//
// In every case `up` never closes a tab that runs something: T0 stays open and
// is never closed or typed into.
//
// Everything runs in the sandbox (helpers/cli.js) with the fake Orca, set to
// answer as Orca 1.4.291 does. `up` is held mid-run with the fake's `hold`
// (helpers/fake-orca.js). The hook is the kit's own `obk session record`, run
// through the harness chain of helpers/cli.js as conversation-in-two-tabs.test.js
// runs it. T2's id is the one the fake gives the next tab it makes
// (`tab_<nextId>`), read while `up` is held before the create; the contrast
// shows that this is the tab `up` opens.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import {
  botHomeOf,
  conversationOnRecord,
  createSandbox,
  orcaCallsOf,
  orcaCommand,
  orcaFlag,
  recordSession,
  sessionIn,
  sh,
  typedInto,
} from './helpers/cli.js';

const BOT = 'api-bot';
const ORCA = '1.4.291';

/** The tab Orca opened by itself and resumed the conversation in: no session of the book names it. */
const T0 = 'tab_reopened_by_orca';
const T0_HANDLE = 'term_reopened_by_orca';

/** The session titles `up` gives the tabs it opens. */
const TITLE = { daily: 'Api Bot daily', alpha: 'Api Bot alpha' };

/** The second line of A1's text report, for the tab `up` opened. */
const movedLine = (t2) => `             the book moved to this tab while up was at work, so up typed nothing into the tab it opened (${t2}) and closed it.`;

// ---------------------------------------------------------------- the world

async function ok(box, args) {
  const result = await box.run(args);
  assert.equal(result.code, 0, `the premise: obk ${args.join(' ')}:\n${result.stdout}${result.stderr}`);
  return result;
}

/** Run the fake Orca as Orca itself would be run, from a plain shell, and give back its envelope. */
function orcaItself(box, args) {
  const done = spawnSync(box.orca.cli, [...args, '--json'], { cwd: box.cwd, env: box.env, encoding: 'utf8' });
  assert.equal(done.stderr, '', `the fake Orca should not have complained: ${done.stderr}`);
  return JSON.parse(done.stdout);
}

/**
 * A bots folder on Orca 1.4.291 with BOT on Claude Code and `sessions` (in
 * that order), brought up. Each session reported a conversation of its own in
 * its tab, and that conversation is on the harness's record, so a later `up`
 * resumes it. Then Orca closes every one of those tabs by itself. Gives back
 * the ids, and the shape of daily's old tab T1, to make T0 from.
 */
async function booked(box, sessions = ['daily']) {
  await box.orca.set({ orcaVersion: ORCA });
  await ok(box, ['init', '--bots', 'bots', '--harness', 'claude']);
  await ok(box, ['bot', 'create', '--bots', 'bots', '--name', BOT, '--harness', 'claude']);
  for (const name of sessions) {
    await ok(box, ['session', 'add', '--bots', 'bots', '--bot', BOT, '--name', name, '--prompt', `Keep the ${name} ledger.`]);
  }
  const first = await ok(box, ['up', '--bots', 'bots', '--bot', BOT, '--json']);
  const bots = box.path('bots');
  const tabs = Object.fromEntries(JSON.parse(first.stdout).tabs.map((entry) => [entry.name, entry.tabId]));
  const ids = Object.fromEntries(sessions.map((name) => [name, randomUUID()]));

  for (const name of sessions) {
    const ran = await recordSession(box, { bots, bot: BOT, tab: tabs[name], session: ids[name], source: 'startup' });
    assert.equal(ran.code, 0, ran.stderr);
    await conversationOnRecord(box, { harness: 'claude', cwd: botHomeOf(bots, BOT), id: ids[name] });
    const entry = await sessionIn(bots, BOT, name);
    assert.deepEqual([entry?.tab, entry?.session], [tabs[name], ids[name]], `the premise: the book holds ${name}'s tab and conversation`);
  }

  const t1 = (await box.orca.terminals()).find((terminal) => terminal.tabId === tabs.daily);
  assert.ok(t1 !== undefined, 'the premise: Orca has daily\'s tab T1 before it goes');
  for (const name of sessions) {
    const terminal = (await box.orca.terminals()).find((one) => one.tabId === tabs[name]);
    const closed = orcaItself(box, ['terminal', 'close', '--terminal', terminal.handle, '--tab']);
    assert.equal(closed.ok, true, `the premise: Orca closes ${name}'s tab: ${JSON.stringify(closed)}`);
  }
  const left = (await box.orca.terminals()).map((terminal) => terminal.tabId);
  for (const name of sessions) {
    assert.ok(!left.includes(tabs[name]), `the premise: Orca has no tab for ${name} now, got: ${JSON.stringify(left)}`);
  }
  return { bots, tabs, ids, C: ids.daily, t1 };
}

/** Orca opens T0 in daily's project, a Claude Code tab of its own that resumed C, with nothing of the kit's typed into it. */
async function orcaOpensT0(box, world) {
  const { typed: _typed, notices: _notices, startedWith: _startedWith, ...shape } = world.t1;
  const t0 = {
    ...shape,
    handle: T0_HANDLE,
    tabId: T0,
    paneKey: `${T0}:leaf_reopened`,
    leafId: 'leaf_reopened',
    ptyId: `${String(world.t1.ptyId).replace(/@@[0-9a-f]+$/, '')}@@000000ff`,
    title: 'claude',
    agentIdentity: 'claude',
    environment: 'orca',
    // Claude Code runs in T0, in front of the tab's shell: the hook ran there.
    // Set on the terminal, so that it holds after `up` renames the tab
    // (helpers/fake-ps.js).
    foreground: 'harness',
    typed: [],
  };
  await box.orca.set({ terminals: [...await box.orca.terminals(), t0] });
}

/** The hook in T0, from the tab's own harness as Orca resumed it (`claude --resume C`): the book moves daily to T0. */
async function hookMovesBook(box, world) {
  const ran = await recordSession(box, { bots: world.bots, bot: BOT, tab: T0, session: world.C, source: 'resume', line: ['--resume', world.C] });
  assert.equal(ran.code, 0, `the premise: the hook in T0 runs: ${ran.stderr}`);
  const daily = await sessionIn(world.bots, BOT, 'daily');
  assert.deepEqual([daily?.tab, daily?.session], [T0, world.C], `the premise: the hook moved daily's book to T0 while up was held, got: ${JSON.stringify(daily)}`);
}

// ---------------------------------------------------------------- holding up

/** Wait, a bounded time, until `file` is there. */
async function untilThere(file, ms, what) {
  const deadline = Date.now() + ms;
  while (!existsSync(file)) {
    assert.ok(Date.now() < deadline, what);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/**
 * Start `obk up --bot BOT` (with `flags`) and hold it at the next call of
 * `command` it makes. Gives back the run, still going, and `release`. Once
 * held, `nextTab` is the tab id and handle the fake gives the next tab it
 * makes.
 */
async function upHeldAt(t, box, command, flags = []) {
  const gate = path.join(box.root, `gate-${command.replace(/ /g, '-')}-${randomUUID().slice(0, 8)}`);
  const from = orcaCallsOf(await box.orca.calls(), command).length;
  await box.orca.set({ hold: { command, gate, from, ms: 60_000 } });
  const callsBefore = (await box.orca.calls()).length;
  let released = false;
  const release = async () => {
    if (released) return;
    released = true;
    await writeFile(`${gate}.go`, 'go\n');
  };
  t.after(release);
  const running = box.run(['up', '--bots', 'bots', '--bot', BOT, ...flags]);
  await untilThere(`${gate}.held`, 30_000, `the premise: up reached its ${command}`);
  const n = (await box.orca.state()).nextId ?? 1;
  return { running, release, callsBefore, gate, nextTab: { tabId: `tab_${n}`, handle: `term_${n}` } };
}

/** The Orca calls `up` made, from its start. */
const callsOfUp = async (box, held) => (await box.orca.calls()).slice(held.callsBefore);

/** Every `terminal send` of `calls` into the terminal `handle`. */
const sendsInto = (calls, handle) => orcaCallsOf(calls, 'terminal send').filter((call) => orcaFlag(call, '--terminal') === handle);

/** The entry `up --json` gave for `name`. */
function entryOf(result, name) {
  let answer;
  try {
    answer = JSON.parse(result.stdout);
  } catch (error) {
    assert.fail(`up --json should print JSON, got:\n${result.stdout}${result.stderr}\n(${error.message})`);
  }
  const entry = (answer.tabs ?? []).find((one) => one.name === name && (one.bot === undefined || one.bot === BOT));
  assert.ok(entry !== undefined, `up --json has an entry for ${name}, got: ${result.stdout}`);
  return entry;
}

/**
 * What every move case shares: nothing typed into T2 or T0, the book names T0
 * with C, T0 still open and never closed, and `up` did open T2.
 */
async function assertNoSecondHarness(box, world, held, label) {
  const calls = await callsOfUp(box, held);
  const t2 = held.nextTab;
  assert.ok(
    orcaCallsOf(calls, 'terminal create').some((call) => orcaFlag(call, '--title') === TITLE.daily),
    `${label}: the premise: up opened a tab for daily (the create it was held at)`,
  );
  assert.deepEqual(
    sendsInto(calls, t2.handle).map((call) => orcaFlag(call, '--text')),
    [],
    `${label}: nothing is typed into T2 (${t2.tabId}): no launch line, no resume of C`,
  );
  assert.deepEqual(sendsInto(calls, T0_HANDLE).map((call) => orcaFlag(call, '--text')), [], `${label}: nothing is typed into T0, where C already runs`);
  const daily = await sessionIn(world.bots, BOT, 'daily');
  assert.equal(daily?.tab, T0, `${label}: the book still names T0 for daily, got: ${JSON.stringify(daily)}`);
  assert.equal(daily?.session, world.C, `${label}: daily's conversation stays C`);
  const t0 = (await box.orca.terminals()).find((terminal) => terminal.tabId === T0);
  assert.ok(t0 !== undefined, `${label}: T0 is still open: up never closes a tab that runs something`);
  assert.deepEqual(typedInto(t0), [], `${label}: T0 got nothing typed`);
  assert.deepEqual(
    orcaCallsOf(calls, 'terminal close').filter((call) => orcaFlag(call, '--terminal') === T0_HANDLE),
    [],
    `${label}: up never closes T0`,
  );
}

/** A1/A2: T2 was closed, and is no longer listed. */
async function assertT2Closed(box, held, label) {
  const t2 = held.nextTab;
  const state = await box.orca.state();
  assert.ok((state.closedHandles ?? []).includes(t2.handle), `${label}: up closed T2 (${t2.handle}), got closed: ${JSON.stringify(state.closedHandles)}`);
  const listed = (state.terminals ?? []).map((terminal) => terminal.tabId);
  assert.ok(!listed.includes(t2.tabId), `${label}: the fake Orca no longer lists T2 (${t2.tabId}), got: ${JSON.stringify(listed)}`);
}

/** A1/A2 text report: the found line for T0, then the line about T2. */
function assertMovedText(result, t2, label) {
  const lines = result.stdout.split('\n');
  const found = lines.findIndex((line) => line.startsWith('found ') && line.includes(`tab ${T0}`));
  assert.ok(found >= 0, `${label}: up reports daily found in T0, got:\n${result.stdout}`);
  assert.match(
    lines[found],
    new RegExp(`^found {6}(?:${TITLE.daily}|claude)  tab ${T0}  terminal ${T0_HANDLE}$`),
    `${label}: the tab line is \`found      <title>  tab T0  terminal <handle>\`, got:\n${result.stdout}`,
  );
  assert.equal(lines[found + 1], movedLine(t2.tabId), `${label}: the next line says the book moved and up closed the tab it opened, got:\n${result.stdout}`);
  assert.ok(!lines.some((line) => /^opened /.test(line)), `${label}: no tab is reported opened, got:\n${result.stdout}`);
}

/** A1/A2 --json: daily's entry. */
function assertMovedJson(result, t2, label) {
  const entry = entryOf(result, 'daily');
  assert.equal(entry.created, false, `${label}: created is false, got: ${JSON.stringify(entry)}`);
  assert.equal(entry.tabId, T0, `${label}: tabId is T0, got: ${JSON.stringify(entry)}`);
  assert.deepEqual(entry.moved, { opened: t2.tabId, closed: true }, `${label}: moved names the tab up opened and closed, got: ${JSON.stringify(entry)}`);
}

// ---------------------------------------------------------------- A1

for (const mode of ['text', 'json']) {
  test(`A1 #889 (${mode}): up held at terminal create, the hook moves daily's book to T0: nothing typed into T2, the book names T0, T2 closed, daily reported found in T0, exit 0`, async (t) => {
    const box = await createSandbox(t);
    const world = await booked(box);
    const held = await upHeldAt(t, box, 'terminal create', mode === 'json' ? ['--json'] : []);

    await orcaOpensT0(box, world);
    await hookMovesBook(box, world);
    await held.release();
    const result = await held.running;

    await assertNoSecondHarness(box, world, held, 'A1');
    await assertT2Closed(box, held, 'A1');
    if (mode === 'json') assertMovedJson(result, held.nextTab, 'A1');
    else assertMovedText(result, held.nextTab, 'A1');
    assert.equal(result.code, 0, `A1: exit status 0, got ${result.code}:\n${result.stdout}${result.stderr}`);
  });
}

// ---------------------------------------------------------------- A2

for (const mode of ['text', 'json']) {
  test(`A2 #889 (${mode}): up wrote T2 into the book and is held at terminal show for T2, the hook moves daily's book to T0: nothing typed into T2, the book names T0, T2 closed, the same report, exit 0`, async (t) => {
    const box = await createSandbox(t);
    const world = await booked(box);
    const held = await upHeldAt(t, box, 'terminal show', mode === 'json' ? ['--json'] : []);
    // Held at the show, T2 is made already: the tab the fake made last.
    const t2 = (await box.orca.terminals()).filter((terminal) => terminal.title === TITLE.daily).at(-1);
    assert.ok(t2 !== undefined, 'the premise: up opened T2 before it asked for terminal show');
    const shown = orcaCallsOf(await callsOfUp(box, held), 'terminal show').at(-1);
    assert.equal(orcaFlag(shown, '--terminal'), t2.handle, 'the premise: the show up is held at is for T2');
    held.nextTab = { tabId: t2.tabId, handle: t2.handle };
    assert.equal((await sessionIn(world.bots, BOT, 'daily'))?.tab, t2.tabId, 'the premise: up wrote T2 into the book before it waits for T2\'s shell');

    await orcaOpensT0(box, world);
    await hookMovesBook(box, world);
    await held.release();
    const result = await held.running;

    await assertNoSecondHarness(box, world, held, 'A2');
    await assertT2Closed(box, held, 'A2');
    if (mode === 'json') assertMovedJson(result, held.nextTab, 'A2');
    else assertMovedText(result, held.nextTab, 'A2');
    assert.equal(result.code, 0, `A2: exit status 0, got ${result.code}:\n${result.stdout}${result.stderr}`);
  });
}

// ---------------------------------------------------------------- A3

test('A3 #889: up held while it brings up alpha, the hook moves daily\'s book to T0, which was not in up\'s first listing: no tab opened and nothing typed for daily, daily found in T0, alpha brought up as usual', async (t) => {
  const box = await createSandbox(t);
  const world = await booked(box, ['alpha', 'daily']);
  const held = await upHeldAt(t, box, 'terminal create', ['--json']);
  const creating = orcaCallsOf(await callsOfUp(box, held), 'terminal create').at(-1);
  assert.equal(orcaFlag(creating, '--title'), TITLE.alpha, 'the premise: up works on alpha first, and is held at alpha\'s terminal create');
  const listings = orcaCallsOf(await callsOfUp(box, held), 'terminal list').length;
  assert.ok(listings >= 1, 'the premise: up listed the bot\'s tabs before it reached alpha');
  const alphaTab = held.nextTab;

  await orcaOpensT0(box, world);
  await hookMovesBook(box, world);
  await held.release();
  const result = await held.running;

  const calls = await callsOfUp(box, held);
  assert.deepEqual(
    orcaCallsOf(calls, 'terminal create').map((call) => orcaFlag(call, '--title')),
    [TITLE.alpha],
    `A3: up opens no tab for daily, only alpha's, got:\n${result.stdout}${result.stderr}`,
  );
  assert.deepEqual(
    orcaCallsOf(calls, 'terminal send').map((call) => orcaFlag(call, '--terminal')).filter((handle) => handle !== alphaTab.handle),
    [],
    'A3: nothing is typed for daily: every send goes into alpha\'s new tab',
  );
  const daily = entryOf(result, 'daily');
  assert.equal(daily.created, false, `A3: daily is found, not opened, got: ${JSON.stringify(daily)}`);
  assert.equal(daily.tabId, T0, `A3: daily is found in T0, got: ${JSON.stringify(daily)}`);
  const booked0 = await sessionIn(world.bots, BOT, 'daily');
  assert.deepEqual([booked0?.tab, booked0?.session], [T0, world.C], 'A3: the book names T0 for daily, with C');
  assert.ok((await box.orca.terminals()).some((terminal) => terminal.tabId === T0), 'A3: T0 is still open');

  // alpha, as usual: a new tab, in the book, with its conversation resumed there.
  const alpha = entryOf(result, 'alpha');
  assert.equal(alpha.created, true, `A3: alpha's tab was opened, got: ${JSON.stringify(alpha)}`);
  assert.equal(alpha.tabId, alphaTab.tabId, `A3: alpha is in the tab up opened, got: ${JSON.stringify(alpha)}`);
  assert.equal((await sessionIn(world.bots, BOT, 'alpha'))?.tab, alphaTab.tabId, 'A3: the book names alpha\'s new tab');
  const typed = sendsInto(calls, alphaTab.handle).map((call) => orcaFlag(call, '--text'));
  assert.ok(typed.some((text) => text.includes(`--resume ${world.ids.alpha}`)), `A3: alpha's conversation is resumed in its new tab, got: ${JSON.stringify(typed)}`);
  assert.equal(result.code, 0, `A3: exit status 0, got ${result.code}:\n${result.stdout}${result.stderr}`);
});

// ---------------------------------------------------------------- A4

for (const mode of ['text', 'json']) {
  test(`A4 #889 (${mode}): as A1, and Orca refuses to close T2: nothing typed into T2, the book names T0, the report gives Orca's reason and the command to close T2 by hand, exit 1`, async (t) => {
    const REASON = 'the tab is busy and cannot close now';
    const box = await createSandbox(t);
    const world = await booked(box);
    const closes = orcaCallsOf(await box.orca.calls(), 'terminal close').length;
    await box.orca.set({ fail: { 'terminal close': { after: closes, code: 'runtime_error', message: REASON } } });
    const held = await upHeldAt(t, box, 'terminal create', mode === 'json' ? ['--json'] : []);

    await orcaOpensT0(box, world);
    await hookMovesBook(box, world);
    await held.release();
    const result = await held.running;

    await assertNoSecondHarness(box, world, held, 'A4');
    const t2 = held.nextTab;
    const listed = (await box.orca.terminals()).map((terminal) => terminal.tabId);
    assert.ok(listed.includes(t2.tabId), `A4: the premise: the refused close left T2 (${t2.tabId}) open, got: ${JSON.stringify(listed)}`);
    assert.ok(
      orcaCallsOf(await callsOfUp(box, held), 'terminal close').some((call) => orcaFlag(call, '--terminal') === t2.handle),
      'A4: up tried to close T2',
    );
    if (mode === 'json') {
      const entry = entryOf(result, 'daily');
      assert.equal(entry.created, false, `A4: created is false, got: ${JSON.stringify(entry)}`);
      assert.equal(entry.tabId, T0, `A4: tabId is T0, got: ${JSON.stringify(entry)}`);
      assert.equal(entry.moved?.opened, t2.tabId, `A4: moved names T2, got: ${JSON.stringify(entry)}`);
      assert.equal(entry.moved?.closed, false, `A4: moved says T2 is not closed, got: ${JSON.stringify(entry)}`);
      assert.ok(typeof entry.moved?.why === 'string' && entry.moved.why.includes(REASON), `A4: moved.why gives Orca's reason, got: ${JSON.stringify(entry)}`);
    } else {
      const text = `${result.stdout}${result.stderr}`;
      assert.ok(text.includes(t2.tabId), `A4: the report names T2, got:\n${text}`);
      assert.ok(text.includes(REASON), `A4: the report gives Orca's reason, got:\n${text}`);
      assert.ok(
        text.includes(`${box.orca.cli} terminal close --terminal ${t2.handle}`),
        `A4: the report gives the command to close T2 by hand, \`${box.orca.cli} terminal close --terminal ${t2.handle}\`, got:\n${text}`,
      );
      const found = text.split('\n').find((line) => line.startsWith('found ') && line.includes(`tab ${T0}`));
      assert.ok(found !== undefined, `A4: daily is reported found in T0, got:\n${text}`);
    }
    assert.equal(result.code, 1, `A4: exit status 1, got ${result.code}:\n${result.stdout}${result.stderr}`);
  });
}

// ---------------------------------------------------------------- contrast

for (const command of ['terminal create', 'terminal show']) {
  test(`contrast #889: held at ${command} with no move, up opens T2, writes T2 into the book and types the resume of C into T2, as today`, async (t) => {
    const box = await createSandbox(t);
    const world = await booked(box);
    const held = await upHeldAt(t, box, command, ['--json']);
    if (command === 'terminal show') {
      const t2 = (await box.orca.terminals()).filter((terminal) => terminal.title === TITLE.daily).at(-1);
      held.nextTab = { tabId: t2.tabId, handle: t2.handle };
    }

    await held.release();
    const result = await held.running;

    const t2 = held.nextTab;
    assert.equal(result.code, 0, `contrast: exit status 0, got ${result.code}:\n${result.stdout}${result.stderr}`);
    const entry = entryOf(result, 'daily');
    assert.equal(entry.created, true, `contrast: up opened a tab for daily, got: ${JSON.stringify(entry)}`);
    assert.equal(entry.tabId, t2.tabId, `contrast: in T2, the tab the fake made next, got: ${JSON.stringify(entry)}`);
    assert.ok(!entry.moved, `contrast: nothing moved, got: ${JSON.stringify(entry)}`);
    const daily = await sessionIn(world.bots, BOT, 'daily');
    assert.deepEqual([daily?.tab, daily?.session], [t2.tabId, world.C], 'contrast: the book names T2 for daily, with C');
    const typed = sendsInto(await callsOfUp(box, held), t2.handle).map((call) => orcaFlag(call, '--text'));
    assert.ok(typed.some((text) => text.includes(`--resume ${world.C}`)), `contrast: the resume of C is typed into T2, got: ${JSON.stringify(typed)}`);
    const state = await box.orca.state();
    assert.ok(state.terminals.some((terminal) => terminal.tabId === t2.tabId), 'contrast: T2 stays open');
    assert.ok(!(state.closedHandles ?? []).includes(t2.handle), 'contrast: up closed nothing it opened');
  });
}

// ---------------------------------------------------------------- B1, B2: the book moves again (review of PR 898)
//
// The tab the book moved to can close before `up` looks at it. `up` may then go
// on with its own tab only while the book still names that closed tab. When
// the book moved again, to another live tab, `up` treats it as A1 does:
//
//   B1  Held at `terminal create` (as A1), the hook moves daily's book to T0,
//       and then Orca closes T0. `up` is held again at the next `terminal
//       list` it makes after that, where it asks whether T0 is open. Meanwhile
//       Orca opens T3 and resumes C there, and the hook in T3 moves the book to
//       T3. Released: nothing typed into T2, the book names T3 with C, T2
//       closed, daily reported found in T3 with the "the book moved" line
//       naming T2, `moved: { opened: T2, closed: true }`, exit 0.
//   B2  The same, held first at `terminal show` for T2 (as A2), after `up`
//       wrote T2 into the book.

/** The second tab Orca opens by itself and resumes C in, once T0 is gone. */
const T3 = 'tab_reopened_again';
const T3_HANDLE = 'term_reopened_again';

/** Orca opens another tab of its own, `tabId` with `handle`, that resumed C: Claude Code in front, nothing of the kit's typed into it. */
async function orcaOpensAnother(box, world, tabId, handle) {
  const { typed: _typed, notices: _notices, startedWith: _startedWith, ...shape } = world.t1;
  const tab = {
    ...shape,
    handle,
    tabId,
    paneKey: `${tabId}:leaf_${tabId}`,
    leafId: `leaf_${tabId}`,
    ptyId: `${String(world.t1.ptyId).replace(/@@[0-9a-f]+$/, '')}@@000000fe`,
    title: 'claude',
    agentIdentity: 'claude',
    environment: 'orca',
    foreground: 'harness',
    typed: [],
  };
  await box.orca.set({ terminals: [...await box.orca.terminals(), tab] });
}

/** Orca closes a tab by itself, as it closed T1. */
function orcaCloses(box, handle) {
  const closed = orcaItself(box, ['terminal', 'close', '--terminal', handle, '--tab']);
  assert.equal(closed.ok, true, `the premise: Orca closes ${handle}: ${JSON.stringify(closed)}`);
}

/** The hook in `tab`, from the tab's own harness on `claude --resume C`: the book moves daily to `tab`. */
async function hookMovesBookTo(box, world, tab) {
  const ran = await recordSession(box, { bots: world.bots, bot: BOT, tab, session: world.C, source: 'resume', line: ['--resume', world.C] });
  assert.equal(ran.code, 0, `the premise: the hook in ${tab} runs: ${ran.stderr}`);
  const daily = await sessionIn(world.bots, BOT, 'daily');
  assert.deepEqual([daily?.tab, daily?.session], [tab, world.C], `the premise: the hook moved daily's book to ${tab} while up was held, got: ${JSON.stringify(daily)}`);
}

/**
 * Hold the next call of `command` that `up` makes from now on, release the
 * hold `up` is at, and wait until `up` is held at that call. Gives back the
 * release of the new hold.
 */
async function releaseIntoNextHold(t, box, held, command) {
  const gate = path.join(box.root, `gate-next-${command.replace(/ /g, '-')}-${randomUUID().slice(0, 8)}`);
  const from = orcaCallsOf(await box.orca.calls(), command).length;
  await box.orca.set({ hold: { command, gate, from, ms: 60_000 } });
  let released = false;
  const release = async () => {
    if (released) return;
    released = true;
    await writeFile(`${gate}.go`, 'go\n');
  };
  // The test releases the hold itself. This is only for a test that failed
  // before it did; by then the sandbox, the gate's folder with it, may be gone.
  t.after(() => release().catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  }));
  await held.release();
  await untilThere(`${gate}.held`, 30_000, `the premise: up made a ${command} after it was let go, where it asks whether T0 is open`);
  return release;
}

/** What B1 and B2 expect, once `up` has ended: no second harness, and daily found in T3. */
async function assertFoundInT3(box, world, held, result, mode, label) {
  const calls = await callsOfUp(box, held);
  const t2 = held.nextTab;
  for (const [name, handle] of [['T2', t2.handle], ['T0', T0_HANDLE], ['T3', T3_HANDLE]]) {
    assert.deepEqual(sendsInto(calls, handle).map((call) => orcaFlag(call, '--text')), [], `${label}: nothing is typed into ${name} (${handle})`);
  }
  const daily = await sessionIn(world.bots, BOT, 'daily');
  assert.deepEqual([daily?.tab, daily?.session], [T3, world.C], `${label}: the book names T3 for daily, with C, got: ${JSON.stringify(daily)}`);
  await assertT2Closed(box, held, label);
  assert.ok((await box.orca.terminals()).some((terminal) => terminal.tabId === T3), `${label}: T3 is still open`);
  assert.deepEqual(
    orcaCallsOf(calls, 'terminal close').filter((call) => orcaFlag(call, '--terminal') === T3_HANDLE),
    [],
    `${label}: up never closes T3`,
  );
  if (mode === 'json') {
    const entry = entryOf(result, 'daily');
    assert.equal(entry.created, false, `${label}: created is false, got: ${JSON.stringify(entry)}`);
    assert.equal(entry.tabId, T3, `${label}: tabId is T3, got: ${JSON.stringify(entry)}`);
    assert.deepEqual(entry.moved, { opened: t2.tabId, closed: true }, `${label}: moved names the tab up opened and closed, got: ${JSON.stringify(entry)}`);
  } else {
    const lines = result.stdout.split('\n');
    const found = lines.findIndex((line) => line.startsWith('found ') && line.includes(`tab ${T3}`));
    assert.ok(found >= 0, `${label}: up reports daily found in T3, got:\n${result.stdout}`);
    assert.match(
      lines[found],
      new RegExp(`^found {6}(?:${TITLE.daily}|claude)  tab ${T3}  terminal ${T3_HANDLE}$`),
      `${label}: the tab line is \`found      <title>  tab T3  terminal <handle>\`, got:\n${result.stdout}`,
    );
    assert.equal(lines[found + 1], movedLine(t2.tabId), `${label}: the next line says the book moved and up closed the tab it opened, got:\n${result.stdout}`);
    assert.ok(!lines.some((line) => /^opened /.test(line)), `${label}: no tab is reported opened, got:\n${result.stdout}`);
  }
  assert.equal(result.code, 0, `${label}: exit status 0, got ${result.code}:\n${result.stdout}${result.stderr}`);
}

for (const mode of ['text', 'json']) {
  test(`B1 #889 (${mode}): held at terminal create, the book moves to T0, T0 closes, and while up asks for T0 the book moves again to T3: nothing typed into T2, the book names T3, T2 closed, daily found in T3, exit 0`, async (t) => {
    const box = await createSandbox(t);
    const world = await booked(box);
    const held = await upHeldAt(t, box, 'terminal create', mode === 'json' ? ['--json'] : []);

    await orcaOpensT0(box, world);
    await hookMovesBook(box, world);
    orcaCloses(box, T0_HANDLE);
    const releaseList = await releaseIntoNextHold(t, box, held, 'terminal list');
    await orcaOpensAnother(box, world, T3, T3_HANDLE);
    await hookMovesBookTo(box, world, T3);
    await releaseList();
    const result = await held.running;

    await assertFoundInT3(box, world, held, result, mode, 'B1');
  });
}

for (const mode of ['text', 'json']) {
  test(`B2 #889 (${mode}): held at terminal show for T2 after up wrote T2, the book moves to T0, T0 closes, and while up asks for T0 the book moves again to T3: nothing typed into T2, the book names T3, T2 closed, daily found in T3, exit 0`, async (t) => {
    const box = await createSandbox(t);
    const world = await booked(box);
    const held = await upHeldAt(t, box, 'terminal show', mode === 'json' ? ['--json'] : []);
    const t2 = (await box.orca.terminals()).filter((terminal) => terminal.title === TITLE.daily).at(-1);
    assert.ok(t2 !== undefined, 'the premise: up opened T2 before it asked for terminal show');
    const shown = orcaCallsOf(await callsOfUp(box, held), 'terminal show').at(-1);
    assert.equal(orcaFlag(shown, '--terminal'), t2.handle, 'the premise: the show up is held at is for T2');
    held.nextTab = { tabId: t2.tabId, handle: t2.handle };
    assert.equal((await sessionIn(world.bots, BOT, 'daily'))?.tab, t2.tabId, 'the premise: up wrote T2 into the book before it waits for T2\'s shell');

    await orcaOpensT0(box, world);
    await hookMovesBook(box, world);
    orcaCloses(box, T0_HANDLE);
    const releaseList = await releaseIntoNextHold(t, box, held, 'terminal list');
    await orcaOpensAnother(box, world, T3, T3_HANDLE);
    await hookMovesBookTo(box, world, T3);
    await releaseList();
    const result = await held.running;

    await assertFoundInT3(box, world, held, result, mode, 'B2');
  });
}

// ---------------------------------------------------------------- C1, C2: the fallback, with no second move
//
// The book moved to T0, and Orca closed T0 before `up` could find it there.
// While the book still names that closed tab when `up` writes, `up` goes on
// as before: it writes its own tab T2 into the book and types the resume of C
// into T2.
//
//   C1  Held at `terminal create` (as A1), the hook moves daily's book to T0,
//       and Orca closes T0. Released: the book names T2 with C, the resume of
//       C is typed into T2, T2 is not closed, daily is reported opened in T2
//       (`created: true`, no `moved`; the `opened` line and no "the book
//       moved" line), exit 0.
//   C2  The same, held first at `terminal show` for T2 (as A2), after `up`
//       wrote T2 into the book.

/** What C1 and C2 expect, once `up` has ended: daily resumed in T2, as when nothing moved. */
async function assertResumedInT2(box, world, held, result, mode, label) {
  const t2 = held.nextTab;
  const calls = await callsOfUp(box, held);
  const daily = await sessionIn(world.bots, BOT, 'daily');
  assert.deepEqual([daily?.tab, daily?.session], [t2.tabId, world.C], `${label}: the book names T2 (${t2.tabId}) for daily, with C, got: ${JSON.stringify(daily)}`);
  const typed = sendsInto(calls, t2.handle).map((call) => orcaFlag(call, '--text'));
  assert.ok(typed.some((text) => text.includes(`--resume ${world.C}`)), `${label}: the resume of C is typed into T2, got: ${JSON.stringify(typed)}`);
  assert.deepEqual(sendsInto(calls, T0_HANDLE), [], `${label}: nothing is typed into the closed T0`);
  const state = await box.orca.state();
  assert.ok(state.terminals.some((terminal) => terminal.tabId === t2.tabId), `${label}: T2 stays open`);
  assert.deepEqual(
    orcaCallsOf(calls, 'terminal close').filter((call) => orcaFlag(call, '--terminal') === t2.handle),
    [],
    `${label}: up does not close T2`,
  );
  if (mode === 'json') {
    const entry = entryOf(result, 'daily');
    assert.equal(entry.created, true, `${label}: created is true, got: ${JSON.stringify(entry)}`);
    assert.equal(entry.tabId, t2.tabId, `${label}: tabId is T2, got: ${JSON.stringify(entry)}`);
    assert.ok(!('moved' in entry), `${label}: no moved key, got: ${JSON.stringify(entry)}`);
  } else {
    const lines = result.stdout.split('\n');
    const opened = lines.findIndex((line) => line.startsWith('opened ') && line.includes(`tab ${t2.tabId}`));
    assert.ok(opened >= 0, `${label}: up reports daily opened in T2, got:\n${result.stdout}`);
    assert.match(
      lines[opened],
      new RegExp(`^opened {5}${TITLE.daily}  tab ${t2.tabId}  terminal ${t2.handle}$`),
      `${label}: the tab line is \`opened     <title>  tab T2  terminal <handle>\`, got:\n${result.stdout}`,
    );
    assert.ok(!lines.some((line) => line.includes('the book moved')), `${label}: no "the book moved" line, got:\n${result.stdout}`);
    assert.ok(!lines.some((line) => /^found /.test(line)), `${label}: no tab is reported found, got:\n${result.stdout}`);
  }
  assert.equal(result.code, 0, `${label}: exit status 0, got ${result.code}:\n${result.stdout}${result.stderr}`);
}

for (const mode of ['text', 'json']) {
  test(`C1 #889 (${mode}): held at terminal create, the book moves to T0 and Orca closes T0: up goes on, the book names T2, the resume of C is typed into T2, daily opened in T2, exit 0`, async (t) => {
    const box = await createSandbox(t);
    const world = await booked(box);
    const held = await upHeldAt(t, box, 'terminal create', mode === 'json' ? ['--json'] : []);

    await orcaOpensT0(box, world);
    await hookMovesBook(box, world);
    orcaCloses(box, T0_HANDLE);
    await held.release();
    const result = await held.running;

    await assertResumedInT2(box, world, held, result, mode, 'C1');
  });
}

for (const mode of ['text', 'json']) {
  test(`C2 #889 (${mode}): held at terminal show for T2 after up wrote T2, the book moves to T0 and Orca closes T0: up goes on, the book names T2, the resume of C is typed into T2, daily opened in T2, exit 0`, async (t) => {
    const box = await createSandbox(t);
    const world = await booked(box);
    const held = await upHeldAt(t, box, 'terminal show', mode === 'json' ? ['--json'] : []);
    const t2 = (await box.orca.terminals()).filter((terminal) => terminal.title === TITLE.daily).at(-1);
    assert.ok(t2 !== undefined, 'the premise: up opened T2 before it asked for terminal show');
    const shown = orcaCallsOf(await callsOfUp(box, held), 'terminal show').at(-1);
    assert.equal(orcaFlag(shown, '--terminal'), t2.handle, 'the premise: the show up is held at is for T2');
    held.nextTab = { tabId: t2.tabId, handle: t2.handle };
    assert.equal((await sessionIn(world.bots, BOT, 'daily'))?.tab, t2.tabId, 'the premise: up wrote T2 into the book before it waits for T2\'s shell');

    await orcaOpensT0(box, world);
    await hookMovesBook(box, world);
    orcaCloses(box, T0_HANDLE);
    await held.release();
    const result = await held.running;

    await assertResumedInT2(box, world, held, result, mode, 'C2');
  });
}

// ---------------------------------------------------------------- D1: a move after up typed (#317, the architect on #889)
//
// #889 ends at the typing: once `up` has typed its launch line into its tab, it
// closes nothing. So two tabs can still each have a mailbox step to run, when
// the book moves after the typing. Then #317 holds: only the tab the book names
// gets the mailbox.
//
//   D1  With the mailbox steps held, `up` brings daily back: it opens A, writes
//       A into the book and types the resume of C into A. Then Orca reopens C
//       in T0, and the hook in T0 moves the book to T0. A's held step, run as
//       A, makes no Run and binds none, and fails plainly, naming the session.
//       The mailbox is not bound to A. The same step run as T0, the tab the
//       book names, binds it to T0. And `up` made no `terminal close` at all:
//       it typed into A, so A stays open, and T0 too.

/** Run the mailbox step at the head of the line typed into `terminal`, as that tab's shell runs it: as that tab. */
async function stepOfLineAs(box, line, terminal) {
  const at = line.indexOf('; OBK_TAB_SHELL=');
  assert.ok(at > 0 && line.slice(0, at).includes('session mailbox'), `the premise: a launch line with a mailbox step, got: ${line}`);
  return sh(line.slice(0, at), { cwd: box.cwd, env: { ...box.env, ORCA_TERMINAL_HANDLE: terminal.handle, ORCA_TAB_ID: terminal.tabId } });
}

/** The calls that make or bind a Run, from call number `from` on. */
const runCallsFrom = async (box, from) => (await box.orca.calls()).slice(from)
  .filter((call) => ['orchestration run-create', 'orchestration run-use'].includes(call.args.slice(0, 2).join(' ')));

test('D1 #889/#317: the book moves to T0 after up typed into A: A\'s held step makes and binds no Run and fails naming the session, the step as T0 binds it, and up closed no tab', async (t) => {
  const box = await createSandbox(t);
  const world = await booked(box);
  const { mailbox } = await sessionIn(world.bots, BOT, 'daily');
  assert.equal(typeof mailbox, 'string', 'the premise: daily has a mailbox');
  await box.orca.set({ holdSteps: true });
  const callsBefore = (await box.orca.calls()).length;

  const result = await box.run(['up', '--bots', 'bots', '--bot', BOT, '--json']);

  assert.equal(result.code, 0, `the premise: up brings daily back:\n${result.stdout}${result.stderr}`);
  const upCalls = (await box.orca.calls()).slice(callsBefore);
  const entry = entryOf(result, 'daily');
  const a = (await box.orca.terminals()).find((terminal) => terminal.tabId === entry.tabId);
  assert.ok(entry.created === true && a !== undefined, `the premise: up opened A for daily, got: ${JSON.stringify(entry)}`);
  assert.equal((await sessionIn(world.bots, BOT, 'daily'))?.tab, a.tabId, 'the premise: up wrote A into the book');
  const line = sendsInto(upCalls, a.handle).map((call) => orcaFlag(call, '--text')).find((text) => text.includes(`--resume ${world.C}`));
  assert.ok(line !== undefined, 'the premise: up typed the resume of C into A');

  await orcaOpensT0(box, world);
  await hookMovesBook(box, world);
  const t0 = (await box.orca.terminals()).find((terminal) => terminal.tabId === T0);
  const runs = (await box.orca.runs()).length;
  const coordinator = (await box.orca.runs()).find((run) => run.id === mailbox)?.coordinator_handle;
  assert.notEqual(coordinator, a.handle, 'the premise: the mailbox is not bound to A before its step runs');
  const from = (await box.orca.calls()).length;

  const stepInA = await stepOfLineAs(box, line, a);

  const said = `${stepInA.stdout}${stepInA.stderr}`;
  assert.ok(stepInA.code !== 0 && stepInA.code !== null, `A's step fails, A not being the tab the book names, got exit ${stepInA.code}:\n${said}`);
  assert.ok(said.includes(`${BOT}/daily`), `and names the session, got:\n${said}`);
  assert.ok(!/^\s+at /m.test(said), `plainly, not a crash:\n${said}`);
  assert.deepEqual(await runCallsFrom(box, from), [], 'A\'s step asks Orca for no Run and binds none');
  assert.equal((await box.orca.runs()).length, runs, 'no Run is made');
  assert.equal((await box.orca.runs()).find((run) => run.id === mailbox)?.coordinator_handle, coordinator, 'the mailbox is not bound to A');
  assert.deepEqual([(await sessionIn(world.bots, BOT, 'daily'))?.tab, (await sessionIn(world.bots, BOT, 'daily'))?.mailbox], [T0, mailbox], 'the book still names T0, with the same mailbox');

  // The place was refused, not the step: the same step as T0, the tab the book names, binds the mailbox there.
  const stepInT0 = await stepOfLineAs(box, line, t0);
  assert.equal(stepInT0.code, 0, `the same step as T0 works:\n${stepInT0.stdout}${stepInT0.stderr}`);
  assert.equal((await box.orca.runs()).find((run) => run.id === mailbox)?.coordinator_handle, T0_HANDLE, 'and binds the mailbox to T0');
  assert.equal((await box.orca.runs()).length, runs, 'still with no new Run');

  // (2) up closes only a tab it opened in the same run and typed nothing into: here it typed into A.
  assert.deepEqual(orcaCallsOf(upCalls, 'terminal close').map((call) => call.args), [], 'up made no terminal close at all');
  const listed = (await box.orca.terminals()).map((terminal) => terminal.tabId);
  assert.ok(listed.includes(a.tabId) && listed.includes(T0), `A and T0 are both still open, got: ${JSON.stringify(listed)}`);
});

// ---------------------------------------------------------------- D2: a move while up is still at work after it typed (round 3 of the review)
//
//   D2  As D1, but the book moves while `up` is still at work: `up` is held at
//       the first Orca call it makes after the `terminal send` of its launch
//       line into A, the look for the harness. Orca opens T0, and the hook in
//       T0 moves the book to T0. Released: `up` made no `terminal close` at
//       all, A and T0 are both still listed, nothing is typed into T0, and the
//       book names T0. `up`'s exit status and report are not pinned here.

test('D2 #889: the book moves to T0 while up is at work after it typed into A: up closes no tab, A and T0 stay open, nothing is typed into T0, the book names T0', async (t) => {
  const box = await createSandbox(t);
  const world = await booked(box);
  const held = await upHeldAt(t, box, 'terminal wait', ['--json']);

  const calls = await callsOfUp(box, held);
  const waitAt = calls.findLastIndex((call) => orcaCommand(call) === 'terminal wait');
  const a = (await box.orca.terminals()).filter((terminal) => terminal.title === TITLE.daily).at(-1);
  assert.ok(a !== undefined, 'the premise: up opened A');
  const sendAt = calls.findIndex((call) => orcaCommand(call) === 'terminal send' && orcaFlag(call, '--terminal') === a.handle
    && (orcaFlag(call, '--text') ?? '').includes(`--resume ${world.C}`));
  assert.ok(sendAt >= 0 && sendAt < waitAt, `the premise: up is held at a call after the send of its launch line into A, got: ${JSON.stringify(calls.map((call) => orcaCommand(call)))}`);
  assert.equal(orcaFlag(calls[waitAt], '--terminal'), a.handle, 'the premise: the held call is the look at A');
  assert.equal((await sessionIn(world.bots, BOT, 'daily'))?.tab, a.tabId, 'the premise: up wrote A into the book');

  await orcaOpensT0(box, world);
  await hookMovesBook(box, world);
  await held.release();
  const result = await held.running;

  const upCalls = await callsOfUp(box, held);
  assert.deepEqual(orcaCallsOf(upCalls, 'terminal close').map((call) => call.args), [], `up made no terminal close at all, got exit ${result.code}:\n${result.stdout}${result.stderr}`);
  const listed = (await box.orca.terminals()).map((terminal) => terminal.tabId);
  assert.ok(listed.includes(a.tabId), `A is still open, got: ${JSON.stringify(listed)}`);
  assert.ok(listed.includes(T0), `T0 is still open, got: ${JSON.stringify(listed)}`);
  assert.deepEqual(sendsInto(upCalls, T0_HANDLE).map((call) => orcaFlag(call, '--text')), [], 'nothing is typed into T0');
  assert.deepEqual(typedInto((await box.orca.terminals()).find((terminal) => terminal.tabId === T0)), [], 'T0 got nothing typed');
  assert.equal((await sessionIn(world.bots, BOT, 'daily'))?.tab, T0, 'the book names T0');
});
