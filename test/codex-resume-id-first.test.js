// A Codex resume names the conversation straight after `resume` (#885).
//
// What happened (the issue): the kit typed its Codex resume line with the id
// last, `codex resume <approval flags> --no-daemon -c … [-m …] [-c …]
// [--add-dir …]… <extra_args> <id>`. Orca 1.4.291's terminal send reads the
// word straight after `resume` as the conversation to resume
// (`args[indexOf('resume') + 1]`), and a word that starts with `-` counts as
// no target. With no target Orca treats the line as a resume of any Codex chat
// it holds, and refuses it. So the kit's Codex resumes failed whenever Orca
// held a Codex chat of its own.
//
// The requirement:
//
//   C1. On a Codex resume, the word straight after `resume` on the line the
//       kit types is the book's conversation id, and `resume` is still the
//       first word after `codex`.
//   C2. Every other word stays: the same approval flags, `--no-daemon`
//       straight after them, the `-c` settings, `-m`, the `--add-dir`
//       folders, the user's extra_args, and the prompt after `--` when there
//       is one. No word is lost and none is added twice. (codex-cli 0.174's
//       parser, `codex resume [OPTIONS] [SESSION_ID] [PROMPT]`, takes options
//       after the id; the developer checked that by hand.)
//   C3. Claude Code's lines (fresh and `--resume <id>`), Pi's lines and a
//       fresh Codex start do not change.
//
// The seam is the CLI, as in session-resume.test.js: `obk up`, `obk restart`
// and `obk unpause` run against the fake Orca, the line the kit typed is read
// back, and then run through a real shell against a fake `codex`, so what is
// checked is the argv a real Codex would be handed. The kit never puts a
// prompt on a resume line it types itself, so the one case with a prompt
// after `--` calls src/launch.js `launchCommand` directly, as
// pi-launch.test.js does, and runs its line the same way.
//
// Every expected argv here is written out by hand from the requirement and
// the flag table of PRD 6.4 (launch-command.test.js pins the same words for a
// fresh start). Nothing here reaches the real Orca or a real harness.

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { launchCommand } from '../src/launch.js';
import {
  botHomeOf,
  conversationOnRecord,
  createSandbox,
  fakeProgram,
  harnessPartOf,
  memoryArgs,
  recordSession,
  sh,
  SYSTEM,
  SYSTEM_FLAG,
  systemlessArgv,
  tabsOfBot,
  TOKEN,
  tokenlessWord,
  typedInto,
  workDirByHand,
} from './helpers/cli.js';
import { addSession } from './helpers/permissions.js';

const PROMPT = 'Read your AGENTS.md and keep the queue moving.';

/** A conversation id as Codex writes it. */
const ID = '019a6d2e-5f1c-7b30-9a41-3c2d8e7f6a10';

/** The approval levels and the flags each one puts on a Codex line (PRD 6.4). */
const LEVELS = [
  ['auto', ['--approve-for-me']],
  ['ask', ['-a', 'on-request']],
  ['dangerously-skip', ['--dangerously-bypass-approvals-and-sandbox']],
];

/** The settings of the full case: model, effort, context, and one extra argument of the user's. */
const FULL = ['--model', 'gpt-5.4', '--effort', 'high', '--context', '200000', '--extra-arg=--search'];

// ------------------------------------------------------------- the fleet

/**
 * A bots folder with one bot on `harness`, one session `daily` with
 * `settings`, brought up once. `workDir` is written into bot.yaml by hand: a
 * Codex work dir outside the bot home is refused by `session add` (#585), and
 * `up` still takes it.
 */
async function started(box, harness, settings, { workDir } = {}) {
  assert.equal((await box.run(['init', '--bots', 'bots', '--harness', 'claude'])).code, 0);
  assert.equal((await box.run(['bot', 'create', '--bots', 'bots', '--name', 'api-bot', '--harness', harness])).code, 0);
  const added = await addSession(box, { bot: 'api-bot', name: 'daily', settings });
  assert.equal(added.code, 0, added.stderr);
  if (workDir !== undefined) await workDirByHand(box.path('bots'), 'api-bot', 'daily', workDir);
  const bots = box.path('bots');
  const first = await broughtUp(box, 'up');
  return { bots, first };
}

