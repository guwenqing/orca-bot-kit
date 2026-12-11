// A session of a moved bot gets the road to its own Orca chat (#906, R1 of
// request moved-bot-session-chat, which amends KIT-57).
//
// Since #904 a bot whose bot.yaml has `moved:` is served by Orca's own bot
// feature, and obk answers every road to it with `bot:<bot>`. R1 narrows that
// road to the session named:
//
//   an open chat of that Orca bot titled with the session's name
//                  `orca orchestration send --to bot:<bot> --chat <id>`, the id
//                  read from `orca bot chats --bot <bot> --json`. `message to
//                  --json` carries it as `chat`; `message send` posts there,
//                  from the sender's own mailbox.
//   no such open chat, and the session is the bot's first long-lived one (the
//                  first entry of bot.yaml's `sessions:` that the book does not
//                  mark `temporary`)
//                  the bot's Home Chat: `--to bot:<bot>`, no `--chat`, and no
//                  `chat` in the answer.
//   otherwise: no such open chat, more than one, or Orca cannot list them
//                  both commands refuse, name the bot and the session, and send
//                  nothing.
//   `--to <bot>` alone
//                  the Home Chat, as in #904.
//
// obk makes, renames and closes no chat. A bot with no `moved:` is as today.
//
// Everything runs through the CLI on a sandboxed bots folder, against the fake
// Orca (helpers/fake-orca.js, `botChats`), as test/message-moved-bot.test.js does.

import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import test from 'node:test';
import { parse, stringify } from 'yaml';

import {
  assertRefused,
  bookIn,
  bookOf,
  createSandbox,
  orcaCallsOf,
  orcaCommand,
  orcaFlag,
  sessionIn,
} from './helpers/cli.js';
import { addSession } from './helpers/permissions.js';
import { botYamlOf } from './helpers/skills.js';

/** A valid `moved:` map, as a person or a fleet manager writes it. */
const MOVED = { since: '2026-12-01', by: 'the fleet manager', reason: 'Orca\'s own bot serves it now' };

/**
 * A bots folder with `writer` (Claude, one session `daily`) and `mover`
 * (Codex, with `sessions` in that order in its bot.yaml), all brought up, and
 * then `mover` handed to Orca's own bot with `moved:`. More bots, each
 * [bot, harness], join as they are, not moved.
 */
async function fleetIn(box, { sessions = ['daily', 'night'], more = [] } = {}) {
  assert.equal((await box.run(['init', '--bots', 'bots', '--harness', 'claude'])).code, 0);
  for (const [bot, harness, names] of [['writer', 'claude', ['daily']], ['mover', 'codex', sessions], ...more.map(([b, h]) => [b, h, ['daily']])]) {
    const made = await box.run(['bot', 'create', '--bots', 'bots', '--name', bot, '--harness', harness]);
    assert.equal(made.code, 0, made.stderr);
    for (const name of names) {
      const added = await addSession(box, { bot, name });
      assert.equal(added.code, 0, added.stderr);
    }
  }
  const brought = await box.run(['up', '--bots', 'bots']);
  assert.equal(brought.code, 0, brought.stderr);
  const bots = box.path('bots');
  await editBotYaml(bots, 'mover', (doc) => { doc.moved = MOVED; });
  return bots;
}

/** Change one bot's `bot.yaml`, which is the user's file and theirs to edit. */
async function editBotYaml(bots, bot, change) {
  const file = botYamlOf(bots, bot);
  const doc = parse(await readFile(file, 'utf8')) ?? {};
  await writeFile(file, stringify(change(doc) ?? doc));
}

/** The chats Orca's bot `bot` has, as `bot chats` lists them. */
const chatsOf = (box, bot, rows) => box.orca.set({ botChats: { [bot]: rows } });

/** Mark `session` of `bot` temporary in its book, as `obk temp make` does. */
async function markTemporary(bots, bot, session) {
  const book = await bookIn(bots, bot);
  book.sessions[session] = { ...book.sessions[session], temporary: { maker: 'daily', made: '2026-12-11T10:00:00.000Z' } };
  await writeFile(bookOf(bots, bot), stringify(book));
}

