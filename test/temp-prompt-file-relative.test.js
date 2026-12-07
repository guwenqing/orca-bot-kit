// A relative --prompt-file path given to `obk temp make` is read against the
// folder the command runs in (#895).
//
//   obk temp make --bots <path> --name <session> --prompt-file <path>
//
// The make reads the file once and keeps its text as the made session's task
// (#758). A relative path is read against the current working folder of the
// `obk temp make` process, as most commands read a path, and not against the
// bot's home folder. An absolute path works as before, whatever the current
// folder is. Pinned here:
//
//   - A1: run from a folder X, a relative path gives the task from X's file,
//     also when the bot home holds a file at the same relative path with other
//     text;
//   - A2: a relative path whose file is only under the bot home is refused:
//     a non-zero exit, nothing made, and the refusal names the path it tried
//     under the current folder;
//   - A3: an absolute path still works, run from a folder that is neither the
//     bot home nor the file's folder.
//
// Not pinned here, and not changed by #895: `prompt_file` in sessions.yaml,
// `session add --prompt-file` and `session change --prompt-file`, and a role's
// own prompt file in temp_roles. Those stay read against the bot home.
//
// The fleet is the one in helpers/temp-roles.js: temp-bot on Codex, its
// planner on Claude Code, brought up. Every run is in the sandbox
// (helpers/cli.js): its own HOME, a fake Orca, and fake harnesses on its own
// PATH. Nothing here reaches the real Orca, a real harness, or anything
// outside the sandbox.

import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import {
  botHomeOf,
  createSandbox,
  fakeProgram,
  orcaCallsOf,
  sh,
  typedInto,
} from './helpers/cli.js';
import { BOT, entryIn, fleet, inTab, liveTab, make, world } from './helpers/temp-roles.js';

/** The task the file under the current folder holds: the one the session must get. */
const HERE_TASK = `Check the release notes against the changelog.

- every entry
- every link`;

/** The task a file at the same relative path under the bot home holds: not the one. */
const HOME_TASK = 'Rewrite the README from the top, and push it.';

/** The relative path the maker gives. */
const REL = path.join('tasks', 'scout.md');

/** Write `text` into `file`, its folders made as needed. */
async function put(file, text) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${text}\n`);
}

/** `obk temp make`, run in `terminal`'s tab, from the folder `cwd`, with the bots folder by its full path. */
const makeFrom = (box, terminal, cwd, bots, args) => box.run(
  ['temp', 'make', '--bots', bots, ...args],
  { cwd, env: inTab(box, terminal) },
);

/** The one launch line typed into a session's current tab. */
async function lineOf(box, bots, name) {
  const typed = typedInto(await liveTab(box, bots, name));
  assert.equal(typed.length, 1, `one launch line is typed into ${name}'s tab, got: ${JSON.stringify(typed)}`);
  return typed[0];
}

/** The start prompt a shell running `line` hands the fake harness: its last argument. */
async function promptOf(box, line, harness) {
  const fake = await fakeProgram(box, harness, {});
  const before = (await fake.calls()).length;
  const ran = await sh(line, { cwd: box.cwd, env: box.env });
  assert.equal(ran.code, 0, `the line should run: ${line}\n${ran.stderr}`);
  const calls = await fake.calls();
  assert.equal(calls.length, before + 1, `the line should start the harness once, got: ${line}`);
  return calls.at(-1).args.at(-1);
}

/** A start prompt that is `task`, whole, with the work-dir note a blank line below it, and not `other`. */
function assertTask(prompt, task, other, workDir) {
  assert.equal(typeof prompt, 'string', `the launch line should end with the start prompt, got: ${JSON.stringify(prompt)}`);
  assert.ok(prompt.startsWith(`${task}\n\n`), `the task is the text of the file under the current folder, whole, got: ${JSON.stringify(prompt)}`);
  assert.ok(prompt.includes(workDir), `the note names the work dir ${workDir}, got: ${JSON.stringify(prompt)}`);
  if (other !== undefined) assert.ok(!prompt.includes(other), `the bot home's file is not the task, got: ${JSON.stringify(prompt)}`);
}

