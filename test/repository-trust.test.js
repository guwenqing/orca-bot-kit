// Claude Code 2.1.336 adds a block to its folder trust when the folder is inside
// a git repository, and gives the yes choice new words (#877). A bots folder is a
// git repository, and each bot folder is inside it. A live test may answer that
// block only where the repository it names is the run's own throwaway bots
// folder (`repository`); for any other repository it answers nothing, and says
// what it saw. Screens the helpers accept today stay accepted, and screens they
// refuse today stay refused. Read through helpers/screens.js `claudeTrustOf`,
// `onlyKitTrustOf` and `onlyPlainTrustOf`, and helpers/claude-trust.js
// `claudeTrustAt`, on the screen as captured and on that screen changed one way
// at a time.

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { defaultRules } from '../src/permissions.js';
import { claudeTrustAt } from './helpers/claude-trust.js';
import { CLAUDE_TRUST, claudeTrustOf, onlyKitTrustOf, onlyPlainTrustOf } from './helpers/screens.js';

// ------------------------------------------------------------ the 2.1.336 capture

/** The throwaway bots folder of the live run that met the screen (kit-dev work/developer-802/877-captured-screen.txt). */
const BOTS = '/private/var/folders/9c/kh9z1_yd1gq9y0x3pm7h79cm0000gn/T/obk-system-skill-refs-DU18zm';

/** The same bots folder in the other spelling of a macOS temp path. */
const BOTS_VAR = BOTS.replace(/^\/private/, '');

/** The CLI that run's kit called itself back with, as its launch line shows. */
const CLI = '/Volumes/DevData/projects/ai/mybots/bots/kit-dev/work/developer-802/repo/src/cli.js';

/** The bot folder its tab opened in, the folder the screen names. */
const FOLDER = `${BOTS}/bots/arch-claude`;
const FOLDER_VAR = FOLDER.replace(/^\/private/, '');

/** The kit's default rules for that bots folder: what the tab's settings allow, nothing more. */
const DEFAULTS = defaultRules(BOTS, CLI);
const KIT = { allow: DEFAULTS, defaults: DEFAULTS };

/** The rows the runner printed above the screen: the tab's launch line, wrapped, and the mailbox step's answer. */
const V336_LAUNCH = [
  '➜  arch-claude git:(main) ✗ /Volumes/DevData/projects/ai/mybots/bots/kit-dev/work/developer-802/repo/src/cli.js session mailbox --bots /private/var/folders/9c/kh9z1_yd1gq9y0x3pm7h79cm0000gn/T/obk-system-skill-refs-DU18zm --bot arch-claude --session daily; OBK_TAB_SHELL=$$ OBK_CLI=/Volumes/DevData/projects/ai/mybots/bots/kit-dev/work/developer-802/repo/src/cli.js claude',
  ' --permission-mode auto -n arch-claude.daily.3pfieowd --model claude-haiku-5-5 --effort low --settings \'{"autoMemoryDirectory":"/private/var/folders/9c/kh9z1_yd1gq9y0x3pm7h79cm0000gn/T/obk-system-skill-refs-DU18zm/bots/arch-claude/claude-memory","disableRemoteControl":true}\' --append-system-prompt-file /private/var/folders/9c/kh9z1_yd1gq9y0x3pm7h79cm0000gn/T/obk-system',
  '-skill-refs-DU18zm.prompts/arch-claude/system-5a1436204c0ff053.md -- \'You are a system test\'\\\'\'s bot and you own nothing. Reply now with READY-5316 in lower case and nothing else, and then wait for the next message.\'',
  'arch-claude/daily has its mailbox run_15bf1b06541c, made in this tab.',
];

const HEAD = ' This folder is part of the repository at:';
/** The block's path row, as Claude Code draws it: a bar, then the repository. */
const repoRow = (repository) => ` │ ${repository}`;
const SAYS = ' Saying yes trusts that whole repository, including anything added there later, and its settings can run commands.';
const NO = ' ❯ No, exit';
const YES_NEW = '   Yes, I trust this folder and its repository';
const YES_OLD = '   Yes, I trust this folder';
const GUIDE = ' Security guide';
const LOADS = ' Trusting this folder loads .claude/settings.json (runs commands).';
const FOOT = ' Enter to confirm · Esc to cancel';

/**
 * SEEN LIVE on 2026-12-04 at 00:01 EST, on Claude Code 2.1.336, in a tab of 411
 * columns: the rows the test's assertion message printed, from the rule row
 * across the tab down, with the message's indent of six spaces taken off and
 * nothing else changed. The paths are that run's own throwaway folder.
 */
