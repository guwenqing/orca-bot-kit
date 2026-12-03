// The fake Orca's `agent launch` and `agent list` (#870), held to what Orca
// 1.4.287 answered in the live probe of 2026-12-03 (helpers/fake-orca.js says
// it key for key). The agy tests rest on these: a fake that answered in
// another shape would pass a kit that the real Orca breaks.
//
// These are tests of the fake, not of the kit. They call the fake as the kit
// would, in a sandbox, and never the real Orca.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';

import { createSandbox } from './helpers/cli.js';
import { processesOf } from './helpers/fake-ps.js';

/** Call the fake Orca the way the kit would; the JSON it answered and its exit code. */
function ask(box, args) {
  const done = spawnSync(box.orca.cli, args, { cwd: box.cwd, env: box.env, encoding: 'utf8' });
  assert.equal(done.error, undefined, `the fake Orca should be runnable: ${done.error?.message}`);
  assert.equal(done.stderr, '', `the fake should not have complained: ${done.stderr}`);
  return { status: done.status, answer: JSON.parse(done.stdout) };
}

/** A project of Orca's at `home`, as `repo add` and `project setup-update` leave one. */
async function withProject(box, home, name = 'probe-870') {
  await box.orca.set({ setups: [{ id: 'setup_1', projectId: 'proj_1', hostId: 'local', repoId: 'repo_1', path: home, displayName: name, kind: 'folder' }] });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const launch = (home, ...more) => ['agent', 'launch', '--agent', 'antigravity', '--worktree', `path:${home}`, '--surface', 'terminal', ...more, '--prompt', 'say heron', '--json'];

test('the fake answers agent launch as Orca 1.4.287 did, and the new tab is listed with Orca\'s agent identity', async (t) => {
  const box = await createSandbox(t);
  const home = box.path('ws');
  await withProject(box, home);

  const { status, answer } = ask(box, launch(home, '--model', 'gemini-4-neon-xhigh'));

  assert.equal(status, 0);
  assert.equal(answer.ok, true);
  const { result } = answer;
  assert.deepEqual(Object.keys(result).sort(), ['operationId', 'outcome', 'placement', 'prompt', 'receipt', 'worktreeId']);
  assert.equal(result.outcome.kind, 'terminal');
  assert.deepEqual(result.receipt, { mode: 'terminal', preferred: 'terminal', reason: 'requested', detail: 'Started a terminal agent, as requested.' });
  assert.deepEqual(result.prompt, { delivery: 'submit', outcome: 'handed-to-terminal' });
  assert.match(result.placement.groupId, UUID);
  assert.equal(result.worktreeId, `repo_1::${home}`);
  const [tabId, leafId] = result.outcome.paneKey.split(':');
  assert.match(tabId, UUID, 'the pane key is <tabId>:<leafId>');
  assert.match(leafId, UUID);

  const { answer: listed } = ask(box, ['terminal', 'list', '--worktree', `path:${home}`, '--json']);
  assert.equal(listed.result.terminals.length, 1);
  const [terminal] = listed.result.terminals;
  assert.equal(terminal.handle, result.outcome.handle);
  assert.equal(terminal.tabId, tabId);
  assert.equal(terminal.leafId, leafId);
  assert.equal(terminal.title, 'agy');
  assert.equal(terminal.agentIdentity, 'antigravity');
  assert.equal(terminal.connected, true);
  assert.equal(terminal.writable, true);
  assert.equal(terminal.orphaned, false);
  assert.equal('startedBy' in terminal, false, 'the fake\'s own key is not in Orca\'s answer');
  assert.deepEqual((await box.orca.terminals())[0].typed, [], 'the fake types nothing for the kit: Orca types agy\'s line itself');
  assert.deepEqual((await box.orca.state()).agentLaunches, [{ handle: terminal.handle, tabId, agent: 'antigravity', model: 'gemini-4-neon-xhigh', prompt: 'say heron', worktreePath: home }]);
});

test('the fake lists the agent by its pane key with the session Orca has for it, and not once its tab is closed', async (t) => {
  const box = await createSandbox(t);
  const home = box.path('ws');
  await withProject(box, home);
  const { answer: launched } = ask(box, launch(home));

  const { answer } = ask(box, ['agent', 'list', '--worktree', `path:${home}`, '--json']);

  assert.equal(answer.ok, true);
  assert.equal(answer.result.truncated, false);
  assert.deepEqual(answer.result.hostScope, { hostIds: ['local'], omittedHostIds: [] });
  assert.equal(answer.result.agents.length, 1);
  const [agent] = answer.result.agents;
  assert.match(agent.orcaSessionId, UUID);
  assert.equal(agent.kind, 'terminal');
  assert.equal(agent.agent, 'antigravity');
  assert.equal(agent.paneKey, launched.result.outcome.paneKey);
  assert.equal(agent.workspace, 'probe-870');
  assert.equal(agent.hostId, 'local');
  assert.ok(['working', 'blocked', 'waiting', 'done'].includes(agent.state), `got: ${agent.state}`);
  assert.equal('handle' in agent, false, 'the fake\'s own keys are not in Orca\'s answer');

  const closed = ask(box, ['terminal', 'close', '--terminal', launched.result.outcome.handle, '--tab', '--json']);
  assert.equal(closed.answer.result.close.closeMode, 'tab');

  assert.deepEqual(ask(box, ['agent', 'list', '--worktree', `path:${home}`, '--json']).answer.result.agents, []);
});

test('with agentReports false the agent has no orcaSessionId until one is set', async (t) => {
  const box = await createSandbox(t);
  const home = box.path('ws');
  await withProject(box, home);
  await box.orca.set({ agentReports: false });
  ask(box, launch(home));

  const [agent] = ask(box, ['agent', 'list', '--json']).answer.result.agents;

  assert.equal('orcaSessionId' in agent, false);
});

test('the fake refuses a launch in a folder Orca has no project for, an agent it does not model, and an effort with no model; it takes one with no prompt', async (t) => {
  const box = await createSandbox(t);
  const home = box.path('ws');

  assert.equal(ask(box, launch(home)).answer.error.code, 'selector_not_found');
  await withProject(box, home);
  const other = ['agent', 'launch', '--agent', 'claude', '--worktree', `path:${home}`, '--surface', 'terminal', '--prompt', 'x', '--json'];
  assert.equal(ask(box, other).answer.error.code, 'invalid_argument');
  assert.equal(ask(box, launch(home, '--effort', 'high')).answer.error.code, 'invalid_argument');
  assert.deepEqual(await box.orca.terminals(), [], 'a refused launch makes no tab');
  assert.equal(ask(box, launch(home, '--model', 'm', '--effort', 'high')).answer.ok, true, 'the control: an effort with a model is taken');
  const bare = ['agent', 'launch', '--agent', 'antigravity', '--worktree', `path:${home}`, '--surface', 'terminal', '--json'];
  assert.equal(ask(box, bare).answer.ok, true, 'a launch with no --prompt is taken, as Orca\'s usage gives --prompt as optional');
  assert.equal((await box.orca.state()).agentLaunches.at(-1).prompt, undefined, 'and records no prompt');
});

test('the fake ps finds agy in front of a tab Orca launched agy in', async (t) => {
  const box = await createSandbox(t);
  const home = box.path('ws');
  await withProject(box, home);
  ask(box, launch(home));
  const state = await box.orca.state();

  const front = processesOf(state, state.terminals[0], path.join(box.root, 'orca-fake')).at(-1);

  assert.equal(front.comm, 'agy');
  assert.equal(front.tpgid, front.pid, 'agy is in front');
});

test('garbage with since: agent launch leaves a list before the launch as JSON and answers the list after it with no JSON', async (t) => {
  const box = await createSandbox(t);
  const home = box.path('ws');
  await withProject(box, home);
  await box.orca.set({ garbage: { command: 'agent list', since: 'agent launch', text: 'half an answer' } });
  const list = ['agent', 'list', '--worktree', `path:${home}`, '--json'];

  const before = ask(box, list);
  assert.equal(before.status, 0);
  assert.deepEqual(before.answer.result.agents, [], 'before the launch, the list is JSON, with no agent');

  assert.equal(ask(box, launch(home)).answer.ok, true);

  const after = spawnSync(box.orca.cli, list, { cwd: box.cwd, env: box.env, encoding: 'utf8' });
  assert.equal(after.stdout, 'half an answer', 'after the launch, the list answers the garbage');
});
