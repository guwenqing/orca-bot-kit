// A session's mailbox step takes up a Run of its own that it left behind,
// rather than make another (issue #908).
//
// A session's mailbox is an Orca Run whose objective is `obk <bot>/<session>`.
// The kit makes one when the book names none, or names a Run this Orca does
// not have (#508, #820). Until #908 it could leave a second Run with the same
// objective behind (after a time-out, a failed book write, or a book that
// moved to another tab) and then never read it. A moved bot finds an obk
// session's mailbox by that objective in `orca orchestration run-list`, so a
// letter could land in a Run the kit never reads.
//
// What these tests pin:
//
//   A1. Before the step makes a Run (the book names none, or a stale one), it
//       reads `run-list`, every page, for Runs whose objective is exactly
//       `obk <bot>/<session>`, the book's stale id aside. With one or more, it
//       binds the newest with `run-use` in this tab, writes it into the book
//       as the session's `mailbox`, and makes no Run. With none, it makes one.
//   A2. The newest is the one Orca lists first: newest first.
//   A3. Only an exact objective counts.
//   A4. A legacy Run is not taken up.
//   A5. `run-list --limit 100`, then `--cursor <nextCursor>` while there is one.
//   A6. A `run-list` that fails: nothing made or bound, the book unchanged,
//       and the step fails saying no mailbox was made.
//   A7. `--json`: `change: 'adopted'`, `mailbox` the Run taken up, and
//       `replaced` the stale id when there was one. The plain line names the id.
//   A8. A live Run in the book is bound as before, with no `run-list`. The
//       lock and two-writers rules of mailbox-run-gone.test.js hold.
//   A9. `obk message check` takes a Run up the same way when its Run is gone.
//   A10. The kit deletes no Run.
//   A11. On a check's way, the `run-list` pages and the bind or make after
//       them share the check's one hold of forty seconds (README): a slow
//       Orca does not keep the check past it, and a check that runs out of
//       time binds nothing, makes nothing and leaves the book as it was.
//
// The wording is the kit's: what is pinned is the ids, the exit code, the
// `change` value, the book and the Orca calls. Everything runs through the CLI
// on a sandboxed bots folder against the fake Orca (helpers/fake-orca.js,
// `runs` and `orchestration run-list`). Each step runs as coder's own tab, with
// that tab's ORCA_TERMINAL_HANDLE and ORCA_TAB_ID.

import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import test from 'node:test';
import { stringify } from 'yaml';

import {
  bookIn,
  bookOf,
  botHomeOf,
  createSandbox,
  launchLineEnv,
  orcaCallsOf,
  orcaFlag,
  sessionIn,
  sh,
  shellWord,
} from './helpers/cli.js';
import { modelOrca, ORCA_MODELS } from './helpers/orca-versions.js';
import { orcaDeletesRun } from './helpers/run-deleted.js';

// ---------------------------------------------------------------------------
// The fleet, and running the step as a tab
// ---------------------------------------------------------------------------

/** The environment of a command run inside `terminal`, as Orca sets it in every pane. */
const inTab = (box, terminal) => ({ ...box.env, ORCA_TERMINAL_HANDLE: terminal.handle, ORCA_TAB_ID: terminal.tabId });

/** Run `obk <args>` inside `terminal`. */
const obkFrom = (box, terminal, args) => box.run(args, { env: inTab(box, terminal) });

/** Run `obk <args>` from a plain shell and insist it worked. */
async function obkOk(box, args) {
  const result = await box.run(args);
  assert.equal(result.code, 0, `obk ${args.join(' ')} should have worked:\n${result.stdout}${result.stderr}`);
  return result;
}

/** `obk session mailbox` for coder/daily. */
const MAILBOX = ['session', 'mailbox', '--bots', 'bots', '--bot', 'coder', '--session', 'daily'];

/** `obk message check` for coder/daily. */
const CHECK = ['message', 'check', '--bots', 'bots', '--bot', 'coder', '--session', 'daily'];

/** coder/daily's objective, as the kit names its Run. */
const OURS = 'obk coder/daily';

/** A conversation id, shaped the way both harnesses shape one. */
const conv = (n) => `0199b2c0-${String(n).padStart(4, '0')}-4444-8888-cccccccccccc`;

/** The fake Orca's terminal for coder/daily's tab, as the book names it. */
async function tabOf(box, bots) {
  const { tab } = await sessionIn(bots, 'coder', 'daily');
  const terminal = (await box.orca.terminals()).find((entry) => entry.tabId === tab);
  assert.ok(terminal !== undefined, `the book says coder/daily lives in ${tab}, and Orca has no such tab`);
  return terminal;
}

