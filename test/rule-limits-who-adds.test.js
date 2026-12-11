// Who may add a permission rule, as the kit's `limits` unit tells every bot
// (issue #907; the owner's sign-off on request permission-rule-who-adds, R1,
// requests/permission-rule-who-adds/request.md):
//
//   A bot's further permission rules are written through `obk permission
//   allow`. Bot Father, the fleet's manager, MAY add a rule for one of the
//   kit's own commands with no ask to the user. Bot Father decides any other
//   rule, and MUST ask the user first when it is not sure. Narrow and exact
//   only: a rule that lets a bot run any command, a program with any
//   arguments, or any file stays the user's to add by hand. An approval still
//   widens only after the user's yes, through `obk permission approval`. No
//   bot grants a rule or an approval to itself, and no bot edits one into or
//   out of a settings file by hand.
//
// What is checked is what a bot is given: the AGENTS.md the kit builds for a
// new bot, read under the heading of the limits unit, for a bot on each
// harness the kit builds rules for: Claude Code, Codex and Pi.
//
// The wording is the implementer's. Each claim is checked by its key words,
// all of them inside one paragraph of the unit, not by one fixed sentence.
// The units wrap their lines, so text is compared with its whitespace
// collapsed, and a paragraph is what lies between blank lines.
//
// A kit command in a unit is built to the CLI that built the file, by its own
// path (#344), so the command is looked for as the sandbox's own `obk`.
//
// Every run is in the sandbox (helpers/cli.js) with the fake Orca; nothing
// here reaches a real harness.

import assert from 'node:assert/strict';
import test from 'node:test';

import { createSandbox } from './helpers/cli.js';
import { agentsIn, blockIn, headingsIn, kitUnit, underIn } from './helpers/rules.js';

/** Whitespace collapsed to single spaces, ends trimmed: a wrapped line reads as one. */
const flat = (text) => text.replace(/\s+/g, ' ').trim();

/** The paragraphs of a section body, each one flattened. */
const paragraphsOf = (body) => body.split(/\n[ \t]*\n/).map(flat).filter((one) => one !== '');

/** The sentences of a paragraph: what ends at a full stop that a space or the end follows. */
const sentencesOf = (paragraph) => paragraph.split(/(?<=\.)\s+/).filter((one) => one !== '');

/** A string as a regular expression that matches it literally. */
const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A kit command as the built file gives it: the sandbox's own CLI, bare or
 * shell-quoted, then the words of the command.
 */
const kitCommand = (cli, words) => new RegExp(`'?${literal(cli)}'? ${words}\\b`);

/** The harnesses the kit builds rules for. */
const HARNESSES = ['claude', 'codex', 'pi'];

/** A name that appears in no sentence of the kit's own. */
const BOT = 'quill-bot';

/** A hard limit for each harness's test, so a wait that never ends fails rather than hangs. */
const LIMIT = { timeout: 120_000 };

/** The words of "with no ask to the user", however the unit puts it. */
const NO_ASK = /\bno ask|without (an )?ask|without asking|need not ask|needs no (ask|yes)|does not ask|with no yes/i;

/**
 * The claims of R1, each a set of patterns that must all match inside one
 * paragraph of the unit. `command` is a kit command that paragraph must give.
 */
