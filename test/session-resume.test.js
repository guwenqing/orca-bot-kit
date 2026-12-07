// Bringing a session back (PRD 4.5, 6.5): the tab was closed, or the machine
// was rebooted, and the conversation is still there in the harness. Orca cannot
// help — it drops its resume record with the tab — so the book is what knows
// the id (ADR 0012), and `up` hands it back to the harness.
//
// So a session whose tab is gone comes back two different ways, and which one
// depends only on whether the book holds a harness session for it:
//
//   it does     a new tab, and the launch line resumes that session
//   it does not a new tab, a fresh harness, and the start prompt on the line
//
// A resumed session is not told its duty again. It has not forgotten it: PRD
// 6.4 sends the start prompt once when the tab is created, never on a resume,
// and again only after a clear, which is the hook's work and not this run's.
// Sending it here would put the same instruction into a conversation that is
// already carrying out the last one.
//
// Everything else about the launch line is what it always was. The approval
// level, the model, the effort, the context window, the work dir and the user's
// own extra arguments are all still there, in the same order, because a
// resumed session runs at the same settings as the one it continues — and the
// two harnesses differ only in where the id goes: Claude Code takes
// `--resume <id>` as a flag, Codex takes `resume <id>` as a subcommand, the id
// straight after it (#885).
//
// A resumed Claude session keeps its address, too (#286): the fleet has been
// writing to it there. That holds only for an address the kit made for this
// bot and session, `<bot>.<session>.` and a token of eight lowercase letters
// and digits, and then the line carries it after `-n`. Anything else — none,
// the bare `<bot>.<session>` every fleet shared before, one made for some other
// session, a token of the wrong shape — and the line carries `-n` with a new
// address of that kind, and the book records it (#319). Proven live:
// `--resume <id> -n <other>` reopens the same conversation under the new name,
// and a native message to that name is delivered. So a session from before
// #286 moves to an address of its own the next time the kit's own launch line
// resumes it, whether that is `up` after its tab was closed, `restart` or
// `unpause`. What the kit does not launch it does not rename: a live tab, a
// tab Orca restored by itself, a hook's report.
//
// The tests read the line the kit typed and then run it through a real shell
// against a fake harness, so what is checked is the argv a real harness would
// have been handed.

import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { stringify } from 'yaml';

import {
  addressPattern,
  assertOrcaCallsAllowed,
  bareLaunch,
  bookIn,
  bookOf,
  botHomeOf,
  conversationOnRecord,
  createSandbox,
  fakeProgram,
  kitAddDirs,
  harnessPartOf,
  launchLine,
  listLineOf,
  memoryArgs,
  memoryWords,
  restartLineOf,
  unpauseLineOf,
  nameOnLine,
  orcaCallsOf,
  recordSession,
  sessionIn,
  sh,
  SYSTEM,
  SYSTEM_FLAG,
  systemless,
  systemlessArgv,
  tabsOfBot,
  TOKEN,
  tokenless,
  tokenlessWord,
  typedInto,
  withoutSandbox,
  workDirByHand,
} from './helpers/cli.js';
import { addSession } from './helpers/permissions.js';

const PROMPT = 'Read your AGENTS.md and keep the queue moving.';

/**
 * A bots folder with one bot on `harness`, one session with `settings`, brought up once.
 * `workDir` is a work dir written into bot.yaml by hand: `session add` refuses
 * a Codex session one outside the bot home (#585), and `up` still takes it.
 */
async function started(box, harness, settings = ['--prompt', PROMPT], { workDir } = {}) {
  assert.equal((await box.run(['init', '--bots', 'bots', '--harness', 'claude'])).code, 0);
  assert.equal((await box.run(['bot', 'create', '--bots', 'bots', '--name', 'api-bot', '--harness', harness])).code, 0);
  // An approval goes through `obk permission approval` since #527, the rest through `session add`.
  const added = await addSession(box, { bot: 'api-bot', name: 'daily', settings });
  assert.equal(added.code, 0, added.stderr);
  if (workDir !== undefined) await workDirByHand(box.path('bots'), 'api-bot', 'daily', workDir);

  const bots = box.path('bots');
  const first = await up(box);
  return { bots, first };
}

/** Bring the bot up, and give back the one session tab's entry and the line typed into it. */
const up = (box, flags = []) => broughtUp(box, 'up', flags);

/** Run `command` for the bot (`up`, `restart`, `unpause`), and give back what `up` gives back. */
async function broughtUp(box, command, flags = []) {
  const result = await box.run([command, '--bots', 'bots', '--bot', 'api-bot', '--json', ...flags]);
  assert.equal(result.code, 0, result.stderr);
  const answer = JSON.parse(result.stdout);
  assert.equal(answer.tabs.length, 1, `the bot has one session tab, got: ${result.stdout}`);
  const tabs = await tabsOfBot(box, box.path('bots'), 'api-bot');
  const live = tabs.find((terminal) => terminal.tabId === answer.tabs[0].tabId);
  assert.ok(live, `the tab reported should be one Orca has, got: ${result.stdout}`);
  return { entry: answer.tabs[0], typed: typedInto(live), result };
}

/** The session's tab, closed the way a user closes one: Orca simply stops listing it. */
async function closeTab(box, tabId) {
  await box.orca.set({
    terminals: (await box.orca.terminals()).filter((terminal) => terminal.tabId !== tabId),
  });
}