/** Bot Father, and coder (a Codex bot) with one session, daily, made but not brought up. */
async function fleet(box) {
  await obkOk(box, ['init', '--bots', 'bots', '--harness', 'claude']);
  await obkOk(box, ['bot', 'create', '--bots', 'bots', '--name', 'coder', '--harness', 'codex']);
  await obkOk(box, ['session', 'add', '--bots', 'bots', '--bot', 'coder', '--name', 'daily']);
  return box.path('bots');
}

/**
 * coder brought up with its step held: its tab is open, and its book names no
 * mailbox yet. Returns the bots folder and coder's tab.
 */
async function coderWithNoMailbox(box) {
  const bots = await fleet(box);
  await box.orca.set({ holdSteps: true });
  await obkOk(box, ['up', '--bots', 'bots', '--bot', 'coder']);
  const coder = await tabOf(box, bots);
  assert.equal((await sessionIn(bots, 'coder', 'daily')).mailbox, undefined, 'the premise: the book names no mailbox yet');
  return { bots, coder };
}

/**
 * coder brought up, its step run in its tab, and then moved to a machine whose
 * Orca never made its Run: the book still names the Run, and Orca has no Run
 * of that id. The session's entry gets the other keys a lived-in book has, and
 * the book a `retired:` entry, so a test can see they are left alone.
 *
 * Returns the bots folder, coder's tab, the stale Run's id, and the book now.
 */
async function movedToANewMachine(box) {
  const bots = await fleet(box);
  await obkOk(box, ['up', '--bots', 'bots', '--bot', 'coder']);
  const coder = await tabOf(box, bots);

  const book = await bookIn(bots, 'coder');
  const stale = book.sessions.daily.mailbox;
  assert.ok(typeof stale === 'string' && stale !== '', `the premise: coder's step gave it a mailbox, got: ${JSON.stringify(book.sessions.daily)}`);
  book.sessions.daily.session = conv(2);
  book.sessions.daily.history = [{ session: conv(1) }];
  book.retired = [{
    name: 'night',
    tab: 'tab_from_the_old_mac',
    mailbox: 'run_retired_on_the_old_mac',
    session: conv(9),
    retired: '2026-09-30T08:00:00.000Z',
  }];
  await writeFile(bookOf(bots, 'coder'), stringify(book));

  await box.orca.set({ runs: (await box.orca.runs()).filter((run) => run.id !== stale) });
  return { bots, coder, stale, book: await bookIn(bots, 'coder') };
}

/**
 * A Run as Orca keeps it, nobody's coordinator, made at step `n` of one day in
 * October: a higher `n` is newer. Every Run the fake makes itself is dated
 * September, so these are newer than those.
 */
function runOf(id, objective, n, extra = {}) {
  const at = new Date(Date.UTC(2026, 9, 1, 0, 0, n)).toISOString();
  return { id, objective, coordinator_handle: null, consumer_generation: 0, legacy: false, created_at: at, updated_at: at, ...extra };
}

/** Add Runs to Orca, in the order given: the last one is the newest. */
async function seed(box, ...runs) {
  await box.orca.set({ runs: [...await box.orca.runs(), ...runs] });
}

// ---------------------------------------------------------------------------
// Reading what happened
// ---------------------------------------------------------------------------

/** Orca's record of one Run, or undefined. */
const runIn = async (box, id) => (await box.orca.runs()).find((run) => run.id === id);

/** The ids of every Run Orca has. */
const runIds = async (box) => (await box.orca.runs()).map((run) => run.id);

/** The Orca calls made since call number `from`. */
const callsSince = async (box, from) => (await box.orca.calls()).slice(from);

/** How the calls look in a failure message: who asked, and what. */
const shown = (calls) => JSON.stringify(calls.map((call) => `${call.caller ?? 'a plain shell'}: ${call.args.join(' ')}`));

/** Everything a command said, on either stream. */
const saidBy = (result) => result.stdout + result.stderr;

/** What a `--json` command answered, insisting it worked. */
function answerOf(result) {
  assert.equal(result.code, 0, `the step should have worked:\n${saidBy(result)}`);
  try {
    return JSON.parse(result.stdout);
  } catch (error) {
    return assert.fail(`--json should print JSON, got: ${result.stdout} (${error.message})`);
  }
}

