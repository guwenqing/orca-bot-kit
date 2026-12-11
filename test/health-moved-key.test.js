// `obk health` takes `moved` as a key of bot.yaml it knows (#904).
//
// A bot that Orca's own bot feature serves holds `moved: { since, by, reason }`
// at the top of its bot.yaml, written by a person or a fleet manager. Health
// names every top-level key it does not know (test/health-unknown-keys.test.js);
// `moved` is not one of those. Nothing is asked of health for a malformed
// `moved:`, so nothing here pins it.
//
// Through the CLI on a sandboxed bots folder, against the fake Orca, the way
// test/health-unknown-keys.test.js does.

import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import test from 'node:test';
import { parse, stringify } from 'yaml';

import { createSandbox } from './helpers/cli.js';
import { botYamlOf } from './helpers/skills.js';

/** A bots folder with Bot Father, and `bot` with one session, all brought up. */
async function fleetWith(box, bot) {
  assert.equal((await box.run(['init', '--bots', 'bots', '--harness', 'claude'])).code, 0);
  const made = await box.run(['bot', 'create', '--bots', 'bots', '--name', bot, '--harness', 'claude']);
  assert.equal(made.code, 0, made.stderr);
  const added = await box.run(['session', 'add', '--bots', 'bots', '--bot', bot, '--name', 'daily']);
  assert.equal(added.code, 0, added.stderr);
  const up = await box.run(['up', '--bots', 'bots']);
  assert.equal(up.code, 0, up.stderr);
  return box.path('bots');
}

/** Change one bot's `bot.yaml`, which is the user's file and theirs to edit. */
async function editBotYaml(bots, bot, change) {
  const file = botYamlOf(bots, bot);
  const doc = parse(await readFile(file, 'utf8')) ?? {};
  await writeFile(file, stringify(change(doc) ?? doc));
}

/** The health check's JSON answer. */
async function found(box) {
  const result = await box.run(['health', '--bots', 'bots', '--json']);
  assert.equal(result.stderr, '', `a health run reports on stdout, and put this on stderr: ${result.stderr}`);
  try {
    return JSON.parse(result.stdout);
  } catch (error) {
    return assert.fail(`--json should print JSON and nothing else, got: ${result.stdout} (${error.message})`);
  }
}

const show = (value) => JSON.stringify(value, null, 2);

/** The findings whose sentence names `key` as a word ("removed" does not name "moved"). */
const naming = (answer, key) => answer.found.filter((one) => typeof one.says === 'string' && new RegExp(`\\b${key}\\b`).test(one.says));

test('health gives no unknown-key finding for a valid moved:, and still names a key it does not know beside it', async (t) => {
  // The unknown key beside it is the contrast: it shows health read this very
  // file and named what it did not know there, so the silence about `moved` is
  // the kit knowing the key and not the file going unread.
  const box = await createSandbox(t);
  const bots = await fleetWith(box, 'mover');
  await editBotYaml(bots, 'mover', (doc) => {
    doc.moved = { since: '2026-12-01', by: 'the fleet manager', reason: 'Orca\'s own bot serves it now' };
    doc.shifted = 'yes';
  });

  const answer = await found(box);

  assert.ok(Array.isArray(answer.found), `the answer should carry a list of findings, got: ${show(answer)}`);
  const shifted = naming(answer, 'shifted');
  assert.equal(shifted.length, 1, `the unknown key beside it is still named, got: ${show(answer.found)}`);
  assert.equal(shifted[0].kind, 'config');
  assert.equal(shifted[0].where, botYamlOf(bots, 'mover'));
  // Any other config finding about this file is one about `moved`. Matched this
  // way, not by the word: once the kit knows `moved`, the finding about
  // `shifted` may list it among the keys a bot's file can have.
  const others = answer.found.filter((one) => one.kind === 'config' && one.bot === 'mover' && !shifted.includes(one));
  assert.deepEqual(others, [], `moved is a key the kit knows, got: ${show(answer.found)}`);
});
