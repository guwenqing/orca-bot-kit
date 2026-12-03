// What an agy session leaves running in its work dir after its retire (#870,
// R1 of requests/agy-through-orca/request.md; the rule below was decided by
// the architect in the review of PR #875). This file covers:
//
//   B4  `obk retire` of an agy session with a work dir, and `obk temp
//       retire` of an agy temporary session, still stop, after Orca closes
//       the tab, what the session left running in its work dir (#537,
//       retire-stops-processes.test.js). The kit never sends a signal to agy
//       itself. A process left alive in the work dir whose command is agy,
//       bare or by a path ending in /agy, gets no signal at all, stays
//       alive, and the answer names its pid and says that Orca did not end
//       that agy session. An ordinary process left beside it in the same
//       work dir is stopped as before. The control: with only the ordinary
//       process left, the answer says nothing of an agy session Orca did not
//       end.
//       Two more cases from the review of PR #875: an agy run by a path with
//       a space in a folder name, as ps shows it with no quotes, gets no
//       signal and is named in the same way. A process that ignores TERM and
//       reads as agy after it (a shell that turns into agy) gets no signal
//       after a read shows it as agy, so no KILL, and is named in the same
//       way. The first TERM, sent while it was not yet agy, is not judged.
//       And a control: an ordinary process whose last argument ends in /agy
//       (`node server.js --cache /tmp/agy`) is still stopped, and no agy line
//       is said for it, while the plain agy beside it gets no signal.
//       A failed read of a process's executable is no leave to signal it
//       (review of PR #875): where the one-pid read (`ps -o
//       pid=,ppid=,tpgid=,comm= -p <pid>`) fails and the command could be
//       agy, a path with spaces included, the process gets no signal, stays
//       alive, and a line names its pid and says the kit cannot tell whether
//       it is agy. The control: the same failed read of `node server.js` is
//       stopped as before. The fake ps fails that read alone with `psErrors`;
//       the read of the whole table still works.
//   B9  In every run here, the fake `agy` first on the sandbox's PATH is
//       never called. A process in the fake process table whose command is
//       agy is a line of the table, not a run of agy.
//
// The answer is checked loosely, as the rule gives no words: one line of it
// names the pid, the word agy and Orca.
//
// The process table, its working folders and the signals are fakes
// (helpers/fake-ps.js, helpers/fake-tty.js, helpers/fake-kill.js): the
// table is `processes` in the fake Orca's state.json, and the fake kill
// writes each call down, takes a signalled process off the table, and
// signals nothing. The pids are made up, from 56001 up. Nothing here signals
// or reads a real process. The fake ps answers the read of one pid
// (`-o pid=,ppid=,tpgid=,comm= -p <pid>`) for a row of the table with its
// `comm`, the executable as macOS prints it: the row's own `comm` where a
// test gives one, and otherwise the first word of its command.
//
// Every run is in the sandbox (helpers/cli.js): its own HOME, a fake Orca, and
// a fake `agy` that records any call. Nothing here runs agy, reaches the real
// Orca, or touches a file of agy's.

import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { describe, it as test } from 'node:test';

import { botHomeOf, createSandbox } from './helpers/cli.js';
import { assertAgyNeverRan, fakeAgy, ok, PROMPT } from './helpers/agy.js';
import { BOT as TEMP_BOT, liveTab, made, retireTemp, TASK } from './helpers/temp-roles.js';

/** The long-lived bot, on agy. Its name holds no `agy`, so the word in an answer is about the harness. */
const BOT = 'api-bot';

/** The ordinary process left in the work dir: stopped, as for every harness. */
const ORDINARY = 56002;

/** The agy processes left in the work dir: one run bare, one by a path ending in /agy. */
const AGY_BARE = 56001;
const AGY_BY_PATH = 56003;

/** What the session left running in `work`: the ordinary process, and the agy ones unless `agy` is false. */
const leftIn = (work, { agy = true } = {}) => [
  ...(agy ? [{ pid: AGY_BARE, ppid: 1, pgid: AGY_BARE, cwd: work, command: 'agy' }] : []),
  { pid: ORDINARY, ppid: 1, pgid: ORDINARY, cwd: work, command: 'node server.js' },
  ...(agy ? [{ pid: AGY_BY_PATH, ppid: 1, pgid: AGY_BY_PATH, cwd: work, command: '/opt/homebrew/bin/agy' }] : []),
];

/** Every kill the kit asked for, as its argv. */
const kills = async (box) => (await box.kill.calls()).map((call) => call.args);

/** The kills among `calls` that reach `id`, by its pid or as its group. */
const reaching = (calls, id) => calls.filter((args) => args.at(-1) === String(id) || args.at(-1) === `-${id}`);