/** Tell the book what the harness is running as, the way the kit's hook does. */
const reported = (box, bots, tab, session, source = 'startup') =>
  recordSession(box, { bots, bot: 'api-bot', tab, session, source });

/**
 * Leave the conversation on the harness's own record, as a session that has
 * had a turn has it: what a resume picks up, where an id with nothing behind
 * it is started fresh instead (#295).
 */
const onRecord = (box, harness, bots, id) =>
  conversationOnRecord(box, { harness, cwd: botHomeOf(bots, 'api-bot'), id });

/** The arguments a shell running `line` hands the harness. */
async function argvOf(box, line, fake) {
  const ran = await sh(line, { cwd: box.cwd, env: box.env });
  assert.equal(ran.code, 0, `the line should run: ${line}\n${ran.stderr}`);
  // The kit asks `claude --version` at each Claude Code launch (#769); that call is not the line's.
  const calls = (await fake.calls()).filter((call) => !(call.args.length === 1 && call.args[0] === '--version'));
  assert.equal(calls.length, 1, `the line should start the harness once, and only once: ${line}`);
  return calls[0].args;
}

/** The settings part of a launch line's argv: everything before the prompt separator. */
function settingsOnly(argv) {
  const at = argv.indexOf('--');
  return at < 0 ? argv : argv.slice(0, at);
}

/**
 * The arguments a bare launch line hands its harness: the line without the
 * mailbox step, `OBK_TAB_SHELL=…` and `OBK_CLI=…` in front of it and without
 * the harness word itself. A Claude line ends with its memory folder's two
 * words, as the harness receives them (KIT-51).
 */
const bareArgvOf = (box, harness) => [
  ...harnessPartOf(bareLaunch(box, harness, 'api-bot', 'daily', { memory: false })).split(' ').slice(3)
    .filter((word) => word !== SYSTEM_FLAG && word !== SYSTEM),
  // After the memory folder, the appended system text's pair (#768).
  ...(harness === 'claude' ? [...memoryArgs(box.path('bots'), 'api-bot'), SYSTEM_FLAG, SYSTEM] : []),
];

/** Arguments with the token of the name after `-n` written the way `bareLaunch` writes it. */
const tokenlessArgv = (argv) => systemlessArgv(argv.map((word, at) => (argv[at - 1] === '-n' ? tokenlessWord(word) : word)));

/**
 * The launch arguments with the resume words taken out, whichever harness's
 * form they took: Codex's `resume` subcommand, Claude Code's `--resume` flag,
 * and the id itself. What is left has to be exactly the settings a fresh
 * session is started with.
 */
function withoutResume(argv, id) {
  const left = [];
  for (let at = 0; at < argv.length; at += 1) {
    if (argv[at] === '--resume') {
      at += 1;
      continue;
    }
    if (argv[at] === id || (at === 0 && argv[at] === 'resume')) continue;
    left.push(argv[at]);
  }
  return left;
}

test('claude resumes the session the book holds, and is not told its duty again', async (t) => {
  const box = await createSandbox(t);
  const fake = await fakeProgram(box, 'claude', {});
  const { bots, first } = await started(box, 'claude');
  await reported(box, bots, first.entry.tabId, 'sess-1');
  await onRecord(box, 'claude', bots, 'sess-1');
  await closeTab(box, first.entry.tabId);

  const again = await up(box);

  assert.equal(again.typed.length, 1, `one send per tab the kit opens, got: ${JSON.stringify(again.typed)}`);
  const line = again.typed[0];
  assert.ok(line.includes('--resume sess-1'), `Claude Code resumes through the flag, got: ${line}`);
  assert.ok(!line.includes(PROMPT), `the session already has its duty, got: ${line}`);

  const argv = await argvOf(box, line, fake);
  assert.equal(argv[argv.indexOf('sess-1') - 1], '--resume', 'the id belongs to the flag that asks for it');
  assert.deepEqual(
    tokenlessArgv(withoutResume(argv, 'sess-1')),
    settingsOnly(bareArgvOf(box, 'claude')),
    'and every other setting is the one a fresh session is started with',
  );
  assert.equal(argv.includes('--'), false, 'and there is no prompt argument at all');
});

test('codex resumes the session the book holds, and is not told its duty again', async (t) => {
  const box = await createSandbox(t);
  const fake = await fakeProgram(box, 'codex', {});
  const { bots, first } = await started(box, 'codex');
  await reported(box, bots, first.entry.tabId, 'sess-1');
  await onRecord(box, 'codex', bots, 'sess-1');
  await closeTab(box, first.entry.tabId);

  const again = await up(box);

  // The launch line, and after it exactly the line that gets the session
  // listed in Orca (#226), in the words of #709 (helpers/cli.js listLineOf):
  // nothing else, and no duty.
  assert.deepEqual(again.typed.slice(1), [listLineOf(box.cli, bots)], `the launch line and then the list line alone, got: ${JSON.stringify(again.typed)}`);
  const line = again.typed[0];
  assert.ok(line.startsWith(launchLine(box, 'codex resume ', { bot: 'api-bot', session: 'daily' })), `Codex resumes through the subcommand, got: ${line}`);
  assert.ok(!line.includes(PROMPT), `the session already has its duty, got: ${line}`);

  const argv = await argvOf(box, line, fake);
  assert.equal(argv[0], 'resume', `the subcommand comes first, got: ${JSON.stringify(argv)}`);
  assert.ok(argv.includes('sess-1'), `the id is handed over, got: ${JSON.stringify(argv)}`);
  assert.deepEqual(
    withoutResume(argv, 'sess-1'),
    settingsOnly(bareArgvOf(box, 'codex')),
    'and every other setting is where it was',
  );
  assert.equal(argv.includes('--'), false, 'and there is no prompt argument at all');
});

