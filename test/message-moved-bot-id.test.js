// A moved bot's Orca bot is named by its id (#915, R1 of request moved-bot-id,
// which amends KIT-57).
//
// Orca finds a bot by its id or by its display name, and by nothing else. Its
// owner chooses the display name, so it need not be the bot's name in the fleet:
// the Orca bot of `bot-father` was "Bot Father", and Orca refused every road obk
// gave to `bot:bot-father`. R1, for a bot whose bot.yaml has `moved:`:
//
//   the id         `id` in ~/.orca/bots/<bot>/bot.json, where <bot> is the bot's
//                  name in the fleet, whatever display name the bot has in Orca.
//   message to     answers `bot:<id>`, and reads the chats with
//                  `orca bot chats --bot <id> --json`.
//   message send   posts to `bot:<id>`.
//   no such file, or no id in it
//                  both use the fleet's name, as before: `bot:<bot>`, `--bot <bot>`.
//   obk only reads that file, and makes or renames no Orca bot.
//
// Which chat a session gets, and when both commands refuse, is as it was:
// test/message-moved-session-chat.test.js has those rules, and
// test/message-moved-bot.test.js the ones of `moved:` itself. Neither has a
// bot.json, so both run on the fleet's name.
//
// Everything runs through the CLI on a sandboxed bots folder and HOME, against
// the fake Orca told which bots it has (helpers/fake-orca.js, `orcaBots`), so a
// name Orca would not find is refused here as Orca refuses it.

import assert from 'node:assert/strict';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { parse, stringify } from 'yaml';

import {
  assertRefused,
  createSandbox,
  orcaCallsOf,
  orcaCommand,
  orcaFlag,
  sessionIn,
  snapshot,
} from './helpers/cli.js';
import { addSession } from './helpers/permissions.js';
import { botYamlOf } from './helpers/skills.js';

/** A valid `moved:` map, as a person or a fleet manager writes it. */
const MOVED = { since: '2026-12-01', by: 'the fleet manager', reason: 'Orca\'s own bot serves it now' };

/** The id of mover's Orca bot, and of another bot that Orca has beside it. */
const ID = '5d0c2f0e-6f0b-4a57-9a43-0d7f3f1f2b11';
const OTHER_ID = 'c1b7a9d4-2e35-4c86-8f10-9b6e5d4c3a22';

/**
 * A bots folder with `writer` (Claude, session `daily`) and `mover` (Codex,
 * sessions `daily`, the first, and `night`), all brought up, and `mover` then
 * handed to Orca's own bot with `moved:`.
 */
async function fleetIn(box) {
  assert.equal((await box.run(['init', '--bots', 'bots', '--harness', 'claude'])).code, 0);
  for (const [bot, harness, sessions] of [['writer', 'claude', ['daily']], ['mover', 'codex', ['daily', 'night']]]) {
    const made = await box.run(['bot', 'create', '--bots', 'bots', '--name', bot, '--harness', harness]);
    assert.equal(made.code, 0, made.stderr);
    for (const name of sessions) {
      const added = await addSession(box, { bot, name });
      assert.equal(added.code, 0, added.stderr);
    }
  }
  const brought = await box.run(['up', '--bots', 'bots']);
  assert.equal(brought.code, 0, brought.stderr);
  await setMoved(box, MOVED);
  return box.path('bots');
}

/** Write mover's `moved:` key, or take it away with undefined. */
async function setMoved(box, moved) {
  const file = botYamlOf(box.path('bots'), 'mover');
  const doc = parse(await readFile(file, 'utf8'));
  if (moved === undefined) delete doc.moved;
  else doc.moved = moved;
  await writeFile(file, stringify(doc));
}

/** The folder Orca keeps one of its bots in, and its bot.json. */
const orcaFolderOf = (box, folder) => path.join(box.home, '.orca', 'bots', folder);
const botJsonOf = (box, folder) => path.join(orcaFolderOf(box, folder), 'bot.json');

/** Orca's bot.json in `folder`, with the keys Orca 1.4.306 gives it. */
async function writeBotJson(box, folder, { id, name }) {
  await mkdir(orcaFolderOf(box, folder), { recursive: true });
  await writeFile(botJsonOf(box, folder), `${JSON.stringify({ id, name, agent: 'codex', avatar: null, members: [] }, null, 2)}\n`);
}

/**
 * The Orca of the issue: mover's bot is in the folder `mover` and has the
 * display name "The Mover", so Orca finds no bot by the name `mover`. Orca has
 * one more bot, `test`. `chats` are the open chats of mover's bot.
 */
async function orcaWithTheMover(box, chats = []) {
  await writeBotJson(box, 'test', { id: OTHER_ID, name: 'test' });
  await writeBotJson(box, 'mover', { id: ID, name: 'The Mover' });
  await box.orca.set({
    orcaBots: [{ id: OTHER_ID, name: 'test' }, { id: ID, name: 'The Mover' }],
    botChats: { [ID]: chats },
  });
}