const V336_ROWS = [
  '─'.repeat(411),
  ' Accessing workspace:',
  ' /private/var/folders/9c/kh9z1_yd1gq9y0x3pm7h79cm0000gn/T/obk-system-skill-refs-DU18zm/bots/arch-claude',
  ' Quick safety check: Is this a project you created or one you trust? (Like your own code, a well-known open source project, or work from your team). If not, take a moment to review what\'s in this folder first.',
  ' Claude Code\'ll be able to read, edit, and execute files here.',
  ' ⚠ This folder pre-approves 32 tool permissions in .claude/settings.json:',
  '   Bash(/Volumes/DevData/projects/ai/mybots/bots/kit-dev/work/d…, Bash(git add:*), Bash(git commit:*), and Read(//private/var/folders/9c/kh9z1_yd1gq9y0x3pm7h79cm0000gn…',
  ' These will apply without asking. Only proceed if you trust this configuration.',
  ' ⚠ This folder configures hooks that can run commands without asking, declared in .claude/settings.json',
  ' Trusting this folder loads .claude/settings.json (runs commands).',
  ' Security guide',
  ' This folder is part of the repository at:',
  ' │ /private/var/folders/9c/kh9z1_yd1gq9y0x3pm7h79cm0000gn/T/obk-system-skill-refs-DU18zm',
  ' Saying yes trusts that whole repository, including anything added there later, and its settings can run commands.',
  ' ❯ No, exit',
  '   Yes, I trust this folder and its repository',
  ' Enter to confirm · Esc to cancel',
];

/** The three rows of the block, as captured, for the repository `repository`. */
const block = (repository) => [HEAD, repoRow(repository), SAYS];

// ------------------------------------------------------------------- helpers

/** `rows` with the row `from` changed to `to`, or taken out for `to` undefined. The row must be there. */
const swap = (rows, from, to) => {
  assert.ok(rows.includes(from), `the premise: the screen has the row ${from}`);
  return rows.flatMap((row) => (row === from ? (to === undefined ? [] : [to]) : [row]));
};

/** `rows` with `extra` (a list of rows) put in at `at`. */
const putIn = (rows, at, extra) => [...rows.slice(0, at), ...extra, ...rows.slice(at)];

/** `rows` with each row of `taken` taken out. */
const without = (rows, taken) => rows.filter((row) => !taken.includes(row));

/** `rows` with the block's path row naming `repository`. */
const naming = (rows, repository) => rows.map((row) => (row.startsWith(' │ ') ? repoRow(repository) : row));

/** `rows` with the pointer moved from "No, exit" to the yes choice `yes`. */
const pointerOnYes = (rows, yes) => swap(swap(rows, NO, '   No, exit'), yes, ` ❯ ${yes.trim()}`);

/** Asserts `said` is undefined: the screen is answered. */
const answered = (said, label) => assert.equal(said, undefined, `${label}: answered, not refused, but it said: ${said}`);

/** Asserts `said` is a refusal, and that it names each of `seen`. */
const refused = (said, ...seen) => {
  assert.equal(typeof said, 'string', `refused, not answered: ${said}`);
  for (const what of seen) assert.ok(said.includes(what), `the refusal names ${what}: ${said}`);
};

/** The regexp special characters of `text` escaped. */
const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Asserts the refusal `said` names the path `shown` as a whole path: not only as
 * the start of a longer path that the refusal names (the bots folder starts with
 * its parent's text, the bot folder with the bots folder's).
 */
const namesPath = (said, shown) => {
  assert.equal(typeof said, 'string', `refused, not answered: ${said}`);
  assert.match(said, new RegExp(`${literal(shown)}(?![\\w/.-])`), `the refusal names the path the screen showed, ${shown}: ${said}`);
};

// ------------------------------------------------------- the premise of the capture

test('premise: the kit\'s default set for the captured paths is the 32 rules the screen counts, and the four items its rule row lists fit them', () => {
  assert.equal(DEFAULTS.length, 32);
  assert.ok(DEFAULTS.includes('Bash(git add:*)') && DEFAULTS.includes('Bash(git commit:*)'));
  assert.ok(DEFAULTS.some((rule) => rule.startsWith('Bash(/Volumes/DevData/projects/ai/mybots/bots/kit-dev/work/d')));
  assert.ok(DEFAULTS.some((rule) => rule.startsWith('Read(//private/var/folders/9c/kh9z1_yd1gq9y0x3pm7h79cm0000gn')));
});

