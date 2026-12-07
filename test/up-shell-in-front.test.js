// `obk up` and a booked tab that holds only its shell (#886).
//
// A tab stays open after its harness quits, and then the tab's own shell is in
// front. Until #886 `obk up` took any tab the book names and Orca still lists
// as the running session, whatever was in front of it: it set the title, typed
// nothing, and reported the tab `found`. A session whose harness quit stayed
// down, and the run said nothing about it. `obk health` already tells this case
// apart and names `obk restart … --session <name>` as what brings it back
// (test/health-shell-in-front.test.js); `obk restart` takes the tab
// (test/restart-shell-in-front.test.js).
//
// What these tests pin, through the fake Orca and the fake `ps`
// (helpers/fake-ps.js lists the fronts a test can set on one tab):
//
//   R1 The shell in front (`shell`, `bare-shell`): up types nothing into the
//      tab, closes no tab and opens none for the session, and the book keeps
//      the tab. The plain lines under the tab's `found` line say the session is
//      not running and carry its restart: the kit's own CLI running `restart`
//      with the bots folder, the bot and the session, as health prints it. In
//      `--json` the session's entry in `tabs` carries `notRunning`, a
//      non-empty string. The run exits 1, as it does for a tab that was opened
//      and not launched (#498).
//   R2 A program in front (the harness, another harness, anything else), or a
//      front that cannot be read: as before. Nothing typed, `found`, no
//      `notRunning`, no restart named for it, exit 0.
//   R3 The rest of the run goes on: a sibling whose tab is gone is opened and
//      launched in the same run, and another bot comes up. A whole-fleet run,
//      `--bot` and `--bot --session` all treat the shell-in-front session as R1.
//   R4 Bot Father's ops tab is not a session: its shell in front is normal and
//      gets no `notRunning` and no restart.
//
// The wording is the implementer's. What is pinned is that the plain lines say
// not running (or down), name the session, and carry the command.
//
// Out of scope: `obk restart` and `obk health` (unchanged), the copy notice
// (#884), the Codex resume line (#885).

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  createSandbox,
  orcaCallsOf,
  orcaFlag,
  sessionIn,
  shellWord,
  spellingsOf,
  TAB_SHELL,
  TAB_TITLES,
} from './helpers/cli.js';

const BOT = 'api-bot';
const OTHER = 'web-bot';

/** The two ways the fake puts a tab's shell in front: under `login`, and as the pane itself. */
const SHELLS = ['shell', 'bare-shell'];

/** Fronts that are a program, not the shell. */
const PROGRAMS = ['harness', 'bare-harness', 'program', 'other-harness'];

/** Fronts that cannot be read: nothing says what the tab holds. */
const UNREADABLE = ['no-pid', 'ps-fails', 'garbage', 'no-tpgid', 'gone'];

// ---------------------------------------------------------------- the fleet

/** Run one `obk` command that has to work for the test to mean anything. */
async function obk(box, ...args) {
  const result = await box.run([...args]);
  assert.equal(result.code, 0, `obk ${args.join(' ')}: ${result.stderr}${result.stdout}`);
  return result;
}

/**
 * A bots folder with Bot Father and api-bot on `harness`, with the sessions
 * named, all brought up in Orca. With `other`, a second bot, web-bot on Codex
 * with one session, comes up too.
 */
async function started(box, harness, { sessions = ['daily', 'review'], other = false } = {}) {
  await obk(box, 'init', '--bots', 'bots', '--harness', 'claude');
  await obk(box, 'bot', 'create', '--bots', 'bots', '--name', BOT, '--harness', harness);
  for (const name of sessions) {
    await obk(box, 'session', 'add', '--bots', 'bots', '--bot', BOT, '--name', name);
  }
  if (other) {
    await obk(box, 'bot', 'create', '--bots', 'bots', '--name', OTHER, '--harness', 'codex');
    await obk(box, 'session', 'add', '--bots', 'bots', '--bot', OTHER, '--name', 'daily');
  }
  await obk(box, 'up', '--bots', 'bots');
  return box.path('bots');
}

/** Orca's record of the tab the book gives a session. */
async function liveTab(box, bots, bot, name) {
  const entry = await sessionIn(bots, bot, name);
  assert.equal(typeof entry?.tab, 'string', `the book should hold a tab for ${bot} ${name}, got: ${JSON.stringify(entry)}`);
  const terminal = (await box.orca.terminals()).find((one) => one.tabId === entry.tab);
  assert.ok(terminal, `Orca should still have ${bot} ${name}'s tab ${entry.tab}`);
  return terminal;
}