/** Run `command` for the bot, and give back the one session tab's entry and what was typed into it. */
async function broughtUp(box, command) {
  const result = await box.run([command, '--bots', 'bots', '--bot', 'api-bot', '--json']);
  assert.equal(result.code, 0, result.stderr);
  const answer = JSON.parse(result.stdout);
  assert.equal(answer.tabs.length, 1, `the bot has one session tab, got: ${result.stdout}`);
  const tabs = await tabsOfBot(box, box.path('bots'), 'api-bot');
  const live = tabs.find((terminal) => terminal.tabId === answer.tabs[0].tabId);
  assert.ok(live, `the tab reported should be one Orca has, got: ${result.stdout}`);
  return { entry: answer.tabs[0], typed: typedInto(live) };
}

/** The book holds conversation `id` for the session's tab, and the harness has it on record: what a resume picks up. */
async function holding(box, harness, bots, tab, id) {
  const reported = await recordSession(box, { bots, bot: 'api-bot', tab, session: id, source: 'startup' });
  assert.equal(reported.code, 0, reported.stderr);
  await conversationOnRecord(box, { harness, cwd: botHomeOf(bots, 'api-bot'), id });
}

/**
 * The three roads on which the kit types a resume line: `up` after the tab
 * was closed, `restart` of the live tab, and `unpause` after a pause.
 */
const ROUTES = [
  ['obk up after the tab was closed', 'up'],
  ['obk restart of the live tab', 'restart'],
  ['obk unpause after a pause', 'unpause'],
];

/** Take the session down the way `command` needs, then run it, and give back the launch line it typed. */
async function resumedBy(box, command, first) {
  if (command === 'up') {
    await box.orca.set({ terminals: (await box.orca.terminals()).filter((terminal) => terminal.tabId !== first.entry.tabId) });
  }
  if (command === 'unpause') {
    const paused = await box.run(['pause', '--bots', 'bots', '--bot', 'api-bot']);
    assert.equal(paused.code, 0, `obk pause should succeed: ${paused.stderr}${paused.stdout}`);
  }
  const again = await broughtUp(box, command);
  assert.notEqual(again.entry.tabId, first.entry.tabId, `${command}: the session came back in a new tab, on a line the kit typed`);
  return again.typed[0];
}

/** The arguments a shell running `line` hands the fake `name`, which it must start once. */
async function argvOf(box, line, fake) {
  const ran = await sh(line, { cwd: box.cwd, env: box.env });
  assert.equal(ran.code, 0, `the line should run: ${line}\n${ran.stderr}`);
  // The kit asks `claude --version` at each Claude Code launch (#769); that call is not the line's.
  const calls = (await fake.calls()).filter((call) => !(call.args.length === 1 && call.args[0] === '--version'));
  assert.equal(calls.length, 1, `the line should start the harness once, and only once: ${line}`);
  return calls[0].args;
}

/**
 * The conversation Orca 1.4.291 reads off a typed Codex resume line: the word
 * straight after `resume`, or none when there is no such word or it starts
 * with `-`. The words of the line from the tab shell's pid on, split on white
 * space: none of the kit's words up to the id holds a space here.
 */
function orcaTarget(line) {
  const words = harnessPartOf(line).trim().split(/\s+/);
  const at = words.indexOf('resume');
  const next = at < 0 ? undefined : words[at + 1];
  return next === undefined || next.startsWith('-') ? undefined : next;
}

/** The kit's own three folders for api-bot, one `--add-dir` each, written out (#534). */
const kitDirs = (bots) => [
  '--add-dir', `${bots}.messages/api-bot`,
  '--add-dir', `${bots}.prompts/api-bot`,
  '--add-dir', `${bots}.locks/api-bot`,
];

// ------------------------------------------------------------- C1 and C2, at the CLI