/** `obk message to` with --json: exit 0, and the JSON answer. */
async function askTo(box, to) {
  const result = await box.run(['message', 'to', '--bots', 'bots', '--to', to, '--from', 'writer/daily', '--json']);
  assert.equal(result.code, 0, `message to ${to} should answer, got:\n${result.stdout}${result.stderr}`);
  try {
    return JSON.parse(result.stdout);
  } catch (error) {
    return assert.fail(`--json should print JSON and nothing else, got: ${result.stdout} (${error.message})`);
  }
}

/** `obk message to`, plain. */
const plainTo = (box, to) => box.run(['message', 'to', '--bots', 'bots', '--to', to, '--from', 'writer/daily']);

/** The parts of an answer R1 is about: the road, and the chat when there is one. */
const roadOf = (answer) => ({
  transport: answer.transport,
  address: answer.address,
  ...(Object.hasOwn(answer, 'chat') ? { chat: answer.chat } : {}),
});

/** `obk message send` from writer/daily. */
const send = (box, to) => box.run([
  'message', 'send', '--bots', 'bots', '--to', to, '--from', 'writer/daily', '--subject', 'the API bot is stuck', '--text', 'It cannot reach the staging host.',
]);

/** The mailbox address of one session, as a send writes it. */
const addressOfMailbox = async (bots, bot, session = 'daily') => `run:${(await sessionIn(bots, bot, session)).mailbox}`;

/** The one `orchestration send` the fake Orca was asked for. */
async function theOneSend(box) {
  const sends = orcaCallsOf(await box.orca.calls(), 'orchestration send');
  assert.equal(sends.length, 1, `one Orca send, got: ${JSON.stringify(sends.map((call) => call.args))}`);
  return sends[0];
}

/**
 * obk makes, renames and closes no chat (R1): the only call it makes to
 * Orca's bot, chat or agent commands is the listing `bot chats`.
 */
async function assertNoChatChanged(box) {
  const touched = (await box.orca.calls()).map(orcaCommand)
    .filter((command) => /^(bot|bots|chat|chats|agent|agents)\b/.test(command) && command !== 'bot chats');
  assert.deepEqual(touched, [], `obk should only list chats, got calls: ${JSON.stringify(touched)}`);
}

/** A refusal of a moved bot's session: exit 1, a message naming the bot and the session, nothing sent. */
async function assertRefusedAndNothingSent(box, result, session) {
  assertRefused(result, 'mover', session);
  assert.deepEqual(orcaCallsOf(await box.orca.calls(), 'orchestration send').map((call) => call.args), [], 'no Orca send');
  assert.deepEqual(await box.orca.messages(), [], 'nothing is queued');
  await assertNoChatChanged(box);
}

// ------------------------------------------------------------ message to

test('R1 message to: a moved bot\'s session with one open chat of its name gets bot:<bot> and that chat\'s id', async (t) => {
  const box = await createSandbox(t);
  await fleetIn(box);
  await chatsOf(box, 'mover', [
    { id: 'chat-home', title: 'Home' },
    { id: 'chat-night', title: 'night' },
  ]);

  const answer = await askTo(box, 'mover/night');
  const plain = await plainTo(box, 'mover/night');

  assert.deepEqual(roadOf(answer), { transport: 'orca', address: 'bot:mover', chat: 'chat-night' }, `got: ${JSON.stringify(answer)}`);
  assert.equal(plain.code, 0, plain.stdout + plain.stderr);
  assert.ok(plain.stdout.includes('bot:mover'), `the plain answer names the address, got: ${plain.stdout}`);
  assert.ok(plain.stdout.includes('--chat chat-night'), `the plain answer shows the road with --chat <id>, got: ${plain.stdout}`);
  const listed = orcaCallsOf(await box.orca.calls(), 'bot chats');
  assert.ok(listed.some((call) => orcaFlag(call, '--bot') === 'mover'), `the id is read from bot chats --bot mover, got: ${JSON.stringify(listed.map((call) => call.args))}`);
  await assertNoChatChanged(box);
});

test('R1 message to: the first long-lived session also gets its own chat when one is open with its name, not the Home Chat', async (t) => {
  const box = await createSandbox(t);
  await fleetIn(box);
  await chatsOf(box, 'mover', [
    { id: 'chat-night', title: 'night' },
    { id: 'chat-daily', title: 'daily' },
  ]);

  const answer = await askTo(box, 'mover/daily');

  assert.deepEqual(roadOf(answer), { transport: 'orca', address: 'bot:mover', chat: 'chat-daily' }, `got: ${JSON.stringify(answer)}`);
});