/** A failure a caller can act on: a non-zero exit, something said, no crash, and the names asked about. */
function assertFailedPlainly(result, ...named) {
  const said = saidBy(result);
  assert.ok(result.code !== 0 && result.code !== null, `this should have failed, got exit ${result.code}:\n${said}`);
  assert.notEqual(said.trim(), '', 'a failure with nothing said is no use to anybody');
  assert.ok(!/^\s+at /m.test(said), `expected a message, got a crash:\n${said}`);
  for (const word of named) assert.ok(said.includes(word), `it should name ${word}, got:\n${said}`);
}

/** Assert the step took `id` up: in the book, bound to coder's tab, no Run made, and Orca's Runs the same ones. */
async function assertAdopted(box, bots, coder, id, { ids, from }) {
  assert.equal((await sessionIn(bots, 'coder', 'daily')).mailbox, id, `the book names ${id} as coder/daily's mailbox`);
  assert.equal((await runIn(box, id)).coordinator_handle, coder.handle, `and ${id} is bound to coder's own tab`);
  const since = await callsSince(box, from);
  assert.deepEqual(orcaCallsOf(since, 'orchestration run-create'), [], `no Run is made, got: ${shown(since)}`);
  assert.deepEqual(await runIds(box), ids, 'Orca has the same Runs as before: none made, none deleted');
}

/** Assert the step made a new Run for coder/daily and took up none of `others`; returns the new Run's id. */
async function assertMadeNew(box, bots, coder, answer, { ids, others }) {
  assert.ok(!ids.includes(answer.mailbox), `the mailbox is a new Run, not one Orca had, got: ${JSON.stringify(answer)}`);
  const made = await runIn(box, answer.mailbox);
  assert.ok(made !== undefined, `Orca has the new Run ${answer.mailbox}`);
  assert.equal(made.objective, OURS, 'with coder/daily\'s objective');
  assert.equal(made.coordinator_handle, coder.handle, 'bound to coder\'s own tab');
  assert.equal((await sessionIn(bots, 'coder', 'daily')).mailbox, answer.mailbox, 'and the book names it');
  for (const other of others) {
    assert.notEqual((await runIn(box, other.id))?.coordinator_handle, coder.handle, `${other.id} (${other.objective}) is not taken up`);
  }
}

/** The step's `run-list` calls since `from`. */
const listsSince = async (box, from) => orcaCallsOf(await callsSince(box, from), 'orchestration run-list');

// ---------------------------------------------------------------------------
// A1, A7: a Run of its own left behind is taken up, and no Run is made
// ---------------------------------------------------------------------------

test('#908 A1 A7: a session whose book names no mailbox takes up the Run of its own Orca has: adopted, bound to its tab, in the book, and no Run made', async (t) => {
  const box = await createSandbox(t);
  const { bots, coder } = await coderWithNoMailbox(box);
  await seed(box, runOf('run_left_behind', OURS, 1));
  const ids = await runIds(box);
  const from = (await box.orca.calls()).length;

  const answer = answerOf(await obkFrom(box, coder, [...MAILBOX, '--json']));

  assert.equal(answer.change, 'adopted', `the step says it took a Run up, got: ${JSON.stringify(answer)}`);
  assert.equal(answer.mailbox, 'run_left_behind', `and names it, got: ${JSON.stringify(answer)}`);
  assert.equal('replaced' in answer, false, `and replaced nothing, got: ${JSON.stringify(answer)}`);
  assert.equal(answer.bot, 'coder');
  assert.equal(answer.session, 'daily');
  await assertAdopted(box, bots, coder, 'run_left_behind', { ids, from });
  const lists = await listsSince(box, from);
  assert.ok(lists.length > 0, `Orca was asked for its Runs, got: ${shown(await callsSince(box, from))}`);
});

test('#908 A1 A7: a session whose book names a Run this Orca does not have takes up the Run of its own Orca has, and says which it replaced', async (t) => {
  const box = await createSandbox(t);
  const { bots, coder, stale } = await movedToANewMachine(box);
  await seed(box, runOf('run_left_behind', OURS, 1));
  const ids = await runIds(box);
  const from = (await box.orca.calls()).length;

  const answer = answerOf(await obkFrom(box, coder, [...MAILBOX, '--json']));

  assert.equal(answer.change, 'adopted', `the step says it took a Run up, got: ${JSON.stringify(answer)}`);
  assert.equal(answer.mailbox, 'run_left_behind', `and names it, got: ${JSON.stringify(answer)}`);
  assert.equal(answer.replaced, stale, `and the one it took the place of, got: ${JSON.stringify(answer)}`);
  await assertAdopted(box, bots, coder, 'run_left_behind', { ids, from });
});

