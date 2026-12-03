// agy (Antigravity CLI) as a harness (#870, R1 of
// requests/agy-through-orca/request.md), part B. This file covers:
//
//   B1  `obk init --harness agy`, `obk bot create --harness agy`, `obk session
//       add --harness agy` and `obk session change --harness agy` are taken.
//       A session on agy is written with `approval: dangerously-skip` (Orca
//       starts every agy session with the flag that skips permissions, and
//       the kit cannot ask for another level). `session change` of a Claude
//       session with no approval to agy is refused, since that would widen
//       auto, and goes through once the session's approval is
//       dangerously-skip. `--context`, an `--extra-arg` and `--effort` with
//       no `--model` are refused for agy on `session add` and `session
//       change`, with nothing written. Part A covers the same on temp make.
//   B9  In every run here, the fake `agy` first on the sandbox's PATH is
//       never called.
//
// Each refusal has a control beside it: the same command on claude, or the
// same session once it is allowed, goes through. So a kit that refuses
// everything does not pass.
//
// Today the kit refuses `--harness agy` everywhere as an unknown harness, so
// each test here fails at its first agy command.
//
// Every run is in the sandbox (helpers/cli.js): its own HOME, a fake Orca, and
// a fake `agy` that records any call. Nothing here runs agy, reaches the real
// Orca, or touches a file of agy's.

import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, it as test } from 'node:test';
import { parse } from 'yaml';

import { botHomeOf, createSandbox, sessionIn, skipGit, snapshot } from './helpers/cli.js';
import {
  agentLaunches,
  assertAgyLaunch,
  assertAgyNeverRan,
  assertPlainRefusal,
  callCount,
  callsSince,
  EFFORT,
  fakeAgy,
  launchesIn,
  MODEL,
  NAMES_AGY,
  RUNS_AGY,
  ok,
  PROMPT,
} from './helpers/agy.js';

const BOT = 'agy-bot';

const botYaml = (bots, bot) => path.join(botHomeOf(bots, bot), 'bot.yaml');
const botDoc = async (bots, bot) => parse(await readFile(botYaml(bots, bot), 'utf8'));

/** One session's entry in a bot's bot.yaml, and a clear failure when there is not exactly one. */
async function entryOf(bots, bot, name) {
  const sessions = (await botDoc(bots, bot)).sessions ?? [];
  const found = sessions.filter((one) => one?.name === name);
  assert.equal(found.length, 1, `one session of ${bot} should be called ${name}, got: ${JSON.stringify(sessions)}`);
  return found[0];
}

/** A bots folder `init --harness claude` made, the fake `agy` on PATH, and bots on the harnesses named, made with `bot create`. */
async function withBots(box, bots = { [BOT]: 'agy' }) {
  const agy = await fakeAgy(box);
  await ok(box, ['init', '--bots', 'bots', '--harness', 'claude']);
  for (const [name, harness] of Object.entries(bots)) {
    await ok(box, ['bot', 'create', '--bots', 'bots', '--name', name, '--harness', harness]);
  }
  return { agy, bots: box.path('bots') };
}

const sessionAdd = (box, bot, name, ...rest) => box.run(['session', 'add', '--bots', 'bots', '--bot', bot, '--name', name, ...rest]);
const sessionChange = (box, bot, name, ...rest) => box.run(['session', 'change', '--bots', 'bots', '--bot', bot, '--session', name, ...rest]);
const approval = (box, bot, name, level) => ok(box, ['permission', 'approval', '--bots', 'bots', '--bot', bot, '--session', name, '--approval', level]);

/** A refusal that names agy and wrote nothing in the bots folder. Answers what it said. */
async function assertRefusedOnAgy(bots, run, what) {
  const before = await snapshot(bots, skipGit);
  const said = assertPlainRefusal(await run(), what);
  assert.match(said, NAMES_AGY, `${what}: the refusal should say it is about agy, got:\n${said}`);
  assert.deepEqual(await snapshot(bots, skipGit), before, `${what}: nothing in the bots folder was written`);
  return said;
}

// =================================================================== B1 init