/** `obk message to`, plain. */
const plainTo = (box, to) => box.run(['message', 'to', '--bots', 'bots', '--to', to, '--from', 'writer/daily']);

/** `obk message to` with --json: exit 0, and of its answer the road, with the chat when there is one. */
async function roadTo(box, to) {
  const result = await box.run(['message', 'to', '--bots', 'bots', '--to', to, '--from', 'writer/daily', '--json']);
  assert.equal(result.code, 0, `message to ${to} should answer, got:\n${result.stdout}${result.stderr}`);
  const { transport, address, chat } = JSON.parse(result.stdout);
  return { transport, address, ...(chat === undefined ? {} : { chat }) };
}

/** `obk message send` from writer/daily. */
const send = (box, to) => box.run([
  'message', 'send', '--bots', 'bots', '--to', to, '--from', 'writer/daily', '--subject', 'the API bot is stuck', '--text', 'It cannot reach the staging host.',
]);

/** `obk message send` that goes through. */
async function sendOk(box, to) {
  const result = await send(box, to);
  assert.equal(result.code, 0, `message send to ${to} should go through, got:\n${result.stdout}${result.stderr}`);
}

/** Where every letter Orca took went, oldest first: its address, and its chat when it names one. */
const lettersIn = async (box) => (await box.orca.messages()).map(({ to, chat }) => ({ to, ...(chat === undefined ? {} : { chat }) }));

/** The bot every `bot chats` call so far named, each once. */
const botsListed = async (box) => [...new Set(orcaCallsOf(await box.orca.calls(), 'bot chats').map((call) => orcaFlag(call, '--bot')))];

/** The mailbox address of one session, as a send writes it. */
const addressOfMailbox = async (box, bot) => `run:${(await sessionIn(box.path('bots'), bot, 'daily')).mailbox}`;

/** A plain answer names the road by the id, and nowhere by the fleet's name. */
function assertPlainRoad(result, chat) {
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.ok(result.stdout.includes(`bot:${ID}`), `the plain answer names the address bot:${ID}, got: ${result.stdout}`);
  assert.ok(!result.stdout.includes('bot:mover'), `Orca finds no bot:mover, got: ${result.stdout}`);
  if (chat === undefined) assert.ok(!result.stdout.includes('--chat'), `the Home Chat road has no --chat, got: ${result.stdout}`);
  else assert.ok(result.stdout.includes(`--chat ${chat}`), `the plain answer shows --chat ${chat}, got: ${result.stdout}`);
}

// ------------------------------------------------------------ message to

test('R1 message to: a session with a chat of its name gets bot:<id> and that chat, read from bot chats --bot <id>, when Orca\'s display name is not the fleet\'s name', async (t) => {
  const box = await createSandbox(t);
  await fleetIn(box);
  await orcaWithTheMover(box, [{ id: 'chat-daily', title: 'daily' }, { id: 'chat-night', title: 'night' }]);

  const plain = await plainTo(box, 'mover/night');
  assertPlainRoad(plain, 'chat-night');

  assert.deepEqual(await roadTo(box, 'mover/night'), { transport: 'orca', address: `bot:${ID}`, chat: 'chat-night' });
  assert.deepEqual(await botsListed(box), [ID]);
});

test('R1 message to: the first long-lived session with no chat of its name gets the Home Chat of bot:<id>', async (t) => {
  const box = await createSandbox(t);
  await fleetIn(box);
  await orcaWithTheMover(box, [{ id: 'chat-night', title: 'night' }]);

  const plain = await plainTo(box, 'mover/daily');
  assertPlainRoad(plain);

  assert.deepEqual(await roadTo(box, 'mover/daily'), { transport: 'orca', address: `bot:${ID}` });
  assert.deepEqual(await botsListed(box), [ID]);
});

test('R1 message to: the bot named alone gets bot:<id>', async (t) => {
  const box = await createSandbox(t);
  await fleetIn(box);
  await orcaWithTheMover(box, [{ id: 'chat-daily', title: 'daily' }]);

  const plain = await plainTo(box, 'mover');
  assertPlainRoad(plain);

  assert.deepEqual(await roadTo(box, 'mover'), { transport: 'orca', address: `bot:${ID}` });
});

// ------------------------------------------------------------ message send