test('#908 A7: the plain answer of a step that took a Run up names that Run, and exits 0', async (t) => {
  const box = await createSandbox(t);
  const { bots, coder } = await coderWithNoMailbox(box);
  await seed(box, runOf('run_left_behind', OURS, 1));

  const result = await obkFrom(box, coder, MAILBOX);

  assert.equal(result.code, 0, `the step should have worked:\n${saidBy(result)}`);
  assert.equal((await sessionIn(bots, 'coder', 'daily')).mailbox, 'run_left_behind', 'the premise: the Run was taken up');
  assert.ok(result.stdout.includes('run_left_behind'), `the line names the Run it took up, got:\n${saidBy(result)}`);
});

test('#908 A1: taking a Run up in place of a stale one changes only the session\'s mailbox: its other keys and the retired entries are as they were', async (t) => {
  const box = await createSandbox(t);
  const { bots, coder, book } = await movedToANewMachine(box);
  await seed(box, runOf('run_left_behind', OURS, 1));

  answerOf(await obkFrom(box, coder, [...MAILBOX, '--json']));

  const expected = structuredClone(book);
  expected.sessions.daily.mailbox = 'run_left_behind';
  assert.deepEqual(await bookIn(bots, 'coder'), expected, 'only the mailbox changed, to the Run taken up');
});

// ---------------------------------------------------------------------------
// A2, A10: the newest is taken up, and nothing is deleted
// ---------------------------------------------------------------------------

test('#908 A2 A10: of several Runs of its own, the step takes up the newest, the one Orca lists first, and leaves the others in Orca', async (t) => {
  const box = await createSandbox(t);
  const { bots, coder, stale } = await movedToANewMachine(box);
  await seed(
    box,
    runOf('run_oldest', OURS, 1),
    runOf('run_middle', OURS, 2),
    runOf('run_newest', OURS, 3),
  );
  const ids = await runIds(box);
  const from = (await box.orca.calls()).length;

  const answer = answerOf(await obkFrom(box, coder, [...MAILBOX, '--json']));

  assert.equal(answer.change, 'adopted', `got: ${JSON.stringify(answer)}`);
  assert.equal(answer.mailbox, 'run_newest', `the newest is taken up, got: ${JSON.stringify(answer)}`);
  assert.equal(answer.replaced, stale);
  await assertAdopted(box, bots, coder, 'run_newest', { ids, from });
  for (const id of ['run_oldest', 'run_middle']) {
    assert.ok((await runIn(box, id)) !== undefined, `${id} is still in Orca`);
    assert.notEqual((await runIn(box, id)).coordinator_handle, coder.handle, `and not bound to coder's tab: ${id}`);
  }
});

// ---------------------------------------------------------------------------
// A3: only an exact objective counts
// ---------------------------------------------------------------------------

/** Runs whose objective is near coder/daily's and not it, each newer than the last. */
const NEAR = [
  runOf('run_other_session', 'obk coder/night', 11),
  runOf('run_other_bot', 'obk writer/daily', 12),
  runOf('run_longer_session', 'obk coder/dailyx', 13),
  runOf('run_longer_bot', 'obk coderx/daily', 14),
  runOf('run_shorter_session', 'obk coder/dail', 15),
  runOf('run_bot_alone', 'obk coder', 16),
  runOf('run_word_alone', 'obk', 17),
  runOf('run_more_after', 'obk coder/daily/x', 18),
];

test('#908 A3: a session whose book names no mailbox takes up no Run whose objective only resembles its own, and makes a new one', async (t) => {
  const box = await createSandbox(t);
  const { bots, coder } = await coderWithNoMailbox(box);
  await seed(box, ...NEAR);
  const ids = await runIds(box);

  const answer = answerOf(await obkFrom(box, coder, [...MAILBOX, '--json']));

  assert.equal(answer.change, 'made', `a new Run is made, got: ${JSON.stringify(answer)}`);
  await assertMadeNew(box, bots, coder, answer, { ids, others: NEAR });
});

test('#908 A3: a session whose book names a stale mailbox takes up no Run whose objective only resembles its own, and replaces it with a new one', async (t) => {
  const box = await createSandbox(t);
  const { bots, coder, stale } = await movedToANewMachine(box);
  await seed(box, ...NEAR);
  const ids = await runIds(box);

  const answer = answerOf(await obkFrom(box, coder, [...MAILBOX, '--json']));

  assert.equal(answer.change, 'replaced', `a new Run is made in the stale one's place, got: ${JSON.stringify(answer)}`);
  assert.equal(answer.replaced, stale);
  await assertMadeNew(box, bots, coder, answer, { ids, others: NEAR });
});

// ---------------------------------------------------------------------------
// A4: a legacy Run is not taken up
// ---------------------------------------------------------------------------

