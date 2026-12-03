// Creates the user's bots folder: their own git repo, seeded with the files the
// kit reads, and Bot Father. The kit puts none of its own code in here — kit
// skills are linked from the installed package (ADR 0014).
//
// Seeding only ever adds what is missing. The user edits these files, by hand
// or through Bot Father, so a re-run must never write over them.

import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseDocument } from 'yaml';

import { BOT_GITIGNORE, changesExactly, refuseOutside, withBotTurn, writeWhole, YAML_OUT } from './bot.js';
import { RECORD, SKILL_DIRS } from './skills.js';

/**
 * What the kit makes on this machine, and what the repo therefore does not
 * carry (ADR 0014, PRD 6.3).
 *
 * A bot's skills are symlinks into wherever the kit and the user's skill
 * sources are installed on the machine that made them, so a clone somewhere
 * else holds links to nothing until something relinks. They are not the repo's
 * to carry: every one of them is made again, at this machine's paths, by
 * `obk up` and `obk skills build`.
 *
 * The entries are ignored rather than the directories holding them, because
 * git cannot take a file back into a directory it has been told to ignore, and
 * what the user keeps in there beside the kit's links is theirs.
 *
 * Written once, when the folder is made, and the user's from then on like
 * everything else `init` seeds.
 */
const GITIGNORE = `# What obk links on this machine, rather than what this repo carries.
#
# A bot's skills are symlinks into wherever the kit and your skill sources are
# installed here, so they say nothing true on another machine. obk up and obk
# skills build make them again wherever this repo is checked out, and
# ${RECORD} is the kit's own record of the ones it made.
#
# Anything of your own in a bot's skills directories is still yours: git add
# --force takes one in, or name it below after a !.

${Object.values(SKILL_DIRS).map((dir) => `bots/*/${dir.split(path.sep).join('/')}/*\n`).join('')}bots/*/${RECORD}
`;

const DEFAULTS_YAML = `# Rules and skills every bot gets, on top of its own.
#
# rules:  rule units built into every bot's AGENTS.md, on top of the kit's own
#         defaults, which every bot carries already. A bare name is a file in
#         rules/ beside this one; kit:<name> is one of the kit's.
# skills: skills every bot gets, linked into both harnesses. kit:<name> is one
#         of the kit's; <source>:<name> is one from an online source you listed
#         in skills.yaml; a bare name is a directory in skills/ beside this one;
#         anything with a / in it is a path to a skill directory on disk.

rules: []
skills: []
`;

const SKILLS_YAML = `# Online skill sources. The kit clones each one beside this folder, in
# <bots>.skill-sources/, at the ref you pin here, and records the sha it got.
#
# sources:
#   - name: someones-skills
#     repo: https://github.com/someone/skills
#     path: skills        # subfolder inside the repo, optional
#     ref: v1.2.0         # branch, tag or sha

sources: []
`;

/**
 * Where a problem with the kit itself is reported: the one address, as the
 * package gives it, so Bot Father is told the same place npm and the README are.
 */
const ISSUES = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).bugs.url;

const botFatherYaml = (harness) => `# Bot Father runs the fleet. Ask it for changes rather than editing this file.

name: bot-father
harness: ${harness}
charter: |
  Bot Father owns the fleet. It creates, changes, pauses and retires bots and
  their sessions, and keeps each bot's rules and skills in order.

  Good looks like: every bot has a charter its owner recognises, the skills it
  needs and no more, and sessions that come back after a restart.

  When someone wants a bot, a session or a role made or changed, load the
  obk-bot-building skill before your first question. When someone asks how
  the bots are doing, or a grooming report asks you to act, load the
  obk-fleet-review skill before you judge a bot. When someone asks what the
  work costs, or whether a model or an effort is right, load the obk-finops
  skill before you answer. When someone wants grooming set up, or asks what
  the last run found, load the obk-grooming skill.

  Ask first before: retiring a bot or a long-lived session, restarting
  anything, or changing a bot's rules in a way its owner did not ask for. A
  temporary session is its maker's to retire, without asking.

  When the kit itself goes wrong (an obk command fails in a way its own message
  does not explain, or does something other than what it says), tell your owner
  plainly, and with their go-ahead report it as an issue at ${ISSUES}. The
  report is public, so ask before filing and take out anything private first:
  names in paths, tokens, what a charter says. Put in the command that was run
  and its whole output, what you expected instead, and what these print:
  obk --version, obk health --bots <folder> --json, node --version, the Orca
  version, and claude --version, codex --version or pi --version; and the
  operating system.
  One problem per issue. If you cannot file it yourself, give your owner the
  text to paste.