for (const [route, command] of ROUTES) {
  for (const [approval, flags] of LEVELS) {
    test(`C1 C2: ${route}, a Codex session at ${approval} with every setting resumes with the id straight after resume and every other word kept`, async (t) => {
      const box = await createSandbox(t);
      const fake = await fakeProgram(box, 'codex', {});
      const outside = path.join(box.root, 'clones', 'api');
      const { bots, first } = await started(box, 'codex', ['--approval', approval, ...FULL, '--prompt', PROMPT], { workDir: outside });
      await holding(box, 'codex', bots, first.entry.tabId, ID);

      const line = await resumedBy(box, command, first);

      // C1, as Orca reads the typed line.
      assert.equal(orcaTarget(line), ID, `Orca reads the book's id as the conversation to resume, got: ${line}`);
      assert.ok(
        harnessPartOf(line).includes(` codex resume ${ID} ${flags.join(' ')} --no-daemon `),
        `codex, resume, the id, then the approval flags and --no-daemon, got: ${line}`,
      );
      assert.ok(!line.includes(PROMPT), `a resume is not told its duty again, got: ${line}`);
      // C1 and C2, as Codex is handed it.
      assert.deepEqual(await argvOf(box, line, fake), [
        'resume', ID,
        ...flags,
        '--no-daemon',
        '-c', 'sandbox_workspace_write.network_access=true',
        '-m', 'gpt-5.4',
        '-c', 'model_reasoning_effort=high',
        '-c', 'model_context_window=200000',
        '--add-dir', outside,
        ...kitDirs(bots),
        '--search',
      ]);
    });
  }

  test(`C1 C2: ${route}, a Codex session with nothing set resumes as resume, the id, and the default flags`, async (t) => {
    const box = await createSandbox(t);
    const fake = await fakeProgram(box, 'codex', {});
    const { bots, first } = await started(box, 'codex', ['--prompt', PROMPT]);
    await holding(box, 'codex', bots, first.entry.tabId, ID);

    const line = await resumedBy(box, command, first);

    assert.equal(orcaTarget(line), ID, `Orca reads the book's id as the conversation to resume, got: ${line}`);
    assert.deepEqual(await argvOf(box, line, fake), [
      'resume', ID,
      '--approve-for-me',
      '--no-daemon',
      '-c', 'sandbox_workspace_write.network_access=true',
      ...kitDirs(bots),
    ]);
  });
}

test('C1 C2: a Codex session whose extra args carry --no-daemon resumes with the id straight after resume, and --no-daemon once, where the user put it', async (t) => {
  // Codex refuses --no-daemon twice (#330), so the kit adds none of its own here.
  const box = await createSandbox(t);
  const fake = await fakeProgram(box, 'codex', {});
  const { bots, first } = await started(box, 'codex', ['--approval', 'ask', '--extra-arg=--search', '--extra-arg=--no-daemon', '--prompt', PROMPT]);
  await holding(box, 'codex', bots, first.entry.tabId, ID);

  const line = await resumedBy(box, 'up', first);

  assert.equal(orcaTarget(line), ID, `got: ${line}`);
  assert.deepEqual(await argvOf(box, line, fake), [
    'resume', ID,
    '-a', 'on-request',
    '-c', 'sandbox_workspace_write.network_access=true',
    ...kitDirs(bots),
    '--search',
    '--no-daemon',
  ]);
});

// ------------------------------------------------------------- C2, a prompt after --

/** A folder to stand for a bot home, for launchCommand called directly. */
async function aHome(t) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'obk-885-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const bots = path.join(root, 'bots');
  const home = path.join(bots, 'api-bot');
  await mkdir(home, { recursive: true });
  return { root, bots, home };
}

/** The session of the full case as bot.yaml holds it. */
const FULL_SESSION = {
  name: 'daily',
  approval: 'ask',
  model: 'gpt-5.4',
  effort: 'high',
  context: 200000,
  extra_args: ['--search'],
};

/** The kit's folders for api-bot beside `bots`, as `launchCommand` is given them. */
const kitOf = (bots) => ({
  messages: `${bots}.messages/api-bot`,
  prompts: `${bots}.prompts/api-bot`,
  locks: `${bots}.locks/api-bot`,
});

