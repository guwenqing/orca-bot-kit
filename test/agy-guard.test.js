// A5 (#870, R1 of requests/agy-temps-through-orca/request.md): no file of the
// kit runs agy or names a folder of agy's. The kit starts, stops and talks to
// an agy session only through Orca's public command line, and never touches
// agy's files (the owner, 2026-12-02: "do not interact wit agy from the bot
// kit, let orca handle that completely").
//
// The scanner reads, as text, the shipped core (src/, rules/, skills/,
// README.md, SETUP.md), and test/ and scripts/ as well, except this file,
// which holds the patterns. It imports and runs nothing it reads. It finds:
//
//   - a process call that runs agy: spawn, exec, execFile, fork and their
//     Sync forms, with 'agy' (or a path ending in /agy) as the program;
//   - agy in a shell command's place: at the start of a line, or after `;`,
//     `&&` or `$(`, followed by a flag, a quote, or the end of the line;
//   - agy with a flag after it anywhere, as on a launch line typed into a tab
//     (`… agy --model neon`), except where it is the value of `--harness` or
//     `harness:`, which names the harness and runs nothing;
//   - `.gemini`, agy's folder in the user's home.
//
// The words a user reads may say "agy" and "Antigravity": that is not running
// it. So "a temporary session can run on agy", `--harness claude|codex|pi|agy`,
// `obk temp make … --harness agy --model neon` and `harness: agy` are not
// findings; the second test proves it.
//
// The scanner takes its root as an argument. The real tree is scanned once;
// then a scratch copy of the scanned parts, with one line planted in each of
// several files, proves the scanner goes red on each kind.

import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { repoRoot } from './helpers/cli.js';

/** What the scanner reads under its root: the shipped core, the tests and the scripts. */
const SCANNED = ['src', 'rules', 'skills', 'README.md', 'SETUP.md', 'test', 'scripts'];

/** This file, which holds the patterns the scanner looks for. */
const SELF = 'test/agy-guard.test.js';

/** Folders that hold other people's files. */
const SKIPPED_DIRS = new Set(['node_modules', '.git']);

/** The program name agy, as a whole word, with an optional path in front. */
const PROGRAM = String.raw`(?:[\w./~-]*/)?agy`;

/** Each pattern of running agy or naming its folder, with what it is. */
const PATTERNS = [
  {
    what: 'a process call that runs agy',
    pattern: new RegExp(String.raw`\b(?:spawn|spawnSync|exec|execSync|execFile|execFileSync|fork|execa)\s*\(\s*['"\`]${PROGRAM}(?=['"\`\s])`),
  },
  {
    what: 'agy in the place of a shell command',
    pattern: new RegExp(String.raw`(?:^\s*(?:\$\s+)?|(?:;|&&|\$\()\s*)(?:[A-Z_][A-Z0-9_]*=\S*\s+)*${PROGRAM}(?=\s*$|\s+-|\s+['"]|\))`),
  },
  {
    what: 'agy with a flag after it, as on a launch line',
    pattern: /(?<!--harness[\s=]+)(?<!harness:\s*)(?<![\w./~-])agy\s+--?[A-Za-z]/,
  },
  {
    what: 'agy\'s folder, .gemini',
    pattern: /\.gemini\b/,
  },
];