rules: []
skills:
${MANAGEMENT_SKILLS.map((name) => `  - kit:${name}\n`).join('')}sessions:
  # The management session: the tab you talk to Bot Father in.
  - name: ${DAILY_SESSION}
${harness === 'agy' ? '    # Orca starts every agy session with --dangerously-skip-permissions (#870).\n    approval: dangerously-skip\n' : ''}`;

/**
 * The kit's own skills for the job Bot Father has: writing a bot, looking over
 * the fleet that exists, the daily pass over it, and what the work costs. The
 * last two are here because the grooming run is told to use them by name, and a
 * session woken to do a job with a skill it cannot load improvises instead,
 * which is the thing the skill was written to stop. They go on its list when the kit writes its
 * `bot.yaml`, because a fleet manager with no way to manage the fleet is not
 * something the user can ask it to fix — asking it is the thing that does not
 * work yet.
 *
 * Only then. A `bot.yaml` that is already there keeps whatever list it has: an
 * older kit that never wrote these and an owner who took one off leave exactly
 * the same file behind, and of the two readings, putting back what somebody
 * removed is the worse one to be wrong about.
 */
const MANAGEMENT_SKILLS = ['obk-bot-building', 'obk-finops', 'obk-fleet-review', 'obk-grooming'];

const BOT_FATHER_YAML = 'bots/bot-father/bot.yaml';

/** The management session every Bot Father has: the tab you talk to it in. */
export const DAILY_SESSION = 'daily';

const seeds = (harness) => [
  ['.gitignore', GITIGNORE],
  ['defaults.yaml', DEFAULTS_YAML],
  ['skills.yaml', SKILLS_YAML],
  ['rules/.gitkeep', ''],
  ['skills/.gitkeep', ''],
  [BOT_FATHER_YAML, botFatherYaml(harness)],
  // Bot Father's work folder stays out of the repo like every bot's.
  ['bots/bot-father/.gitignore', BOT_GITIGNORE],
];

// The directories the layout implies, parents before children, taken from the
// seed list so the two cannot drift apart.
const LAYOUT_DIRS = (() => {
  const dirs = new Set();
  for (const [entry] of seeds('claude')) {
    const parts = entry.split('/').slice(0, -1);
    for (let depth = 1; depth <= parts.length; depth += 1) {
      dirs.add(parts.slice(0, depth).join('/'));
    }
  }
  return [...dirs];
})();

/**
 * Create or complete the bots folder at `target`.
 * Returns { bots, created } — `created` lists what was missing, in order.
 *
 * Everything is checked before anything is written, so a folder `init` cannot
 * make usable is left exactly as it was found rather than half seeded.
 */
export function initBots(target, harness) {
  const bots = path.resolve(target);
  const SEEDS = seeds(harness);

  // The bots path is held to the same rule as everything inside it, so a link
  // to a folder on another volume is the folder it points at.
  checkKind(bots, 'folder');

  const created = [];
  mkdirSync(bots, { recursive: true });

  for (const dir of LAYOUT_DIRS) checkKind(path.join(bots, dir), 'folder');
  for (const [entry] of SEEDS) checkKind(path.join(bots, entry), 'file');
  checkBotFather(path.join(bots, BOT_FATHER_YAML), harness);

  if (!existsSync(path.join(bots, '.git'))) {
    gitInit(bots);
    created.push('.git');
  }
  checkRepo(bots);

  for (const [entry, contents] of SEEDS) {
    const file = path.join(bots, entry);
    if (existsSync(file)) continue;
    mkdirSync(path.dirname(file), { recursive: true });
    // 'wx' so a file that appeared between the check and the write is kept.
    writeFileSync(file, contents, { flag: 'wx' });
    created.push(entry);
  }

  // A bot.yaml from an earlier version of the kit is missing what this one
  // needs. It is the user's file by now, so what is missing is filled in and
  // nothing else is touched.
  const completed = created.includes(BOT_FATHER_YAML) ? [] : completeBotFather(path.join(bots, BOT_FATHER_YAML), harness);

  return { bots, created, completed };
}

// What is already at `target` must be the kind of thing `init` needs there, or
// `init` refuses: it never moves the user's data aside to make room.
// A symlink counts by what it points at.
function checkKind(target, kind) {
  if (!follow(target, () => lstatSync(target, { throwIfNoEntry: false }))) return;

  const resolved = follow(target, () => statSync(target, { throwIfNoEntry: false }));
  if (!resolved) {
    throw new Error(`${target} is a symlink that points nowhere. Remove it, then run init again.`);
  }
  if (kind === 'folder' ? !resolved.isDirectory() : !resolved.isFile()) {
    throw new Error(`${target} is in the way: init needs a ${kind} there. Move it aside, then run init again.`);
  }
}

// Look at `target`, and say plainly when the look cannot be made at all because
// the links there run in a circle. Node reports that as ELOOP and the name of a
// call the user never made; what they need is which path is the loop and that
// nobody but them can undo it.
function follow(target, look) {
  try {
    return look();
  } catch (error) {
    if (error.code !== 'ELOOP') throw error;
    throw new Error(`${target} is a symlink loop: following it comes back to where it started. Fix the links, then run init again.`);
  }
}

// An existing `.git` is not proof of a repository, and a repository found by
// walking up to a parent is not this folder's own.
function checkRepo(bots) {
  const top = spawnSync('git', ['-C', bots, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  // Only git's record terminator comes off: trailing whitespace may be part of the folder's name.
  const toplevel = (top.stdout ?? '').replace(/\n$/, '');
  if (top.status !== 0 || toplevel === '' || realpathSync(toplevel) !== realpathSync(bots)) {
    throw new Error(`${bots} has a .git entry but is not a git repository of its own. Remove or repair it, then run init again.`);
  }
}

// git's own output is captured, not inherited: the CLI decides what the user reads.
function gitInit(bots) {
  const result = spawnSync('git', ['init', '--quiet', bots], { encoding: 'utf8' });
  if (result.error) throw new Error(`could not run git: ${result.error.message}`);
  if (result.status !== 0) {
    throw new Error(`git init failed in ${bots}: ${(result.stderr || '').trim()}`);
  }
}

// A bot.yaml that is already there has to be one `init` can finish. What it
// cannot finish, it refuses before anything is written, rather than guess at
// what the user meant.
function checkBotFather(file, harness) {
  if (!existsSync(file)) return;

  const doc = parseDocument(readFileSync(file, 'utf8'));
  const bot = doc.errors.length > 0 ? undefined : doc.toJS();
  if (bot === null || typeof bot !== 'object' || Array.isArray(bot)) {
    throw new Error(`${file} is not a bot: it should be a YAML mapping with a name, a harness and a list of sessions. Fix it or move it aside, then run init again.`);
  }

  // The harness is the user's, written once and never rewritten: a second init
  // naming the other one is a mistake worth stopping, not a quiet change.
  if (bot.harness !== undefined && bot.harness !== harness) {
    throw new Error(`you asked for --harness ${harness}, but Bot Father is already on ${bot.harness}, and init does not change it. Run init again with --harness ${bot.harness}, or ask Bot Father to move it.`);
  }
  if (bot.sessions !== undefined && bot.sessions !== null && !Array.isArray(bot.sessions)) {
    throw new Error(`${file} has a sessions entry that is not a list, so init cannot add Bot Father's daily session to it. Fix it, then run init again.`);
  }
  // One init would complete is refused here, before init writes anything, when a
  // link takes it out of the bot folder (#569).
  if (bot.harness === undefined || !Array.isArray(bot.sessions) || bot.sessions.length === 0) {
    refuseOutside(path.dirname(file), file);
  }
}

