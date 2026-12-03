// `obk health` and a session on agy (Antigravity CLI) (#870, R1 of
// requests/agy-through-orca/request.md), part B. This file covers:
//
//   B8  `obk health` on a fleet with an agy session whose tab is live gives no
//       finding about it: no hooks, no permission rules, no conversation, no
//       settings, no malformed bot.yaml, and no mailbox, which an agy session
//       gets only at its first mail command in its own tab. With its tab
//       gone, it gives the same "tab is gone" finding a Claude session gets.
//       A Claude session beside it still gets its usual findings, so a health
//       that says nothing does not pass.
//   B9  In every run here, the fake `agy` first on the sandbox's PATH is
//       never called.
//
// Today the kit refuses `--harness agy` as an unknown harness, so each test
// here fails at its first agy command, in its setup.
//
// Every run is in the sandbox (helpers/cli.js): its own HOME, a fake Orca, a
// fake `ps` that finds agy in front of an agy tab (helpers/fake-ps.js), and a
// fake `agy` that records any call. Nothing here runs agy, reaches the real
// Orca, or touches a file of agy's.

import assert from 'node:assert/strict';
import { describe, it as test } from 'node:test';

import { createSandbox, sessionIn } from './helpers/cli.js';
import { assertAgyNeverRan, fakeAgy, ok, PROMPT } from './helpers/agy.js';

const KINDS = ['orca', 'config', 'skill', 'session', 'leftover', 'process', 'mail'];

const AGY_BOT = 'agy-bot';
const API_BOT = 'api-bot';

/** Bot Father, agy-bot on agy and api-bot on Claude Code, each with a session daily, all brought up. */
async function fleet(box) {
  const agy = await fakeAgy(box);
  await ok(box, ['init', '--bots', 'bots', '--harness', 'claude']);
  await ok(box, ['bot', 'create', '--bots', 'bots', '--name', AGY_BOT, '--harness', 'agy']);
  await ok(box, ['session', 'add', '--bots', 'bots', '--bot', AGY_BOT, '--name', 'daily', '--prompt', PROMPT]);
  await ok(box, ['bot', 'create', '--bots', 'bots', '--name', API_BOT, '--harness', 'claude']);
  await ok(box, ['session', 'add', '--bots', 'bots', '--bot', API_BOT, '--name', 'daily', '--prompt', PROMPT]);
  await ok(box, ['up', '--bots', 'bots']);
  return { agy, bots: box.path('bots') };
}

/** Change one session's tab in the fake Orca's world. */
async function changeTab(box, bots, bot, change) {
  const { tab } = await sessionIn(bots, bot, 'daily');
  const terminals = await box.orca.terminals();
  assert.ok(terminals.some((one) => one.tabId === tab), `the premise: Orca has ${bot} daily's tab ${tab}`);
  await box.orca.set({ terminals: terminals.map((one) => (one.tabId === tab ? { ...one, ...change } : one)) });
}

/** One session's tab, closed the way a user closes one: Orca stops listing it. Answers its tab id. */
async function tabGone(box, bots, bot) {
  const { tab } = await sessionIn(bots, bot, 'daily');
  await box.orca.set({ terminals: (await box.orca.terminals()).filter((one) => one.tabId !== tab) });
  return tab;
}

/** Run the health check for JSON, and hold it to the shape every finding has and to the exit code. */
async function found(box) {
  const result = await box.run(['health', '--bots', 'bots', '--json']);
  assert.equal(result.stderr, '', `a health run reports on stdout, and put this on stderr: ${result.stderr}`);
  let answer;
  try {
    answer = JSON.parse(result.stdout);
  } catch (error) {
    return assert.fail(`--json should print JSON and nothing else, got: ${result.stdout} (${error.message})`);
  }
  for (const finding of answer.found) {
    assert.ok(KINDS.includes(finding.kind), `a finding's kind is one of ${KINDS.join(', ')}, got: ${JSON.stringify(finding)}`);
  }
  assert.equal(result.code, answer.found.length === 0 ? 0 : 1, `${answer.found.length} findings, exit ${result.code}`);
  return answer;
}

/** The findings that are one bot's, or name it. */
const aboutBot = (answer, bot) => answer.found.filter((one) => one.bot === bot || `${one.where} ${one.says}`.includes(bot));

/** A finding's words with the bot's name and the tab id put as placeholders, to set two side by side. */
const shapeOf = (finding, bot, tab) => ({
  kind: finding.kind,
  where: String(finding.where).replaceAll(bot, '<bot>').replaceAll(tab, '<tab>'),
  says: String(finding.says).replaceAll(bot, '<bot>').replaceAll(tab, '<tab>'),
});

describe('B8 health and an agy session', { concurrency: 2 }, () => {
  test('B8 an agy session whose tab is live gets no finding at all; a Claude session beside it that Orca resumed by itself still gets its finding', async (t) => {
    const box = await createSandbox(t);
    const { agy, bots } = await fleet(box);
    // The control: a Claude session Orca brought back by itself, which health names.
    await changeTab(box, bots, API_BOT, { environment: 'orca' });

    const answer = await found(box);

    assert.deepEqual(aboutBot(answer, AGY_BOT), [], `nothing is wrong with the agy bot, got: ${JSON.stringify(answer.found, null, 2)}`);
    assert.ok(aboutBot(answer, API_BOT).length > 0, `the premise: health still finds what is wrong with the Claude session, got: ${JSON.stringify(answer.found, null, 2)}`);
    await assertAgyNeverRan(agy);
  });

  test('B8 an agy session whose tab is gone gets the same "tab is gone" finding a Claude session whose tab is gone gets', async (t) => {
    const box = await createSandbox(t);
    const { agy, bots } = await fleet(box);
    const agyTab = await tabGone(box, bots, AGY_BOT);
    const claudeTab = await tabGone(box, bots, API_BOT);

    const answer = await found(box);

    const onAgy = aboutBot(answer, AGY_BOT);
    const onClaude = aboutBot(answer, API_BOT);
    assert.equal(onClaude.length, 1, `the premise: one finding about the Claude session whose tab is gone, got: ${JSON.stringify(answer.found, null, 2)}`);
    assert.ok(`${onClaude[0].where} ${onClaude[0].says}`.includes(claudeTab), `the premise: it names the tab, got: ${JSON.stringify(onClaude[0])}`);
    assert.equal(onAgy.length, 1, `one finding about the agy session whose tab is gone, got: ${JSON.stringify(answer.found, null, 2)}`);
    assert.deepEqual(shapeOf(onAgy[0], AGY_BOT, agyTab), shapeOf(onClaude[0], API_BOT, claudeTab), 'the same finding, but for the bot and the tab');
    await assertAgyNeverRan(agy);
  });
});