// Every row above the block is the 2.1.330 kit screen, which the helpers take
// today (the capture's own note: the refusal named the block's first row). So the
// capture without its block and with the old yes choice is answered now, and a
// refusal below is about the block or the yes choice, not about another row.
test('premise (passes now): the capture without its three block rows, its yes choice in the old words, is the 2.1.330 kit screen, and is answered', () => {
  const old = swap(without(V336_ROWS, block(BOTS)), YES_NEW, YES_OLD);
  answered(claudeTrustOf(old, FOLDER, KIT), 'without repository');
  answered(claudeTrustOf(old, FOLDER, { ...KIT, repository: BOTS }), 'with repository');
});

// ------------------------------------------------------ C1: the 2.1.336 kit screen

test('C1: the 2.1.336 kit screen as captured is answered when `repository` is the bots folder its block names, by claudeTrustOf and by onlyKitTrustOf', () => {
  answered(claudeTrustOf(V336_ROWS, FOLDER, { ...KIT, repository: BOTS }), 'claudeTrustOf');
  answered(onlyKitTrustOf(V336_ROWS, FOLDER, { ...KIT, repository: BOTS }), 'onlyKitTrustOf');
});

test('C1: the 2.1.336 kit screen is answered with the tab\'s launch line and mailbox answer above it', () => {
  answered(claudeTrustOf([...V336_LAUNCH, ...V336_ROWS], FOLDER, { ...KIT, repository: BOTS }), 'launch rows above');
});

test('C1: the repository in either spelling of a macOS temp path, on the screen and in `repository`, is the same folder', () => {
  for (const shown of [BOTS, BOTS_VAR]) {
    for (const repository of [BOTS, BOTS_VAR]) {
      const rows = naming(V336_ROWS, shown);
      answered(claudeTrustOf(rows, FOLDER, { ...KIT, repository }), `the screen shows ${shown}, repository ${repository}`);
      answered(onlyKitTrustOf(rows, FOLDER, { ...KIT, repository }), `onlyKitTrustOf: the screen shows ${shown}, repository ${repository}`);
    }
  }
});

test('C1: the bot folder in the other spelling as well as the repository is answered', () => {
  answered(claudeTrustOf(V336_ROWS, FOLDER_VAR, { ...KIT, repository: BOTS_VAR }), 'the test knows both as /var');
  const shown = naming(swap(V336_ROWS, ` ${FOLDER}`, ` ${FOLDER_VAR}`), BOTS_VAR);
  answered(claudeTrustOf(shown, FOLDER, { ...KIT, repository: BOTS }), 'the screen shows both as /var, the test knows /private/var');
});

// ---------------------------------------------------- C2: the plain screen, rebuilt

/** The folder and the bots folder the captured 2.1.283 plain screen (CLAUDE_TRUST) names, as it spells them. */
const PLAIN_FOLDER = '<tmp>/obk-system-question-Xygmnk/bots/bot-father';
const PLAIN_BOTS = '<tmp>/obk-system-question-Xygmnk';

/** The plain screen for a folder that allows nothing. */
const PLAIN = { allow: [], defaults: DEFAULTS };

/**
 * The plain folder trust (nothing pre-approved) on 2.1.336. NOT SEEN LIVE: a
 * RECONSTRUCTION. It is the captured 2.1.283 plain screen CLAUDE_TRUST with the
 * three block rows of the 2.1.336 capture put in between "Security guide" and
 * "❯ No, exit", for `repository`, and the yes choice in the new words.
 */
const plain336 = (repository, rows = CLAUDE_TRUST) => {
  const at = rows.indexOf(NO);
  assert.equal(rows[at - 1], GUIDE, 'the premise: "Security guide" stands right above "❯ No, exit"');
  return swap(putIn(rows, at, block(repository)), YES_OLD, YES_NEW);
};
const PLAIN_336 = plain336(PLAIN_BOTS);

test('C2: the plain screen with the block (a reconstruction) is answered when `repository` is the bots folder it names, by claudeTrustOf and by onlyPlainTrustOf', () => {
  answered(claudeTrustOf(PLAIN_336, PLAIN_FOLDER, { ...PLAIN, repository: PLAIN_BOTS }), 'claudeTrustOf');
  answered(onlyPlainTrustOf(PLAIN_336, PLAIN_FOLDER, { repository: PLAIN_BOTS }), 'onlyPlainTrustOf');
});

test('C2: on the plain screen with the block (a reconstruction), the repository in either spelling of a macOS temp path is the same folder', () => {
  const real = CLAUDE_TRUST.map((row) => (row.trim() === PLAIN_FOLDER ? ` ${FOLDER}` : row));
  for (const shown of [BOTS, BOTS_VAR]) {
    for (const repository of [BOTS, BOTS_VAR]) {
      const rows = plain336(shown, real);
      answered(claudeTrustOf(rows, FOLDER, { ...PLAIN, repository }), `the screen shows ${shown}, repository ${repository}`);
      answered(onlyPlainTrustOf(rows, FOLDER, { repository }), `onlyPlainTrustOf: the screen shows ${shown}, repository ${repository}`);
    }
  }
});