test('C1 C2: a Codex resume line with a prompt has the id straight after resume and the prompt last, after --', async (t) => {
  const box = await createSandbox(t);
  const fake = await fakeProgram(box, 'codex', {});
  const { root, bots, home } = await aHome(t);
  const outside = path.join(root, 'clones', 'api');
  // A prompt that starts with a dash, as a Markdown bullet does: only the `--` keeps it a prompt.
  const said = '- carry on where you left off';

  const line = launchCommand(FULL_SESSION, { harness: 'codex', home, workDir: outside, resume: ID, prompt: said, kit: kitOf(bots) });

  assert.equal(orcaTarget(line), ID, `got: ${line}`);
  assert.deepEqual(await argvOf(box, line, fake), [
    'resume', ID,
    '-a', 'on-request',
    '--no-daemon',
    '-c', 'sandbox_workspace_write.network_access=true',
    '-m', 'gpt-5.4',
    '-c', 'model_reasoning_effort=high',
    '-c', 'model_context_window=200000',
    '--add-dir', outside,
    ...kitDirs(bots),
    '--search',
    '--', said,
  ]);
});

test('C1 C2: a Codex resume line with no prompt has the id straight after resume and no --', async (t) => {
  // The contrast to the case above: the same session, the same call, no prompt.
  const box = await createSandbox(t);
  const fake = await fakeProgram(box, 'codex', {});
  const { root, bots, home } = await aHome(t);
  const outside = path.join(root, 'clones', 'api');

  const line = launchCommand(FULL_SESSION, { harness: 'codex', home, workDir: outside, resume: ID, kit: kitOf(bots) });

  assert.deepEqual(await argvOf(box, line, fake), [
    'resume', ID,
    '-a', 'on-request',
    '--no-daemon',
    '-c', 'sandbox_workspace_write.network_access=true',
    '-m', 'gpt-5.4',
    '-c', 'model_reasoning_effort=high',
    '-c', 'model_context_window=200000',
    '--add-dir', outside,
    ...kitDirs(bots),
    '--search',
  ]);
});

// ------------------------------------------------------------- C3, what does not change

test('C3: a fresh Codex start with every setting carries no resume and no id, and its words as before', async (t) => {
  const box = await createSandbox(t);
  const fake = await fakeProgram(box, 'codex', {});
  const outside = path.join(box.root, 'clones', 'api');

  const { bots, first } = await started(box, 'codex', ['--approval', 'ask', ...FULL, '--prompt', PROMPT], { workDir: outside });

  const argv = await argvOf(box, first.typed[0], fake);
  assert.deepEqual(argv.slice(0, -1), [
    '-a', 'on-request',
    '--no-daemon',
    '-c', 'sandbox_workspace_write.network_access=true',
    '-m', 'gpt-5.4',
    '-c', 'model_reasoning_effort=high',
    '-c', 'model_context_window=200000',
    '--add-dir', outside,
    ...kitDirs(bots),
    '--search',
    '--',
  ]);
  // The prompt is the session's own, and the note of its work dir after it (PRD 6.4).
  assert.ok(argv.at(-1).startsWith(PROMPT), `the start prompt is last, got: ${JSON.stringify(argv)}`);
});

for (const [route, command] of ROUTES) {
  test(`C3: ${route}, a Claude session with every setting still resumes with --resume and the id last`, async (t) => {
    const box = await createSandbox(t);
    const fake = await fakeProgram(box, 'claude', {});
    const { bots, first } = await started(box, 'claude', [
      '--approval', 'ask', '--model', 'opus', '--context', '1m', '--effort', 'xhigh', '--extra-arg=--verbose', '--prompt', PROMPT,
    ]);
    await holding(box, 'claude', bots, first.entry.tabId, ID);

    const line = await resumedBy(box, command, first);

    const argv = await argvOf(box, line, fake);
    // The token of the name after `-n` is new for each address; `tokenlessWord` writes it as TOKEN.
    assert.deepEqual(systemlessArgv(argv.map((word, at) => (argv[at - 1] === '-n' ? tokenlessWord(word) : word))), [
      '--remote-control',
      '--permission-mode', 'manual',
      '-n', `api-bot.daily.${TOKEN}`,
      '--model', 'opus[1m]',
      '--effort', 'xhigh',
      ...memoryArgs(bots, 'api-bot'),
      SYSTEM_FLAG, SYSTEM,
      '--verbose',
      '--resume', ID,
    ]);
  });
}