for (const [harness, settings, fresh] of [
  [
    'claude',
    ['--approval', 'ask', '--model', 'opus', '--context', '1m', '--effort', 'xhigh', '--extra-arg=--verbose'],
    (bots) => ['--remote-control', '--permission-mode', 'manual', '-n', `api-bot.daily.${TOKEN}`, '--model', 'opus[1m]', '--effort', 'xhigh', ...memoryArgs(bots, 'api-bot'), SYSTEM_FLAG, SYSTEM, '--verbose'],
  ],
  [
    'codex',
    ['--approval', 'ask', '--model', 'gpt-5.4', '--effort', 'high', '--context', '200000', '--extra-arg=--search'],
    (bots) => ['-a', 'on-request', '--no-daemon', '-c', 'sandbox_workspace_write.network_access=true', '-m', 'gpt-5.4', '-c', 'model_reasoning_effort=high', '-c', 'model_context_window=200000', ...kitAddDirs(bots, 'api-bot'), '--search'],
  ],
]) {
  test(`a resumed ${harness} session keeps every setting, in the same order`, async (t) => {
    // The session that comes back is the one that went away: same approval
    // level, same model, same effort, same context, same extra arguments. A
    // resume that quietly dropped one would run for days at the harness's own
    // defaults with nothing to show for it.
    const box = await createSandbox(t);
    const fake = await fakeProgram(box, harness, {});
    const { bots, first } = await started(box, harness, [...settings, '--prompt', PROMPT]);
    await reported(box, bots, first.entry.tabId, 'sess-1');
    await onRecord(box, harness, bots, 'sess-1');
    await closeTab(box, first.entry.tabId);

    const again = await up(box);

    const argv = await argvOf(box, again.typed[0], fake);
    assert.deepEqual(tokenlessArgv(withoutResume(argv, 'sess-1')), fresh(bots));
  });
}

test('a resumed Codex session keeps its --add-dir for a work dir outside the bot home', async (t) => {
  // The work dir is a setting like any other, and Codex's auto-mode sandbox
  // still stops at the folder it was launched in.
  const box = await createSandbox(t);
  const fake = await fakeProgram(box, 'codex', {});
  const outside = path.join(box.root, 'clones', 'api');
  const { bots, first } = await started(box, 'codex', [], { workDir: outside });
  await reported(box, bots, first.entry.tabId, 'sess-1');
  await onRecord(box, 'codex', bots, 'sess-1');
  await closeTab(box, first.entry.tabId);

  const again = await up(box);

  assert.deepEqual(
    withoutResume(await argvOf(box, again.typed[0], fake), 'sess-1'),
    ['--approve-for-me', '--no-daemon', '-c', 'sandbox_workspace_write.network_access=true', '--add-dir', outside, ...kitAddDirs(bots, 'api-bot')],
  );
});

// #330: a `codex resume` on Codex 0.157.1 was seen to fail with "Cannot use the
// shared background server ... rerun the same command with --no-daemon". So a
// resume carries `--no-daemon` as a fresh start does, straight after the
// approval flags. Since #885 the id comes straight after `resume`, where Orca
// 1.4.291 reads the conversation a Codex resume names (it was last before). A
// Claude resume never carries it.
for (const [approval, codexFlags, claudeFlags] of [
  ['auto', ['--approve-for-me'], ['--permission-mode', 'auto']],
  ['ask', ['-a', 'on-request'], ['--permission-mode', 'manual']],
  ['dangerously-skip', ['--dangerously-bypass-approvals-and-sandbox'], ['--dangerously-skip-permissions']],
]) {
  test(`#330: a resumed Codex session at ${approval} runs with --no-daemon, straight after its approval flags`, async (t) => {
    const box = await createSandbox(t);
    const fake = await fakeProgram(box, 'codex', {});
    const { bots, first } = await started(box, 'codex', ['--approval', approval, '--prompt', PROMPT]);
    await reported(box, bots, first.entry.tabId, 'sess-1');
    await onRecord(box, 'codex', bots, 'sess-1');
    await closeTab(box, first.entry.tabId);

    const again = await up(box);

    assert.deepEqual(await argvOf(box, again.typed[0], fake), [
      'resume',
      'sess-1',
      ...codexFlags,
      '--no-daemon',
      '-c', 'sandbox_workspace_write.network_access=true',
      ...kitAddDirs(bots, 'api-bot'),
    ]);
  });

  test(`#330: a resumed Claude session at ${approval} never carries --no-daemon`, async (t) => {
    const box = await createSandbox(t);
    const fake = await fakeProgram(box, 'claude', {});
    const { bots, first } = await started(box, 'claude', ['--approval', approval, '--prompt', PROMPT]);
    await reported(box, bots, first.entry.tabId, 'sess-1');
    await onRecord(box, 'claude', bots, 'sess-1');
    await closeTab(box, first.entry.tabId);

    const again = await up(box);

    assert.deepEqual(tokenlessArgv(await argvOf(box, again.typed[0], fake)), [
      '--remote-control',
      ...claudeFlags,
      '-n', `api-bot.daily.${TOKEN}`,
      ...memoryArgs(bots, 'api-bot'),
      SYSTEM_FLAG, SYSTEM,
      '--resume', 'sess-1',
    ]);
  });
}