/**
 * Fill in what an older `bot.yaml` is missing, and nothing else. Returns what
 * was completed, for the report.
 *
 * The file is edited through the YAML library, which keeps the user's comments
 * and their own values; what it reformats on the way is its business. What is
 * checked here is the thing that matters: that the file says what it said
 * before, plus the harness and the session this fills in.
 *
 * Sessions the user already has are left alone, whatever they are called. They
 * are theirs, and `up` brings up what it finds.
 */
function completeBotFather(file, harness) {
  return withBotTurn(path.dirname(file), () => {
    const source = readFileSync(file, 'utf8');
    const doc = parseDocument(source);

    // What is missing is settled from the document, not from the text it is
    // written back as: a file that needs nothing is not rewritten, however the
    // library would have laid it out.
    const sessions = doc.get('sessions', true);
    const needsSession = sessions?.items === undefined || sessions.items.length === 0;
    const needsHarness = doc.get('harness') === undefined;
    if (!needsSession && !needsHarness) return [];

    if (sessions?.items === undefined) {
      doc.set('sessions', [{ name: DAILY_SESSION }]);
    } else if (needsSession) {
      sessions.flow = false;
      doc.addIn(['sessions'], { name: DAILY_SESSION });
    }
    if (needsHarness) doc.set('harness', harness);

    const text = doc.toString(YAML_OUT);

    if (!changesExactly(source, text, (was) => ({
      ...was,
      harness: was.harness ?? harness,
      sessions: was.sessions?.length > 0 ? was.sessions : [{ name: DAILY_SESSION }],
    }))) {
      throw new Error(`${file} cannot be completed without changing something else in it, so nothing was written. Give it a harness and a session by hand, then run init again.`);
    }

    writeWhole(file, text);
    return [BOT_FATHER_YAML];
  });
}
