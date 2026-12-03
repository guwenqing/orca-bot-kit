// A temporary session on agy (Antigravity CLI), which only Orca starts and
// runs (#870, R1 of requests/agy-temps-through-orca/request.md). Part A: what
// `obk temp make` refuses on agy. This file covers:
//
//   A2  `obk temp make` on agy refuses, before anything is written:
//       `--approval auto|ask` (the words say agy counts as dangerously-skip);
//       a maker whose own approval is narrower (ask, auto, or none, which is
//       auto) when the bot's temp_approval is not dangerously-skip (the words
//       name `permission approval … --temps --approval dangerously-skip`);
//       `--context`; `--extra-arg=…`; `--remote-control on`; `--effort` with
//       no `--model` (Orca takes an effort only with a model). The same holds
//       when the harness comes from a role's option in temp_roles that names
//       `harness: agy`. Each has a control: the same make on claude works.
//
// Nothing written means: bot.yaml, the book, work/<name>, the kit's prompt
// file for the session, and Orca's tabs, mailboxes and projects as they were
// (helpers/temp-roles.js `world`), nothing typed into any tab, and no Orca
// call that starts anything: no worker, no tab, no mail.
//
// Today the kit knows claude, codex and pi, and refuses `--harness agy` as an
// unknown harness ("--harness is claude or codex or pi, and got: agy"). That
// refusal names agy, so naming agy is not enough here: each test pins the
// kit's own reason, loosely, by its meaning.
//
// A make that passes these checks would start the session through Orca's
// worker, which part B covers and the fake Orca does not answer yet. So this
// file asserts only refusals on agy, never what a made agy session is.
//
// Every run is in the sandbox (helpers/cli.js): its own HOME, a fake Orca, and
// fake harnesses. Nothing here runs agy, reaches the real Orca, or touches a
// file of agy's.

import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { describe, it as test } from 'node:test';

import {
  botHomeOf,
  createSandbox,
  orcaCommand,
  promptFileOf,
  sentInto,
} from './helpers/cli.js';
import {
  BOT,
  editBotYaml,
  inTab,
  liveTab,
  setRoles,
  TASK,
  world,
} from './helpers/temp-roles.js';

const exists = (file) => stat(file).then(() => true, () => false);

/**
 * The Orca commands that only read. Any other call made by a refused command
 * would start or change something in Orca: a tab, a worker, a mailbox, a
 * letter. A read whose last word says it lists or shows is a read too.
 */
const READS = new Set([
  'status',
  'project setups',
  'terminal list',
  'terminal show',
  'terminal read',
  'terminal wait',
  'diagnostics memory',
  'orchestration run-show',
  'orchestration inbox',
  'automations list',
]);
const isRead = (command) => READS.has(command) || /(?:^|[ -])(?:list|show|status|read|get)$/.test(command);

/** The Orca calls since `from` that are not reads: what a refused command must not make. */
async function startsSince(box, from) {
  return (await box.orca.calls()).slice(from)
    .filter((call) => !isRead(orcaCommand(call)))
    .map((call) => call.args.join(' '));
}

/** What has been typed into each tab so far, by tab id. */
async function typedByTab(box) {
  return Object.fromEntries((await box.orca.terminals()).map((terminal) => [terminal.tabId, sentInto(terminal)]));
}

/** `obk` that must work. */
async function ok(box, args, env) {
  const result = await box.run(args, env === undefined ? {} : { env });
  assert.equal(result.code, 0, `obk ${args.join(' ')} should have worked:\n${result.stdout}${result.stderr}`);
  return result;
}

/** A refusal in plain words: a non-zero exit, something said, no crash. Returns what it said. */
function assertPlainRefusal(result) {
  const said = result.stdout + result.stderr;
  assert.notEqual(result.code, 0, `this should have been refused, got:\n${said}`);
  assert.notEqual(said.trim(), '', 'a refusal with nothing said is no use to anybody');
  assert.ok(!/^\s+at /m.test(said), `expected a message, got a crash:\n${said}`);
  return said;
}

/** It names agy, by its command's name or by Antigravity. */
const NAMES_AGY = /\bagy\b|antigravity/i;

// =================================================================== A2 temp make on agy

/**
 * Bot Father, and temp-bot (codex) with planner (Claude Code, approval ask)
 * and nightly (Codex, approval auto), brought up. `planner` sets planner's
 * approval by hand in bot.yaml, as a user would; `null` takes it out (auto).
 * `temps` is the bot's temp_approval, set by `obk permission approval --temps`.
 * The same fleet test/pi-temp.test.js uses.
 */
