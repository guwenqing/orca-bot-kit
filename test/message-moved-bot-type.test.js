// A letter to a moved bot goes as one the bot can answer (#919).
//
// Orca gives each letter a type. A bot that Orca's own bot feature serves can
// answer a letter of type `handoff` or `question` with `orca orchestration
// reply`; a `status` letter is "for your information", and Orca refuses the
// reply to it (read in the code of Orca 1.4.306, not seen live). obk sent every
// letter as `status`, so a bot with `moved:` in its bot.yaml could read a
// letter from an obk session and not answer it. Now, for such a bot:
//
//   message send   gives Orca `--type handoff`, for the bot named alone, for a
//                  session with an open chat of its name, and for the first
//                  long-lived session in the Home Chat.
//   the road       in the plain answer of `message to` and of `message send`
//                  has `--type handoff` too, so that a copy of it sends the
//                  same kind of letter.
//
// A letter to a session of a bot with no `moved:` stays `status`. The address,
// the chat, the sender, the subject, the body, the thread, the JSON answers and
// the refusals are as they were: test/message-moved-bot.test.js,
// test/message-moved-session-chat.test.js and test/message-moved-bot-id.test.js
// have those rules.
//
// Everything runs through the CLI on a sandboxed bots folder, against the fake
// Orca, which keeps the type of each letter and refuses no reply itself.

import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import test from 'node:test';
import { parse, stringify } from 'yaml';

import { createSandbox, sessionIn } from './helpers/cli.js';
import { addSession } from './helpers/permissions.js';
import { botYamlOf } from './helpers/skills.js';

/**
 * A bots folder with `writer` (Claude, session `daily`), `mover` (Codex,
 * sessions `daily`, the first, and `night`) and `stayer` (Codex, session
 * `daily`), all brought up. Then `mover` is handed to Orca's own bot with
 * `moved:`, and that bot has one open chat, `night`.
 */
async function fleetIn(box) {
  assert.equal((await box.run(['init', '--bots', 'bots', '--harness', 'claude'])).code, 0);
  for (const [bot, harness, sessions] of [['writer', 'claude', ['daily']], ['mover', 'codex', ['daily', 'night']], ['stayer', 'codex', ['daily']]]) {
    const made = await box.run(['bot', 'create', '--bots', 'bots', '--name', bot, '--harness', harness]);
    assert.equal(made.code, 0, made.stderr);
    for (const name of sessions) {
      const added = await addSession(box, { bot, name });
      assert.equal(added.code, 0, added.stderr);
    }
  }
  const brought = await box.run(['up', '--bots', 'bots']);
  assert.equal(brought.code, 0, brought.stderr);
  const bots = box.path('bots');
  const file = botYamlOf(bots, 'mover');
  const moved = { since: '2026-12-01', by: 'the fleet manager', reason: 'Orca\'s own bot serves it now' };
  await writeFile(file, stringify({ ...parse(await readFile(file, 'utf8')), moved }));
  await box.orca.set({ botChats: { mover: [{ id: 'chat-night', title: 'night' }] } });
  return bots;
}

/** One `obk message` command from writer/daily that goes through: its stdout. */
async function message(box, command, to, args = []) {
  const result = await box.run(['message', command, '--bots', 'bots', '--to', to, '--from', 'writer/daily', ...args]);
  assert.equal(result.code, 0, `message ${command} to ${to} should go through, got:\n${result.stdout}${result.stderr}`);
  return result.stdout;
}

const LETTER = ['--subject', 'the API bot is stuck', '--text', 'It cannot reach the staging host.'];

/** The mailbox address of one session, as a send writes it. */
const addressOfMailbox = async (bots, bot) => `run:${(await sessionIn(bots, bot, 'daily')).mailbox}`;

/**
 * The road a plain answer prints: the address, the chat and the type of its
 * `orca orchestration send`, in whatever order. The line's own punctuation
 * after the command is not part of it.
 */