// ------------------------------------------------------ C3: what stays refused

/** The parent of the bots folder, a sibling, a folder whose text only starts with the bots folder's, the bot folder, and a folder inside the bots folder. */
const OTHERS = [
  ['the parent of the bots folder', '/private/var/folders/9c/kh9z1_yd1gq9y0x3pm7h79cm0000gn/T'],
  ['a sibling of the bots folder', '/private/var/folders/9c/kh9z1_yd1gq9y0x3pm7h79cm0000gn/T/obk-system-other-ZZZZZZ'],
  ['a folder that only starts with the bots folder\'s text', `${BOTS}-other`],
  ['the bot folder itself', FOLDER],
  ['a folder inside the bots folder', `${BOTS}/bots`],
];

for (const [label, other] of OTHERS) {
  test(`C3, C6: the kit screen whose block names ${label} is refused, naming that path`, () => {
    for (const repository of [BOTS, BOTS_VAR]) {
      namesPath(claudeTrustOf(naming(V336_ROWS, other), FOLDER, { ...KIT, repository }), other);
      namesPath(onlyKitTrustOf(naming(V336_ROWS, other), FOLDER, { ...KIT, repository }), other);
    }
    const bare = other.replace(/^\/private/, '');
    namesPath(claudeTrustOf(naming(V336_ROWS, bare), FOLDER, { ...KIT, repository: BOTS }), bare);
  });

  test(`C3, C6: the plain screen (a reconstruction) whose block names ${label} is refused, naming that path`, () => {
    const real = CLAUDE_TRUST.map((row) => (row.trim() === PLAIN_FOLDER ? ` ${FOLDER}` : row));
    const rows = plain336(other, real);
    namesPath(claudeTrustOf(rows, FOLDER, { ...PLAIN, repository: BOTS }), other);
    namesPath(onlyPlainTrustOf(rows, FOLDER, { repository: BOTS }), other);
  });

  test(`C3, C6: the kit screen whose block names the bots folder is refused when \`repository\` is ${label}, naming the path the screen showed`, () => {
    namesPath(claudeTrustOf(V336_ROWS, FOLDER, { ...KIT, repository: other }), BOTS);
    namesPath(onlyKitTrustOf(V336_ROWS, FOLDER, { ...KIT, repository: other }), BOTS);
  });
}

test('C3: with no `repository` given, the screens with the block are refused, as today', () => {
  refused(claudeTrustOf(V336_ROWS, FOLDER, KIT));
  refused(claudeTrustOf(V336_ROWS, FOLDER, { ...KIT, repository: undefined }));
  refused(onlyKitTrustOf(V336_ROWS, FOLDER, KIT));
  refused(claudeTrustOf(PLAIN_336, PLAIN_FOLDER, PLAIN));
  refused(onlyPlainTrustOf(PLAIN_336, PLAIN_FOLDER));
  refused(onlyPlainTrustOf(PLAIN_336, PLAIN_FOLDER, {}));
});

test('C3: the block with the yes choice in the old words "Yes, I trust this folder" is refused', () => {
  refused(claudeTrustOf(swap(V336_ROWS, YES_NEW, YES_OLD), FOLDER, { ...KIT, repository: BOTS }));
  refused(onlyKitTrustOf(swap(V336_ROWS, YES_NEW, YES_OLD), FOLDER, { ...KIT, repository: BOTS }));
  refused(claudeTrustOf(swap(PLAIN_336, YES_NEW, YES_OLD), PLAIN_FOLDER, { ...PLAIN, repository: PLAIN_BOTS }));
  refused(onlyPlainTrustOf(swap(PLAIN_336, YES_NEW, YES_OLD), PLAIN_FOLDER, { repository: PLAIN_BOTS }));
});

test('C3: the yes choice in the new words without the block is refused', () => {
  const kit = without(V336_ROWS, block(BOTS));
  refused(claudeTrustOf(kit, FOLDER, { ...KIT, repository: BOTS }));
  refused(claudeTrustOf(kit, FOLDER, KIT));
  refused(onlyKitTrustOf(kit, FOLDER, { ...KIT, repository: BOTS }));
  const plain = without(PLAIN_336, block(PLAIN_BOTS));
  refused(claudeTrustOf(plain, PLAIN_FOLDER, { ...PLAIN, repository: PLAIN_BOTS }));
  refused(claudeTrustOf(plain, PLAIN_FOLDER, PLAIN));
  refused(onlyPlainTrustOf(plain, PLAIN_FOLDER, { repository: PLAIN_BOTS }));
});