const CLAIMS = [
  {
    name: 'Bot Father, the fleet\'s manager, may add a rule for one of the kit\'s own commands with no ask, through permission allow (R1, criterion 2)',
    patterns: [/Bot Father/, /\bmanager\b/i, /\badds?\b/i, /kit's own\b[^.]*\bcommands?\b/i, NO_ASK],
    command: 'permission allow',
  },
  {
    name: 'Bot Father decides any other rule, and asks the user first when it is not sure (R1, criterion 3)',
    patterns: [/Bot Father/, /\bdecides?\b/i, /\bany other\b|\bother rules?\b/i, /\bask(s|ing)? the user\b/i, /\bnot sure\b|\bunsure\b|\bin doubt\b|\buncertain\b/i],
  },
  {
    name: 'a rule for any command, a program with any arguments, or any file stays the user\'s to add by hand (R1, criterion 4)',
    patterns: [/\bany command\b/i, /\bprogram\b[^.]*\bany arguments\b/i, /\bany file\b/i, /\buser\b/i, /\bby hand\b/i],
  },
  {
    name: 'an approval widens only after the user\'s yes, through permission approval (R1, criterion 5)',
    patterns: [/\bapproval\b/i, /\bwiden/i, /\bonly\b/i, /\buser's yes\b|\buser says yes\b|\byes from the user\b/i],
    command: 'permission approval',
  },
  {
    name: 'no bot grants a rule or an approval to itself (R1, criterion 6)',
    patterns: [/\bno bot\b|\bnever\b|\bnot\b/i, /\bgrants?\b/i, /\brules?\b/i, /\bapprovals?\b/i, /\bitself\b|\byourself\b/i],
  },
  {
    name: 'no bot edits a rule or an approval into or out of a settings file by hand (R1, criterion 6)',
    patterns: [/\bno bot\b|\bnever\b|\bnot\b/i, /\bedits?\b/i, /\b(in|into) or out\b/i, /\bsettings file\b/i, /\bby hand\b/i],
  },
];

/** The limits unit's section of a new bot's AGENTS.md, failing with the headings when it is not there. */
async function limitsIn(bots, what) {
  const { title } = await kitUnit('limits');
  const body = blockIn(await agentsIn(bots, BOT)).body;
  const under = underIn(body, title);
  assert.ok(under !== undefined, `${what} should carry the limits unit under "${title}", got headings: ${headingsIn(body)}`);
  return { title, under };
}

for (const harness of HARNESSES) {
  test(`a new ${harness} bot's limits unit says who may add a permission rule, as R1 of permission-rule-who-adds says (#907)`, LIMIT, async (t) => {
    const box = await createSandbox(t);
    const bots = box.path('bots');
    const init = await box.run(['init', '--bots', 'bots', '--harness', 'claude']);
    assert.equal(init.code, 0, `${init.stdout}${init.stderr}`);
    const made = await box.run(['bot', 'create', '--bots', 'bots', '--name', BOT, '--harness', harness]);
    assert.equal(made.code, 0, `${made.stdout}${made.stderr}`);

    const what = `the ${harness} bot's AGENTS.md`;
    const { title, under } = await limitsIn(bots, what);
    const paragraphs = paragraphsOf(under);
    const shown = `"${title}" in ${what}, paragraphs:\n${paragraphs.join('\n\n')}`;

    for (const { name, patterns, command } of CLAIMS) {
      await t.test(`${harness}: ${name}`, () => {
        const wanted = command === undefined ? patterns : [...patterns, kitCommand(box.cli, command)];
        const holding = paragraphs.filter((paragraph) => wanted.every((pattern) => pattern.test(paragraph)));
        assert.ok(
          holding.length > 0,
          `one paragraph should match all of ${wanted.map(String).join(', ')}; ${shown}`,
        );
      });
    }

    await t.test(`${harness}: the unit no longer says that a rule beyond the default set waits for the user's yes, nor "Bot Father included" (R1, criterion 1)`, () => {
      // The presence beside the absence: the unit is there and holds the new
      // claim, so an empty or missing unit cannot pass.
      assert.ok(
        paragraphs.some((paragraph) => /Bot Father/.test(paragraph) && kitCommand(box.cli, 'permission allow').test(paragraph)),
        `a paragraph should name Bot Father and give the kit's permission allow command; ${shown}`,
      );

      assert.ok(!/Bot Father included/i.test(flat(under)), `the unit should no longer say "Bot Father included"; ${shown}`);

      const waits = paragraphs.flatMap(sentencesOf).filter((sentence) =>
        /\bdefault set\b|\banything else\b|\bany other\b/i.test(sentence) && /\buser's yes\b|\buser says yes\b|\byes from the user\b/i.test(sentence));
      assert.deepEqual(
        waits,
        [],
        `no sentence should say that a rule beyond the default set waits for the user's yes; ${shown}`,
      );
    });
  });
}