test('R1 message to: a closed chat of the session\'s name does not count; the open one of that name does', async (t) => {
  const box = await createSandbox(t);
  await fleetIn(box);
  // An Orca that lists the closed rows too, so obk must read `closed` itself.
  await box.orca.set({ closedChatsListed: true });
  await chatsOf(box, 'mover', [
    { id: 'chat-night-old', title: 'night', closed: true },
    { id: 'chat-night-new', title: 'night', closed: false },
  ]);

  const answer = await askTo(box, 'mover/night');

  assert.deepEqual(roadOf(answer), { transport: 'orca', address: 'bot:mover', chat: 'chat-night-new' }, `got: ${JSON.stringify(answer)}`);
});

test('R1 message to: the first long-lived session with no open chat of its name gets the Home Chat: bot:<bot> and no chat', async (t) => {
  const box = await createSandbox(t);
  await fleetIn(box);
  await box.orca.set({ closedChatsListed: true });
  // A closed chat of its name, and chats whose titles only begin with it.
  await chatsOf(box, 'mover', [
    { id: 'chat-daily-old', title: 'daily', closed: true },
    { id: 'chat-shift', title: 'daily shift' },
    { id: 'chat-dailies', title: 'dailies' },
    { id: 'chat-night', title: 'night' },
  ]);

  const answer = await askTo(box, 'mover/daily');
  const plain = await plainTo(box, 'mover/daily');

  assert.deepEqual(roadOf(answer), { transport: 'orca', address: 'bot:mover' }, `no chat key for the Home Chat, got: ${JSON.stringify(answer)}`);
  assert.equal(plain.code, 0, plain.stdout + plain.stderr);
  assert.ok(plain.stdout.includes('bot:mover'), `got: ${plain.stdout}`);
  assert.ok(!plain.stdout.includes('--chat'), `the Home Chat road has no --chat, got: ${plain.stdout}`);
  await assertNoChatChanged(box);
});

test('R1 message to: a temporary session listed first is not the first long-lived one: the next one gets the Home Chat, and it is refused', async (t) => {
  const box = await createSandbox(t);
  const bots = await fleetIn(box, { sessions: ['scratch', 'daily', 'night'] });
  await markTemporary(bots, 'mover', 'scratch');

  const daily = await askTo(box, 'mover/daily');
  const scratch = await plainTo(box, 'mover/scratch');

  assert.deepEqual(roadOf(daily), { transport: 'orca', address: 'bot:mover' }, `daily is the first long-lived session, got: ${JSON.stringify(daily)}`);
  await assertRefusedAndNothingSent(box, scratch, 'scratch');
});

test('R1 message to: with no temporary session in the way, the first entry of sessions: is the one that gets the Home Chat', async (t) => {
  // The contrast to the test above: the same bot.yaml, and nothing marked
  // temporary, so `scratch` is the first long-lived session and `daily` is not.
  const box = await createSandbox(t);
  await fleetIn(box, { sessions: ['scratch', 'daily', 'night'] });

  const scratch = await askTo(box, 'mover/scratch');
  const daily = await plainTo(box, 'mover/daily');

  assert.deepEqual(roadOf(scratch), { transport: 'orca', address: 'bot:mover' }, `got: ${JSON.stringify(scratch)}`);
  await assertRefusedAndNothingSent(box, daily, 'daily');
});

/**
 * The cases R1 refuses, each [label, setup, session]: the setup runs on the
 * fleet of `fleetIn` with mover's sessions daily (the first) and night.
 */