test('#908 A4: legacy Runs of its own are not taken up: with no other, a new Run is made', async (t) => {
  const box = await createSandbox(t);
  const { bots, coder } = await coderWithNoMailbox(box);
  const legacy = [runOf('run_legacy_true', OURS, 1, { legacy: true }), runOf('run_legacy_one', OURS, 2, { legacy: 1 })];
  await seed(box, ...legacy);
  const ids = await runIds(box);

  const answer = answerOf(await obkFrom(box, coder, [...MAILBOX, '--json']));

  assert.equal(answer.change, 'made', `a new Run is made, got: ${JSON.stringify(answer)}`);
  await assertMadeNew(box, bots, coder, answer, { ids, others: legacy });
});

test('#908 A2 A4: a legacy Run newer than a usable one of its own is passed over, and the usable one is taken up', async (t) => {
  const box = await createSandbox(t);
  const { bots, coder } = await coderWithNoMailbox(box);
  await seed(
    box,
    runOf('run_usable', OURS, 1),
    runOf('run_legacy_true', OURS, 2, { legacy: true }),
    runOf('run_legacy_one', OURS, 3, { legacy: 1 }),
  );
  const ids = await runIds(box);
  const from = (await box.orca.calls()).length;

  const answer = answerOf(await obkFrom(box, coder, [...MAILBOX, '--json']));

  assert.equal(answer.change, 'adopted', `got: ${JSON.stringify(answer)}`);
  assert.equal(answer.mailbox, 'run_usable', `the newest Run that is not legacy, got: ${JSON.stringify(answer)}`);
  await assertAdopted(box, bots, coder, 'run_usable', { ids, from });
});

// ---------------------------------------------------------------------------
// A5: every page is read
// ---------------------------------------------------------------------------

/** `count` Runs of other sessions, made after everything seeded before them. */
const othersOf = (count, from = 100) => Array.from({ length: count }, (_, n) => runOf(`run_other_${n}`, `obk someone/s${n}`, from + n));

test('#908 A5: a Run of its own that only the second page of run-list holds is taken up: run-list asked with --limit 100, then with the cursor it gave', async (t) => {
  const box = await createSandbox(t);
  const { bots, coder } = await coderWithNoMailbox(box);
  // The session's own Run first, then a hundred newer: a page of 100 holds
  // only the newer ones.
  await seed(box, runOf('run_on_page_two', OURS, 1), ...othersOf(100));
  const ids = await runIds(box);
  const from = (await box.orca.calls()).length;

  const answer = answerOf(await obkFrom(box, coder, [...MAILBOX, '--json']));

  assert.equal(answer.change, 'adopted', `got: ${JSON.stringify(answer)}`);
  assert.equal(answer.mailbox, 'run_on_page_two', `got: ${JSON.stringify(answer)}`);
  await assertAdopted(box, bots, coder, 'run_on_page_two', { ids, from });
  const lists = await listsSince(box, from);
  assert.ok(lists.length >= 2, `run-list was asked for two pages, got: ${shown(lists)}`);
  assert.equal(orcaFlag(lists[0], '--cursor'), undefined, `the first ask has no cursor, got: ${shown(lists)}`);
  assert.ok(lists.slice(1).some((call) => typeof orcaFlag(call, '--cursor') === 'string'), `a later one carries the cursor, got: ${shown(lists)}`);
  for (const call of lists) assert.equal(orcaFlag(call, '--limit'), '100', `every ask is for 100 at a time, got: ${shown(lists)}`);
});

// ---------------------------------------------------------------------------
// A6: run-list fails, so nothing is made
// ---------------------------------------------------------------------------

const REFUSAL = { code: 'runtime_error', message: 'the orchestration runtime is restarting; try again in a moment' };

/** Orca refuses every `run-list` from the next on, or every one after the next `pages`. */
async function refuseRunList(box, pages = 0) {
  const before = orcaCallsOf(await box.orca.calls(), 'orchestration run-list').length;
  await box.orca.set({ fail: { 'orchestration run-list': { ...REFUSAL, after: before + pages } } });
}

/** That a line says no mailbox was made: a "no", "not" or "nothing" near a "made", "make" or "created". */
const SAYS_NONE_MADE = /\b(no|not|nothing|none)\b.{0,80}\b(made|make|created?)\b|\b(made|make|created?)\b.{0,80}\b(no|not|nothing|none)\b/is;