/** Put `front` in front of one session's tab alone, in the fake Orca's world. */
async function frontOf(box, bots, bot, name, front) {
  const { tab } = await sessionIn(bots, bot, name);
  const terminals = await box.orca.terminals();
  assert.ok(terminals.some((one) => one.tabId === tab), `the premise: Orca has ${bot} ${name}'s tab ${tab}`);
  await box.orca.set({ terminals: terminals.map((one) => (one.tabId === tab ? { ...one, foreground: front } : one)) });
}

/** Take one session's tab out of Orca, as a user who closed it. */
async function tabGone(box, bots, bot, name) {
  const { tab } = await sessionIn(bots, bot, name);
  const terminals = await box.orca.terminals();
  assert.ok(terminals.some((one) => one.tabId === tab), `the premise: Orca has ${bot} ${name}'s tab ${tab}`);
  await box.orca.set({ terminals: terminals.filter((one) => one.tabId !== tab) });
}

/** Bot Father's ops tab: the tab in its project with the ops title, which the book does not name. */
async function opsTab(box) {
  const ops = (await box.orca.terminals()).filter((one) => one.title === TAB_TITLES.ops);
  assert.equal(ops.length, 1, `the premise: Orca has Bot Father's ops tab, got: ${JSON.stringify((await box.orca.terminals()).map((one) => one.title))}`);
  return ops[0];
}

// ------------------------------------------------------------- what it answers

/** Everything Orca was asked since `from`. */
const since = async (box, from) => (await box.orca.calls()).slice(from);

/** The `--json` answer, which is JSON and nothing else. */
function answerIn(result) {
  try {
    return JSON.parse(result.stdout);
  } catch (error) {
    return assert.fail(`--json should print JSON and nothing else, got: ${result.stdout}${result.stderr} (${error.message})`);
  }
}

/** The one entry in `tabs` for the tab with this id. */
function entryFor(answer, tabId) {
  const mine = (answer.tabs ?? []).filter((one) => one.tabId === tabId);
  assert.equal(mine.length, 1, `the answer should have one entry for tab ${tabId}, got: ${JSON.stringify(answer.tabs, null, 2)}`);
  return mine[0];
}

/**
 * The plain report's `found` line for one tab and the indented lines under it,
 * flattened into one run of words, so a re-wrapped sentence reads the same.
 */
function foundBlock(stdout, terminal) {
  const lines = stdout.split('\n');
  const at = lines.findIndex((line) => /^found\s/.test(line) && line.includes(`tab ${terminal.tabId} `));
  assert.ok(at >= 0, `the report should have a found line for ${terminal.title}, tab ${terminal.tabId}, got:\n${stdout}`);
  assert.ok(lines[at].includes(terminal.title), `the found line names the tab's title, got: ${lines[at]}`);
  const under = [];
  for (const line of lines.slice(at + 1)) {
    if (!/^\s/.test(line) || line.trim() === '') break;
    under.push(line);
  }
  return [lines[at], ...under].join(' ').replace(/\s+/g, ' ').trim();
}

/** Whether `word` is in `text` as a word of its own, not inside another. */
const hasWord = (text, word) => new RegExp(`(^|[^A-Za-z0-9_-])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^A-Za-z0-9_-])`).test(text);