/** The pids the fake process table still holds. */
const alive = async (box) => ((await box.orca.state()).processes ?? []).map((entry) => entry.pid);

/** The lines of what a run said. */
const linesOf = (result) => `${result.stdout}${result.stderr}`.split('\n');

/** A line that says Orca did not end an agy session: the word agy, Orca, and a word of ending. */
const saysOrcaDidNotEnd = (line) => /(?<![\w-])agy(?![\w-])/i.test(line) && /\bOrca\b/.test(line) && /\bend/i.test(line);

/**
 * The retire stopped the ordinary process and left the agy ones alone: no
 * signal reached them, they are still alive, and a line of the answer names
 * each one's pid, agy and Orca.
 */
async function assertAgyLeftAlone(box, result, what) {
  const said = `${result.stdout}${result.stderr}`;
  assert.equal(result.code, 0, `${what} should have worked:\n${said}`);
  const calls = await kills(box);
  assert.ok(reaching(calls, ORDINARY).length > 0, `${what}: the ordinary process in the work dir is stopped, as before, got kills: ${JSON.stringify(calls)}`);
  assert.ok(!(await alive(box)).includes(ORDINARY), `${what}: the ordinary process is gone`);
  for (const pid of [AGY_BARE, AGY_BY_PATH]) {
    assert.deepEqual(reaching(calls, pid), [], `${what}: the kit sends no signal to agy (${pid}), got kills: ${JSON.stringify(calls)}`);
    await assertAliveAndNamed(box, result, pid, what);
  }
}

/** agy `pid` is still alive, and a line of the answer names its pid, agy and Orca. */
async function assertAliveAndNamed(box, result, pid, what) {
  const said = `${result.stdout}${result.stderr}`;
  assert.ok((await alive(box)).includes(pid), `${what}: agy (${pid}) is still alive`);
  const lines = linesOf(result).filter((line) => line.includes(String(pid)));
  assert.ok(
    lines.some((line) => /(?<![\w-])agy(?![\w-])/i.test(line) && /\bOrca\b/.test(line)),
    `${what}: a line names agy's pid ${pid} and says Orca did not end that agy session, got:\n${said}`,
  );
}

/** The control: the ordinary process is stopped, and no line speaks of an agy session Orca did not end. */
async function assertOnlyOrdinaryStopped(box, result, what) {
  const said = `${result.stdout}${result.stderr}`;
  assert.equal(result.code, 0, `${what} should have worked:\n${said}`);
  const calls = await kills(box);
  assert.ok(reaching(calls, ORDINARY).length > 0, `${what}: the ordinary process is stopped, got kills: ${JSON.stringify(calls)}`);
  assert.ok(!(await alive(box)).includes(ORDINARY), `${what}: the ordinary process is gone`);
  assert.deepEqual(linesOf(result).filter(saysOrcaDidNotEnd), [], `${what}: no line speaks of an agy session that Orca did not end, got:\n${said}`);
}

/** Bot Father, and api-bot on agy with its session dev in work/dev, brought up; work/dev is there. */
async function agyFleet(box) {
  const agy = await fakeAgy(box);
  await ok(box, ['init', '--bots', 'bots', '--harness', 'claude']);
  await ok(box, ['bot', 'create', '--bots', 'bots', '--name', BOT, '--harness', 'agy']);
  await ok(box, ['session', 'add', '--bots', 'bots', '--bot', BOT, '--name', 'dev', '--work-dir', 'work/dev', '--prompt', PROMPT]);
  await ok(box, ['up', '--bots', 'bots', '--bot', BOT]);
  const work = path.join(botHomeOf(box.path('bots'), BOT), 'work', 'dev');
  await mkdir(work, { recursive: true });
  return { agy, work };
}

/**
 * Bot Father, and temp-bot (codex) with planner (Claude Code) at
 * dangerously-skip brought up; planner made scout on agy, in work/scout.
 */
async function agyTempFleet(box) {
  const agy = await fakeAgy(box);
  await ok(box, ['init', '--bots', 'bots', '--harness', 'claude']);
  await ok(box, ['bot', 'create', '--bots', 'bots', '--name', TEMP_BOT, '--harness', 'codex']);
  await ok(box, ['session', 'add', '--bots', 'bots', '--bot', TEMP_BOT, '--name', 'planner', '--harness', 'claude', '--prompt', 'You plan the work on the API and hand it out.']);
  await ok(box, ['permission', 'approval', '--bots', 'bots', '--bot', TEMP_BOT, '--session', 'planner', '--approval', 'dangerously-skip']);
  await ok(box, ['up', '--bots', 'bots', '--bot', TEMP_BOT]);
  const bots = box.path('bots');
  const planner = await liveTab(box, bots, 'planner');
  await made(box, planner, ['--name', 'scout', '--prompt', TASK, '--harness', 'agy']);
  const work = path.join(botHomeOf(bots, TEMP_BOT), 'work', 'scout');
  await mkdir(work, { recursive: true });
  return { agy, planner, work };
}