const RUN_LIST_FAILS = [
  ['the book names no mailbox and run-list is refused', async (box) => {
    const { bots, coder } = await coderWithNoMailbox(box);
    await seed(box, runOf('run_left_behind', OURS, 1));
    await refuseRunList(box);
    return { bots, coder };
  }],
  ['the book names a stale mailbox and run-list is refused', async (box) => {
    const { bots, coder } = await movedToANewMachine(box);
    await seed(box, runOf('run_left_behind', OURS, 1));
    await refuseRunList(box);
    return { bots, coder };
  }],
  ['the book names no mailbox, the first page of run-list holds none of its own, and the second page is refused', async (box) => {
    const { bots, coder } = await coderWithNoMailbox(box);
    await seed(box, ...othersOf(101));
    await refuseRunList(box, 1);
    return { bots, coder };
  }],
];

for (const [how, setUp] of RUN_LIST_FAILS) {
  test(`#908 A6: when ${how}, the step fails saying no mailbox was made, makes nothing, binds nothing, and writes nothing`, async (t) => {
    const box = await createSandbox(t);
    const { bots, coder } = await setUp(box);
    const book = await bookIn(bots, 'coder');
    const runs = await box.orca.runs();
    const from = (await box.orca.calls()).length;

    const result = await obkFrom(box, coder, MAILBOX);

    assertFailedPlainly(result, 'coder/daily');
    assert.match(saidBy(result), SAYS_NONE_MADE, `it says no mailbox was made, got:\n${saidBy(result)}`);
    const since = await callsSince(box, from);
    assert.ok(orcaCallsOf(since, 'orchestration run-list').length > 0, `the premise: run-list was asked, got: ${shown(since)}`);
    assert.deepEqual(orcaCallsOf(since, 'orchestration run-create'), [], `no Run is made, got: ${shown(since)}`);
    assert.deepEqual(await box.orca.runs(), runs, 'Orca\'s Runs are as they were: none made, none bound');
    assert.deepEqual(await bookIn(bots, 'coder'), book, 'and the book is as it was');
  });
}

// ---------------------------------------------------------------------------
// A8: the rest of the mailbox flow is as before
// ---------------------------------------------------------------------------

test('#908 A8: a book that names a live Run has it bound as before, asks Orca for no list, and takes up no newer Run of its own', async (t) => {
  const box = await createSandbox(t);
  const bots = await fleet(box);
  await obkOk(box, ['up', '--bots', 'bots', '--bot', 'coder']);
  const coder = await tabOf(box, bots);
  const { mailbox } = await sessionIn(bots, 'coder', 'daily');
  assert.ok(typeof mailbox === 'string' && mailbox !== '', 'the premise: coder/daily has its mailbox');
  await seed(box, runOf('run_newer_of_its_own', OURS, 1));
  const from = (await box.orca.calls()).length;

  const answer = answerOf(await obkFrom(box, coder, [...MAILBOX, '--json']));

  assert.equal(answer.change, 'bound', `got: ${JSON.stringify(answer)}`);
  assert.equal(answer.mailbox, mailbox, `the book's own Run, got: ${JSON.stringify(answer)}`);
  assert.equal((await sessionIn(bots, 'coder', 'daily')).mailbox, mailbox, 'the book keeps it');
  assert.equal((await runIn(box, mailbox)).coordinator_handle, coder.handle, 'bound to coder\'s tab');
  assert.notEqual((await runIn(box, 'run_newer_of_its_own')).coordinator_handle, coder.handle, 'and the newer one is left alone');
  const since = await callsSince(box, from);
  assert.deepEqual(orcaCallsOf(since, 'orchestration run-list'), [], `run-list is not asked, got: ${shown(since)}`);
  assert.deepEqual(orcaCallsOf(since, 'orchestration run-create'), [], `nor a Run made, got: ${shown(since)}`);
});

/**
 * Run `argv` in the middle of the next `orchestration run-list`, before Orca
 * answers it: another writer that lands after the step read the book.
 */
async function writerDuringRunList(box, argv) {
  await box.orca.set({
    runDuring: {
      command: 'orchestration run-list',
      on: orcaCallsOf(await box.orca.calls(), 'orchestration run-list').length + 1,
      argv,
    },
  });
}

/**
 * A command that replaces `from` with `to` in coder's book, as another writer
 * does without the step's turn. It fails if the book did not hold `from`.
 */
const replaceInBook = (bots, from, to) => [process.execPath, '-e', [
  "const fs = require('fs');",
  `const file = ${JSON.stringify(bookOf(bots, 'coder'))};`,
  "const was = fs.readFileSync(file, 'utf8');",
  `const now = was.replace(${JSON.stringify(from)}, ${JSON.stringify(to)});`,
  'if (now === was) process.exit(3);',
  'fs.writeFileSync(file, now);',
].join(' ')];