/** Words that call a session not running, as health's tests read them. */
const NOT_RUNNING = /\b(?:not|isn't|is no longer|no longer)\s+running\b|\bdown\b/i;

/**
 * Hold `text` to carrying the restart of one session: the kit's own CLI
 * running `restart`, with the bots folder, the bot and the session.
 */
function assertRestartIn(text, box, bots, bot, session) {
  assert.ok(
    spellingsOf(box.cli).some((cli) => text.includes(`${cli} restart `)),
    `the command is the kit's own CLI, ${shellWord(box.cli)}, running restart, got: ${text}`,
  );
  assert.ok(spellingsOf(bots).some((word) => text.includes(`--bots ${word}`)), `the restart names the bots folder, ${shellWord(bots)}, got: ${text}`);
  assert.ok(text.includes(`--bot ${bot}`), `the restart names the bot, got: ${text}`);
  assert.ok(hasWord(text, `--session ${session}`), `the restart names the session, got: ${text}`);
}

/** No line of the plain report offers a restart, or any command, for this session. */
function assertNoRestartFor(stdout, bot, session) {
  assert.deepEqual(
    stdout.split('\n').filter((line) => /\brestart\b/.test(line) && line.includes(`--bot ${bot}`) && hasWord(line, `--session ${session}`)),
    [],
    `the report offers no restart for ${bot} ${session}`,
  );
}

/** What was typed into every tab, by tab id. */
const typedByTab = async (box) => Object.fromEntries((await box.orca.terminals()).map((one) => [one.tabId, one.typed ?? []]));

/** Nothing was typed into the tab since `before` was taken, and no send went to it since `from`. */
async function assertNothingTyped(box, before, terminal, from) {
  const after = (await box.orca.terminals()).find((one) => one.tabId === terminal.tabId);
  assert.ok(after, `the tab ${terminal.tabId} is still there`);
  assert.deepEqual(after.typed ?? [], before[terminal.tabId], `nothing is typed into ${terminal.title}, got: ${JSON.stringify(after.typed)}`);
  const sends = orcaCallsOf(await since(box, from), 'terminal send').filter((call) => orcaFlag(call, '--terminal') === terminal.handle);
  assert.deepEqual(sends, [], `and no send goes to ${terminal.title}`);
}

/** No tab was closed since `from`, and none opened with this title. */
async function assertNoCloseNoOpenFor(box, from, terminal) {
  const calls = await since(box, from);
  assert.deepEqual(orcaCallsOf(calls, 'terminal close').map((call) => call.args), [], 'no tab is closed');
  const titles = orcaCallsOf(calls, 'terminal create').map((call) => orcaFlag(call, '--title'));
  assert.ok(!titles.includes(terminal.title), `no new tab is opened for ${terminal.title}, got creates: ${JSON.stringify(titles)}`);
}

/** A tab for a session whose tab was gone was opened in this run and got one launch line. */
async function assertOpenedAndLaunched(box, bots, bot, name, goneTabId) {
  const entry = await sessionIn(bots, bot, name);
  assert.notEqual(entry?.tab, goneTabId, `${bot} ${name} gets a new tab, got: ${JSON.stringify(entry)}`);
  const terminal = await liveTab(box, bots, bot, name);
  const lines = (terminal.typed ?? []).filter((one) => one.text.includes(TAB_SHELL));
  assert.equal(lines.length, 1, `${bot} ${name}'s new tab is launched once, got: ${JSON.stringify(terminal.typed)}`);
  return terminal;
}

/**
 * R1, seen whole: the session's tab is untouched and kept in the book; the
 * plain run says it is not running with its restart, and exits 1; the JSON run
 * carries `notRunning` on its entry, and exits 1.
 */
async function assertUpSaysNotRunning(box, bots, { bot, session, args }) {
  const terminal = await liveTab(box, bots, bot, session);
  const typed = await typedByTab(box);
  const from = (await box.orca.calls()).length;

  const plain = await box.run(['up', '--bots', 'bots', ...args]);

  assert.equal(plain.code, 1, `the run stopped short of bringing ${bot} ${session} up, so it exits 1, got ${plain.code}:\n${plain.stdout}${plain.stderr}`);
  await assertNothingTyped(box, typed, terminal, from);
  await assertNoCloseNoOpenFor(box, from, terminal);
  assert.equal((await sessionIn(bots, bot, session))?.tab, terminal.tabId, 'the book keeps the tab for the session');
  const block = foundBlock(plain.stdout, terminal);
  assert.match(block, NOT_RUNNING, `the lines under ${terminal.title} say the session is not running, got: ${block}`);
  assertRestartIn(block, box, bots, bot, session);

  const json = await box.run(['up', '--bots', 'bots', ...args, '--json']);

  assert.equal(json.code, 1, `the --json run exits 1 too, got ${json.code}: ${json.stderr}`);
  const entry = entryFor(answerIn(json), terminal.tabId);
  assert.equal(entry.bot, bot);
  assert.equal(entry.name, session);
  assert.equal(entry.created, false, `the tab was already there, got: ${JSON.stringify(entry)}`);
  assert.equal(typeof entry.notRunning, 'string', `the entry says the session is not running, got: ${JSON.stringify(entry)}`);
  assert.notEqual(entry.notRunning.trim(), '', 'with words that say why');
  assert.deepEqual((await box.orca.terminals()).find((one) => one.tabId === terminal.tabId)?.typed ?? [], typed[terminal.tabId], 'and the second run types nothing either');
  return { plain, json };
}

/** A session's tab is as today: found, no `notRunning`, no restart for it, nothing typed. */
function assertFoundAsToday(plain, json, terminal, bot, session) {
  const block = foundBlock(plain.stdout, terminal);
  assert.doesNotMatch(block, NOT_RUNNING, `${terminal.title} is not called down, got: ${block}`);
  assertNoRestartFor(plain.stdout, bot, session);
  const entry = entryFor(answerIn(json), terminal.tabId);
  assert.equal(entry.created, false, `found, not opened, got: ${JSON.stringify(entry)}`);
  assert.equal('notRunning' in entry, false, `no notRunning for ${terminal.title}, got: ${JSON.stringify(entry)}`);
}

// Each test brings a small fleet up in the fakes; a few run side by side.
describe('#886 obk up and a booked tab with only its shell in front', { concurrency: 4 }, () => {
  // -------------------------------------------------------------------------
  // R1 — the shell in front: nothing typed, said not running, with its restart.
  // -------------------------------------------------------------------------

  for (const harness of ['claude', 'codex']) {
    for (const shell of SHELLS) {
      test(`R1 ${harness}: up --bot with ${shell} in front of review's tab types nothing, says review is not running with its restart, sets notRunning, and exits 1; daily beside it is found as today`, async (t) => {
        const box = await createSandbox(t);
        const bots = await started(box, harness);
        await frontOf(box, bots, BOT, 'review', shell);
        const daily = await liveTab(box, bots, BOT, 'daily');

        const { plain, json } = await assertUpSaysNotRunning(box, bots, { bot: BOT, session: 'review', args: ['--bot', BOT] });

        // The contrast: daily, its harness in front, in the same runs.
        assertFoundAsToday(plain, json, daily, BOT, 'daily');
      });
    }
  }

  // -------------------------------------------------------------------------
  // R2 — a program in front, or a front that cannot be read: as today.
  // -------------------------------------------------------------------------

  const R2_CASES = [
    ...[...PROGRAMS, ...UNREADABLE].map((front) => ({ harness: 'claude', front })),
    { harness: 'codex', front: 'harness' },
    { harness: 'codex', front: 'other-harness' },
  ];

  for (const { harness, front } of R2_CASES) {
    test(`R2 ${harness}: up --bot with ${front} in front of review's tab types nothing into it, reports it found with no notRunning and no restart, and exits 0, while its sibling whose tab is gone is opened and launched`, async (t) => {
      const box = await createSandbox(t);
      const bots = await started(box, harness);
      await frontOf(box, bots, BOT, 'review', front);
      const goneTab = (await sessionIn(bots, BOT, 'daily')).tab;
      await tabGone(box, bots, BOT, 'daily');
      const review = await liveTab(box, bots, BOT, 'review');
      const typed = await typedByTab(box);
      const from = (await box.orca.calls()).length;

      const plain = await box.run(['up', '--bots', 'bots', '--bot', BOT]);

      assert.equal(plain.code, 0, `nothing failed, so the run exits 0, got ${plain.code}:\n${plain.stdout}${plain.stderr}`);
      // The contrast: the same run does type, into daily's new tab.
      await assertOpenedAndLaunched(box, bots, BOT, 'daily', goneTab);
      await assertNothingTyped(box, typed, review, from);
      await assertNoCloseNoOpenFor(box, from, review);
      assert.equal((await sessionIn(bots, BOT, 'review'))?.tab, review.tabId, 'the book keeps review\'s tab');

      const json = await box.run(['up', '--bots', 'bots', '--bot', BOT, '--json']);

      assert.equal(json.code, 0, `the --json run exits 0 too, got ${json.code}: ${json.stderr}`);
      assertFoundAsToday(plain, json, review, BOT, 'review');
    });
  }

  // -------------------------------------------------------------------------
  // R3 — the rest of the run goes on, whatever the scope.
  // -------------------------------------------------------------------------

  test('R3 a whole-fleet up says review is not running and still opens and launches its sibling whose tab is gone, and the other bot\'s', async (t) => {
    const box = await createSandbox(t);
    const bots = await started(box, 'claude', { sessions: ['daily', 'review', 'nightly'], other: true });
    await frontOf(box, bots, BOT, 'review', 'shell');
    const gone = { nightly: (await sessionIn(bots, BOT, 'nightly')).tab, web: (await sessionIn(bots, OTHER, 'daily')).tab };
    await tabGone(box, bots, BOT, 'nightly');
    await tabGone(box, bots, OTHER, 'daily');
    const daily = await liveTab(box, bots, BOT, 'daily');
    const from = (await box.orca.calls()).length;

    const { plain, json } = await assertUpSaysNotRunning(box, bots, { bot: BOT, session: 'review', args: [] });

    await assertOpenedAndLaunched(box, bots, BOT, 'nightly', gone.nightly);
    await assertOpenedAndLaunched(box, bots, OTHER, 'daily', gone.web);
    assert.equal(orcaCallsOf(await since(box, from), 'terminal create').length, 2, 'two tabs are opened: nightly\'s and web-bot daily\'s');
    assertFoundAsToday(plain, json, daily, BOT, 'daily');
  });

  test('R3 up --bot says review is not running and still opens and launches its sibling whose tab is gone', async (t) => {
    const box = await createSandbox(t);
    const bots = await started(box, 'codex', { sessions: ['daily', 'review', 'nightly'] });
    await frontOf(box, bots, BOT, 'review', 'bare-shell');
    const goneTab = (await sessionIn(bots, BOT, 'nightly')).tab;
    await tabGone(box, bots, BOT, 'nightly');
    const from = (await box.orca.calls()).length;

    await assertUpSaysNotRunning(box, bots, { bot: BOT, session: 'review', args: ['--bot', BOT] });

    await assertOpenedAndLaunched(box, bots, BOT, 'nightly', goneTab);
    assert.equal(orcaCallsOf(await since(box, from), 'terminal create').length, 1, 'one tab is opened: nightly\'s');
  });

  for (const harness of ['claude', 'codex']) {
    test(`R3 ${harness}: up --bot --session review says review is not running with its restart, and leaves its sibling alone`, async (t) => {
      const box = await createSandbox(t);
      const bots = await started(box, harness);
      await frontOf(box, bots, BOT, 'review', 'shell');
      const daily = await liveTab(box, bots, BOT, 'daily');
      const typed = await typedByTab(box);
      const from = (await box.orca.calls()).length;

      await assertUpSaysNotRunning(box, bots, { bot: BOT, session: 'review', args: ['--bot', BOT, '--session', 'review'] });

      await assertNothingTyped(box, typed, daily, from);
      assert.deepEqual(orcaCallsOf(await since(box, from), 'terminal create').map((call) => call.args), [], 'no tab is opened');
    });
  }

  // -------------------------------------------------------------------------
  // R4 — Bot Father's ops tab is not a session.
  // -------------------------------------------------------------------------

  for (const args of [[], ['--bot', 'bot-father']]) {
    test(`R4 up ${args.join(' ') || 'for the whole fleet'} says Bot Father's daily is not running with its shell in front, and says nothing of the kind about the ops tab, whose shell is in front too`, async (t) => {
      const box = await createSandbox(t);
      const bots = await started(box, 'claude');
      await frontOf(box, bots, 'bot-father', 'daily', 'shell');
      const ops = await opsTab(box);

      const { plain, json } = await assertUpSaysNotRunning(box, bots, { bot: 'bot-father', session: 'daily', args });

      const block = foundBlock(plain.stdout, ops);
      assert.doesNotMatch(block, NOT_RUNNING, `the ops tab is not called down, got: ${block}`);
      assert.ok(!/\brestart\b/.test(block), `and no restart is offered under it, got: ${block}`);
      const entry = entryFor(answerIn(json), ops.tabId);
      assert.equal(entry.name, null, `the ops tab is no session, got: ${JSON.stringify(entry)}`);
      assert.equal('notRunning' in entry, false, `the ops tab gets no notRunning, got: ${JSON.stringify(entry)}`);
    });
  }

  test('R4 a whole-fleet up with every session running and the ops tab\'s shell in front exits 0 and says nothing is down', async (t) => {
    const box = await createSandbox(t);
    const bots = await started(box, 'claude');
    const ops = await opsTab(box);
    const fatherDaily = await liveTab(box, bots, 'bot-father', 'daily');
    const typed = await typedByTab(box);
    const from = (await box.orca.calls()).length;

    const plain = await box.run(['up', '--bots', 'bots']);
    const json = await box.run(['up', '--bots', 'bots', '--json']);

    assert.equal(plain.code, 0, `nothing is down, got ${plain.code}:\n${plain.stdout}${plain.stderr}`);
    assert.equal(json.code, 0, `the --json run exits 0 too, got ${json.code}: ${json.stderr}`);
    const block = foundBlock(plain.stdout, ops);
    assert.doesNotMatch(block, NOT_RUNNING, `the ops tab is not called down, got: ${block}`);
    assert.ok(!/\brestart\b/.test(block), `and no restart is offered under it, got: ${block}`);
    const entry = entryFor(answerIn(json), ops.tabId);
    assert.equal(entry.created, false, `the ops tab is found, got: ${JSON.stringify(entry)}`);
    assert.equal('notRunning' in entry, false, `the ops tab gets no notRunning, got: ${JSON.stringify(entry)}`);
    assert.deepEqual((answerIn(json).tabs ?? []).filter((one) => 'notRunning' in one), [], 'no entry at all says not running');
    assertFoundAsToday(plain, json, fatherDaily, 'bot-father', 'daily');
    await assertNothingTyped(box, typed, ops, from);
  });
});