test('#330: a resumed Codex session with every setting keeps --no-daemon once, straight after its approval flags', async (t) => {
  const box = await createSandbox(t);
  const fake = await fakeProgram(box, 'codex', {});
  const outside = path.join(box.root, 'clones', 'api');
  const { bots, first } = await started(box, 'codex', [
    '--approval', 'ask', '--model', 'gpt-5.4', '--effort', 'high', '--context', '200000',
    '--extra-arg=--search', '--prompt', PROMPT,
  ], { workDir: outside });
  await reported(box, bots, first.entry.tabId, 'sess-1');
  await onRecord(box, 'codex', bots, 'sess-1');
  await closeTab(box, first.entry.tabId);

  const again = await up(box);

  assert.deepEqual(await argvOf(box, again.typed[0], fake), [
    'resume',
    'sess-1',
    '-a', 'on-request',
    '--no-daemon',
    '-c', 'sandbox_workspace_write.network_access=true',
    '-m', 'gpt-5.4',
    '-c', 'model_reasoning_effort=high',
    '-c', 'model_context_window=200000',
    '--add-dir', outside,
    ...kitAddDirs(bots, 'api-bot'),
    '--search',
  ]);
});

// #330: Codex refuses `--no-daemon` twice, `codex resume` included, so a
// session whose own extra_args carry it resumes with it once, where the user
// put it, and the kit adds none of its own.
test('#330: a resumed Codex session whose extra args carry --no-daemon gets it once, where the user put it', async (t) => {
  const box = await createSandbox(t);
  const fake = await fakeProgram(box, 'codex', {});
  const { bots, first } = await started(box, 'codex', ['--extra-arg=--search', '--extra-arg=--no-daemon', '--prompt', PROMPT]);
  await reported(box, bots, first.entry.tabId, 'sess-1');
  await onRecord(box, 'codex', bots, 'sess-1');
  await closeTab(box, first.entry.tabId);

  const again = await up(box);

  assert.deepEqual(await argvOf(box, again.typed[0], fake), [
    'resume',
    'sess-1',
    '--approve-for-me',
    '-c', 'sandbox_workspace_write.network_access=true',
    ...kitAddDirs(bots, 'api-bot'),
    '--search',
    '--no-daemon',
  ]);
});

test('#330: a resumed Codex session whose extra_args string carries --no-daemon as a word gets it once, where the user put it', async (t) => {
  const box = await createSandbox(t);
  const fake = await fakeProgram(box, 'codex', {});
  assert.equal((await box.run(['init', '--bots', 'bots', '--harness', 'claude'])).code, 0);
  assert.equal((await box.run(['bot', 'create', '--bots', 'bots', '--name', 'api-bot', '--harness', 'codex'])).code, 0);
  const bots = box.path('bots');
  await writeFile(
    path.join(botHomeOf(bots, 'api-bot'), 'bot.yaml'),
    'name: api-bot\nharness: codex\ncharter: mine\nrules: []\nskills: []\n'
    + `sessions:\n  - name: daily\n    approval: auto\n    prompt: ${PROMPT}\n    extra_args: --search --no-daemon --profile mine\n`,
  );
  const first = await up(box);
  await reported(box, bots, first.entry.tabId, 'sess-1');
  await onRecord(box, 'codex', bots, 'sess-1');
  await closeTab(box, first.entry.tabId);

  const again = await up(box);

  assert.deepEqual(await argvOf(box, again.typed[0], fake), [
    'resume',
    'sess-1',
    '--approve-for-me',
    '-c', 'sandbox_workspace_write.network_access=true',
    ...kitAddDirs(bots, 'api-bot'),
    '--search',
    '--no-daemon',
    '--profile', 'mine',
  ]);
});

// The same with the word quoted as shell text, which the shell hands Codex as
// `--no-daemon` all the same. The bot.yaml scalar as written by hand: YAML's
// quotes around the shell's.
for (const [quoting, scalar] of [
  ['single', `"--search '--no-daemon'"`],
  ['double', `'--search "--no-daemon"'`],
]) {
  test(`#330: a resumed Codex session whose extra_args string carries --no-daemon ${quoting}-quoted gets it once, where the user put it`, async (t) => {
    const box = await createSandbox(t);
    const fake = await fakeProgram(box, 'codex', {});
    assert.equal((await box.run(['init', '--bots', 'bots', '--harness', 'claude'])).code, 0);
    assert.equal((await box.run(['bot', 'create', '--bots', 'bots', '--name', 'api-bot', '--harness', 'codex'])).code, 0);
    const bots = box.path('bots');
    await writeFile(
      path.join(botHomeOf(bots, 'api-bot'), 'bot.yaml'),
      'name: api-bot\nharness: codex\ncharter: mine\nrules: []\nskills: []\n'
      + `sessions:\n  - name: daily\n    approval: auto\n    prompt: ${PROMPT}\n    extra_args: ${scalar}\n`,
    );
    const first = await up(box);
    await reported(box, bots, first.entry.tabId, 'sess-1');
    await onRecord(box, 'codex', bots, 'sess-1');
    await closeTab(box, first.entry.tabId);

    const again = await up(box);

    assert.deepEqual(await argvOf(box, again.typed[0], fake), [
      'resume',
      'sess-1',
      '--approve-for-me',
      '-c', 'sandbox_workspace_write.network_access=true',
      ...kitAddDirs(bots, 'api-bot'),
      '--search',
      '--no-daemon',
    ]);
  });
}

