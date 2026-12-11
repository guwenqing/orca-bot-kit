// A bot that Orca's own bot feature serves: `moved:` in its bot.yaml (#904).
//
// A fleet can hand one of its bots to Orca's own bot feature while its other
// bots stay on obk. A session on obk still asks obk for the road, so obk must
// answer with the road to such a bot. The key is a map, `moved: { since, by,
// reason }`, that a person or a fleet manager writes; obk only reads it.
//
// For a bot with a valid `moved:` map:
//
//   message to     transport `orca`, address `bot:<bot>`: the bot's name, not a
//                  session's, because Orca's bot feature takes the letter for
//                  the bot. No word about the bot's tabs, mailboxes or paused
//                  sessions, and no start command. Exit 0. It holds when the
//                  book has no entry for the session named, or no `sessions:`
//                  at all, and when bot.yaml has no `sessions:` list.
//                  #906 (R1 of moved-bot-session-chat) narrows the road to a
//                  session named: the open Orca chat of its name, or the Home
//                  Chat for the first long-lived session, or a refusal. So the
//                  tests here that name a session other than the first give
//                  the fake Orca an open chat of that name; the rules of R1
//                  are in test/message-moved-session-chat.test.js.
//   message send   the letter goes to `bot:<bot>` through Orca, from the
//                  sender's own mailbox, and no tab or mailbox of the receiver
//                  is checked. The rest of the send is as for any Orca send.
//
// A `moved:` that is not a map with `since`, `by` and `reason` is an error that
// names the bot.yaml file and the key. Every other bot, and the sender's own
// side, is as today.
//
// Everything runs through the CLI on a sandboxed bots folder, against the fake
// Orca, the way test/message-to.test.js and test/message-send.test.js do.