/** Every file under `dir`, relative to `root`, symlinks left out. */
async function filesUnder(root, rel) {
  const abs = path.join(root, rel);
  let entries;
  try {
    entries = await readdir(abs, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOTDIR') return [rel];
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const files = [];
  for (const entry of entries) {
    if (SKIPPED_DIRS.has(entry.name) || entry.isSymbolicLink()) continue;
    const child = `${rel}/${entry.name}`;
    if (entry.isDirectory()) files.push(...await filesUnder(root, child));
    else if (entry.isFile()) files.push(child);
  }
  return files;
}

/**
 * Every line under `root`'s scanned parts that runs agy or names its folder:
 * `{ file, line, what, text }`, the file relative to `root`, in order.
 */
async function agyFindings(root) {
  const found = [];
  for (const part of SCANNED) {
    for (const file of (await filesUnder(root, part)).sort()) {
      if (file === SELF) continue;
      const lines = (await readFile(path.join(root, file), 'utf8')).split('\n');
      lines.forEach((text, at) => {
        for (const { what, pattern } of PATTERNS) {
          if (pattern.test(text)) found.push({ file, line: at + 1, what, text: text.trim() });
        }
      });
    }
  }
  return found;
}

/** A scratch copy of the scanned parts of the real tree, removed after the test. */
async function scratchCopy(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'obk-agy-guard-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const part of SCANNED) {
    await cp(path.join(repoRoot, part), path.join(root, part), {
      recursive: true,
      verbatimSymlinks: true,
      filter: (source) => !SKIPPED_DIRS.has(path.basename(source)),
    }).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
  return root;
}

/** Add `lines` at the end of `file` under `root`, making the file when it is not there. */
async function plant(root, file, lines) {
  const abs = path.join(root, file);
  await mkdir(path.dirname(abs), { recursive: true });
  const was = await readFile(abs, 'utf8').catch(() => '');
  await writeFile(abs, `${was}${was === '' || was.endsWith('\n') ? '' : '\n'}${lines.join('\n')}\n`);
}

/** The planted lines, each in a file of its own, and each one a way of running agy or naming its folder. */
const PLANTED = [
  ['src/agy-spawn.js', "spawn('agy', ['--model', model]);"],
  ['src/agy-exec-file.js', 'execFileSync("agy", args, { stdio: "inherit" });'],
  ['src/agy-exec.js', 'const version = execSync(`agy --version`);'],
  ['src/agy-path.js', "spawnSync('/usr/local/bin/agy', []);"],
  ['src/agy-launch-line.js', 'const line = `${TAB_SHELL} ${cliOnLine(cli)} agy --model ${model} -- ${prompt}`;'],
  ['src/agy-home.js', "const settings = path.join(os.homedir(), '.gemini', 'settings.json');"],
  ['rules/agy-unit.md', 'Then run `cd work && agy -p "go"` in the tab.'],
  ['skills/agy-skill/SKILL.md', '$ agy'],
  ['README.md', 'Its settings are in ~/.gemini/settings.json.'],
  ['SETUP.md', 'agy --login'],
  ['test/agy-planted.test.js', "execFile('agy', ['--help']);"],
  ['scripts/agy-start.sh', 'OBK_TAB_SHELL=$$ agy "read the task"'],
];

/** Lines that say "agy" or "Antigravity" to a reader, and run nothing. */
const WORDS_ONLY = [
  'A temporary session can run on agy, the Antigravity CLI, and only Orca starts it.',
  'agy runs only through Orca: the kit never starts it itself.',
  '  obk temp make --bots <path> --name <session> [--harness claude|codex|pi|agy]',
  '  obk temp make --bots bots --name scout --harness agy --model neon --effort xhigh',
  '  obk temp make --bots bots --name scout --harness=agy --model neon',
  '    harness: agy',
  "const HARNESSES = ['claude', 'codex', 'pi', 'agy'];",
  "if (harness === 'agy') return 'Orca runs this session.';",
];

test('A5 no file of the kit, its tests or its scripts runs agy or names agy\'s folder', async () => {
  const found = await agyFindings(repoRoot);

  assert.deepEqual(found, [], `the kit talks to agy only through Orca, and these lines run agy or name its folder:\n${found.map((one) => `${one.file}:${one.line} (${one.what}): ${one.text}`).join('\n')}`);
});

test('A5 the guard goes red on a scratch copy with a line planted that runs agy or names .gemini, in each place it reads', async (t) => {
  const root = await scratchCopy(t);
  assert.deepEqual(await agyFindings(root), await agyFindings(repoRoot), 'the premise: the copy scans as the real tree does');

  for (const [file, line] of PLANTED) await plant(root, file, [line]);
  const found = await agyFindings(root);

  for (const [file, line] of PLANTED) {
    assert.ok(
      found.some((one) => one.file === file && one.text === line.trim()),
      `the planted line in ${file} should be found: ${line}\nfound:\n${found.map((one) => `${one.file}:${one.line}: ${one.text}`).join('\n')}`,
    );
  }
});

test('A5 the guard finds nothing in the words a user reads: agy and Antigravity named, nothing run', async (t) => {
  const root = await scratchCopy(t);
  const before = await agyFindings(root);
  for (const file of ['README.md', 'SETUP.md', 'src/agy-words.js', 'skills/agy-words/SKILL.md']) await plant(root, file, WORDS_ONLY);

  const found = await agyFindings(root);

  assert.deepEqual(found, before, `words that only name agy are not a finding, got:\n${found.map((one) => `${one.file}:${one.line} (${one.what}): ${one.text}`).join('\n')}`);
  // The control: one line that runs it, among the same words, is found.
  await plant(root, 'src/agy-words.js', ["spawn('agy', []);"]);
  assert.ok((await agyFindings(root)).some((one) => one.file === 'src/agy-words.js'), 'the same file with one line that runs agy is found');
});