/**
 * A Codex session whose `extra_args` is written by hand as one string (the
 * bot.yaml scalar, YAML's quotes around the shell's), brought up, its tab
 * closed, and brought up again: the argv its resume hands codex.
 */
async function resumedWithExtraArgs(box, fake, scalar) {
  assert.equal((await box.run(['init', '--bots', 'bots', '--harness', 'claude'])).code, 0);
  assert.equal((await box.run(['bot', 'create', '--bots', 'bots', '--name', 'api-bot', '--harness', 'codex'])).code, 0);
  const bots = box.path('bots');
  await writeFile(
    path.join(botHomeOf(bots, 'api-bot'), 'bot.yaml'),
    'name: api-bot\nharness: codex\ncharter: mine\nrules: []\nskills: []\n'
    + `sessions:\n  - name: daily\n    approval: auto\n    prompt: ${PROMPT}\n    extra_args: ${scalar}\n`,
  );
  const first = await up(box);
  await reported(box, bots, first.entry.tabId, 'sess-1');
  await onRecord(box, 'codex', bots, 'sess-1');
  await closeTab(box, first.entry.tabId);

  const again = await up(box);
  return argvOf(box, again.typed[0], fake);
}

// The string is read as the shell splits it into words, so a word the shell
// glues together out of quoted or escaped pieces is `--no-daemon` all the same,
// and the user's own.
for (const [spelled, scalar] of [
  ['with its name half-quoted', `'--search --no-"daemon"'`],
  ['with its dash escaped', `'--search \\--no-daemon'`],
]) {
  test(`#330: a resumed Codex session whose extra_args string carries --no-daemon ${spelled} gets it once, where the user put it`, async (t) => {
    const box = await createSandbox(t);
    const fake = await fakeProgram(box, 'codex', {});

    assert.deepEqual(await resumedWithExtraArgs(box, fake, scalar), [
      'resume',
      'sess-1',
      '--approve-for-me',
      '-c', 'sandbox_workspace_write.network_access=true',
      ...kitAddDirs(box.path('bots'), 'api-bot'),
      '--search',
      '--no-daemon',
    ]);
  });
}

// And the other way: `--no-daemon` inside a quoted word is part of that word,
// here a path, and not a flag at all. So the kit adds its own, and the path
// reaches Codex whole, as one argument.
for (const [quoting, scalar] of [
  ['single', `"--add-dir '/tmp/foo --no-daemon bar'"`],
  ['double', `'--add-dir "/tmp/foo --no-daemon bar"'`],
]) {
  test(`#330: a resumed Codex session with --no-daemon inside a ${quoting}-quoted path in its extra_args string gets the kit's own`, async (t) => {
    const box = await createSandbox(t);
    const fake = await fakeProgram(box, 'codex', {});

    assert.deepEqual(await resumedWithExtraArgs(box, fake, scalar), [
      'resume',
      'sess-1',
      '--approve-for-me',
      '--no-daemon',
      '-c', 'sandbox_workspace_write.network_access=true',
      ...kitAddDirs(box.path('bots'), 'api-bot'),
      '--add-dir', '/tmp/foo --no-daemon bar',
    ]);
  });
}

test('the session that came back is the one the book named, and the book follows it', async (t) => {
  const box = await createSandbox(t);
  const { bots, first } = await started(box, 'claude');
  await reported(box, bots, first.entry.tabId, 'sess-1');
  await onRecord(box, 'claude', bots, 'sess-1');
  await closeTab(box, first.entry.tabId);

  const again = await up(box);

  const daily = await sessionIn(bots, 'api-bot', 'daily');
  assert.equal(daily.tab, again.entry.tabId, 'the new tab is the session\'s tab');
  assert.notEqual(again.entry.tabId, first.entry.tabId, 'a tab that comes back is a new tab');
  assert.equal(daily.session, 'sess-1', 'and the harness session it resumed is still the one it is running');
});

test('a resumed Claude session keeps the address it was started under', async (t) => {
  // The conversation is the same one, and the fleet has been writing to it at
  // this address: a resume that renamed it would leave every sender holding an
  // address nobody answers to.
  const box = await createSandbox(t);
  const { bots, first } = await started(box, 'claude');
  const address = (await sessionIn(bots, 'api-bot', 'daily')).address;
  assert.match(String(address), addressPattern('api-bot', 'daily'), 'the first start gave it an address of its own');
  assert.equal(nameOnLine(first.typed[0]), address, 'and started it under that name');
  await reported(box, bots, first.entry.tabId, 'sess-1');
  await onRecord(box, 'claude', bots, 'sess-1');
  await closeTab(box, first.entry.tabId);

  const again = await up(box);

  const line = again.typed[0];
  assert.ok(line.includes('--resume sess-1'), `the run should have resumed, got: ${line}`);
  assert.equal(nameOnLine(line), address, 'the line carries the address it had');
  assert.equal((await sessionIn(bots, 'api-bot', 'daily')).address, address, 'and the book still holds it');
});

/**
 * What a book may hold as a Claude session's address when it is resumed, and
 * whether it is one the kit made for this bot and session, which the resume
 * carries on the line.
 */