import assert from 'node:assert/strict';
import { readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { parse, stringify } from 'yaml';

import {
  assertRefused,
  bookIn,
  bookOf,
  createSandbox,
  orcaCallsOf,
  orcaFlag,
  sessionIn,
  tabsOfBot,
} from './helpers/cli.js';
import { listSession } from './helpers/claude-registry.js';
import { addSession } from './helpers/permissions.js';
import { botYamlOf } from './helpers/skills.js';

/** A valid `moved:` map, as a person or a fleet manager writes it. */
const MOVED = { since: '2026-12-01', by: 'the fleet manager', reason: 'Orca\'s own bot serves it now' };

/** The road to a bot that Orca's own bot feature serves. */
const orcaBotRoad = (bot) => ({ transport: 'orca', address: `bot:${bot}` });

/**
 * A bots folder with `fleet` in it: each entry is [bot, harness, settings,
 * sessions]. Every session is brought up, so every one has a tab and a mailbox,
 * unless `up` is false.
 */
async function fleetIn(box, fleet, { up = true } = {}) {
  assert.equal((await box.run(['init', '--bots', 'bots', '--harness', 'claude'])).code, 0);
  for (const [bot, harness, settings = [], sessions = ['daily']] of fleet) {
    const made = await box.run(['bot', 'create', '--bots', 'bots', '--name', bot, '--harness', harness]);
    assert.equal(made.code, 0, made.stderr);
    for (const session of sessions) {
      const added = await addSession(box, { bot, name: session, settings });
      assert.equal(added.code, 0, added.stderr);
    }
  }
  if (up) {
    const brought = await box.run(['up', '--bots', 'bots']);
    assert.equal(brought.code, 0, brought.stderr);
  }
  return box.path('bots');
}

/** Change one bot's `bot.yaml`, which is the user's file and theirs to edit. */
async function editBotYaml(bots, bot, change) {
  const file = botYamlOf(bots, bot);
  const doc = parse(await readFile(file, 'utf8')) ?? {};
  await writeFile(file, stringify(change(doc) ?? doc));
}

/** Give `bot` a top-level `moved:` key with `value`. */
const moveBot = (bots, bot, value = MOVED) => editBotYaml(bots, bot, (doc) => { doc.moved = value; });

/** `obk message to` with --json: exit 0, nothing on stderr, and the JSON answer. */
async function askTo(box, args) {
  const result = await box.run(['message', 'to', '--bots', 'bots', ...args, '--json']);
  assert.equal(result.code, 0, `message to should answer, got:\n${result.stdout}${result.stderr}`);
  assert.equal(result.stderr, '', 'a moved bot gives no warning');
  let answer;
  try {
    answer = JSON.parse(result.stdout);
  } catch (error) {
    return assert.fail(`--json should print JSON and nothing else, got: ${result.stdout} (${error.message})`);
  }
  // `trouble`, `noOpenTab` and `start` are how today's answer warns about a
  // receiver's mailbox, its tab and a paused session: none of them for a moved bot.
  assert.equal(answer.trouble, undefined, `no trouble about a moved bot's tabs, mailboxes or paused sessions, got: ${result.stdout}`);
  assert.notEqual(answer.noOpenTab, true, `no "no open tab" warning for a moved bot, got: ${result.stdout}`);
  assert.equal(answer.start, undefined, `no start command for a moved bot, got: ${result.stdout}`);
  return answer;
}

/** Only the two parts of an answer that this change is about. */
const roadOf = (answer) => ({ transport: answer.transport, address: answer.address });

/** `obk message send`, with the sender named. */
const send = (box, args) => box.run(['message', 'send', '--bots', 'bots', ...args]);

/** The one message waiting in the whole fake mailbox. */
async function theMessage(box) {
  const queued = await box.orca.messages();
  assert.equal(queued.length, 1, `one message should have been queued, got: ${JSON.stringify(queued)}`);
  return queued[0];
}

/** The mailbox address of one session, as a send writes it. */
const addressOfMailbox = async (bots, bot, session = 'daily') => `run:${(await sessionIn(bots, bot, session)).mailbox}`;

/**
 * A refusal over a malformed `moved:`: exit non-zero, a message and not a
 * crash, and the message names the bot.yaml file and the key.
 */
function assertMalformedMoved(result, file) {
  const said = result.stdout + result.stderr;
  assert.notEqual(result.code, 0, `a malformed moved: should stop the command, got exit 0:\n${said}`);
  assert.ok(!/^\s+at /m.test(said), `expected a message, got a crash:\n${said}`);
  assert.ok(said.includes(file), `the error should name the file ${file}, got:\n${said}`);
  assert.ok(/\bmoved\b/.test(said), `the error should name the key moved, got:\n${said}`);
}

/** Every file under `dir`, at any depth. */
async function filesUnder(dir) {
  const found = [];
  for (const entry of await readdir(dir)) {
    const at = path.join(dir, entry);
    if ((await stat(at)).isDirectory()) found.push(...await filesUnder(at));
    else found.push(at);
  }
  return found;
}

/** Every file the kit has beside the bots folder, lock files left out (as test/message-send.test.js reads it). */
async function besideTheBotsFolder(bots) {
  const parent = path.dirname(bots);
  const mine = path.basename(bots);
  const found = [];
  for (const name of await readdir(parent)) {
    if (!name.startsWith(`${mine}.`)) continue;
    const dir = path.join(parent, name);
    if (!(await stat(dir)).isDirectory()) continue;
    found.push(...(await filesUnder(dir)).filter((file) => !/\.lock(?:-journal|-wal|-shm)?$/.test(file)));
  }
  return found;
}

// ------------------------------------------------------------ message to

/**
 * Receivers whose road today is not `bot:`: a Claude receiver in the sender's
 * approval class and listed live (today: native, at its session name), and a
 * Codex receiver (today: orca, at its mailbox).
 */
const RECEIVERS = [
  ['a Claude receiver that would be native', 'claude', true],
  ['a Codex receiver that would go by its mailbox', 'codex', false],
];

for (const [label, harness, listed] of RECEIVERS) {
  test(`message to: ${label} with moved: gets the Orca bot road, named alone or with its session`, async (t) => {
    const box = await createSandbox(t);
    const bots = await fleetIn(box, [['writer', 'claude', ['--approval', 'auto']], ['mover', harness, ['--approval', 'auto']]]);
    if (listed) await listSession(box, bots, 'mover');
    await moveBot(bots, 'mover');

    const alone = await askTo(box, ['--to', 'mover', '--from', 'writer/daily']);
    const named = await askTo(box, ['--to', 'mover/daily', '--from', 'writer/daily']);

    assert.deepEqual(roadOf(alone), orcaBotRoad('mover'), `got: ${JSON.stringify(alone)}`);
    assert.deepEqual(roadOf(named), orcaBotRoad('mover'), `got: ${JSON.stringify(named)}`);
  });
}

test('message to: the address is the bot\'s, whichever of its sessions is named, and the bot alone is not refused', async (t) => {
  // Today a bot with two sessions, named alone, is refused with the choices
  // listed. Orca's bot feature takes the letter for the bot, so for a moved
  // bot there is nothing to choose, and no session's mailbox is the address.
  // Since #906 a session that is not the first goes to the open Orca chat of
  // its name, so `night` has one here; the address stays the bot's.
  const box = await createSandbox(t);
  const bots = await fleetIn(box, [['writer', 'claude'], ['mover', 'codex', [], ['daily', 'night']]]);
  await moveBot(bots, 'mover');
  await box.orca.set({ botChats: { mover: [{ id: 'chat-night', title: 'night' }] } });

  const alone = await askTo(box, ['--to', 'mover', '--from', 'writer/daily']);
  const day = await askTo(box, ['--to', 'mover/daily', '--from', 'writer/daily']);
  const night = await askTo(box, ['--to', 'mover/night', '--from', 'writer/daily']);

  for (const answer of [alone, day, night]) {
    assert.deepEqual(roadOf(answer), orcaBotRoad('mover'), `got: ${JSON.stringify(answer)}`);
  }
  assert.equal(night.chat, 'chat-night', `night's own chat, got: ${JSON.stringify(night)}`);
});

test('message to: a moved bot that was never brought up gets the Orca bot road, with no start command', async (t) => {
  // Today a session with no mailbox is refused, with `obk up` named as the way
  // out. A moved bot's road does not go through its obk mailbox at all.
  // Since #906 `night`, not the first session, needs an open Orca chat of its name.
  const box = await createSandbox(t);
  const bots = await fleetIn(box, [['writer', 'claude'], ['mover', 'claude']]);
  assert.equal((await box.run(['session', 'add', '--bots', 'bots', '--bot', 'mover', '--name', 'night'])).code, 0);
  await moveBot(bots, 'mover');
  await box.orca.set({ botChats: { mover: [{ id: 'chat-night', title: 'night' }] } });
  assert.equal(await sessionIn(bots, 'mover', 'night'), undefined, 'the premise: the book has no entry for mover/night');

  const answer = await askTo(box, ['--to', 'mover/night', '--from', 'writer/daily']);
  const plain = await box.run(['message', 'to', '--bots', 'bots', '--to', 'mover/night', '--from', 'writer/daily']);

  assert.deepEqual(roadOf(answer), orcaBotRoad('mover'), `got: ${JSON.stringify(answer)}`);
  assert.equal(answer.chat, 'chat-night', `night's own chat, got: ${JSON.stringify(answer)}`);
  assert.equal(plain.code, 0, plain.stdout + plain.stderr);
  assert.ok(plain.stdout.includes('bot:mover'), `the plain answer names the address, got: ${plain.stdout}`);
  assert.ok(!(plain.stdout + plain.stderr).includes('obk up') && !(plain.stdout + plain.stderr).includes(' up --bots'),
    `no start command for a moved bot, got: ${plain.stdout}${plain.stderr}`);
});

test('contrast: the same never-brought-up session of a bot with no moved: is still refused, naming obk up', async (t) => {
  const box = await createSandbox(t);
  const bots = await fleetIn(box, [['writer', 'claude'], ['stayer', 'claude']]);
  assert.equal((await box.run(['session', 'add', '--bots', 'bots', '--bot', 'stayer', '--name', 'night'])).code, 0);

  const result = await box.run(['message', 'to', '--bots', 'bots', '--to', 'stayer/night', '--from', 'writer/daily']);

  assertRefused(result, 'night', 'obk up');
});

test('message to: a moved bot whose book holds no sessions gets the Orca bot road', async (t) => {
  const box = await createSandbox(t);
  const bots = await fleetIn(box, [['writer', 'claude'], ['mover', 'codex']]);
  const book = await bookIn(bots, 'mover');
  delete book.sessions;
  await writeFile(bookOf(bots, 'mover'), stringify(book));
  await moveBot(bots, 'mover');

  const answer = await askTo(box, ['--to', 'mover/daily', '--from', 'writer/daily']);

  assert.deepEqual(roadOf(answer), orcaBotRoad('mover'), `got: ${JSON.stringify(answer)}`);
});

test('message to: a moved bot with no book file at all gets the Orca bot road', async (t) => {
  const box = await createSandbox(t);
  const bots = await fleetIn(box, [['writer', 'claude'], ['mover', 'codex']]);
  await rm(bookOf(bots, 'mover'), { force: true });
  await moveBot(bots, 'mover');

  const answer = await askTo(box, ['--to', 'mover', '--from', 'writer/daily']);

  assert.deepEqual(roadOf(answer), orcaBotRoad('mover'), `got: ${JSON.stringify(answer)}`);
});

test('message to: a moved bot whose bot.yaml has no sessions: list gets the Orca bot road', async (t) => {
  const box = await createSandbox(t);
  const bots = await fleetIn(box, [['writer', 'claude'], ['mover', 'codex', [], []]]);
  await editBotYaml(bots, 'mover', (doc) => { delete doc.sessions; doc.moved = MOVED; });

  const answer = await askTo(box, ['--to', 'mover', '--from', 'writer/daily']);

  assert.deepEqual(roadOf(answer), orcaBotRoad('mover'), `got: ${JSON.stringify(answer)}`);
});

test('message to: a moved bot whose session is paused and whose tab is closed gets the Orca bot road, with no warning', async (t) => {
  const box = await createSandbox(t);
  const bots = await fleetIn(box, [['writer', 'claude'], ['mover', 'codex']]);
  // Paused by hand in its bot.yaml, and its tab gone, as a bot looks once
  // Orca's own bot serves it and its obk session is left closed.
  const { tab } = await sessionIn(bots, 'mover', 'daily');
  await box.orca.set({ terminals: (await box.orca.terminals()).filter((terminal) => terminal.tabId !== tab) });
  await editBotYaml(bots, 'mover', (doc) => { doc.paused = true; doc.moved = MOVED; });

  const answer = await askTo(box, ['--to', 'mover', '--from', 'writer/daily']);
  const plain = await box.run(['message', 'to', '--bots', 'bots', '--to', 'mover', '--from', 'writer/daily']);

  assert.deepEqual(roadOf(answer), orcaBotRoad('mover'), `got: ${JSON.stringify(answer)}`);
  assert.equal(plain.code, 0, plain.stdout + plain.stderr);
  assert.equal(plain.stderr, '', 'no warning on stderr');
  assert.ok(!/unpause|paused|no open tab|not up/i.test(plain.stdout),
    `no word about the moved bot's tabs or paused sessions, got: ${plain.stdout}`);
});

test('message to: the plain answer names the Orca road and the bot address', async (t) => {
  const box = await createSandbox(t);
  const bots = await fleetIn(box, [['writer', 'claude'], ['mover', 'codex']]);
  await moveBot(bots, 'mover');

  const result = await box.run(['message', 'to', '--bots', 'bots', '--to', 'mover', '--from', 'writer/daily']);

  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.ok(result.stdout.includes('bot:mover'), `the address should be there to read, got: ${result.stdout}`);
  assert.ok(/\borca\b/i.test(result.stdout), `and which road it is, got: ${result.stdout}`);
  const mailbox = (await sessionIn(bots, 'mover', 'daily')).mailbox;
  assert.ok(!result.stdout.includes(`run:${mailbox}`), `not the obk mailbox, got: ${result.stdout}`);
});

test('contrast: beside a moved bot, a bot with no moved: keeps today\'s road', async (t) => {
  const box = await createSandbox(t);
  const bots = await fleetIn(box, [['writer', 'claude'], ['mover', 'codex'], ['stayer', 'codex']]);
  await moveBot(bots, 'mover');

  const answer = await askTo(box, ['--to', 'stayer', '--from', 'writer/daily']);

  assert.deepEqual(roadOf(answer), { transport: 'orca', address: await addressOfMailbox(bots, 'stayer') }, `got: ${JSON.stringify(answer)}`);
});

test('message to: the sender side is as today: a --from that names nothing is refused, also to a moved bot', async (t) => {
  const box = await createSandbox(t);
  const bots = await fleetIn(box, [['writer', 'claude'], ['mover', 'codex']]);
  await moveBot(bots, 'mover');

  const result = await box.run(['message', 'to', '--bots', 'bots', '--to', 'mover', '--from', 'ghost-bot/daily']);

  assertRefused(result, 'ghost-bot');
});

test('message to: the sender side is as today: no --from and no tab is refused, also to a moved bot', async (t) => {
  const box = await createSandbox(t);
  const bots = await fleetIn(box, [['writer', 'claude'], ['mover', 'codex']]);
  await moveBot(bots, 'mover');

  const result = await box.run(['message', 'to', '--bots', 'bots', '--to', 'mover']);

  assertRefused(result, '--from');
});

/** Values of `moved:` that are not a map with `since`, `by` and `reason`. */
const MALFORMED = [
  ['a plain word', 'yes'],
  ['true', true],
  ['a list', ['2026-12-01', 'the fleet manager', 'Orca serves it']],
  ['an empty value', null],
  ['a map with no since', { by: MOVED.by, reason: MOVED.reason }],
  ['a map with no by', { since: MOVED.since, reason: MOVED.reason }],
  ['a map with no reason', { since: MOVED.since, by: MOVED.by }],
];

for (const [label, value] of MALFORMED) {
  test(`message to: a moved: that is ${label} is an error naming the bot.yaml and the key`, async (t) => {
    const box = await createSandbox(t);
    const bots = await fleetIn(box, [['writer', 'claude'], ['mover', 'codex']]);
    await moveBot(bots, 'mover', value);

    const result = await box.run(['message', 'to', '--bots', 'bots', '--to', 'mover', '--from', 'writer/daily']);

    assertMalformedMoved(result, botYamlOf(bots, 'mover'));
  });
}

// ------------------------------------------------------------ message send

test('message send: a letter to a moved bot goes to bot:<bot> through Orca, from the sender\'s own mailbox', async (t) => {
  const box = await createSandbox(t);
  const bots = await fleetIn(box, [['writer', 'claude'], ['mover', 'codex']]);
  await moveBot(bots, 'mover');

  const result = await send(box, [
    '--to', 'mover', '--from', 'writer/daily',
    '--subject', 'the API bot is stuck', '--text', 'It cannot reach the staging host.',
  ]);

  assert.equal(result.code, 0, result.stdout + result.stderr);
  const message = await theMessage(box);
  assert.equal(message.to, 'bot:mover');
  assert.equal(message.from, await addressOfMailbox(bots, 'writer'));
  assert.equal(message.subject, 'the API bot is stuck');
  assert.ok(message.body.includes('It cannot reach the staging host.'), `the text itself, got: ${message.body}`);
  const sends = orcaCallsOf(await box.orca.calls(), 'orchestration send');
  assert.deepEqual(sends.map((call) => orcaFlag(call, '--to')), ['bot:mover'], 'one Orca send, to the bot');
});

test('message send: a Claude receiver with moved: that would be native is sent to, not refused', async (t) => {
  // Today a native pair is refused, and the address to write to is named.
  // A moved bot's road is Orca's, so the kit carries the letter.
  const box = await createSandbox(t);
  const bots = await fleetIn(box, [['writer', 'claude'], ['mover', 'claude']]);
  await listSession(box, bots, 'mover');
  await moveBot(bots, 'mover');

  const result = await send(box, ['--to', 'mover/daily', '--from', 'writer/daily', '--subject', 'hello', '--text', 'hi']);

  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.equal((await theMessage(box)).to, 'bot:mover');
});

test('message send: a moved bot whose session was never brought up is sent to: no tab or mailbox of it is checked', async (t) => {
  const box = await createSandbox(t);
  const bots = await fleetIn(box, [['writer', 'claude'], ['mover', 'codex']]);
  assert.equal((await box.run(['session', 'add', '--bots', 'bots', '--bot', 'mover', '--name', 'night'])).code, 0);
  await moveBot(bots, 'mover');
  // Since #906 `night`, not the first session, needs an open Orca chat of its name.
  await box.orca.set({ botChats: { mover: [{ id: 'chat-night', title: 'night' }] } });

  const result = await send(box, ['--to', 'mover/night', '--from', 'writer/daily', '--subject', 'hello', '--text', 'hi']);

  assert.equal(result.code, 0, result.stdout + result.stderr);
  const message = await theMessage(box);
  assert.equal(message.to, 'bot:mover');
  assert.equal(message.chat, 'chat-night');
  assert.equal(message.from, await addressOfMailbox(bots, 'writer'));
});

test('message send: a moved bot with no book and no sessions: list is sent to', async (t) => {
  const box = await createSandbox(t);
  const bots = await fleetIn(box, [['writer', 'claude'], ['mover', 'codex', [], []]]);
  await rm(bookOf(bots, 'mover'), { force: true });
  await editBotYaml(bots, 'mover', (doc) => { delete doc.sessions; doc.moved = MOVED; });

  const result = await send(box, ['--to', 'mover', '--from', 'writer/daily', '--subject', 'hello', '--text', 'hi']);

  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.equal((await theMessage(box)).to, 'bot:mover');
});

test('message send: a body over 4 KiB to a moved bot goes to a file beside the bots folder, as for any send', async (t) => {
  const box = await createSandbox(t);
  const bots = await fleetIn(box, [['writer', 'claude'], ['mover', 'codex']]);
  await moveBot(bots, 'mover');
  const text = 'x'.repeat(4097);
  const before = await besideTheBotsFolder(bots);

  const result = await send(box, ['--to', 'mover', '--from', 'writer/daily', '--subject', 'the log', '--text', text]);

  assert.equal(result.code, 0, result.stdout + result.stderr);
  const written = (await besideTheBotsFolder(bots)).filter((file) => !before.includes(file));
  assert.equal(written.length, 1, `one file should have been written, got: ${JSON.stringify(written)}`);
  assert.equal(await readFile(written[0], 'utf8'), text);
  const message = await theMessage(box);
  assert.equal(message.to, 'bot:mover');
  assert.ok(message.body.includes(written[0]), `the message must name the file, got: ${message.body}`);
  assert.ok(!message.body.includes(text), 'and must not carry the text as well');
});

test('message send: a short text file and a thread to a moved bot travel as for any send', async (t) => {
  const box = await createSandbox(t);
  const bots = await fleetIn(box, [['writer', 'claude'], ['mover', 'codex']]);
  await moveBot(bots, 'mover');
  const theirs = box.path('notes.txt');
  await writeFile(theirs, 'Two lines.\nThe second one.\n');

  const result = await send(box, [
    '--to', 'mover', '--from', 'writer/daily', '--subject', 'the log', '--text-file', theirs, '--thread', 'thread-7',
  ]);

  assert.equal(result.code, 0, result.stdout + result.stderr);
  const message = await theMessage(box);
  assert.equal(message.to, 'bot:mover');
  assert.ok(message.body.includes('Two lines.\nThe second one.'), `the file's text, whole, got: ${message.body}`);
  assert.equal(message.threadId, 'thread-7');
});

test('contrast: message send to a bot with no moved: beside a moved one goes to its mailbox, as today', async (t) => {
  const box = await createSandbox(t);
  const bots = await fleetIn(box, [['writer', 'claude'], ['mover', 'codex'], ['stayer', 'codex']]);
  await moveBot(bots, 'mover');

  const result = await send(box, ['--to', 'stayer', '--from', 'writer/daily', '--subject', 'hello', '--text', 'hi']);

  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.equal((await theMessage(box)).to, await addressOfMailbox(bots, 'stayer'));
});

test('message send: the sender side is as today: a sender never brought up is refused, also to a moved bot', async (t) => {
  const box = await createSandbox(t);
  const bots = await fleetIn(box, [['writer', 'claude'], ['mover', 'codex']]);
  await moveBot(bots, 'mover');
  assert.equal((await box.run(['session', 'add', '--bots', 'bots', '--bot', 'writer', '--name', 'night'])).code, 0);

  const result = await send(box, ['--to', 'mover', '--from', 'writer/night', '--subject', 'hello', '--text', 'hi']);

  assertRefused(result, 'writer/night');
  assert.deepEqual(await box.orca.messages(), []);
});

for (const [label, value] of MALFORMED) {
  test(`message send: a moved: that is ${label} is an error naming the bot.yaml and the key, and nothing is sent`, async (t) => {
    const box = await createSandbox(t);
    const bots = await fleetIn(box, [['writer', 'claude'], ['mover', 'codex']]);
    await moveBot(bots, 'mover', value);

    const result = await send(box, ['--to', 'mover', '--from', 'writer/daily', '--subject', 'hello', '--text', 'hi']);

    assertMalformedMoved(result, botYamlOf(bots, 'mover'));
    assert.deepEqual(await box.orca.messages(), [], 'nothing is queued');
  });
}

// ------------------------------------------------- run in a fleet tab
//
// Run in a session's own Orca tab with no --from, obk finds the caller from
// the tab. That search must not read a moved bot's book: the moved bot's road
// has no check of its tabs or mailboxes. So a moved bot's sessions.yaml that
// cannot be read must not stop a command run in another session's tab. The
// moved bot is called `mover` so that it sorts before `writer`: a search that
// goes through the books in name order reaches the moved bot's book first.
// The caller is still taken from the tab as today, and the sender checks stay.

/** A sessions.yaml that is not valid YAML. */
const BROKEN_BOOK = 'sessions: [\n';

/**
 * The environment of a command run in `bot`/`session`'s own Orca tab: Orca's
 * two variables, as Orca sets them in every pane, and what the kit's launch
 * line gives the harness (as test/message-send-own-sender.test.js does it).
 */
async function inOwnTab(box, bots, bot, session = 'daily') {
  const { tab } = await sessionIn(bots, bot, session);
  const terminal = (await tabsOfBot(box, bots, bot)).find((one) => one.tabId === tab);
  assert.ok(terminal, `the premise: Orca has ${bot}/${session}'s tab ${tab}`);
  return {
    ...box.env,
    ORCA_TAB_ID: terminal.tabId,
    ORCA_TERMINAL_HANDLE: terminal.handle,
    OBK_TAB_SHELL: String(process.pid),
    OBK_CLI: box.cli,
  };
}

/** A fleet of writer (Claude) and a moved `mover` (Codex), whose book cannot be read. */
async function brokenMoverFleet(box, more = []) {
  const bots = await fleetIn(box, [['writer', 'claude'], ['mover', 'codex'], ...more]);
  assert.ok('mover' < 'writer', 'the premise: the moved bot sorts before the writer');
  await moveBot(bots, 'mover');
  await writeFile(bookOf(bots, 'mover'), BROKEN_BOOK);
  return bots;
}

test('in a fleet tab: message to a moved bot, with no --from, takes the caller from the tab and reads no book of the moved bot', async (t) => {
  const box = await createSandbox(t);
  const bots = await brokenMoverFleet(box);
  const env = await inOwnTab(box, bots, 'writer');

  const result = await box.run(['message', 'to', '--bots', 'bots', '--to', 'mover', '--json'], { env });

  assert.equal(result.code, 0, `message to should answer, got:\n${result.stdout}${result.stderr}`);
  assert.equal(result.stderr, '', 'no warning');
  const answer = JSON.parse(result.stdout);
  assert.deepEqual(roadOf(answer), orcaBotRoad('mover'), `got: ${result.stdout}`);
  assert.deepEqual({ bot: answer.from?.bot, session: answer.from?.session }, { bot: 'writer', session: 'daily' },
    `the caller is the tab's own session, got: ${result.stdout}`);
});

test('in a fleet tab: message send to a moved bot, with --from the tab\'s own session, reads no book of the moved bot', async (t) => {
  const box = await createSandbox(t);
  const bots = await brokenMoverFleet(box);
  const env = await inOwnTab(box, bots, 'writer');

  const result = await box.run(
    ['message', 'send', '--bots', 'bots', '--to', 'mover', '--from', 'writer/daily', '--subject', 'hello', '--text', 'hi'],
    { env },
  );

  assert.equal(result.code, 0, `the send should have gone, got:\n${result.stdout}${result.stderr}`);
  const message = await theMessage(box);
  assert.equal(message.to, 'bot:mover');
  assert.equal(message.from, await addressOfMailbox(bots, 'writer'));
});

test('in a fleet tab: message send to a moved bot, with no --from, is sent as the tab\'s own session and reads no book of the moved bot', async (t) => {
  const box = await createSandbox(t);
  const bots = await brokenMoverFleet(box);
  const env = await inOwnTab(box, bots, 'writer');

  const result = await box.run(
    ['message', 'send', '--bots', 'bots', '--to', 'mover', '--subject', 'hello', '--text', 'hi'],
    { env },
  );

  assert.equal(result.code, 0, `the send should have gone, got:\n${result.stdout}${result.stderr}`);
  const message = await theMessage(box);
  assert.equal(message.to, 'bot:mover');
  assert.equal(message.from, await addressOfMailbox(bots, 'writer'));
});

test('in a fleet tab: message send to a moved bot with --from another session is still refused, naming the tab\'s own session', async (t) => {
  // The sender check as today (test/message-send-own-sender.test.js, R1): the
  // refusal names the tab's own session, here writer/daily, and not the YAML
  // of the moved bot's book.
  const box = await createSandbox(t);
  const bots = await brokenMoverFleet(box, [['stayer', 'codex']]);
  const env = await inOwnTab(box, bots, 'writer');

  const result = await box.run(
    ['message', 'send', '--bots', 'bots', '--to', 'mover', '--from', 'stayer/daily', '--subject', 'hello', '--text', 'hi'],
    { env },
  );

  const said = `${result.stdout}\n${result.stderr}`;
  assert.notEqual(result.code, 0, `a send from writer's tab naming stayer/daily should be refused, got exit 0:\n${said}`);
  assert.ok(!/^\s+at /m.test(said), `expected a message, got a crash:\n${said}`);
  assert.ok(said.includes('writer/daily'), `the refusal names the tab's own session writer/daily, got:\n${said}`);
  assert.deepEqual(await box.orca.messages(), [], 'nothing is queued');
});