/** Assert the other writer really ran in the middle of the step's run-list. */
async function assertRanDuring(box) {
  const ran = await box.orca.ranDuring();
  assert.equal(ran.length, 1, `the other writer should have run in the middle of the step's run-list, got: ${JSON.stringify(ran)}`);
  assert.equal(ran[0].status, 0, `and its write should have worked: ${ran[0].stdout}${ran[0].stderr}`);
}

test('#908 A8: when another writer wrote a mailbox into the book first, the book keeps theirs, this tab is bound to it, and no Run is made', async (t) => {
  const box = await createSandbox(t);
  const { bots, coder, stale } = await movedToANewMachine(box);
  // Two Runs of its own: the other writer's, and a newer one the step would
  // take up if the book still named the stale Run.
  await seed(box, runOf('run_the_other_writers', OURS, 1), runOf('run_newer', OURS, 2));
  await writerDuringRunList(box, replaceInBook(bots, `mailbox: ${stale}\n`, 'mailbox: run_the_other_writers\n'));
  const ids = await runIds(box);
  const from = (await box.orca.calls()).length;

  const answer = answerOf(await obkFrom(box, coder, [...MAILBOX, '--json']));

  await assertRanDuring(box);
  assert.equal(answer.change, 'bound', `the step bound the other writer's Run, got: ${JSON.stringify(answer)}`);
  assert.equal(answer.mailbox, 'run_the_other_writers', `and names it, got: ${JSON.stringify(answer)}`);
  assert.equal((await sessionIn(bots, 'coder', 'daily')).mailbox, 'run_the_other_writers', 'the book keeps the other writer\'s Run');
  assert.equal((await runIn(box, 'run_the_other_writers')).coordinator_handle, coder.handle, 'and it is bound to this tab');
  const since = await callsSince(box, from);
  assert.deepEqual(orcaCallsOf(since, 'orchestration run-create'), [], `no Run is made, got: ${shown(since)}`);
  assert.deepEqual(await runIds(box), ids, 'and Orca has the same Runs');
});

test('#908 A8: when the book moved to another tab while the step looked for a Run of its own, nothing is written and the step fails', async (t) => {
  const box = await createSandbox(t);
  const { bots, coder, stale } = await movedToANewMachine(box);
  await seed(box, runOf('run_left_behind', OURS, 1));
  const made = await sh(
    `${shellWord(box.orca.cli)} terminal create --worktree ${shellWord(`path:${botHomeOf(bots, 'coder')}`)} --title 'Coder daily' --json`,
    { cwd: box.cwd, env: box.env },
  );
  assert.equal(made.code, 0, `the fake should have made the tab: ${made.stdout}${made.stderr}`);
  const b = JSON.parse(made.stdout).result.terminal;
  await writerDuringRunList(box, replaceInBook(bots, `tab: ${coder.tabId}\n`, `tab: ${b.tabId}\n`));
  const from = (await box.orca.calls()).length;

  const result = await obkFrom(box, coder, MAILBOX);

  await assertRanDuring(box);
  assertFailedPlainly(result, 'coder/daily');
  const daily = await sessionIn(bots, 'coder', 'daily');
  assert.equal(daily.tab, b.tabId, 'the book names the other tab, as the other writer left it');
  assert.equal(daily.mailbox, stale, 'and nothing was written over its mailbox');
  const since = await callsSince(box, from);
  assert.deepEqual(orcaCallsOf(since, 'orchestration run-create'), [], `no Run is made, got: ${shown(since)}`);
});

// ---------------------------------------------------------------------------
// The kit's --full, on each Orca
// ---------------------------------------------------------------------------

for (const version of ORCA_MODELS) {
  test(`#908 A1 on Orca ${version}: the step takes up the Run of its own Orca has`, async (t) => {
    const box = await createSandbox(t);
    const { bots, coder } = await coderWithNoMailbox(box);
    await seed(box, runOf('run_left_behind', OURS, 1));
    const ids = await runIds(box);
    const from = (await box.orca.calls()).length;
    await modelOrca(box, version);

    const answer = answerOf(await obkFrom(box, coder, [...MAILBOX, '--json']));

    assert.equal(answer.change, 'adopted', `got: ${JSON.stringify(answer)}`);
    assert.equal(answer.mailbox, 'run_left_behind', `got: ${JSON.stringify(answer)}`);
    await assertAdopted(box, bots, coder, 'run_left_behind', { ids, from });
  });
}

// ---------------------------------------------------------------------------
// A9: message check takes a Run up the same way
// ---------------------------------------------------------------------------