const HELD = [
  ['an address made for this bot and session', 'api-bot.daily.k3x9q2m7', true],
  ['no address at all', undefined, false],
  ['the bare <bot>.<session> every fleet shared before #286', 'api-bot.daily', false],
  ['an address made for another session of the bot', 'api-bot.night.k3x9q2m7', false],
  ['an address made for another bot', 'web-bot.daily.k3x9q2m7', false],
  ['an address for a session whose name only begins the same', 'api-bot.daily2.k3x9q2m7', false],
  // The token is exactly eight lowercase letters and digits (review of PR
  // #314): anything else is not an address the kit made.
  ['a token of six characters', 'api-bot.daily.k3x9q2', false],
  ['a token of nine characters', 'api-bot.daily.k3x9q2m7z', false],
  ['a token in capitals', 'api-bot.daily.K3X9Q2M7', false],
];

/** Write `held` into the book as the daily session's address, or take the address out when it is undefined. */
async function holding(bots, held) {
  const book = await bookIn(bots, 'api-bot');
  if (held === undefined) delete book.sessions.daily.address;
  else book.sessions.daily.address = held;
  await writeFile(bookOf(bots, 'api-bot'), stringify(book));
}

/**
 * What a resume of a session whose book holds no address the kit made has to
 * show (#319): the line resumes the same conversation and carries `-n` with a
 * new address of the kit's kind for this bot and session, every other word as
 * it was, and the book records exactly that address.
 */
async function assertMovedToANewAddress(box, bots, typed, held) {
  assert.equal(typed.length, 1, `one send per tab the kit opens, got: ${JSON.stringify(typed)}`);
  const [line] = typed;
  assert.deepEqual(
    typed.map(tokenless),
    [launchLine(box, `claude --remote-control --permission-mode auto -n api-bot.daily.${TOKEN} ${memoryWords(bots, 'api-bot')} ${SYSTEM_FLAG} ${SYSTEM} --resume sess-1`, { bot: 'api-bot', session: 'daily' })],
    `the line resumes the conversation under an address of the kit's kind, got: ${line}`,
  );
  const address = nameOnLine(line);
  assert.match(String(address), addressPattern('api-bot', 'daily'), `got: ${line}`);
  assert.notEqual(address, held, 'a new address, not the one the book held');
  const daily = await sessionIn(bots, 'api-bot', 'daily');
  assert.equal(daily.address, address, `and the book records the address the line carried: ${JSON.stringify(daily)}`);
  assert.equal(daily.session, 'sess-1', 'and it is still the same conversation');
}

for (const [label, held, made] of HELD) {
  test(`a resumed Claude session whose book holds ${label} ${made ? 'is resumed under it' : 'is resumed under a new address of its own, and its book records it'}`, async (t) => {
    const box = await createSandbox(t);
    const { bots, first } = await started(box, 'claude');
    await reported(box, bots, first.entry.tabId, 'sess-1');
    await onRecord(box, 'claude', bots, 'sess-1');
    await holding(bots, held);
    await closeTab(box, first.entry.tabId);

    const again = await up(box);

    if (!made) {
      await assertMovedToANewAddress(box, bots, again.typed, held);
      return;
    }
    assert.deepEqual(
      again.typed.map(systemless),
      [launchLine(box, `claude --remote-control --permission-mode auto -n ${held} ${memoryWords(bots, 'api-bot')} ${SYSTEM_FLAG} ${SYSTEM} --resume sess-1`, { bot: 'api-bot', session: 'daily' })],
      'the line carries the address the book held',
    );
    assert.equal((await sessionIn(bots, 'api-bot', 'daily')).address, held, 'and the book\'s address is as it was');
  });
}

/**
 * The other launch lines of the kit's that resume a session (#319): `restart`,
 * which closes the session's live tab first, and `unpause`, which brings back a
 * session `pause` closed. Each with what is run before the book is written.
 */
const ROUTES = [
  ['obk restart of its live tab', [], 'restart'],
  ['obk unpause after a pause', ['pause'], 'unpause'],
];

for (const [route, before, command] of ROUTES) {
  for (const [label, held] of [
    ['the bare <bot>.<session> from before #286', 'api-bot.daily'],
    ['no address at all', undefined],
  ]) {
    test(`${route}: a Claude session whose book holds ${label} is resumed under a new address of its own, and its book records it`, async (t) => {
      const box = await createSandbox(t);
      const { bots, first } = await started(box, 'claude');
      await reported(box, bots, first.entry.tabId, 'sess-1');
      await onRecord(box, 'claude', bots, 'sess-1');
      for (const step of before) {
        const ran = await box.run([step, '--bots', 'bots', '--bot', 'api-bot']);
        assert.equal(ran.code, 0, `obk ${step} should succeed: ${ran.stderr}${ran.stdout}`);
      }
      await holding(bots, held);

      const again = await broughtUp(box, command);

      assert.notEqual(again.entry.tabId, first.entry.tabId, 'the session came back in a new tab, on a line the kit typed');
      // A restart that closed the live tab types the restart line after the launch line (#726).
      // An unpause that took the pause off types the unpause line there (#732).
      let { typed } = again;
      if (command === 'restart') {
        assert.equal(typed.at(-1), restartLineOf(box.cli, bots), `the restart line follows the launch line, got: ${JSON.stringify(typed)}`);
        typed = typed.slice(0, -1);
      }
      if (command === 'unpause') {
        assert.equal(typed.at(-1), unpauseLineOf(box.cli, bots), `the unpause line follows the launch line, got: ${JSON.stringify(typed)}`);
        typed = typed.slice(0, -1);
      }
      await assertMovedToANewAddress(box, bots, typed, held);
    });
  }
}