describe('B1 init and bot create on agy', { concurrency: 4 }, () => {
  test('B1 init --harness agy writes Bot Father on agy, its daily session at dangerously-skip, and starts daily through Orca\'s agent launch in Bot Father\'s home', async (t) => {
    const box = await createSandbox(t);
    const agy = await fakeAgy(box);

    await ok(box, ['init', '--bots', 'bots', '--harness', 'agy']);

    const bots = box.path('bots');
    const doc = await botDoc(bots, 'bot-father');
    assert.equal(doc.harness, 'agy', `bot.yaml should say harness: agy, got: ${JSON.stringify(doc)}`);
    const daily = await entryOf(bots, 'bot-father', 'daily');
    assert.equal(daily.approval, 'dangerously-skip', `every agy session counts as dangerously-skip, got: ${JSON.stringify(daily)}`);
    assert.ok(daily.harness === undefined || daily.harness === 'agy', `daily runs on Bot Father's agy, got: ${JSON.stringify(daily)}`);

    const launches = launchesIn(await box.orca.calls());
    assert.equal(launches.length, 1, `daily is started through one agent launch, got: ${JSON.stringify(launches.map((call) => call.args))}`);
    // init writes daily with no start prompt (its duty is Bot Father's
    // AGENTS.md), so there is no prompt to give Orca.
    assert.equal(daily.prompt ?? daily.prompt_file, undefined, `the premise: init gives daily no start prompt, got: ${JSON.stringify(daily)}`);
    assertAgyLaunch(launches[0], bots, 'bot-father', { prompt: false });
    const [launched] = await agentLaunches(box);
    assert.equal((await sessionIn(bots, 'bot-father', 'daily'))?.tab, launched.tabId, 'the book holds the tab Orca launched daily in');
    const typed = (await box.orca.terminals()).flatMap((terminal) => (terminal.typed ?? []).map((one) => one.text));
    assert.deepEqual(typed.filter((text) => RUNS_AGY.test(text)), [], 'the kit types no word of an agy command into any tab');
    await assertAgyNeverRan(agy);
  });

  test('B1 a second init --harness agy is fine and launches nothing more', async (t) => {
    const box = await createSandbox(t);
    const agy = await fakeAgy(box);
    await ok(box, ['init', '--bots', 'bots', '--harness', 'agy']);
    const from = await callCount(box);

    await ok(box, ['init', '--bots', 'bots', '--harness', 'agy']);

    assert.deepEqual(launchesIn(await callsSince(box, from)).map((call) => call.args), [], 'daily\'s tab is live: nothing is launched');
    await assertAgyNeverRan(agy);
  });

  test('B1 bot create --harness agy writes a bot on agy with no sessions; the same on claude is the control', async (t) => {
    const box = await createSandbox(t);
    const { agy, bots } = await withBots(box, { [BOT]: 'agy', 'api-bot': 'claude' });

    const doc = await botDoc(bots, BOT);
    assert.equal(doc.name, BOT);
    assert.equal(doc.harness, 'agy', `bot.yaml should say harness: agy, got: ${JSON.stringify(doc)}`);
    assert.deepEqual(doc.sessions, [], 'a new bot has no sessions until one is added');
    assert.equal((await botDoc(bots, 'api-bot')).harness, 'claude', 'the control: the Claude bot beside it');
    await assertAgyNeverRan(agy);
  });
});

// =================================================================== B1 session add