test('R1 message send: a letter to a session with a chat of its name is posted to bot:<id> and that chat, from the sender\'s own mailbox', async (t) => {
  const box = await createSandbox(t);
  await fleetIn(box);
  await orcaWithTheMover(box, [{ id: 'chat-daily', title: 'daily' }, { id: 'chat-night', title: 'night' }]);

  await sendOk(box, 'mover/night');

  assert.deepEqual(await lettersIn(box), [{ to: `bot:${ID}`, chat: 'chat-night' }]);
  const [letter] = await box.orca.messages();
  assert.equal(letter.from, await addressOfMailbox(box, 'writer'));
  assert.equal(letter.subject, 'the API bot is stuck');
  assert.ok(letter.body.includes('It cannot reach the staging host.'), `the text itself, got: ${letter.body}`);
  assert.deepEqual(await botsListed(box), [ID]);
});

test('R1 message send: a letter to the first long-lived session with no chat of its name goes to the Home Chat of bot:<id>', async (t) => {
  const box = await createSandbox(t);
  await fleetIn(box);
  await orcaWithTheMover(box, [{ id: 'chat-night', title: 'night' }]);

  await sendOk(box, 'mover/daily');

  assert.deepEqual(await lettersIn(box), [{ to: `bot:${ID}` }]);
});

test('R1 message send: a letter to the bot named alone goes to the Home Chat of bot:<id>', async (t) => {
  const box = await createSandbox(t);
  await fleetIn(box);
  await orcaWithTheMover(box, [{ id: 'chat-daily', title: 'daily' }]);

  await sendOk(box, 'mover');

  assert.deepEqual(await lettersIn(box), [{ to: `bot:${ID}` }]);
});

// ------------------------------------------------------------ both commands

test('R1 a rename in Orca changes no road: the bot keeps its folder and its id', async (t) => {
  const box = await createSandbox(t);
  await fleetIn(box);
  const chats = [{ id: 'chat-night', title: 'night' }];
  // The display name is the fleet's name at first, so Orca finds it either way.
  await writeBotJson(box, 'mover', { id: ID, name: 'mover' });
  await box.orca.set({ orcaBots: [{ id: ID, name: 'mover' }], botChats: { [ID]: chats } });
  const before = await roadTo(box, 'mover/night');
  await sendOk(box, 'mover/night');

  await writeBotJson(box, 'mover', { id: ID, name: 'Night Shift' });
  await box.orca.set({ orcaBots: [{ id: ID, name: 'Night Shift' }] });
  const after = await roadTo(box, 'mover/night');
  await sendOk(box, 'mover/night');

  const road = { transport: 'orca', address: `bot:${ID}`, chat: 'chat-night' };
  assert.deepEqual({ before, after }, { before: road, after: road });
  assert.deepEqual(await lettersIn(box), [{ to: `bot:${ID}`, chat: 'chat-night' }, { to: `bot:${ID}`, chat: 'chat-night' }]);
});

test('R1 another Orca bot with the fleet\'s name for its display name gets none of the moved bot\'s letters', async (t) => {
  const box = await createSandbox(t);
  await fleetIn(box);
  await writeBotJson(box, 'mover', { id: ID, name: 'The Mover' });
  await writeBotJson(box, 'mover-2', { id: OTHER_ID, name: 'mover' });
  await box.orca.set({
    orcaBots: [{ id: OTHER_ID, name: 'mover' }, { id: ID, name: 'The Mover' }],
    botChats: { [OTHER_ID]: [{ id: 'chat-of-the-other', title: 'night' }], [ID]: [{ id: 'chat-night', title: 'night' }] },
  });

  const road = await roadTo(box, 'mover/night');
  await sendOk(box, 'mover/night');
  await sendOk(box, 'mover');

  assert.deepEqual(road, { transport: 'orca', address: `bot:${ID}`, chat: 'chat-night' });
  assert.deepEqual(await lettersIn(box), [{ to: `bot:${ID}`, chat: 'chat-night' }, { to: `bot:${ID}` }]);
});

test('R1 a session with no chat of its name is still refused in the fleet\'s words, with the chats read by the id and nothing sent', async (t) => {
  const box = await createSandbox(t);
  await fleetIn(box);
  await orcaWithTheMover(box, [{ id: 'chat-daily', title: 'daily' }]);

  const asked = await plainTo(box, 'mover/night');
  const sent = await send(box, 'mover/night');

  assertRefused(asked, 'mover', 'night');
  assertRefused(sent, 'mover', 'night');
  assert.deepEqual(await botsListed(box), [ID]);
  assert.deepEqual(orcaCallsOf(await box.orca.calls(), 'orchestration send'), []);
});

/**
 * What can stand at ~/.orca/bots/mover that gives no id, each [label, setup].
 * Where a name is in the file it is "Mover": Orca finds that bot by `mover`
 * too, and an address made from the display name would show.
 */
