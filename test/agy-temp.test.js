// A temporary session on agy (Antigravity CLI), made, started and retired
// only through Orca (#870, R1 of requests/agy-through-orca/request.md), part
// B. Part A (test/agy-temp-refusals.test.js) covers what `obk temp make`
// refuses on agy. This file covers:
//
//   B5  `obk temp make --harness agy`, by a maker whose own approval or whose
//       bot's temp_approval allows dangerously-skip, makes the session in
//       bot.yaml (harness agy, approval dangerously-skip) and in the book as
//       temporary with its maker, gives it work/<name>, and launches it
//       through `orca agent launch` in the bot's home with its task as the
//       prompt and the kit's work-dir note below it. No tab is made with
//       `terminal create` for it, and nothing is typed into its tab. The same
//       through a role's option in temp_roles that names `harness: agy`.
//   B4  `obk temp retire` of an agy temporary session closes its tab through
//       `terminal close --tab`, and it is gone from bot.yaml and from the
//       book's live list, as for the other harnesses.
//   B9  In every run here, the fake `agy` first on the sandbox's PATH is
//       never called.
//
// Today the kit refuses `--harness agy` as an unknown harness, so each test
// here fails at its `temp make` on agy.
//
// Every run is in the sandbox (helpers/cli.js): its own HOME, a fake Orca, and
// a fake `agy` that records any call. Nothing here runs agy, reaches the real
// Orca, or touches a file of agy's.

import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { describe, it as test } from 'node:test';

import { bookIn, botHomeOf, createSandbox, orcaCallsOf, orcaFlag, sessionIn } from './helpers/cli.js';
import {
  agentLaunches,
  assertAgyLaunch,
  assertAgyNeverRan,
  callCount,
  callsSince,
  EFFORT,
  fakeAgy,
  launchesIn,
  MODEL,
  NAMES_AGY,
  ok,
} from './helpers/agy.js';
import { BOT, entryIn, liveTab, made, retireTemp, setRoles, TASK } from './helpers/temp-roles.js';

/**
 * Bot Father, and temp-bot (codex) with planner (Claude Code, opus, xhigh)
 * brought up, the fake `agy` on PATH. `planner` is planner's approval, set by
 * `obk permission approval`; `temps` the bot's temp_approval, when given.
 */
async function fleet(box, { planner = 'ask', temps } = {}) {
  const agy = await fakeAgy(box);
  await ok(box, ['init', '--bots', 'bots', '--harness', 'claude']);
  await ok(box, ['bot', 'create', '--bots', 'bots', '--name', BOT, '--harness', 'codex']);
  await ok(box, [
    'session', 'add', '--bots', 'bots', '--bot', BOT, '--name', 'planner',
    '--harness', 'claude', '--model', 'opus', '--effort', 'xhigh', '--prompt', 'You plan the work on the API and hand it out.',
  ]);
  await ok(box, ['permission', 'approval', '--bots', 'bots', '--bot', BOT, '--session', 'planner', '--approval', planner]);
  if (temps !== undefined) await ok(box, ['permission', 'approval', '--bots', 'bots', '--bot', BOT, '--temps', '--approval', temps]);
  await ok(box, ['up', '--bots', 'bots', '--bot', BOT]);
  const bots = box.path('bots');
  return { agy, bots, home: botHomeOf(bots, BOT), planner: await liveTab(box, bots, 'planner') };
}

/**
 * A made agy session `name` as B5 has it: in bot.yaml on agy at
 * dangerously-skip, in work/<name>, in the book as planner's temporary
 * session with the tab of its one agent launch among `calls`, launched in the
 * bot's home with the task, then the work-dir note, as its prompt, and no tab
 * made or typed into for it. Answers its entry in bot.yaml.
 */
async function assertMadeOnAgy(box, bots, calls, name, { model, effort } = {}) {
  const home = botHomeOf(bots, BOT);
  const entry = await entryIn(bots, name);
  assert.equal(entry?.harness, 'agy', `${name} is written on agy, its bot being on codex: ${JSON.stringify(entry)}`);
  assert.equal(entry.approval, 'dangerously-skip', `every agy session counts as dangerously-skip: ${JSON.stringify(entry)}`);
  assert.equal(path.resolve(home, entry.work_dir ?? ''), path.join(home, 'work', name), `its work dir is work/${name}: ${JSON.stringify(entry)}`);
  assert.ok((await stat(path.join(home, 'work', name))).isDirectory(), `work/${name} is there to work in`);

  const launches = launchesIn(calls);
  assert.equal(launches.length, 1, `one agent launch, got: ${JSON.stringify(launches.map((call) => call.args))}`);
  const { prompt } = assertAgyLaunch(launches[0], bots, BOT, { model, effort });
  assert.ok(prompt.startsWith(`${TASK}\n\n`), `the task is the start prompt, the work-dir note a blank line below it, got: ${JSON.stringify(prompt)}`);
  assert.ok(prompt.slice(TASK.length).includes(path.join(home, 'work', name)), `the note names work/${name}, got: ${JSON.stringify(prompt)}`);

  const launched = (await agentLaunches(box)).at(-1);
  const booked = await sessionIn(bots, BOT, name);
  assert.equal(booked?.temporary?.maker, 'planner', `the book has ${name} as planner's: ${JSON.stringify(booked)}`);
  assert.equal(booked.tab, launched.tabId, `and the tab Orca launched it in: ${JSON.stringify(booked)}`);
  assert.deepEqual(orcaCallsOf(calls, 'terminal create').map((call) => call.args), [], 'no tab is made with terminal create');
  assert.deepEqual(orcaCallsOf(calls, 'terminal send').filter((call) => orcaFlag(call, '--terminal') === launched.handle).map((call) => call.args), [], 'nothing is typed into the agy tab');
  const typed = orcaCallsOf(calls, 'terminal send').map((call) => orcaFlag(call, '--text') ?? '');
  assert.deepEqual(typed.filter((text) => NAMES_AGY.test(text)), [], 'no word of an agy command is typed into any tab');
  return entry;
}