const REFUSED = [
  ['a session that is not the first, with no chat at all', async () => {}, 'night'],
  ['a session that is not the first, with only chats whose titles begin with its name', (box) => chatsOf(box, 'mover', [
    { id: 'chat-nightly', title: 'nightly' },
    { id: 'chat-shift', title: 'night shift' },
    { id: 'chat-daily', title: 'daily' },
  ]), 'night'],
  ['a session that is not the first, whose only chat of its name is closed', async (box) => {
    await box.orca.set({ closedChatsListed: true });
    await chatsOf(box, 'mover', [{ id: 'chat-night-old', title: 'night', closed: true }]);
  }, 'night'],
  ['a session bot.yaml does not list, with no chat of its name', async () => {}, 'ghost'],
  ['a session with two open chats of its name', (box) => chatsOf(box, 'mover', [
    { id: 'chat-night-1', title: 'night' },
    { id: 'chat-night-2', title: 'night' },
  ]), 'night'],
  ['the first long-lived session with two open chats of its name', (box) => chatsOf(box, 'mover', [
    { id: 'chat-daily-1', title: 'daily' },
    { id: 'chat-daily-2', title: 'daily' },
  ]), 'daily'],
  ['a session with an open chat of its name, when Orca refuses to list the chats', async (box) => {
    await chatsOf(box, 'mover', [{ id: 'chat-night', title: 'night' }]);
    await box.orca.set({ fail: { 'bot chats': { code: 'runtime_unavailable', message: 'the bot runtime is not there' } } });
  }, 'night'],
  // R1's "Orca cannot list the chats" is read here as a refusal for the first
  // session too: whether it has an open chat of its name cannot be known.
  ['the first long-lived session, when Orca refuses to list the chats', (box) => box.orca.set({
    fail: { 'bot chats': { code: 'runtime_unavailable', message: 'the bot runtime is not there' } },
  }), 'daily'],
  ['a session that is not the first, when the listing fails with no JSON', (box) => box.orca.set({
    crash: { command: 'bot chats', exitCode: 1, stderr: 'orca: lost the runtime\n' },
  }), 'night'],
];

for (const [label, setup, session] of REFUSED) {
  test(`R1 message to: ${label} is refused, naming the bot and the session`, async (t) => {
    const box = await createSandbox(t);
    await fleetIn(box);
    await setup(box);

    const result = await plainTo(box, `mover/${session}`);

    await assertRefusedAndNothingSent(box, result, session);
  });
}

test('R1 message to: a moved bot whose bot.yaml has no sessions: list has no Home Chat session; an open chat of the name still answers', async (t) => {
  const box = await createSandbox(t);
  const bots = await fleetIn(box, { sessions: [] });
  await editBotYaml(bots, 'mover', (doc) => { delete doc.sessions; });
  await chatsOf(box, 'mover', [{ id: 'chat-night', title: 'night' }]);

  const night = await askTo(box, 'mover/night');
  const daily = await plainTo(box, 'mover/daily');

  assert.deepEqual(roadOf(night), { transport: 'orca', address: 'bot:mover', chat: 'chat-night' }, `got: ${JSON.stringify(night)}`);
  await assertRefusedAndNothingSent(box, daily, 'daily');
});

test('R1 message to: the bot named alone keeps the Home Chat road, with chats of other names open', async (t) => {
  const box = await createSandbox(t);
  await fleetIn(box);
  await chatsOf(box, 'mover', [
    { id: 'chat-daily', title: 'daily' },
    { id: 'chat-mover', title: 'mover' },
  ]);

  const answer = await askTo(box, 'mover');

  assert.deepEqual(roadOf(answer), { transport: 'orca', address: 'bot:mover' }, `got: ${JSON.stringify(answer)}`);
  await assertNoChatChanged(box);
});

test('R1 message to: the bot named alone keeps the Home Chat road when Orca cannot list the chats', async (t) => {
  const box = await createSandbox(t);
  await fleetIn(box);
  await box.orca.set({ fail: { 'bot chats': { code: 'runtime_unavailable', message: 'the bot runtime is not there' } } });

  const answer = await askTo(box, 'mover');

  assert.deepEqual(roadOf(answer), { transport: 'orca', address: 'bot:mover' }, `got: ${JSON.stringify(answer)}`);
});

test('contrast: a bot with no moved: keeps today\'s road to its mailbox, with no chat, though Orca lists a chat of the session\'s name', async (t) => {
  const box = await createSandbox(t);
  const bots = await fleetIn(box, { more: [['stayer', 'codex']] });
  await chatsOf(box, 'stayer', [{ id: 'chat-stayer-daily', title: 'daily' }]);

  const answer = await askTo(box, 'stayer/daily');

  assert.deepEqual(roadOf(answer), { transport: 'orca', address: await addressOfMailbox(bots, 'stayer') }, `got: ${JSON.stringify(answer)}`);
});

// ------------------------------------------------------------ message send

