// What the agy tests share (#870, R1 of requests/agy-through-orca/request.md):
// a fake `agy` that must never run, and reading what the kit asked Orca to
// start for an agy session.
//
// The kit never runs agy. It asks Orca to start an agy session with
//
//   orca agent launch --agent antigravity --surface terminal
//        --worktree path:<the bot's home> [--model <m>] [--effort <e>]
//        --prompt <the start prompt> --json
//
// and Orca makes the tab and types agy's own line into it
// (helpers/fake-orca.js, `agent launch`). It closes one with
// `orca terminal close --terminal <handle> --tab`.
//
// The fake `agy` is helpers/cli.js `fakeProgram`, in the sandbox's `bin`,
// which is first on the sandbox's PATH: any call of `agy` that a run of the
// kit makes finds it before any other, and it writes the call down. Nothing
// here runs it, and no test may: a test that ran it would prove nothing, and a
// test that ran it where the fake is not would reach the real one.
//
// Nothing here reads or writes a file of agy's.

import assert from 'node:assert/strict';
import { access, constants } from 'node:fs/promises';
import path from 'node:path';

import { botHomeOf, fakeProgram, orcaCallsOf, orcaFlag, orcaFlags, sessionIn, tabsOfBot } from './cli.js';

/** The name Orca knows agy by, in `agent launch --agent` and in `agentIdentity`. */
export const ANTIGRAVITY = 'antigravity';

/** A start prompt, with nothing in it a shell would read. */
export const PROMPT = 'Read your AGENTS.md and keep the queue moving.';

/** A model and an effort for agy sessions: made up, not one of the kit's defaults. */
export const MODEL = 'gemini-4-neon';
export const EFFORT = 'xhigh';

/**
 * Put the fake `agy` first on the sandbox's PATH, and check it is there and
 * runnable, without running it. Answers the fake: `calls()` is every call any
 * run of the kit made to it.
 */
export async function fakeAgy(box) {
  const agy = await fakeProgram(box, 'agy');
  const bin = path.join(box.root, 'bin');
  assert.equal(box.env.PATH.split(path.delimiter)[0], bin, 'the premise: the sandbox\'s bin is first on its PATH');
  await access(path.join(bin, 'agy'), constants.X_OK);
  return agy;
}

/** B9: the fake `agy` was never called, by anything the kit ran. */
export async function assertAgyNeverRan(agy) {
  const calls = await agy.calls();
  assert.deepEqual(calls.map((call) => call.args), [], `the kit never runs agy, and agy was run: ${JSON.stringify(calls.map((call) => ({ args: call.args, cwd: call.cwd })))}`);
}

/** The Orca calls since the first `from`. */
export const callsSince = async (box, from) => (await box.orca.calls()).slice(from);

/** How many calls the fake Orca has had so far. */
export const callCount = async (box) => (await box.orca.calls()).length;

/** Every `agent launch` among `calls`. */
export const launchesIn = (calls) => orcaCallsOf(calls, 'agent launch');

/** The flags an `agent launch` carries and the values the kit gave them. */
export function launchOf(call) {
  return {
    flags: orcaFlags(call),
    agent: orcaFlag(call, '--agent'),
    surface: orcaFlag(call, '--surface'),
    worktree: orcaFlag(call, '--worktree'),
    model: orcaFlag(call, '--model'),
    effort: orcaFlag(call, '--effort'),
    prompt: orcaFlag(call, '--prompt'),
  };
}

/**
 * The flags a launch carries, with a model, an effort and a prompt or without
 * them, sorted as `orcaFlags` sorts them. A session with no start prompt, such
 * as Bot Father's daily as init writes it, is launched with no --prompt.
 */
export const launchFlags = ({ model = false, effort = false, prompt = true } = {}) => [
  '--agent', '--json', '--surface', '--worktree',
  ...(prompt ? ['--prompt'] : []), ...(model ? ['--model'] : []), ...(effort ? ['--effort'] : []),
].sort();

/**
 * One launch of an agy session of `bot`: exactly the flags it should carry,
 * agent antigravity on a terminal surface, in the bot's home. `prompt: false`
 * is a session with no start prompt, launched with no --prompt. Answers what
 * it was given.
 */