const jsonText = (value) => async (box) => {
  await mkdir(orcaFolderOf(box, 'mover'), { recursive: true });
  await writeFile(botJsonOf(box, 'mover'), typeof value === 'string' ? value : JSON.stringify(value));
};
const NO_ID = [
  ['no folder for the bot', async () => {}],
  ['a folder with no bot.json', (box) => mkdir(orcaFolderOf(box, 'mover'), { recursive: true })],
  ['a folder where bot.json should be', (box) => mkdir(botJsonOf(box, 'mover'), { recursive: true })],
  ['an empty bot.json', jsonText('')],
  ['a bot.json cut off in the middle', jsonText(`{ "id": "${ID}", "name": "Mov`)],
  ['a bot.json that is null', jsonText('null')],
  ['a bot.json with no id', jsonText({ name: 'Mover', agent: 'codex', members: [] })],
  ['an empty id', jsonText({ id: '', name: 'Mover' })],
  ['an id that is null', jsonText({ id: null, name: 'Mover' })],
  ['an id that is a number', jsonText({ id: 42, name: 'Mover' })],
  ['an id that is a list', jsonText({ id: [ID], name: 'Mover' })],
];

test('R1 with no bot.json, or none that gives an id, both commands use the fleet\'s name as before', async (t) => {
  const box = await createSandbox(t);
  await fleetIn(box);
  await writeBotJson(box, 'test', { id: OTHER_ID, name: 'test' });
  await box.orca.set({
    orcaBots: [{ id: OTHER_ID, name: 'test' }, { id: ID, name: 'Mover' }],
    botChats: { [ID]: [{ id: 'chat-night', title: 'night' }] },
  });

  for (const [label, setup] of NO_ID) {
    await rm(orcaFolderOf(box, 'mover'), { recursive: true, force: true });
    await setup(box);
    await box.orca.set({ messages: [] });

    assert.deepEqual(await roadTo(box, 'mover/night'), { transport: 'orca', address: 'bot:mover', chat: 'chat-night' }, label);
    assert.deepEqual(await roadTo(box, 'mover'), { transport: 'orca', address: 'bot:mover' }, label);
    await sendOk(box, 'mover/night');
    await sendOk(box, 'mover');
    assert.deepEqual(await lettersIn(box), [{ to: 'bot:mover', chat: 'chat-night' }, { to: 'bot:mover' }], label);
  }
  assert.deepEqual(await botsListed(box), ['mover']);
});

test('R1 obk only reads Orca\'s bot folders, and makes or renames no Orca bot', async (t) => {
  const box = await createSandbox(t);
  await fleetIn(box);
  const orcaHome = path.join(box.home, '.orca');
  const homeWithNoOrcaBots = await snapshot(box.home);

  // No bot.json: the fleet's name is used, and no folder is made for the bot.
  await box.orca.set({ orcaBots: [{ id: ID, name: 'Mover' }], botChats: { [ID]: [{ id: 'chat-night', title: 'night' }] } });
  await roadTo(box, 'mover/night');
  await sendOk(box, 'mover/night');
  assert.deepEqual(await snapshot(box.home), homeWithNoOrcaBots, 'nothing is made in the home directory');

  // A bot.json: it is read, and every file there stays the very file it was.
  await orcaWithTheMover(box, [{ id: 'chat-night', title: 'night' }]);
  const before = await snapshot(orcaHome);
  const { ino, mtimeMs } = await stat(botJsonOf(box, 'mover'));
  assert.equal((await roadTo(box, 'mover/night')).address, `bot:${ID}`);
  await sendOk(box, 'mover/night');
  assert.deepEqual(await snapshot(orcaHome), before, 'Orca\'s bot folders are as they were');
  const now = await stat(botJsonOf(box, 'mover'));
  assert.deepEqual({ ino: now.ino, mtimeMs: now.mtimeMs }, { ino, mtimeMs }, 'bot.json is not written again');

  const others = (await box.orca.calls()).map(orcaCommand).filter((command) => /^bots?\b/.test(command) && command !== 'bot chats');
  assert.deepEqual(others, [], 'the only bot command obk gives Orca is the listing of chats');
});

test('contrast: a bot with no moved: keeps its mailbox road, though Orca has a bot folder of its name; with moved: the same bot gets bot:<id>', async (t) => {
  const box = await createSandbox(t);
  await fleetIn(box);
  await orcaWithTheMover(box, [{ id: 'chat-daily', title: 'daily' }]);
  await setMoved(box, undefined);
  const mailbox = await addressOfMailbox(box, 'mover');

  assert.deepEqual(await roadTo(box, 'mover/daily'), { transport: 'orca', address: mailbox });
  await sendOk(box, 'mover/daily');
  assert.deepEqual(await lettersIn(box), [{ to: mailbox }]);
  assert.deepEqual(await botsListed(box), [], 'Orca is asked for no chats');

  await setMoved(box, MOVED);
  assert.deepEqual(await roadTo(box, 'mover/daily'), { transport: 'orca', address: `bot:${ID}`, chat: 'chat-daily' });
});