function roadPrinted(stdout) {
  const road = /\borca orchestration send((?: --[a-z-]+ \S+)+)/.exec(stdout);
  assert.ok(road, `the plain answer should print Orca's road, got: ${stdout}`);
  const flags = Object.fromEntries([...road[1].matchAll(/ --([a-z-]+) (\S+)/g)].map(([, flag, value]) => [flag, value.replace(/[:.,;]+$/, '')]));
  return { to: flags.to, chat: flags.chat, type: flags.type };
}

test('message send: every letter to a moved bot goes as a handoff, which the bot can answer, and the rest of the letter is as before', async (t) => {
  const box = await createSandbox(t);
  const bots = await fleetIn(box);

  await message(box, 'send', 'mover', [...LETTER, '--thread', 'thread-7']);
  await message(box, 'send', 'mover/night', LETTER);
  await message(box, 'send', 'mover/daily', LETTER);

  const letters = await box.orca.messages();
  assert.deepEqual(
    letters.map(({ to, chat, type }) => ({ to, chat, type })),
    [
      { to: 'bot:mover', chat: undefined, type: 'handoff' },
      { to: 'bot:mover', chat: 'chat-night', type: 'handoff' },
      { to: 'bot:mover', chat: undefined, type: 'handoff' },
    ],
    'the bot alone, the session with a chat of its name, and the first session in the Home Chat',
  );
  const from = await addressOfMailbox(bots, 'writer');
  const rest = { from, subject: 'the API bot is stuck', body: 'It cannot reach the staging host.', priority: 'normal' };
  assert.deepEqual(
    letters.map(({ from: sender, subject, body, priority, threadId }) => ({ from: sender, subject, body, priority, threadId })),
    [{ ...rest, threadId: 'thread-7' }, { ...rest, threadId: null }, { ...rest, threadId: null }],
  );
});

test('the road that message to and message send print for a moved bot says --type handoff, beside its address and its chat', async (t) => {
  const box = await createSandbox(t);
  await fleetIn(box);

  const printed = {};
  for (const to of ['mover', 'mover/night', 'mover/daily']) {
    printed[`to ${to}`] = roadPrinted(await message(box, 'to', to));
    printed[`send ${to}`] = roadPrinted(await message(box, 'send', to, LETTER));
  }

  const home = { to: 'bot:mover', chat: undefined, type: 'handoff' };
  const night = { to: 'bot:mover', chat: 'chat-night', type: 'handoff' };
  assert.deepEqual(printed, {
    'to mover': home,
    'send mover': home,
    'to mover/night': night,
    'send mover/night': night,
    'to mover/daily': home,
    'send mover/daily': home,
  });
});

test('contrast: beside a moved bot, a letter to an obk session stays a status, and the JSON answers for the moved bot have the keys they had', async (t) => {
  const box = await createSandbox(t);
  const bots = await fleetIn(box);

  const toStayer = await message(box, 'to', 'stayer/daily');
  const sentStayer = await message(box, 'send', 'stayer/daily', LETTER);

  const letters = await box.orca.messages();
  assert.deepEqual(letters.map(({ to, type }) => ({ to, type })), [{ to: await addressOfMailbox(bots, 'stayer'), type: 'status' }]);
  for (const said of [toStayer, sentStayer]) assert.ok(!said.includes('handoff'), `no handoff for an obk session, got: ${said}`);

  const road = { bots, to: { bot: 'mover', session: 'night' }, transport: 'orca', address: 'bot:mover', moved: true, chat: 'chat-night' };
  assert.deepEqual(JSON.parse(await message(box, 'to', 'mover/night', ['--json'])), {
    ...road, from: { bot: 'writer', session: 'daily', harness: 'claude' },
  });
  const { id, ...sent } = JSON.parse(await message(box, 'send', 'mover/night', [...LETTER, '--json']));
  assert.deepEqual(sent, { ...road, from: { bot: 'writer', session: 'daily' }, subject: 'the API bot is stuck', sent: true });
  assert.equal(id, (await box.orca.messages()).at(-1).id, 'the id of the letter Orca took');
});