describe('B1 session add on agy', { concurrency: 4 }, () => {
  test('B1 session add --harness agy on a Claude bot writes the session on agy with approval: dangerously-skip', async (t) => {
    const box = await createSandbox(t);
    const { agy, bots } = await withBots(box, { 'api-bot': 'claude' });

    await ok(box, ['session', 'add', '--bots', 'bots', '--bot', 'api-bot', '--name', 'daily', '--harness', 'agy']);

    assert.deepEqual(await entryOf(bots, 'api-bot', 'daily'), { name: 'daily', harness: 'agy', approval: 'dangerously-skip' });
    await assertAgyNeverRan(agy);
  });

  test('B1 a session added to an agy bot with no --harness is written with approval: dangerously-skip; on a Codex bot it is still auto', async (t) => {
    const box = await createSandbox(t);
    const { agy, bots } = await withBots(box, { [BOT]: 'agy', 'code-bot': 'codex' });

    await ok(box, ['session', 'add', '--bots', 'bots', '--bot', BOT, '--name', 'daily']);
    await ok(box, ['session', 'add', '--bots', 'bots', '--bot', 'code-bot', '--name', 'daily']);

    const entry = await entryOf(bots, BOT, 'daily');
    assert.equal(entry.approval, 'dangerously-skip', `got: ${JSON.stringify(entry)}`);
    assert.ok(entry.harness === undefined || entry.harness === 'agy', `the session runs on the bot's agy, got: ${JSON.stringify(entry)}`);
    assert.equal((await entryOf(bots, 'code-bot', 'daily')).approval, 'auto', 'the agy default is agy\'s alone');
    await assertAgyNeverRan(agy);
  });

  test('B1 an agy session takes --model with --effort, --prompt and --work-dir', async (t) => {
    const box = await createSandbox(t);
    const { agy, bots } = await withBots(box);

    await ok(box, ['session', 'add', '--bots', 'bots', '--bot', BOT, '--name', 'daily', '--model', MODEL, '--effort', EFFORT, '--prompt', PROMPT, '--work-dir', 'work/api']);

    const entry = await entryOf(bots, BOT, 'daily');
    assert.deepEqual(
      { ...entry, prompt: String(entry.prompt).trim() },
      { name: 'daily', approval: 'dangerously-skip', model: MODEL, effort: EFFORT, prompt: PROMPT, work_dir: 'work/api' },
    );
    await assertAgyNeverRan(agy);
  });

  test('B1 an agy session takes --prompt-file', async (t) => {
    const box = await createSandbox(t);
    const { agy, bots } = await withBots(box);
    await writeFile(path.join(botHomeOf(bots, BOT), 'daily.md'), `${PROMPT}\n`);

    await ok(box, ['session', 'add', '--bots', 'bots', '--bot', BOT, '--name', 'daily', '--prompt-file', 'daily.md']);

    const entry = await entryOf(bots, BOT, 'daily');
    assert.equal(entry.prompt_file, 'daily.md');
    assert.equal(entry.approval, 'dangerously-skip');
    await assertAgyNeverRan(agy);
  });

  /**
   * Each setting agy cannot take, the words that say why, and the control: the
   * same setting on claude, with the model Claude Code needs beside a context.
   */
  const ADD_REFUSALS = [
    { label: '--context 1m', given: ['--model', MODEL, '--context', '1m'], control: ['--model', 'opus', '--context', '1m'], why: /context/i },
    { label: '--extra-arg=--verbose', given: ['--extra-arg=--verbose'], control: ['--extra-arg=--verbose'], why: /extra|--verbose/i },
    { label: '--effort with no --model', given: ['--effort', EFFORT], control: ['--effort', EFFORT], why: /\bmodel\b/i },
  ];

  for (const { label, given, control, why } of ADD_REFUSALS) {
    test(`B1 session add --harness agy ${label} on a Claude bot is refused, says why, and writes nothing; --harness claude with the same is taken`, async (t) => {
      const box = await createSandbox(t);
      const { agy, bots } = await withBots(box, { 'api-bot': 'claude' });

      const said = await assertRefusedOnAgy(bots, () => sessionAdd(box, 'api-bot', 'daily', '--harness', 'agy', ...given), `session add --harness agy ${label}`);
      assert.match(said, why, `it should say why, got:\n${said}`);

      await ok(box, ['session', 'add', '--bots', 'bots', '--bot', 'api-bot', '--name', 'daily', '--harness', 'claude', ...control]);
      await assertAgyNeverRan(agy);
    });

    test(`B1 session add ${label} on an agy bot, with no --harness, is refused, says why, and writes nothing; the same on a Claude bot is taken`, async (t) => {
      const box = await createSandbox(t);
      const { agy, bots } = await withBots(box, { [BOT]: 'agy', 'api-bot': 'claude' });

      const said = await assertRefusedOnAgy(bots, () => sessionAdd(box, BOT, 'daily', ...given), `session add ${label} on an agy bot`);
      assert.match(said, why, `it should say why, got:\n${said}`);

      await ok(box, ['session', 'add', '--bots', 'bots', '--bot', 'api-bot', '--name', 'daily', ...control]);
      await assertAgyNeverRan(agy);
    });
  }
});

// =================================================================== B1 session change