test('C3: a changed or missing "Saying yes trusts…" row is refused', () => {
  for (const [label, to] of [
    ['missing', undefined],
    ['a word changed', ' Saying yes trusts that whole folder, including anything added there later, and its settings can run commands.'],
    ['words taken off its end', ' Saying yes trusts that whole repository, including anything added there later.'],
    ['a word added', ' Saying yes trusts that whole repository, including anything added there later, and its settings can run any commands.'],
    ['its full stop taken off', ' Saying yes trusts that whole repository, including anything added there later, and its settings can run commands'],
  ]) {
    const said = claudeTrustOf(swap(V336_ROWS, SAYS, to), FOLDER, { ...KIT, repository: BOTS });
    assert.equal(typeof said, 'string', `kit screen, the row ${label}: refused, not answered: ${said}`);
    const plain = onlyPlainTrustOf(swap(PLAIN_336, SAYS, to), PLAIN_FOLDER, { repository: PLAIN_BOTS });
    assert.equal(typeof plain, 'string', `plain screen, the row ${label}: refused, not answered: ${plain}`);
  }
});

test('C3: a missing path row, or a missing or changed head row, is refused', () => {
  for (const [label, from, to] of [
    ['no path row', repoRow(BOTS), undefined],
    ['the path row without its bar', repoRow(BOTS), ` ${BOTS}`],
    ['no head row', HEAD, undefined],
    ['a changed head row', HEAD, ' This folder is part of the project at:'],
  ]) {
    const said = claudeTrustOf(swap(V336_ROWS, from, to), FOLDER, { ...KIT, repository: BOTS });
    assert.equal(typeof said, 'string', `kit screen, ${label}: refused, not answered: ${said}`);
  }
  for (const [label, from, to] of [
    ['no path row', repoRow(PLAIN_BOTS), undefined],
    ['no head row', HEAD, undefined],
  ]) {
    const said = onlyPlainTrustOf(swap(PLAIN_336, from, to), PLAIN_FOLDER, { repository: PLAIN_BOTS });
    assert.equal(typeof said, 'string', `plain screen, ${label}: refused, not answered: ${said}`);
  }
});

test('C3: the block in another place is refused: before "Security guide", before the hooks row, after the choices, after the foot', () => {
  const alone = without(V336_ROWS, block(BOTS));
  for (const [label, at] of [
    ['before "Security guide"', alone.indexOf(GUIDE)],
    ['before "Trusting this folder loads"', alone.indexOf(LOADS)],
    ['before the hooks row', alone.findIndex((row) => row.includes('configures hooks'))],
    ['after the choices', alone.indexOf(FOOT)],
    ['after the foot', alone.length],
  ]) {
    assert.ok(at > 0, `the premise: the place ${label} is there`);
    const said = claudeTrustOf(putIn(alone, at, block(BOTS)), FOLDER, { ...KIT, repository: BOTS });
    assert.equal(typeof said, 'string', `kit screen, the block ${label}: refused, not answered: ${said}`);
  }
  const plainAlone = without(PLAIN_336, block(PLAIN_BOTS));
  for (const [label, at] of [
    ['before "Security guide"', plainAlone.indexOf(GUIDE)],
    ['after the choices', plainAlone.indexOf(FOOT)],
    ['after the foot', plainAlone.length],
  ]) {
    const said = onlyPlainTrustOf(putIn(plainAlone, at, block(PLAIN_BOTS)), PLAIN_FOLDER, { repository: PLAIN_BOTS });
    assert.equal(typeof said, 'string', `plain screen, the block ${label}: refused, not answered: ${said}`);
  }
});

test('C3: the rows of the block in another order are refused', () => {
  const at = V336_ROWS.indexOf(HEAD);
  for (const order of [[repoRow(BOTS), HEAD, SAYS], [HEAD, SAYS, repoRow(BOTS)], [SAYS, HEAD, repoRow(BOTS)]]) {
    const shown = putIn(without(V336_ROWS, block(BOTS)), at, order);
    const said = claudeTrustOf(shown, FOLDER, { ...KIT, repository: BOTS });
    assert.equal(typeof said, 'string', `the order ${order.map((row) => row.trim().slice(0, 12)).join(' / ')}: refused, not answered: ${said}`);
  }
});