describe('B4 an agy process left in the work dir after a retire', { concurrency: 4 }, () => {
  test('B4 retire of an agy session stops the ordinary process left in its work dir, sends no signal to agy, which stays alive, and names its pid and says Orca did not end it', async (t) => {
    const box = await createSandbox(t);
    const { agy, work } = await agyFleet(box);
    await box.orca.set({ processes: leftIn(work) });

    const result = await box.run(['retire', '--bots', 'bots', '--bot', BOT, '--session', 'dev']);

    await assertAgyLeftAlone(box, result, 'obk retire');
    await assertAgyNeverRan(agy);
  });

  test('B4 the control: retire of an agy session with only an ordinary process left stops it, and says nothing of an agy session Orca did not end', async (t) => {
    const box = await createSandbox(t);
    const { agy, work } = await agyFleet(box);
    await box.orca.set({ processes: leftIn(work, { agy: false }) });

    const result = await box.run(['retire', '--bots', 'bots', '--bot', BOT, '--session', 'dev']);

    await assertOnlyOrdinaryStopped(box, result, 'obk retire');
    await assertAgyNeverRan(agy);
  });

  test('B4 temp retire of an agy temporary session stops the ordinary process left in its work dir, sends no signal to agy, which stays alive, and names its pid and says Orca did not end it', async (t) => {
    const box = await createSandbox(t);
    const { agy, planner, work } = await agyTempFleet(box);
    await box.orca.set({ processes: leftIn(work) });

    const result = await retireTemp(box, planner, ['--name', 'scout']);

    await assertAgyLeftAlone(box, result, 'obk temp retire');
    await assertAgyNeverRan(agy);
  });

  test('B4 the control: temp retire of an agy temporary session with only an ordinary process left stops it, and says nothing of an agy session Orca did not end', async (t) => {
    const box = await createSandbox(t);
    const { agy, planner, work } = await agyTempFleet(box);
    await box.orca.set({ processes: leftIn(work, { agy: false }) });

    const result = await retireTemp(box, planner, ['--name', 'scout']);

    await assertOnlyOrdinaryStopped(box, result, 'obk temp retire');
    await assertAgyNeverRan(agy);
  });

  test('B4 retire of an agy session sends no signal to an agy run by a path with a space in a folder name, which stays alive, and names its pid and says Orca did not end it', async (t) => {
    const box = await createSandbox(t);
    const { agy, work } = await agyFleet(box);
    const spaced = path.join(box.root, 'tools with spaces', 'agy');
    await box.orca.set({ processes: [{ pid: AGY_BARE, ppid: 1, pgid: AGY_BARE, cwd: work, command: spaced, comm: spaced }] });

    const result = await box.run(['retire', '--bots', 'bots', '--bot', BOT, '--session', 'dev']);

    const said = `${result.stdout}${result.stderr}`;
    assert.equal(result.code, 0, `obk retire should have worked:\n${said}`);
    const calls = await kills(box);
    assert.deepEqual(reaching(calls, AGY_BARE), [], `the kit sends no signal to agy at ${spaced} (${AGY_BARE}), got kills: ${JSON.stringify(calls)}\n${said}`);
    await assertAliveAndNamed(box, result, AGY_BARE, 'obk retire');
    await assertAgyNeverRan(agy);
  });

  test('B4 retire of an agy session sends no KILL to a process that ignores TERM and reads as agy after it; it stays alive, and its pid is named with Orca and agy', async (t) => {
    const box = await createSandbox(t);
    const { agy, work } = await agyFleet(box);
    // Its comm is the shell's, /bin/sh, until the TERM; then it reads as agy, comm and command.
    await box.orca.set({ processes: [{ pid: ORDINARY, ppid: 1, pgid: ORDINARY, cwd: work, command: 'sh wrapper.sh', comm: '/bin/sh', ignoresTerm: true, commandOnTerm: 'agy' }] });

    const result = await box.run(['retire', '--bots', 'bots', '--bot', BOT, '--session', 'dev']);

    const said = `${result.stdout}${result.stderr}`;
    assert.equal(result.code, 0, `obk retire should have worked:\n${said}`);
    const calls = reaching(await kills(box), ORDINARY);
    // The first TERM, sent while it read as a shell, is not judged; after it, it reads as agy.
    assert.deepEqual(calls.filter((args) => args[1] !== 'TERM'), [], `no KILL once a read shows it as agy, got: ${JSON.stringify(calls)}\n${said}`);
    assert.ok(calls.length <= 1, `no signal after the first TERM, got: ${JSON.stringify(calls)}\n${said}`);
    await assertAliveAndNamed(box, result, ORDINARY, 'obk retire');
    await assertAgyNeverRan(agy);
  });

  test('B4 the control: retire of an agy session stops an ordinary process whose last argument ends in /agy, says no agy line for it, and sends no signal to the plain agy beside it', async (t) => {
    const box = await createSandbox(t);
    const { agy, work } = await agyFleet(box);
    const NODE = 56004;
    await box.orca.set({ processes: [
      { pid: AGY_BARE, ppid: 1, pgid: AGY_BARE, cwd: work, command: 'agy', comm: 'agy' },
      { pid: NODE, ppid: 1, pgid: NODE, cwd: work, command: 'node server.js --cache /tmp/agy', comm: 'node' },
    ] });

    const result = await box.run(['retire', '--bots', 'bots', '--bot', BOT, '--session', 'dev']);

    const said = `${result.stdout}${result.stderr}`;
    assert.equal(result.code, 0, `obk retire should have worked:\n${said}`);
    const calls = await kills(box);
    assert.ok(reaching(calls, NODE).some((args) => args[1] === 'TERM'), `TERM reaches the node process, got kills: ${JSON.stringify(calls)}\n${said}`);
    assert.ok(!(await alive(box)).includes(NODE), `the node process is gone:\n${said}`);
    assert.deepEqual(linesOf(result).filter((line) => line.includes(String(NODE)) && /\bOrca\b/.test(line)), [], `no line says Orca did not end the node process, got:\n${said}`);
    assert.deepEqual(reaching(calls, AGY_BARE), [], `the plain agy beside it gets no signal, got kills: ${JSON.stringify(calls)}`);
    await assertAliveAndNamed(box, result, AGY_BARE, 'obk retire');
    await assertAgyNeverRan(agy);
  });

  test('B4 retire of an agy session sends no signal to a process whose executable cannot be read and whose command could be agy by a path with spaces; it stays alive, and its pid is named', async (t) => {
    const box = await createSandbox(t);
    const { agy, work } = await agyFleet(box);
    const spaced = path.join(box.root, 'tools with spaces', 'agy');
    await box.orca.set({
      processes: [{ pid: AGY_BARE, ppid: 1, pgid: AGY_BARE, cwd: work, command: spaced, comm: spaced }],
      psErrors: { [AGY_BARE]: 'ps: malloc failed' },
    });

    const result = await box.run(['retire', '--bots', 'bots', '--bot', BOT, '--session', 'dev']);

    const said = `${result.stdout}${result.stderr}`;
    assert.equal(result.code, 0, `obk retire should have worked:\n${said}`);
    const calls = await kills(box);
    assert.deepEqual(reaching(calls, AGY_BARE), [], `a failed read of its executable is no leave to signal what could be agy (${AGY_BARE}), got kills: ${JSON.stringify(calls)}\n${said}`);
    assert.ok((await alive(box)).includes(AGY_BARE), `it is still alive:\n${said}`);
    assert.ok(
      linesOf(result).some((line) => line.includes(String(AGY_BARE)) && /(?<![\w-])agy(?![\w-])/i.test(line)),
      `a line names its pid and says the kit cannot tell whether it is agy, got:\n${said}`,
    );
    await assertAgyNeverRan(agy);
  });

  test('B4 the control: retire of an agy session still stops a process whose executable cannot be read and whose command could not be agy', async (t) => {
    const box = await createSandbox(t);
    const { agy, work } = await agyFleet(box);
    await box.orca.set({
      processes: [{ pid: ORDINARY, ppid: 1, pgid: ORDINARY, cwd: work, command: 'node server.js', comm: 'node' }],
      psErrors: { [ORDINARY]: 'ps: malloc failed' },
    });

    const result = await box.run(['retire', '--bots', 'bots', '--bot', BOT, '--session', 'dev']);

    const said = `${result.stdout}${result.stderr}`;
    assert.equal(result.code, 0, `obk retire should have worked:\n${said}`);
    const calls = await kills(box);
    assert.ok(reaching(calls, ORDINARY).some((args) => args[1] === 'TERM'), `TERM reaches node server.js, got kills: ${JSON.stringify(calls)}\n${said}`);
    assert.ok(!(await alive(box)).includes(ORDINARY), `node server.js is gone:\n${said}`);
    await assertAgyNeverRan(agy);
  });
});