test('A1 run from the maker\'s work dir, a relative --prompt-file gives the task from that folder, not from the bot home\'s file at the same path', async (t) => {
  const box = await createSandbox(t);
  const { bots, planner } = await fleet(box, { roles: false });
  const home = botHomeOf(bots, BOT);
  const here = path.join(home, 'work', 'planner');
  await put(path.join(here, REL), HERE_TASK);
  await put(path.join(home, REL), HOME_TASK);

  const result = await makeFrom(box, planner, here, bots, ['--name', 'scout', '--prompt-file', REL]);

  assert.equal(result.code, 0, `the make from ${here} should work:\n${result.stdout}${result.stderr}`);
  const prompt = await promptOf(box, await lineOf(box, bots, 'scout'), 'claude');
  assertTask(prompt, HERE_TASK, HOME_TASK, path.join(home, 'work', 'scout'));
});

test('A1 run from a folder outside the bots folder, a relative --prompt-file gives the task from that folder, not from the bot home', async (t) => {
  // The sandbox's working folder holds the bots folder; it is not the bot home.
  const box = await createSandbox(t);
  const { bots, planner } = await fleet(box, { roles: false });
  const home = botHomeOf(bots, BOT);
  await put(path.join(box.cwd, REL), HERE_TASK);
  await put(path.join(home, REL), HOME_TASK);

  const result = await make(box, planner, ['--name', 'scout', '--prompt-file', REL]);

  assert.equal(result.code, 0, `the make from ${box.cwd} should work:\n${result.stdout}${result.stderr}`);
  const prompt = await promptOf(box, await lineOf(box, bots, 'scout'), 'claude');
  assertTask(prompt, HERE_TASK, HOME_TASK, path.join(home, 'work', 'scout'));
});

test('A2 a relative --prompt-file whose file is only under the bot home is refused, nothing is made, and the refusal names the path under the current folder', async (t) => {
  const box = await createSandbox(t);
  const { bots, planner } = await fleet(box, { roles: false });
  const home = botHomeOf(bots, BOT);
  const here = path.join(home, 'work', 'planner');
  await mkdir(here, { recursive: true });
  await put(path.join(home, REL), HOME_TASK);
  const before = await world(box, bots);
  const from = (await box.orca.calls()).length;

  const result = await makeFrom(box, planner, here, bots, ['--name', 'scout', '--prompt-file', REL]);

  const said = `${result.stdout}${result.stderr}`;
  assert.notEqual(result.code, 0, `the make should be refused, got:\n${said}`);
  assert.ok(!/^\s+at /m.test(said), `expected a message, got a crash:\n${said}`);
  const tried = path.join(here, REL);
  assert.ok(said.includes(tried), `the refusal names the path it tried, ${tried}, got:\n${said}`);
  assert.equal(await entryIn(bots, 'scout'), undefined, 'scout is not in bot.yaml');
  assert.deepEqual(orcaCallsOf((await box.orca.calls()).slice(from), 'terminal create'), [], 'no tab was opened');
  assert.deepEqual(await world(box, bots), before, 'bot.yaml, the book and Orca are as they were');
});

test('A3 an absolute --prompt-file still gives the task, run from a folder that is neither the bot home nor the file\'s folder', async (t) => {
  const box = await createSandbox(t);
  const { bots, planner } = await fleet(box, { roles: false });
  const home = botHomeOf(bots, BOT);
  const file = path.join(box.tmp, 'scratch', 'task.md');
  await put(file, HERE_TASK);
  const elsewhere = path.join(box.root, 'elsewhere');
  await mkdir(elsewhere, { recursive: true });

  const result = await makeFrom(box, planner, elsewhere, bots, ['--name', 'scout', '--prompt-file', file]);

  assert.equal(result.code, 0, `the make from ${elsewhere} should work:\n${result.stdout}${result.stderr}`);
  const prompt = await promptOf(box, await lineOf(box, bots, 'scout'), 'claude');
  assertTask(prompt, HERE_TASK, undefined, path.join(home, 'work', 'scout'));
});