test('C3: an extra row inside the block is refused', () => {
  const head = V336_ROWS.indexOf(HEAD);
  for (const [label, at, extra] of [
    ['new words after the head row', head + 1, ' A row with new words.'],
    ['new words after the path row', head + 2, ' A row with new words.'],
    ['a second path row for the bots folder', head + 2, repoRow(BOTS)],
    ['a second path row for another folder', head + 2, repoRow(`${BOTS}-other`)],
    ['a bar row with nothing on it', head + 2, ' │'],
  ]) {
    const said = claudeTrustOf(putIn(V336_ROWS, at, [extra]), FOLDER, { ...KIT, repository: BOTS });
    assert.equal(typeof said, 'string', `kit screen, ${label}: refused, not answered: ${said}`);
  }
  const plainHead = PLAIN_336.indexOf(HEAD);
  for (const [label, at, extra] of [
    ['new words after the head row', plainHead + 1, ' A row with new words.'],
    ['a second path row', plainHead + 2, repoRow(PLAIN_BOTS)],
  ]) {
    const said = onlyPlainTrustOf(putIn(PLAIN_336, at, [extra]), PLAIN_FOLDER, { repository: PLAIN_BOTS });
    assert.equal(typeof said, 'string', `plain screen, ${label}: refused, not answered: ${said}`);
  }
});

test('C3: the pointer on the yes choice, not on "No, exit", is refused', () => {
  refused(claudeTrustOf(pointerOnYes(V336_ROWS, YES_NEW), FOLDER, { ...KIT, repository: BOTS }));
  refused(onlyKitTrustOf(pointerOnYes(V336_ROWS, YES_NEW), FOLDER, { ...KIT, repository: BOTS }));
  refused(claudeTrustOf(pointerOnYes(PLAIN_336, YES_NEW), PLAIN_FOLDER, { ...PLAIN, repository: PLAIN_BOTS }));
  refused(onlyPlainTrustOf(pointerOnYes(PLAIN_336, YES_NEW), PLAIN_FOLDER, { repository: PLAIN_BOTS }));
});

test('C3: every other check stays on the 2.1.336 kit screen: the folder, the count, the rules and the allow list', () => {
  const repository = BOTS;
  refused(claudeTrustOf(V336_ROWS, `${BOTS}/bots/other-bot`, { ...KIT, repository }), FOLDER);
  refused(claudeTrustOf(swap(V336_ROWS, ' ⚠ This folder pre-approves 32 tool permissions in .claude/settings.json:', ' ⚠ This folder pre-approves 33 tool permissions in .claude/settings.json:'), FOLDER, { ...KIT, repository }), '33');
  const rules = V336_ROWS[6];
  refused(claudeTrustOf(swap(V336_ROWS, rules, rules.replace('Bash(git add:*)', 'Bash(rm -rf:*)')), FOLDER, { ...KIT, repository }), 'Bash(rm -rf:*)');
  refused(claudeTrustOf(V336_ROWS, FOLDER, { allow: [...DEFAULTS.slice(1), 'Bash(rm -rf:*)'], defaults: DEFAULTS, repository }), 'Bash(rm -rf:*)');
  refused(claudeTrustOf(V336_ROWS, FOLDER, { allow: [], defaults: DEFAULTS, repository }));
  refused(onlyPlainTrustOf(V336_ROWS, FOLDER, { repository }));
});

// ------------------------------------------------------ C4: old screens unchanged

/** Claude Code 2.1.325's kit screen, SEEN LIVE on 2026-11-03 (test/plain-trust.test.js LIVE_ROWS, from its rule row down). */
const V325_BOTS = '/private/var/folders/9c/kh9z1_yd1gq9y0x3pm7h79cm0000gn/T/obk-system-memory-write-I5d4pI';
const V325_FOLDER = `${V325_BOTS}/bots/memory-write`;
const V325_DEFAULTS = defaultRules(V325_BOTS, '/Volumes/DevData/projects/ai/mybots/bots/kit-dev/work/developer-722/orca-bot-kit/src/cli.js');
const V325_ROWS = [
  '───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────',
  ' Accessing workspace:',
  ' /private/var/folders/9c/kh9z1_yd1gq9y0x3pm7h79cm0000gn/T/obk-system-memory-write-I5d4pI/bots/memory-write',
  ' Quick safety check: Is this a project you created or one you trust? (Like your own code, a well-known open source project, or',
  ' work from your team). If not, take a moment to review what\'s in this folder first.',
  ' Claude Code\'ll be able to read, edit, and execute files here.',
  ' ⚠ This folder pre-approves 32 tool permissions in .claude/settings.json:',
  '   Bash(/Volumes/DevData/projects/ai/mybots/bots/kit-dev/work/d…, Bash(git add:*), Bash(git commit:*), and',
  ' Read(//private/var/folders/9c/kh9z1_yd1gq9y0x3pm7h79cm0000gn…',
  ' These will apply without asking. Only proceed if you trust this configuration.',
  ' Security guide',
  ' ❯ No, exit',
  '   Yes, I trust this folder',
  ' Enter to confirm · Esc to cancel',
];