async function fleet(box, { planner, temps } = {}) {
  await ok(box, ['init', '--bots', 'bots', '--harness', 'claude']);
  await ok(box, ['bot', 'create', '--bots', 'bots', '--name', BOT, '--harness', 'codex']);
  await ok(box, [
    'session', 'add', '--bots', 'bots', '--bot', BOT, '--name', 'planner',
    '--harness', 'claude', '--model', 'opus', '--effort', 'xhigh', '--prompt', 'You plan the work on the API and hand it out.',
  ]);
  await ok(box, ['permission', 'approval', '--bots', 'bots', '--bot', BOT, '--session', 'planner', '--approval', 'ask']);
  await ok(box, [
    'session', 'add', '--bots', 'bots', '--bot', BOT, '--name', 'nightly',
    '--model', 'gpt-6-sol', '--effort', 'low', '--prompt', 'You watch the nightly build.',
  ]);
  await ok(box, ['permission', 'approval', '--bots', 'bots', '--bot', BOT, '--session', 'nightly', '--approval', 'auto']);
  const bots = box.path('bots');
  if (planner !== undefined) {
    await editBotYaml(bots, (doc) => {
      const entry = doc.sessions.find((one) => one.name === 'planner');
      if (planner === null) delete entry.approval;
      else entry.approval = planner;
      return doc;
    });
  }
  if (temps !== undefined) await ok(box, ['permission', 'approval', '--bots', 'bots', '--bot', BOT, '--temps', '--approval', temps]);
  await ok(box, ['up', '--bots', 'bots', '--bot', BOT]);
  return {
    bots,
    planner: await liveTab(box, bots, 'planner'),
    nightly: await liveTab(box, bots, 'nightly'),
  };
}

/** `obk temp make`, run inside `terminal`. */
const make = (box, terminal, args) => box.run(['temp', 'make', '--bots', 'bots', ...args], { env: inTab(box, terminal) });

/** `obk temp make` that must work: the control. */
async function made(box, terminal, args) {
  const result = await make(box, terminal, args);
  assert.equal(result.code, 0, `the control, obk temp make ${args.join(' ')}, should have worked:\n${result.stdout}${result.stderr}`);
  return result;
}

/**
 * A make on agy that is refused before anything is written: a plain refusal
 * that names agy, the world as it was, no prompt file and no work dir for the
 * session, nothing typed, nothing started in Orca. Returns what it said.
 */
async function assertAgyMakeRefused(box, bots, terminal, args, name) {
  const before = await world(box, bots);
  const typed = await typedByTab(box);
  const from = (await box.orca.calls()).length;

  const result = await make(box, terminal, args);

  const said = assertPlainRefusal(result);
  assert.match(said, NAMES_AGY, `the refusal should say it is about agy, got:\n${said}`);
  assert.deepEqual(await world(box, bots), before, 'bot.yaml, the book, the work dir, and Orca\'s tabs, mailboxes and projects are as they were');
  assert.deepEqual(await typedByTab(box), typed, 'nothing was typed into any tab');
  assert.deepEqual(await startsSince(box, from), [], 'nothing was started in Orca: no worker, no tab, no mail');
  assert.equal(await exists(promptFileOf(bots, BOT, name)), false, `no prompt file was left for ${name}`);
  assert.equal(await exists(path.join(botHomeOf(bots, BOT), 'work', name)), false, `no work/${name} was made`);
  return said;
}

/**
 * The refusals of a flag on agy: each one's extra words, which say the kit's
 * own reason and which today's unknown-harness refusal does not carry, and
 * the control, the same flag on claude.
 */
const FLAG_REFUSALS = [
  {
    label: '--approval auto',
    given: ['--approval', 'auto'],
    reason: (said) => assert.ok(said.includes('dangerously-skip'), `it should say every agy session counts as dangerously-skip, got:\n${said}`),
  },
  {
    label: '--approval ask',
    given: ['--approval', 'ask'],
    reason: (said) => assert.ok(said.includes('dangerously-skip'), `it should say every agy session counts as dangerously-skip, got:\n${said}`),
  },
  {
    label: '--context 1m',
    given: ['--context', '1m'],
    reason: (said) => assert.match(said, /context/i, `it should say agy takes no context, got:\n${said}`),
  },
  {
    label: '--extra-arg=--verbose',
    given: ['--extra-arg=--verbose'],
    reason: (said) => assert.ok(/extra/i.test(said) || said.includes('--verbose'), `it should say agy takes no extra launch argument, got:\n${said}`),
  },
  {
    label: '--remote-control on',
    given: ['--remote-control', 'on'],
    reason: (said) => assert.match(said, /remote[ -]control/i, `it should say Remote Control is not for agy, got:\n${said}`),
  },
  {
    label: '--effort with no --model',
    given: ['--effort', 'xhigh'],
    reason: (said) => {
      assert.match(said, /\bmodel\b/i, `it should say an effort on agy needs a model, got:\n${said}`);
      assert.match(said, /\beffort\b/i, `and name the effort, got:\n${said}`);
    },
  },
];