test('#908 A9: a check in the session\'s own tab whose Run Orca deleted takes up the Run of its own Orca still has, and the letter waiting there is read', async (t) => {
  const box = await createSandbox(t);
  const bots = await fleet(box);
  await obkOk(box, ['up', '--bots', 'bots', '--bot', 'coder']);
  const coder = await tabOf(box, bots);
  const stale = (await sessionIn(bots, 'coder', 'daily')).mailbox;
  assert.ok(typeof stale === 'string' && stale !== '', 'the premise: coder/daily has its mailbox');
  await orcaDeletesRun(box, stale);
  await seed(box, runOf('run_left_behind', OURS, 1));
  // A moved bot found coder/daily by its objective and wrote to that Run.
  const subject = 'a letter sent to the Run the kit left behind';
  const sent = await sh(
    `${shellWord(box.orca.cli)} orchestration send --to run:run_left_behind --subject ${shellWord(subject)} --body ${shellWord('Please look.')} --json`,
    { cwd: box.cwd, env: box.env },
  );
  assert.equal(sent.code, 0, `the premise: the letter was sent: ${sent.stdout}${sent.stderr}`);
  const ids = await runIds(box);
  const from = (await box.orca.calls()).length;
  const env = { ...inTab(box, coder), ...launchLineEnv(box) };

  const first = await box.run([...CHECK, '--json'], { env });
  const answer = answerOf(first);
  const next = await box.run(CHECK, { env });

  assert.equal(answer.mailbox, 'run_left_behind', `the check took up the Run of its own, got: ${JSON.stringify(answer)}`);
  assert.equal(answer.replaced, stale, `in place of the one Orca deleted, got: ${JSON.stringify(answer)}`);
  await assertAdopted(box, bots, coder, 'run_left_behind', { ids, from });
  assert.equal(next.code, 0, `the next check works:\n${saidBy(next)}`);
  assert.ok(
    JSON.stringify(answer.messages ?? []).includes(subject) || next.stdout.includes(subject),
    `the letter that waited in it is read, by this check or the next, got:\n${first.stdout}\n${saidBy(next)}`,
  );
});

// ---------------------------------------------------------------------------
// A11: the pages share the check's forty seconds
// ---------------------------------------------------------------------------

/** How long each `run-list` page takes to answer here: under the twenty seconds a call is given, and three of them near the forty. */
const PAGE_MS = 13_000;

/** A check that holds its turn this long or more has held it past its forty seconds, with slack for starting processes (as mailbox-turns.test.js). */
const CHECK_LET_GO_BY_MS = 46_000;

test('#908 A11: a check whose Run Orca deleted, with many slow run-list pages, lets go within about forty seconds, and binds, makes and writes nothing', { timeout: 150_000 }, async (t) => {
  // Four pages of a hundred other Runs, and the session's own Run on the
  // fifth: five pages at thirteen seconds each are sixty-five seconds. The
  // check's forty seconds run out on the fourth page, before the fifth shows
  // the Run of its own, so it ends with nothing taken up.
  const box = await createSandbox(t);
  const bots = await fleet(box);
  await obkOk(box, ['up', '--bots', 'bots', '--bot', 'coder']);
  const coder = await tabOf(box, bots);
  const stale = (await sessionIn(bots, 'coder', 'daily')).mailbox;
  assert.ok(typeof stale === 'string' && stale !== '', 'the premise: coder/daily has its mailbox');
  await orcaDeletesRun(box, stale);
  await seed(box, runOf('run_left_behind', OURS, 1), ...othersOf(400));
  await box.orca.set({ hang: { command: 'orchestration run-list', ms: PAGE_MS } });
  const book = await bookIn(bots, 'coder');
  const runs = await box.orca.runs();
  const from = (await box.orca.calls()).length;

  const started = Date.now();
  const result = await box.run(CHECK, { env: { ...inTab(box, coder), ...launchLineEnv(box) } });
  const took = Date.now() - started;

  assert.ok(took < CHECK_LET_GO_BY_MS, `it lets go within about forty seconds, took ${took} ms`);
  assertFailedPlainly(result);
  const since = await callsSince(box, from);
  assert.ok(orcaCallsOf(since, 'orchestration run-list').length > 0, `the premise: run-list was asked, got: ${shown(since)}`);
  assert.deepEqual(orcaCallsOf(since, 'orchestration run-create'), [], `no Run is made, got: ${shown(since)}`);
  assert.deepEqual(await box.orca.runs(), runs, 'Orca\'s Runs are as they were: none made, none bound');
  assert.deepEqual(await bookIn(bots, 'coder'), book, `and the book is as it was, its mailbox still ${stale}`);
});