/** Claude Code 2.1.326's kit screen, SEEN LIVE on 2026-11-17 (test/plain-trust.test.js V326_ROWS). */
const V326_BOTS = '/private/var/folders/9c/kh9z1_yd1gq9y0x3pm7h79cm0000gn/T/obk-system-added-parts-live-aMnjgU';
const V326_FOLDER = `${V326_BOTS}/bots/ap-fable-5-2`;
const V326_DEFAULTS = defaultRules(V326_BOTS, '/Volumes/DevData/projects/ai/mybots/bots/kit-dev/work/developer-751/src/cli.js');
const V326_ROWS = [
  '─'.repeat(137),
  ' Accessing workspace:',
  ' /private/var/folders/9c/kh9z1_yd1gq9y0x3pm7h79cm0000gn/T/obk-system-added-parts-live-aMnjgU/bots/ap-fable-5-2',
  ' Quick safety check: Is this a project you created or one you trust? (Like your own code, a well-known open source project, or work from',
  ' your team). If not, take a moment to review what\'s in this folder first.',
  ' Claude Code\'ll be able to read, edit, and execute files here.',
  ' ⚠ This folder pre-approves 32 tool permissions in .claude/settings.json:',
  '   Bash(/Volumes/DevData/projects/ai/mybots/bots/kit-dev/work/d…, Bash(git add:*), Bash(git commit:*), and',
  ' Read(//private/var/folders/9c/kh9z1_yd1gq9y0x3pm7h79cm0000gn…',
  ' These will apply without asking. Only proceed if you trust this configuration.',
  ' Trusting this folder loads .claude/settings.json (runs commands).',
  ' Security guide',
  ' ❯ No, exit',
  '   Yes, I trust this folder',
  ' Enter to confirm · Esc to cancel',
];

/** Claude Code 2.1.330's kit screen, SEEN LIVE on 2026-11-21 (test/plain-trust.test.js V330_ROWS). */
const V330_BOTS = '/private/var/folders/9c/kh9z1_yd1gq9y0x3pm7h79cm0000gn/T/obk-system-mail-no-open-tab-qoXKBP';
const V330_FOLDER = `${V330_BOTS}/bots/no-open-tab`;
const V330_DEFAULTS = defaultRules(V330_BOTS, '/Volumes/DevData/projects/ai/mybots/bots/kit-dev/work/developer-841/repo/src/cli.js');
const V330_ROWS = [
  '─'.repeat(156),
  ' Accessing workspace:',
  ' /private/var/folders/9c/kh9z1_yd1gq9y0x3pm7h79cm0000gn/T/obk-system-mail-no-open-tab-qoXKBP/bots/no-open-tab',
  ' Quick safety check: Is this a project you created or one you trust? (Like your own code, a well-known open source project, or work from your team). If',
  ' not, take a moment to review what\'s in this folder first.',
  ' Claude Code\'ll be able to read, edit, and execute files here.',
  ' ⚠ This folder pre-approves 32 tool permissions in .claude/settings.json:',
  '   Bash(/Volumes/DevData/projects/ai/mybots/bots/kit-dev/work/d…, Bash(git add:*), Bash(git commit:*), and',
  ' Read(//private/var/folders/9c/kh9z1_yd1gq9y0x3pm7h79cm0000gn…',
  ' These will apply without asking. Only proceed if you trust this configuration.',
  ' ⚠ This folder configures hooks that can run commands without asking, declared in .claude/settings.json',
  ' Trusting this folder loads .claude/settings.json (runs commands).',
  ' Security guide',
  ' ❯ No, exit',
  '   Yes, I trust this folder',
  ' Enter to confirm · Esc to cancel',
];

const OLD_KIT_SCREENS = [
  ['2.1.325', V325_ROWS, V325_FOLDER, V325_BOTS, V325_DEFAULTS],
  ['2.1.326', V326_ROWS, V326_FOLDER, V326_BOTS, V326_DEFAULTS],
  ['2.1.330', V330_ROWS, V330_FOLDER, V330_BOTS, V330_DEFAULTS],
];