describe('B5 temp make on agy, B4 temp retire of it', { concurrency: 4 }, () => {
  test('B5 a maker at ask, with temp_approval dangerously-skip, makes an agy session with a model and an effort: in bot.yaml, in the book as its own, in work/<name>, launched through agent launch', async (t) => {
    const box = await createSandbox(t);
    const { agy, bots, planner } = await fleet(box, { temps: 'dangerously-skip' });
    const from = await callCount(box);

    await made(box, planner, ['--name', 'scout', '--prompt', TASK, '--harness', 'agy', '--model', MODEL, '--effort', EFFORT]);

    const entry = await assertMadeOnAgy(box, bots, await callsSince(box, from), 'scout', { model: MODEL, effort: EFFORT });
    assert.deepEqual({ model: entry.model, effort: entry.effort }, { model: MODEL, effort: EFFORT });

    // The control: the same make on claude makes its tab and types its line, and calls no agent launch.
    const before = await callCount(box);
    await made(box, planner, ['--name', 'drafter', '--prompt', TASK, '--harness', 'claude']);
    const calls = await callsSince(box, before);
    assert.deepEqual(launchesIn(calls).map((call) => call.args), [], 'a Claude session is not started through agent launch');
    assert.equal(orcaCallsOf(calls, 'terminal create').length, 1, 'its tab is made with terminal create');
    await assertAgyNeverRan(agy);
  });

  test('B5 a maker at dangerously-skip itself makes an agy session; on another harness it takes no model or effort of the maker\'s, so the launch carries neither', async (t) => {
    const box = await createSandbox(t);
    const { agy, bots, planner } = await fleet(box, { planner: 'dangerously-skip' });
    const from = await callCount(box);

    await made(box, planner, ['--name', 'scout', '--prompt', TASK, '--harness', 'agy']);

    const entry = await assertMadeOnAgy(box, bots, await callsSince(box, from), 'scout');
    assert.deepEqual({ model: entry.model, effort: entry.effort }, { model: undefined, effort: undefined }, 'planner\'s opus and xhigh are Claude\'s, not agy\'s');
    await assertAgyNeverRan(agy);
  });

  test('B5 a role option that names harness: agy makes the session on agy with the option\'s model and effort, launched through agent launch', async (t) => {
    const box = await createSandbox(t);
    const { agy, bots, planner } = await fleet(box, { temps: 'dangerously-skip' });
    await setRoles(bots, { scout: [{ name: 'agy', harness: 'agy', model: MODEL, effort: EFFORT, for: 'the work agy does' }] });
    const from = await callCount(box);

    await made(box, planner, ['--role', 'scout:agy', '--name', '1', '--prompt', TASK]);

    await assertMadeOnAgy(box, bots, await callsSince(box, from), 'scout-1', { model: MODEL, effort: EFFORT });
    await assertAgyNeverRan(agy);
  });

  test('B4 temp retire of an agy temporary session closes its tab through terminal close --tab, and it is off bot.yaml and the book\'s live list; its maker\'s tab stays', async (t) => {
    const box = await createSandbox(t);
    const { agy, bots, planner } = await fleet(box, { temps: 'dangerously-skip' });
    await made(box, planner, ['--name', 'scout', '--prompt', TASK, '--harness', 'agy', '--model', MODEL]);
    const scout = (await agentLaunches(box)).at(-1);
    assert.equal((await sessionIn(bots, BOT, 'scout'))?.tab, scout.tabId, 'the premise: the book holds scout\'s agy tab');
    const from = await callCount(box);

    const result = await retireTemp(box, planner, ['--name', 'scout']);

    assert.equal(result.code, 0, `obk temp retire --name scout should have worked:\n${result.stdout}${result.stderr}`);
    const closes = orcaCallsOf(await callsSince(box, from), 'terminal close');
    assert.deepEqual(closes.map((call) => orcaFlag(call, '--terminal')), [scout.handle], `one close, of scout's tab by its own handle, got: ${JSON.stringify(closes.map((call) => call.args))}`);
    assert.ok(closes[0].args.includes('--tab'), `the whole tab, --tab, got: ${JSON.stringify(closes[0].args)}`);
    assert.equal(await entryIn(bots, 'scout'), undefined, 'scout is off bot.yaml');
    const book = await bookIn(bots, BOT);
    assert.equal(book.sessions?.scout, undefined, `scout is off the book's live list, got: ${JSON.stringify(book.sessions)}`);
    assert.equal(book.sessions?.planner?.tab, planner.tabId, 'the control: planner keeps its tab');
    assert.ok((await box.orca.terminals()).some((one) => one.handle === planner.handle), 'and Orca still has it');
    await assertAgyNeverRan(agy);
  });
});