test('a session moved to a new address keeps it on its next resume', async (t) => {
  // Once moved, the address is one the kit made for this bot and session, and
  // the fleet is being told it: the next resume carries it again rather than
  // moving the session a second time.
  const box = await createSandbox(t);
  const { bots, first } = await started(box, 'claude');
  await reported(box, bots, first.entry.tabId, 'sess-1');
  await onRecord(box, 'claude', bots, 'sess-1');
  await holding(bots, 'api-bot.daily');
  await closeTab(box, first.entry.tabId);
  const moved = await up(box);
  const address = nameOnLine(moved.typed[0]);
  assert.match(String(address), addressPattern('api-bot', 'daily'), `the first resume moved it, got: ${moved.typed[0]}`);
  await closeTab(box, moved.entry.tabId);

  const again = await up(box);

  assert.deepEqual(
    again.typed.map(systemless),
    [launchLine(box, `claude --remote-control --permission-mode auto -n ${address} ${memoryWords(bots, 'api-bot')} ${SYSTEM_FLAG} ${SYSTEM} --resume sess-1`, { bot: 'api-bot', session: 'daily' })],
    'the line carries the address the first resume gave it',
  );
  assert.equal((await sessionIn(bots, 'api-bot', 'daily')).address, address, 'and the book still holds it');
});

test('a resumed Codex session is given no name, and its book no address', async (t) => {
  // Unchanged by #319, and pinned beside it: Codex has no session name to be
  // reached at, so a resume with no address in the book gives it none.
  const box = await createSandbox(t);
  const { bots, first } = await started(box, 'codex');
  await reported(box, bots, first.entry.tabId, 'sess-1');
  await onRecord(box, 'codex', bots, 'sess-1');
  await closeTab(box, first.entry.tabId);

  const again = await up(box);

  const [line] = again.typed;
  assert.ok(line.includes('resume') && line.includes('sess-1'), `the run should have resumed, got: ${line}`);
  assert.equal(nameOnLine(line), undefined, `the line names nothing, got: ${line}`);
  const daily = await sessionIn(bots, 'api-bot', 'daily');
  assert.equal(Object.hasOwn(daily, 'address'), false, `and the book holds no address: ${JSON.stringify(daily)}`);
});

test('a hook report writes no address: a book holding the bare name keeps it', async (t) => {
  // Unchanged by #319, and pinned beside it: only a launch line the kit typed
  // can give a conversation a name, so only the kit's own launch writes one.
  // A report from the harness, whether it resumed the conversation or cleared
  // it, says nothing about the name it runs under.
  const box = await createSandbox(t);
  const { bots, first } = await started(box, 'claude');
  await reported(box, bots, first.entry.tabId, 'sess-1');
  await holding(bots, 'api-bot.daily');

  const resumed = await reported(box, bots, first.entry.tabId, 'sess-1', 'resume');
  const cleared = await reported(box, bots, first.entry.tabId, 'sess-2', 'clear');

  assert.equal(resumed.code, 0, resumed.stderr);
  assert.equal(cleared.code, 0, cleared.stderr);
  const daily = await sessionIn(bots, 'api-bot', 'daily');
  assert.equal(daily.session, 'sess-2', `the reports were written: ${JSON.stringify(daily)}`);
  assert.equal(daily.address, 'api-bot.daily', `and the address is as it was: ${JSON.stringify(daily)}`);
});

test('a session whose book holds the bare name gets an address of its own at its next fresh start', async (t) => {
  // The way out of the mailbox for a session from before #286: no conversation
  // to resume, so a new one, and a new conversation gets a new address.
  const box = await createSandbox(t);
  const { bots, first } = await started(box, 'claude');
  const book = await bookIn(bots, 'api-bot');
  book.sessions.daily.address = 'api-bot.daily';
  await writeFile(bookOf(bots, 'api-bot'), stringify(book));
  await closeTab(box, first.entry.tabId);

  const again = await up(box);

  const line = again.typed[0];
  assert.ok(!withoutSandbox(box, line).includes('--resume'), `a fresh start, got: ${line}`);
  assert.match(String(nameOnLine(line)), addressPattern('api-bot', 'daily'), `got: ${line}`);
  assert.equal((await sessionIn(bots, 'api-bot', 'daily')).address, nameOnLine(line), 'and the book holds what the line carried');
});

test('a session the book holds no id for comes up fresh, with its start prompt', async (t) => {
  // Nothing has ever reported for this session — the hook never ran, or the
  // book is new — so there is nothing to resume and the session starts over,
  // exactly as it did before this slice.
  const box = await createSandbox(t);
  const { first } = await started(box, 'codex');
  await closeTab(box, first.entry.tabId);

  const again = await up(box);

  assert.deepEqual(again.typed, [`${bareLaunch(box, 'codex', 'api-bot', 'daily')} -- '${PROMPT}'`]);
  assert.ok(!withoutSandbox(box, again.typed[0]).includes('resume'), `there is nothing to resume, got: ${again.typed[0]}`);
});