test('C4: the captured 2.1.283 plain screen is still answered, with `repository` given and without it', () => {
  answered(claudeTrustOf(CLAUDE_TRUST, PLAIN_FOLDER, PLAIN), 'claudeTrustOf, no repository');
  answered(claudeTrustOf(CLAUDE_TRUST, PLAIN_FOLDER, { ...PLAIN, repository: PLAIN_BOTS }), 'claudeTrustOf, repository given');
  answered(onlyPlainTrustOf(CLAUDE_TRUST, PLAIN_FOLDER), 'onlyPlainTrustOf, no option');
  answered(onlyPlainTrustOf(CLAUDE_TRUST, PLAIN_FOLDER, { repository: PLAIN_BOTS }), 'onlyPlainTrustOf, repository given');
});

for (const [version, rows, folder, bots, defaults] of OLD_KIT_SCREENS) {
  test(`C4: the captured ${version} kit screen is still answered, with \`repository\` given and without it`, () => {
    const kit = { allow: defaults, defaults };
    answered(claudeTrustOf(rows, folder, kit), 'claudeTrustOf, no repository');
    answered(claudeTrustOf(rows, folder, { ...kit, repository: bots }), 'claudeTrustOf, repository given');
    answered(claudeTrustOf(rows, folder, { ...kit, repository: bots.replace(/^\/private/, '') }), 'claudeTrustOf, repository given as /var');
    answered(onlyKitTrustOf(rows, folder, kit), 'onlyKitTrustOf, no repository');
    answered(onlyKitTrustOf(rows, folder, { ...kit, repository: bots }), 'onlyKitTrustOf, repository given');
  });

  test(`C4: what is refused on the ${version} kit screen today stays refused with \`repository\` given: another folder, a wrong count, the pointer on "Yes"`, () => {
    const kit = { allow: defaults, defaults, repository: bots };
    refused(claudeTrustOf(rows, `${bots}/bots/other-bot`, kit), folder);
    refused(claudeTrustOf(swap(rows, ' ⚠ This folder pre-approves 32 tool permissions in .claude/settings.json:', ' ⚠ This folder pre-approves 33 tool permissions in .claude/settings.json:'), folder, kit), '33');
    refused(claudeTrustOf(pointerOnYes(rows, YES_OLD), folder, kit));
    refused(claudeTrustOf(rows, folder, { ...kit, allow: [] }));
  });
}

test('C4: what is refused on the plain screen today stays refused with `repository` given: another folder, the pointer on "Yes", a folder whose settings allow rules', () => {
  refused(claudeTrustOf(CLAUDE_TRUST, '<tmp>/obk-system-other/bots/bot-father', { ...PLAIN, repository: PLAIN_BOTS }));
  refused(onlyPlainTrustOf(pointerOnYes(CLAUDE_TRUST, YES_OLD), PLAIN_FOLDER, { repository: PLAIN_BOTS }));
  refused(claudeTrustOf(CLAUDE_TRUST, PLAIN_FOLDER, { allow: DEFAULTS, defaults: DEFAULTS, repository: PLAIN_BOTS }));
});

// ------------------------------------------------------ C5: claudeTrustAt

test('C5: claudeTrustAt takes `bots` as the repository: the 2.1.336 kit screen whose block names it is answered, and one that names another folder is refused', (t) => {
  const bots = mkdtempSync(path.join(os.tmpdir(), 'obk-repository-trust-'));
  t.after(() => rmSync(bots, { recursive: true, force: true }));
  const home = path.join(bots, 'bots', 'arch-claude');
  mkdirSync(path.join(home, '.claude'), { recursive: true });
  const defaults = defaultRules(bots, CLI);
  writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({ permissions: { allow: defaults } }, null, 2));

  // The capture with this run's folders, and a count row and rule row that fit this bots folder's defaults.
  const read = defaults.find((rule) => rule.startsWith('Read('));
  assert.ok(read !== undefined && read.length > 40, 'the premise: the defaults have a Read rule');
  const rules = `   Bash(/Volumes/DevData/projects/ai/mybots/bots/kit-dev/work/d…, Bash(git add:*), Bash(git commit:*), and ${read.slice(0, 40)}…`;
  const screen = (repository) => naming(V336_ROWS, repository).map((row) => {
    if (row === ` ${FOLDER}`) return ` ${home}`;
    if (row.includes('pre-approves')) return ` ⚠ This folder pre-approves ${defaults.length} tool permissions in .claude/settings.json:`;
    if (row === V336_ROWS[6]) return rules;
    return row;
  });

  answered(claudeTrustAt(screen(bots), home, bots, CLI), 'the block names bots');
  const other = `${bots}-other`;
  namesPath(claudeTrustAt(screen(other), home, bots, CLI), other);
  namesPath(claudeTrustAt(screen(path.dirname(bots)), home, bots, CLI), path.dirname(bots));
});