export function assertAgyLaunch(call, bots, bot, { model, effort, prompt = true } = {}) {
  const launch = launchOf(call);
  assert.deepEqual(
    launch.flags,
    launchFlags({ model: model !== undefined, effort: effort !== undefined, prompt }),
    `the launch carries --agent, --surface, --worktree${prompt ? ', --prompt' : ''} and --json${model === undefined ? '' : ', --model'}${effort === undefined ? '' : ', --effort'}, and nothing else, got: ${JSON.stringify(call.args)}`,
  );
  assert.equal(launch.agent, ANTIGRAVITY, `got: ${JSON.stringify(call.args)}`);
  assert.equal(launch.surface, 'terminal', `got: ${JSON.stringify(call.args)}`);
  assert.equal(launch.worktree, `path:${botHomeOf(bots, bot)}`, `in the bot's home, got: ${JSON.stringify(call.args)}`);
  if (model !== undefined) assert.equal(launch.model, model, `got: ${JSON.stringify(call.args)}`);
  if (effort !== undefined) assert.equal(launch.effort, effort, `got: ${JSON.stringify(call.args)}`);
  return launch;
}

/** What the fake Orca carried out for each `agent launch`, in order: { handle, tabId, agent, model, effort, prompt, worktreePath }. */
export const agentLaunches = async (box) => (await box.orca.state()).agentLaunches ?? [];

/** The agent Orca runs in the terminal `handle`, as the fake keeps it, or undefined. */
export const agentIn = async (box, handle) => ((await box.orca.state()).agents ?? []).find((agent) => agent.handle === handle);

/** The tab the book gives a session, and Orca's own record of it. */
export async function liveTab(box, bots, bot, name) {
  const entry = await sessionIn(bots, bot, name);
  assert.equal(typeof entry?.tab, 'string', `the book should hold a tab for ${bot}/${name}, got: ${JSON.stringify(entry)}`);
  const terminal = (await tabsOfBot(box, bots, bot)).find((one) => one.tabId === entry.tab);
  assert.ok(terminal, `Orca should have ${bot}/${name}'s tab ${entry.tab}`);
  return terminal;
}

/**
 * The environment of a command run in an agy session's own tab: Orca's
 * variables for that tab, and nothing of the kit's, since the kit typed no
 * launch line there.
 */
export const inAgyTab = (box, terminal) => ({ ...box.env, ORCA_TAB_ID: terminal.tabId, ORCA_TERMINAL_HANDLE: terminal.handle });

/** `obk <args>` that must work. */
export async function ok(box, args, options = {}) {
  const result = await box.run(args, options);
  assert.equal(result.code, 0, `obk ${args.join(' ')} should have worked:\n${result.stdout}${result.stderr}`);
  return result;
}

/** A refusal in plain words: a non-zero exit, something said, no crash. Answers what it said. */
export function assertPlainRefusal(result, what = 'this') {
  const said = result.stdout + result.stderr;
  assert.notEqual(result.code, 0, `${what} should have been refused, got exit 0:\n${said}`);
  assert.notEqual(said.trim(), '', `${what}: a refusal with nothing said is no use to anybody`);
  assert.ok(!/^\s+at /m.test(said), `${what}: expected a message, got a crash:\n${said}`);
  return said;
}

/**
 * It names agy, by its command's name or by Antigravity: agy as a word of its
 * own, not inside another name such as a bot called agy-bot.
 */
export const NAMES_AGY = /(?<![\w-])agy(?![\w-])|antigravity/i;

/**
 * A typed line that runs agy or names Antigravity: agy as a command word, at
 * the start, after a space, `;`, `&`, `|`, `(` or a backquote, bare or at the
 * end of a path, and ending there. A name that only holds agy, such as the bot
 * agy-bot, its folder bots/agy-bot/ or its address agy-bot.review, is no
 * command.
 */
export const RUNS_AGY = /(?:^|[\s;&|(`])(?:[\w.~-]*\/)*agy(?=$|[\s;&|)`'"])|antigravity/i;

/** Every `terminal send` so far, by tab id: what the kit typed into each tab. */
export async function typedByTab(box) {
  return Object.fromEntries((await box.orca.terminals()).map((terminal) => [terminal.tabId, (terminal.typed ?? []).map((one) => one.text)]));
}