test('R1 message send: a letter to a moved bot\'s session with an open chat of its name is posted to that chat, from the sender\'s own mailbox', async (t) => {
  const box = await createSandbox(t);
  const bots = await fleetIn(box);
  await chatsOf(box, 'mover', [
    { id: 'chat-daily', title: 'daily' },
    { id: 'chat-night', title: 'night' },
  ]);

  const result = await send(box, 'mover/night');

  assert.equal(result.code, 0, result.stdout + result.stderr);
  const call = await theOneSend(box);
  const writer = await addressOfMailbox(bots, 'writer');
  assert.deepEqual(
    { to: orcaFlag(call, '--to'), chat: orcaFlag(call, '--chat'), from: orcaFlag(call, '--from') },
    { to: 'bot:mover', chat: 'chat-night', from: writer },
    `got: ${JSON.stringify(call.args)}`,
  );
  const [message] = await box.orca.messages();
  assert.equal(message.subject, 'the API bot is stuck');
  assert.ok(message.body.includes('It cannot reach the staging host.'), `the text itself, got: ${message.body}`);
  await assertNoChatChanged(box);
});

test('R1 message send: a letter to the first long-lived session with no open chat of its name goes to the Home Chat, with no --chat', async (t) => {
  const box = await createSandbox(t);
  const bots = await fleetIn(box);
  await chatsOf(box, 'mover', [{ id: 'chat-night', title: 'night' }]);

  const result = await send(box, 'mover/daily');

  assert.equal(result.code, 0, result.stdout + result.stderr);
  const call = await theOneSend(box);
  assert.equal(orcaFlag(call, '--to'), 'bot:mover');
  assert.ok(!call.args.includes('--chat'), `the Home Chat takes no --chat, got: ${JSON.stringify(call.args)}`);
  assert.equal(orcaFlag(call, '--from'), await addressOfMailbox(bots, 'writer'));
  await assertNoChatChanged(box);
});

test('R1 message send: past a temporary session listed first, the first long-lived one gets the Home Chat, and the temporary one is refused', async (t) => {
  const box = await createSandbox(t);
  const bots = await fleetIn(box, { sessions: ['scratch', 'daily'] });
  await markTemporary(bots, 'mover', 'scratch');

  const scratch = await send(box, 'mover/scratch');
  await assertRefusedAndNothingSent(box, scratch, 'scratch');

  const daily = await send(box, 'mover/daily');

  assert.equal(daily.code, 0, daily.stdout + daily.stderr);
  const call = await theOneSend(box);
  assert.equal(orcaFlag(call, '--to'), 'bot:mover');
  assert.ok(!call.args.includes('--chat'), `got: ${JSON.stringify(call.args)}`);
});

for (const [label, setup, session] of REFUSED) {
  test(`R1 message send: ${label} is refused, naming the bot and the session, and nothing is sent`, async (t) => {
    const box = await createSandbox(t);
    await fleetIn(box);
    await setup(box);

    const result = await send(box, `mover/${session}`);

    await assertRefusedAndNothingSent(box, result, session);
  });
}

test('R1 message send: to the bot named alone the letter goes to the Home Chat, with no --chat, though a chat of a session\'s name is open', async (t) => {
  const box = await createSandbox(t);
  await fleetIn(box);
  await chatsOf(box, 'mover', [{ id: 'chat-daily', title: 'daily' }]);

  const result = await send(box, 'mover');

  assert.equal(result.code, 0, result.stdout + result.stderr);
  const call = await theOneSend(box);
  assert.equal(orcaFlag(call, '--to'), 'bot:mover');
  assert.ok(!call.args.includes('--chat'), `got: ${JSON.stringify(call.args)}`);
  await assertNoChatChanged(box);
});

test('contrast: message send to a bot with no moved: goes to its mailbox with no --chat, though Orca lists a chat of the session\'s name', async (t) => {
  const box = await createSandbox(t);
  const bots = await fleetIn(box, { more: [['stayer', 'codex']] });
  await chatsOf(box, 'stayer', [{ id: 'chat-stayer-daily', title: 'daily' }]);

  const result = await send(box, 'stayer/daily');

  assert.equal(result.code, 0, result.stdout + result.stderr);
  const call = await theOneSend(box);
  assert.equal(orcaFlag(call, '--to'), await addressOfMailbox(bots, 'stayer'));
  assert.ok(!call.args.includes('--chat'), `got: ${JSON.stringify(call.args)}`);
});