describe('B1 session change to and on agy', { concurrency: 4 }, () => {
  for (const [label, level] of [['no approval (auto)', null], ['approval auto', 'auto'], ['approval ask', 'ask']]) {
    test(`B1 a Claude session at ${label} moved to agy is refused, says dangerously-skip, and writes nothing; once it is dangerously-skip the same move goes through`, async (t) => {
      const box = await createSandbox(t);
      const { agy, bots } = await withBots(box, { 'api-bot': 'claude' });
      await ok(box, ['session', 'add', '--bots', 'bots', '--bot', 'api-bot', '--name', 'daily', '--prompt', PROMPT]);
      if (level !== null) await approval(box, 'api-bot', 'daily', level);

      const said = await assertRefusedOnAgy(bots, () => sessionChange(box, 'api-bot', 'daily', '--harness', 'agy'), `a move to agy at ${label}`);
      assert.ok(said.includes('dangerously-skip'), `it should say every agy session counts as dangerously-skip, got:\n${said}`);

      // The control: the same session, its approval widened the way the user says yes to it.
      await approval(box, 'api-bot', 'daily', 'dangerously-skip');
      await ok(box, ['session', 'change', '--bots', 'bots', '--bot', 'api-bot', '--session', 'daily', '--harness', 'agy']);
      const entry = await entryOf(bots, 'api-bot', 'daily');
      assert.equal(entry.harness, 'agy', `the move writes harness: agy, got: ${JSON.stringify(entry)}`);
      assert.equal(entry.approval, 'dangerously-skip', `and the approval stays dangerously-skip, got: ${JSON.stringify(entry)}`);
      await assertAgyNeverRan(agy);
    });
  }

  test('B1 a move to agy with --model and --effort writes them; with --effort and no --model it is refused and writes nothing', async (t) => {
    const box = await createSandbox(t);
    const { agy, bots } = await withBots(box, { 'api-bot': 'claude' });
    await ok(box, ['session', 'add', '--bots', 'bots', '--bot', 'api-bot', '--name', 'daily', '--model', 'opus', '--prompt', PROMPT]);
    await approval(box, 'api-bot', 'daily', 'dangerously-skip');

    // The move takes the Claude model out, so an effort alone has no model beside it.
    const said = await assertRefusedOnAgy(bots, () => sessionChange(box, 'api-bot', 'daily', '--harness', 'agy', '--effort', EFFORT), 'a move to agy with --effort and no --model');
    assert.match(said, /\bmodel\b/i, `it should say an effort on agy needs a model, got:\n${said}`);

    await ok(box, ['session', 'change', '--bots', 'bots', '--bot', 'api-bot', '--session', 'daily', '--harness', 'agy', '--model', MODEL, '--effort', EFFORT]);
    const entry = await entryOf(bots, 'api-bot', 'daily');
    assert.deepEqual({ harness: entry.harness, model: entry.model, effort: entry.effort }, { harness: 'agy', model: MODEL, effort: EFFORT });
    await assertAgyNeverRan(agy);
  });

  for (const { label, given, control, why } of [
    { label: '--context 1m', given: ['--model', MODEL, '--context', '1m'], control: ['--model', 'opus', '--context', '1m'], why: /context/i },
    { label: '--extra-arg=--verbose', given: ['--extra-arg=--verbose'], control: ['--extra-arg=--verbose'], why: /extra|--verbose/i },
  ]) {
    test(`B1 a move to agy with ${label} is refused, says why, and writes nothing; the same change on claude is taken`, async (t) => {
      const box = await createSandbox(t);
      const { agy, bots } = await withBots(box, { 'api-bot': 'claude' });
      await ok(box, ['session', 'add', '--bots', 'bots', '--bot', 'api-bot', '--name', 'daily', '--prompt', PROMPT]);
      await approval(box, 'api-bot', 'daily', 'dangerously-skip');

      const said = await assertRefusedOnAgy(bots, () => sessionChange(box, 'api-bot', 'daily', '--harness', 'agy', ...given), `a move to agy with ${label}`);
      assert.match(said, why, `it should say why, got:\n${said}`);

      await ok(box, ['session', 'change', '--bots', 'bots', '--bot', 'api-bot', '--session', 'daily', ...control]);
      await assertAgyNeverRan(agy);
    });

    test(`B1 session change ${label} of a session already on agy is refused, says why, and writes nothing; --model on it is taken`, async (t) => {
      const box = await createSandbox(t);
      const { agy, bots } = await withBots(box);
      await ok(box, ['session', 'add', '--bots', 'bots', '--bot', BOT, '--name', 'daily', '--prompt', PROMPT]);

      const said = await assertRefusedOnAgy(bots, () => sessionChange(box, BOT, 'daily', ...given), `session change ${label} on agy`);
      assert.match(said, why, `it should say why, got:\n${said}`);

      await ok(box, ['session', 'change', '--bots', 'bots', '--bot', BOT, '--session', 'daily', '--model', MODEL]);
      assert.equal((await entryOf(bots, BOT, 'daily')).model, MODEL, 'the control: a model is taken on agy');
      await assertAgyNeverRan(agy);
    });
  }

  test('B1 a move to agy of a Claude session that keeps an extra argument is refused and writes nothing; the same session without it moves', async (t) => {
    const box = await createSandbox(t);
    const { agy, bots } = await withBots(box, { 'api-bot': 'claude' });
    await ok(box, ['session', 'add', '--bots', 'bots', '--bot', 'api-bot', '--name', 'daily', '--prompt', PROMPT, '--extra-arg=--verbose']);
    await ok(box, ['session', 'add', '--bots', 'bots', '--bot', 'api-bot', '--name', 'review', '--prompt', PROMPT]);
    for (const name of ['daily', 'review']) await approval(box, 'api-bot', name, 'dangerously-skip');

    const said = await assertRefusedOnAgy(bots, () => sessionChange(box, 'api-bot', 'daily', '--harness', 'agy'), 'a move to agy that keeps --verbose');
    assert.match(said, /extra|--verbose/i, `it should say agy takes no extra launch argument, got:\n${said}`);

    await ok(box, ['session', 'change', '--bots', 'bots', '--bot', 'api-bot', '--session', 'review', '--harness', 'agy']);
    assert.equal((await entryOf(bots, 'api-bot', 'review')).harness, 'agy', 'the control: the session with no extra argument moves');
    await assertAgyNeverRan(agy);
  });
});