describe('A2 temp make on agy refuses what agy cannot take, before anything is written', { concurrency: 4 }, () => {
  for (const { label, given, reason } of FLAG_REFUSALS) {
    test(`A2 temp make --harness agy ${label} is refused with the kit's reason, and changes nothing; the same on claude works`, async (t) => {
      const box = await createSandbox(t);
      const { bots, planner } = await fleet(box, { temps: 'dangerously-skip' });

      const said = await assertAgyMakeRefused(box, bots, planner, ['--name', 'scout', '--prompt', TASK, '--harness', 'agy', ...given], 'scout');
      reason(said);

      // The control: the same make on claude.
      await made(box, planner, ['--name', 'scout', '--prompt', TASK, '--harness', 'claude', ...given]);
    });
  }

  for (const [label, options, maker] of [
    ['ask', {}, 'planner'],
    ['auto', {}, 'nightly'],
    ['no approval (auto)', { planner: null }, 'planner'],
    ['ask, with temp_approval auto', { temps: 'auto' }, 'planner'],
  ]) {
    test(`A2 a maker at ${label} making an agy session is refused, names permission approval --temps --approval dangerously-skip, and changes nothing; on claude it works`, async (t) => {
      const box = await createSandbox(t);
      const fleetOf = await fleet(box, options);
      const { bots } = fleetOf;

      const said = await assertAgyMakeRefused(box, bots, fleetOf[maker], ['--name', 'scout', '--prompt', TASK, '--harness', 'agy', '--model', 'neon'], 'scout');
      for (const word of ['permission approval', '--temps', 'dangerously-skip']) {
        assert.ok(said.includes(word), `the refusal names the command the user runs, ${word} in it, got:\n${said}`);
      }

      // The control: the same make on claude takes the maker's own approval.
      await made(box, fleetOf[maker], ['--name', 'scout', '--prompt', TASK, '--harness', 'claude']);
    });
  }

  // ----------------------------------------------------------------- the same, from a role's option

  /**
   * Each refusal again, with agy named by a role's option in temp_roles: the
   * role's own settings, any flags, the maker's approval, the bot's
   * temp_approval, and the reason's words. The control is a second option of
   * the same role, the same in all but its harness, which is claude.
   */
  const ROLE_REFUSALS = [
    {
      label: 'a role option on agy with --approval auto',
      option: { model: 'neon' },
      flags: ['--approval', 'auto'],
      fleet: { temps: 'dangerously-skip' },
      words: ['dangerously-skip'],
    },
    {
      label: 'a role option on agy with --approval ask',
      option: { model: 'neon' },
      flags: ['--approval', 'ask'],
      fleet: { temps: 'dangerously-skip' },
      words: ['dangerously-skip'],
    },
    {
      label: 'a role option on agy that gives a context',
      option: { model: 'neon', context: '1m' },
      flags: [],
      fleet: { temps: 'dangerously-skip' },
      pattern: /context/i,
    },
    {
      label: 'a role option on agy with an extra argument',
      option: { model: 'neon' },
      flags: ['--extra-arg=--verbose'],
      fleet: { temps: 'dangerously-skip' },
      pattern: /extra|--verbose/i,
    },
    {
      label: 'a role option on agy with --remote-control on',
      option: { model: 'neon' },
      flags: ['--remote-control', 'on'],
      fleet: { temps: 'dangerously-skip' },
      pattern: /remote[ -]control/i,
    },
    {
      label: 'a role option on agy that gives an effort and no model',
      option: { effort: 'xhigh' },
      flags: [],
      fleet: { temps: 'dangerously-skip' },
      pattern: /\bmodel\b/i,
    },
    {
      label: 'a role option on agy made by a maker at ask with no temp_approval',
      option: { model: 'neon' },
      flags: [],
      fleet: {},
      words: ['permission approval', '--temps', 'dangerously-skip'],
    },
  ];

  for (const { label, option, flags, fleet: options, words = [], pattern } of ROLE_REFUSALS) {
    test(`A2 ${label} is refused with the kit's reason, and changes nothing; the same option on claude works`, async (t) => {
      const box = await createSandbox(t);
      const { bots, planner } = await fleet(box, options);
      await setRoles(bots, {
        scout: [
          { name: 'agy', harness: 'agy', ...option, for: 'the work agy does' },
          { name: 'claude', harness: 'claude', ...option, for: 'the same work on Claude Code' },
        ],
      });

      const said = await assertAgyMakeRefused(box, bots, planner, ['--role', 'scout:agy', '--name', '1', '--prompt', TASK, ...flags], 'scout-1');
      for (const word of words) assert.ok(said.includes(word), `the refusal should carry ${word}, got:\n${said}`);
      if (pattern !== undefined) assert.match(said, pattern, `the refusal should say why, got:\n${said}`);

      // The control: the same role, its claude option.
      await made(box, planner, ['--role', 'scout:claude', '--name', '1', '--prompt', TASK, ...flags]);
    });
  }
});