test('a session whose tab is still open is left alone, id in the book or not', async (t) => {
  const box = await createSandbox(t);
  const { bots, first } = await started(box, 'claude');
  await reported(box, bots, first.entry.tabId, 'sess-1');
  const soFar = (await box.orca.calls()).length;

  const again = await up(box);

  assert.equal(again.entry.tabId, first.entry.tabId, 'the same tab');
  assert.deepEqual(again.typed, first.typed, 'nothing new was typed into a session in the middle of its work');
  assert.deepEqual(
    orcaCallsOf((await box.orca.calls()).slice(soFar), 'terminal send'),
    [],
    'a live session is never sent anything, resume or no resume',
  );
});

test('--json says a tab was resumed, and says so only of the tabs it opened', async (t) => {
  const box = await createSandbox(t);
  const { bots, first } = await started(box, 'claude');
  assert.equal(first.entry.resumed, false, 'the first run started a fresh harness');

  await reported(box, bots, first.entry.tabId, 'sess-1');
  await onRecord(box, 'claude', bots, 'sess-1');
  await closeTab(box, first.entry.tabId);
  const again = await up(box);

  assert.equal(again.entry.created, true);
  assert.equal(again.entry.resumed, true, 'this one picked the conversation up again');
  assert.equal('promptReceived' in again.entry, false, 'and told it nothing, so it has nothing to report');
});

test('--json says a tab was not resumed when it started a fresh session', async (t) => {
  const box = await createSandbox(t);
  const { first } = await started(box, 'codex');
  await closeTab(box, first.entry.tabId);

  const again = await up(box);

  assert.equal(again.entry.created, true);
  assert.equal(again.entry.resumed, false, 'nothing was in the book to come back to');
  assert.equal(
    again.entry.promptReceived,
    false,
    'so it was given its duty, as a new session is, and there is something to report: nothing on record holds it yet',
  );
});

test('the plain report tells a session that came back from one that started over', async (t) => {
  // The person reading the output is deciding whether to go and look at the
  // tab. "It is carrying on where it left off" and "it started again from
  // nothing" are different pieces of news, and the two must not read alike.
  const box = await createSandbox(t);
  const { bots, first } = await started(box, 'claude');
  await reported(box, bots, first.entry.tabId, 'sess-1');
  await onRecord(box, 'claude', bots, 'sess-1');
  await closeTab(box, first.entry.tabId);
  const resumed = await box.run(['up', '--bots', 'bots', '--bot', 'api-bot']);

  const other = await createSandbox(t);
  const fresh = await started(other, 'claude');
  await closeTab(other, fresh.first.entry.tabId);
  const overAgain = await other.run(['up', '--bots', 'bots', '--bot', 'api-bot']);

  assert.equal(resumed.code, 0, resumed.stderr);
  assert.equal(overAgain.code, 0, overAgain.stderr);
  const said = (result, root) => result.stdout
    .split(root).join('<root>')
    .replaceAll(/\b(tab|term)_\d+\b/g, '<id>');
  assert.notEqual(
    said(resumed, box.root),
    said(overAgain, other.root),
    'a session that came back must not read like one that started over',
  );
  for (const result of [resumed, overAgain]) {
    assert.ok(!result.stdout.includes('undefined'), `nothing should be undefined, got: ${result.stdout}`);
  }
});

test('two sessions each come back as themselves', async (t) => {
  const box = await createSandbox(t);
  assert.equal((await box.run(['init', '--bots', 'bots', '--harness', 'claude'])).code, 0);
  assert.equal((await box.run(['bot', 'create', '--bots', 'bots', '--name', 'api-bot', '--harness', 'claude'])).code, 0);
  for (const name of ['daily', 'review']) {
    assert.equal((await box.run(['session', 'add', '--bots', 'bots', '--bot', 'api-bot', '--name', name])).code, 0);
  }
  const bots = box.path('bots');
  assert.equal((await box.run(['up', '--bots', 'bots', '--bot', 'api-bot'])).code, 0);

  const book = await sessionIn(bots, 'api-bot', 'daily');
  const review = await sessionIn(bots, 'api-bot', 'review');
  await reported(box, bots, book.tab, 'sess-daily');
  await onRecord(box, 'claude', bots, 'sess-daily');
  await reported(box, bots, review.tab, 'sess-review');
  await onRecord(box, 'claude', bots, 'sess-review');
  await box.orca.set({ terminals: [] });
  assert.equal((await box.run(['up', '--bots', 'bots', '--bot', 'api-bot'])).code, 0);

  const lines = Object.fromEntries((await tabsOfBot(box, bots, 'api-bot')).map((tab) => [tab.title, typedInto(tab)[0]]));
  assert.ok(lines['Api Bot daily'].includes('sess-daily'), `got: ${JSON.stringify(lines)}`);
  assert.ok(!lines['Api Bot daily'].includes('sess-review'), 'one session must never be given another\'s conversation');
  assert.ok(lines['Api Bot review'].includes('sess-review'), `got: ${JSON.stringify(lines)}`);
});

test('a resume keeps to the allowed Orca commands, and closes nothing', async (t) => {
  const box = await createSandbox(t);
  const { bots, first } = await started(box, 'codex', ['--prompt', PROMPT, '--work-dir', 'work/api']);
  await reported(box, bots, first.entry.tabId, 'sess-1');
  await onRecord(box, 'codex', bots, 'sess-1');
  await closeTab(box, first.entry.tabId);

  const again = await up(box);

  assert.ok(again.typed[0].includes('sess-1'), `the run should have resumed, got: ${again.typed[0]}`);
  assertOrcaCallsAllowed(await box.orca.calls());
});
