// `obk health`: what is wrong with the setup, said in facts.
//
// PRD 4.12 names what it has to find — configuration that will not work, a
// skill that is not where its list says, a session the book knows that Orca
// does not, and leftovers no book owns — and PRD 6.5 adds Orca's own default
// launch arguments on top of them.
//
// Two rules hold it together.
//
// It reports and never repairs. The kit's code reports facts; judging them and
// proposing a fix is the skill's job (PRD 6.8). So nothing here writes: no
// AGENTS.md built, no skill linked, no book touched, and of Orca it asks only
// the things that tell it something. Every check is the read-only half of a
// command that does the writing, and lives beside that command rather than
// here, so the two cannot drift apart.
//
// And a finding has to be worth reading. Each one says which kind of trouble it
// is, the one thing to go and look at, and a sentence naming it — so that
// somebody who cannot read code knows what was found and where.

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

import { bookFile, readBook, sessionIdsIn, tabIdsIn } from './book.js';
import { botDir, botNames, botsDir, readBot, tempRoles, unknownKeys } from './bot.js';
import { hasConversation, transcriptsIn } from './conversations.js';
import { cutsTrouble } from './cuts.js';
import { hookTrouble } from './hooks.js';
import { AGY, APPROVALS, bypassFlags, claudeTextFolder, harnessOf, HARNESSES, isAddressOf, lostToOwnSettings, ownCli, promptFile, REMOTE_CONTROL, remoteControlOf, sessionTrouble, set, setsRemoteControl, setsSettings, SHELL_ENV, shellWord, workDirOf } from './launch.js';
import { memoryFolderFor, sharedNotes, unreadSettingsWords } from './memory.js';
import { claudeProfileHomes, frontOfTab, startOfProcess, mailIn, orcaDefaultArgs, orcaTrouble, projects, RUN_GONE_WHY, runMissing, tabs, tabToTypeInto, wordsOfProcess } from './orca.js';
import { permissionsTrouble } from './permissions.js';
import { askPi } from './pi.js';
import { processesIn } from './processes.js';
import { processTableTrouble, TAB_ENV } from './record.js';
import { agentsTrouble, isClaudeBot, rulesStamp, systemFilesKept, systemTrouble } from './rules.js';
import { mainTextTrouble, unitsNotFound } from './main-text.js';
import { settingsInUse } from './settings.js';
import { skillsTrouble } from './skills.js';
import { readSources, sourcesDir } from './sources.js';
import { BOT_FATHER, botsNamed, oldPromptPath, promptPath } from './up.js';

/**
 * Everything wrong with the setup at `bots`, in one list: what Orca's own
 * settings do to every session, what is lying about that no book owns, and then
 * each bot in name order. `bot` narrows the per-bot checks to one; what the
 * whole fleet lives under is reported whichever bot was named.
 *
 * Beside the list, `sessions`: each running session the book knows, with what
 * it runs on against what its bot asks for now, good news included.
 */
export function checkHealth(bots, { bot: onlyBot } = {}) {
  const names = botsNamed(bots, onlyBot);
  const setups = projects();

  const found = [...orcaSettingFindings(), ...processTableFindings(), ...leftInOrca(bots, setups), ...leftBeside(bots)];
  const sessions = [];
  // Pi is asked only when a bot has a Pi session, and each question once (#660).
  const pi = askPi();
  for (const name of names) found.push(...aboutBot(bots, name, setups, sessions, pi));
  return { found, sessions };
}

/** One finding, as the report and the `--json` answer carry it. */
const finding = (kind, where, says, bot) => ({ kind, ...(bot === undefined ? {} : { bot }), where, says });

/**
 * What Orca adds to an agent of its own accord, when it is a permission bypass.
 *
 * Every session Orca relaunches or resumes takes these, whatever the kit asked
 * for, so this is said every time it is true (PRD 6.5) — and a setting the kit
 * could not read is said too, because silence here would be read as a clean
 * bill of health.
 *
 * Exported because the PRD asks for it in two places: here, and in the setup
 * that makes a fleet, which is where the user is still standing when they can
 * put it right.
 */
export function orcaSettingFindings() {
  const { dir, profiles } = orcaDefaultArgs();
  if (profiles.length === 0) return [unreadableSettings(dir)];

  return profiles.flatMap(({ file, args }) => {
    if (args === undefined) return [unreadableSettings(file)];

    return HARNESSES.flatMap((harness) => {
      const flags = bypassFlags(harness);
      // A missing entry is Orca's own default, and Orca's own default is the
      // bypass (tech notes, section 1), so it is read as one.
      const recorded = typeof args[harness] === 'string' ? args[harness] : undefined;
      const effective = recorded ?? flags.join(' ');
      const bypass = flags.filter((flag) => carries(effective, flag));
      if (bypass.length === 0) return [];

      const how = recorded === undefined
        ? `${file} records no default launch arguments for ${harness}, and Orca's own default for it is ${bypass.join(' ')}.`
        : `${file} gives ${harness} the default launch arguments ${recorded.trim()}.`;
      return [finding('orca', file, `${how} Every ${harness} session Orca launches, relaunches or resumes runs with a permission bypass, whatever approval level the kit asked for, so a session meant to ask first will not. Change it to something safer in Orca's settings; the kit does not touch that setting itself.`)];
    });
  });
}

const unreadableSettings = (where) => finding(
  'orca',
  where,
  `The kit could not read Orca's own settings at ${where}, so it cannot say whether Orca adds default launch arguments of its own. It looks for them in profile-state.db in each Orca profile, or in orca-data.json for an older Orca. When those carry a permission bypass, every session Orca launches, relaunches or resumes runs in that mode whatever approval level the kit asked for.`,
);

/** Whether a line of arguments carries `flag` as a word of its own. */
const carries = (args, flag) =>
  new RegExp(`(^|\\s)${flag.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`).test(args);

/**
 * A process table that ps cannot read where health runs (#791). The kit's
 * session hook reads it with the same ps, and where it cannot, the hook
 * records no session. The hook says so in the session, and this says it to
 * whoever runs health. Health runs where its caller is, which need not be
 * where a session's harness runs its hook, so the finding says where.
 */
function processTableFindings() {
  const why = processTableTrouble();
  if (why === undefined) return [];
  return [finding('process', 'ps', `The kit cannot read the process table where obk health runs now: ${why}. The kit's session hook reads it with the same ps, to tell that a report comes from a tab's own session. Where ps cannot run for the hook, the hook records no new conversation in the book. obk restart and obk up then bring back the conversation that the book holds, or none, and not a new conversation that the hook could not record, as after a /clear or a /new. A /clear, a /new or a compaction does not give the session its start prompt again, and the kit does not note how a Claude Code session was launched. The hook says so in each session where this happens. Let ps run for the user that runs the sessions.`)];
}

/**
 * Orca projects inside the bots folder that are no longer a bot: the bot was
 * moved or deleted and its Orca project stayed behind. Anything outside the
 * bots folder is the user's own work and is not looked at.
 */
function leftInOrca(bots, setups) {
  const dir = botsDir(bots);
  const dirs = [...new Set([dir, realpathOf(dir)].filter((one) => one !== undefined))];

  return setups.flatMap((setup) => {
    const under = dirs.find((one) => setup.path.startsWith(`${one}${path.sep}`));
    if (under === undefined) return [];

    const name = path.relative(under, setup.path);
    if (!name.includes(path.sep) && existsSync(path.join(dir, name, 'bot.yaml'))) return [];

    return [finding('leftover', setup.path, `Orca has a project for ${setup.path}, which is inside your bots folder, and there is no bot there. Its Orca project is ${setup.id}. Close its tabs before the project goes: a project taken away before its tabs leaves tabs that nothing can close from the command line.`)];
  });
}

/**
 * What the kit keeps beside the bots folder that nothing answers to any more:
 * a start prompt written for a session that has gone, and a clone of a skills
 * source `skills.yaml` no longer lists.
 */
function leftBeside(bots) {
  const found = [];

  // Every start-prompt file the sessions of every bot would be given. A bot the
  // kit cannot read has sessions it cannot name, and a file called a leftover
  // on that footing might be a live session's duty, so the check waits until
  // the bot.yaml beside it is settled.
  const owned = new Set();
  let known = true;
  for (const name of botNames(bots)) {
    try {
      const home = botDir(bots, name);
      // The system text of a Claude Code bot, and each older one its book names (R6).
      for (const file of systemFilesKept(bots, home, readBot(home, name))) owned.add(file);
      for (const session of readBot(home, name).sessions) {
        owned.add(promptPath(bots, name, session.name));
        // The file a session names as its own prompt, which the kit reads to
        // start it, and the file a link there leads to (#577).
        if (set(session.prompt_file)) {
          const file = promptFile(session, home);
          owned.add(file);
          const real = realpathOf(file);
          if (real !== undefined) owned.add(real);
        }
        // Where a live session's prompt was before #534: nothing reads it once
        // the session starts again, and its retire removes it.
        owned.add(oldPromptPath(bots, name, session.name));
      }
    } catch {
      known = false;
    }
  }

  if (known) {
    for (const at of promptFilesIn(`${bots}.prompts`)) {
      if (owned.has(at) || owned.has(realpathOf(at))) continue;
      found.push(finding('leftover', at, `${at} is a start prompt the kit wrote beside your bots folder, and no session of any bot answers to it now. Nothing reads it.`));
    }
  }

  const file = path.join(bots, 'skills.yaml');
  let listed;
  try {
    listed = new Set(readSources(file).map((source) => source.name));
  } catch (error) {
    return [...found, finding('config', file, error.message)];
  }

  for (const name of namesIn(sourcesDir(bots))) {
    if (listed.has(name)) continue;
    const at = path.join(sourcesDir(bots), name);
    found.push(finding('leftover', at, `${at} is a clone of a skills source, and ${file} lists no source called ${name}. Nothing links skills out of it now.`));
  }

  return found;
}

/** Everything wrong with one bot. Its running sessions are added to `sessions`. */
function aboutBot(bots, name, setups, sessions, pi) {
  const home = botDir(bots, name);

  let bot;
  try {
    bot = readBot(home, name);
  } catch (error) {
    // Nothing else about this bot can be asked: what it carries, what its
    // sessions are and which harness they run on are all in the file that
    // cannot be read. The other bots are reported as usual.
    return [finding('config', path.join(home, 'bot.yaml'), error.message, name)];
  }

  const said = (kind) => ({ where, says }) => finding(kind, where, says, name);
  // The main text the kit builds from Claude Code's own (R5): what each
  // session runs on goes on its line, and only what the user must act on is a
  // finding.
  const text = isClaudeBot(bot) ? mainTextTrouble(bots, home, bot) : { found: [], states: {} };
  const all = [
    ...unknownKeys(home, name).map(said('config')),
    ...sessionSettings(home, bot).map(said('config')),
    ...remoteControlArgs(home, bot).map(said('config')),
    ...rolesTrouble(home, bot).map(said('config')),
    ...agentsTrouble(bots, home, bot).map(said('config')),
    ...systemTrouble(bots, home, bot).map((says) => finding('session', path.join(home, 'sessions.yaml'), says, name)),
    ...text.found.map((says) => finding('session', path.join(home, 'sessions.yaml'), says, name)),
    ...(isClaudeBot(bot) ? unitsNotFound(claudeTextFolder(bots, name), name) : []).map(said('config')),
    ...hooksOf(bots, home, bot).map(said('config')),
    ...permissionsTrouble(home, bot).map(said('config')),
    ...cutsTrouble(bots, home, bot).map(said('config')),
    ...piReadiness(home, bot, pi).map(said('config')),
    ...skillsTrouble(bots, home, bot).map(said('skill')),
    ...inOrca(bots, home, bot, setups, sessions),
    ...leftRunning(home, bot),
    ...ownSettings(home, bot),
    ...notesLeftShared(home, bot),
    ...memoryFolderBlocked(home, bot),
  ];
  for (const entry of sessions) {
    if (entry.bot === name && text.states[entry.session] !== undefined) entry.main_text = text.states[entry.session];
  }
  return all;
}

/**
 * Each session whose own `--settings` replaces the kit's, and what it runs
 * without for that (#752, ADR 0058): Claude Code keeps only the last
 * `--settings`.
 */
function ownSettings(home, bot) {
  const file = path.join(home, 'bot.yaml');
  return bot.sessions.flatMap((session) => {
    const lost = lostToOwnSettings(session, harnessOf(session, bot.harness));
    return lost.length === 0
      ? []
      : [finding('config', file, `${bot.name}'s session ${session.name} carries its own --settings in ${file}, which replaces the kit's, so it runs without: ${lost.join(', ')}. To give it back, take --settings out of its extra_args.`, bot.name)];
  });
}

/**
 * A file or a link where the kit would make this bot's memory folder, so the
 * kit does not start its Claude sessions: without the folder, their notes go
 * to the folder that the bots shared (#752). Said before the next start; the
 * kit touches neither. And each settings file that the kit could not read or
 * parse, for which it names no folder (#782).
 */
function memoryFolderBlocked(home, bot) {
  const named = bot.sessions.some((session) => harnessOf(session, bot.harness) === 'claude' && !setsSettings(session));
  const { blocked, unread } = named ? memoryFolderFor(home) : {};
  // A settings file that the kit cannot read or parse may name a folder, so
  // the kit names none at the next start, and says so here (#782). A session
  // that started before the file broke may still have its bot's folder.
  if (unread !== undefined) {
    return unread.map((one) => finding('config', one.file, `${bot.name}'s Claude sessions get no memory folder of their own at their next start: ${unreadSettingsWords([one])}, so it cannot tell whether a memory folder is named there, and names none. Their notes then go to the folder that the bots shared. Repair the file; the kit reads it again at the next start.`, bot.name));
  }
  if (blocked === undefined) return [];
  return [finding('config', blocked, `${bot.name}'s Claude sessions have no memory folder of their own: ${blocked} is a file or a link, not a folder, so the kit does not start them. Without the folder, their notes go to the folder that the bots shared. Move it aside, and the next start of a session makes the folder.`, bot.name)];
}

/**
 * The notes this bot's Claude sessions no longer load (#752, ADR 0060): the
 * kit names a folder of the bot's own, that folder has no notes yet, and the
 * folder that the bots shared before has some. Said until the bot saves its
 * first note. The kit moves no note, so it only says where they are.
 */
function notesLeftShared(home, bot) {
  const named = bot.sessions.some((session) => harnessOf(session, bot.harness) === 'claude' && !setsSettings(session));
  const notes = named ? sharedNotes(home) : undefined;
  if (notes === undefined) return [];
  return [finding('leftover', notes.shared, `${bot.name}'s Claude sessions keep their memory in ${notes.own}, which holds no notes yet. The notes that the bots shared before are in ${notes.shared}. The kit moved none of them. To give ${bot.name} its notes, copy the ones that belong to it into ${notes.own} and list them in its MEMORY.md. This ends when ${bot.name} saves its first note.`, bot.name)];
}

/**
 * What still runs in the work dir of a retired session (#537): a retire stops
 * it, so this is one from before that, or one a retire could not stop. The
 * book keeps a retired session's work dir; a temporary session retired before
 * it did worked in `work/<name>`, where `obk temp make` puts it. A work dir a
 * session in bot.yaml still uses is that session's, and not looked at, by its
 * real path, so a link to it is not taken for a retired one (review of PR #543).
 */
function leftRunning(home, bot) {
  let book;
  try {
    book = readBook(home);
  } catch {
    // A book that cannot be read is said where the book is read.
    return [];
  }
  const real = (dir) => (dir === undefined ? undefined : realpathOf(dir));
  const live = new Set(bot.sessions.map((session) => real(workDirOf(session, home))));
  const dirs = [];
  const seen = new Set();
  for (const entry of Array.isArray(book.retired) ? book.retired : []) {
    const named = typeof entry?.work_dir === 'string' && entry.work_dir !== '' ? entry.work_dir : undefined;
    const dir = workDirOf({ work_dir: named ?? (entry?.temporary === undefined ? undefined : `work/${entry.name}`) }, home);
    // One that is not there holds nothing.
    const at = real(dir);
    if (at === undefined || live.has(at) || seen.has(at)) continue;
    seen.add(at);
    dirs.push({ session: entry.name, dir });
  }
  if (dirs.length === 0) return [];

  const read = processesIn(dirs);
  if (read.unreadable !== undefined) {
    return [finding('process', bookFile(home), `The kit cannot tell whether anything still runs in the work dirs of ${bot.name}'s retired sessions: ${read.unreadable}.`, bot.name)];
  }
  return read.running.map((one) => finding('process', one.dir, `pid ${one.pid} still runs in the work dir of ${bot.name}/${one.session}, which was retired: ${one.command}. Nothing of the kit's stops it now. If it is not wanted, stop it yourself:  kill ${one.pid}`, bot.name));
}

/**
 * A Claude session whose own extra arguments, written by hand in bot.yaml,
 * carry Claude Code's `--remote-control` or `--rc`: a second switch beside the
 * session's own, which `session add` and `session change` refuse (ADR 0059).
 */
function remoteControlArgs(home, bot) {
  const file = path.join(home, 'bot.yaml');
  return bot.sessions
    .filter((session) => harnessOf(session, bot.harness) === 'claude' && setsRemoteControl(session))
    .map((session) => ({
      where: file,
      says: `${bot.name}'s session ${session.name} carries Claude Code's own --remote-control or --rc in its extra_args in ${file}. The session's own setting is the only switch for Remote Control: take the argument out, and set the session with obk session change --remote-control on|off.`,
    }));
}

/** A session the kit would refuse to start, in the words `up` refuses it with. */
function sessionSettings(home, bot) {
  const file = path.join(home, 'bot.yaml');
  return bot.sessions.flatMap((session) => {
    const trouble = sessionTrouble(session, harnessOf(session, bot.harness), home);
    return trouble === undefined
      ? []
      : [{ where: file, says: `${file}: ${trouble} obk up will not start ${bot.name} until that is settled.` }];
  });
}

/**
 * Why Pi cannot run this bot's Pi sessions, paused ones too, in the words
 * `up` would refuse them with (#660): Pi does not run, can use no model, or
 * cannot use the model a session names. When Pi cannot list its models at
 * all, that is said instead, and no model is judged. Pi is asked read only,
 * through the answers `pi` keeps for the whole run, and never about its
 * credentials.
 */
function piReadiness(home, bot, pi) {
  const onPi = bot.sessions.filter((session) => harnessOf(session, bot.harness) === 'pi');
  if (onPi.length === 0) return [];
  const where = path.join(home, 'bot.yaml');
  const names = onPi.map((session) => session.name).join(', ');
  const runs = pi.runs();
  if (runs !== undefined) {
    return [{ where, says: `Pi does not run here (${runs}), and ${bot.name}'s sessions ${names} run on Pi. obk up will not start them until it does. Install Pi.` }];
  }
  const models = pi.models();
  if (models.failed !== undefined) {
    return [{ where, says: `Pi could not list its models: pi --list-models failed (${models.failed}), and ${bot.name}'s sessions ${names} run on Pi. The kit cannot say whether Pi can use their models. Run that command yourself to see why.` }];
  }
  if (!models.any) {
    return [{ where, says: `Pi has no model it can use: it is signed in to no provider, and ${bot.name}'s sessions ${names} run on Pi. obk up will not start them until it is. Sign in to Pi yourself (start pi and use /login, or set a provider's API key). The kit never handles Pi's credentials.` }];
  }
  return onPi.filter((session) => set(session.model)).flatMap((session) => {
    const model = String(session.model).trim();
    const found = pi.model(model);
    if (found.failed !== undefined) {
      return [{ where, says: `${bot.name}'s session ${session.name} runs on Pi with the model ${model}, and the kit cannot say whether Pi can use it: pi --list-models ${found.search} failed (${found.failed}). Run that command yourself to see why.` }];
    }
    return found.listed ? [] : [{ where, says: `${bot.name}'s session ${session.name} runs on Pi with the model ${model}, and Pi cannot use it: pi --list-models lists none matching it. obk up will not start the session. Sign in to its provider in Pi yourself, or give the session a model Pi lists.` }];
  });
}

/** What is wrong with the roles the bot's temporary sessions are made in (#465). */
function rolesTrouble(home, bot) {
  const where = path.join(home, 'bot.yaml');
  // The widest approval they may be made at, the user's yes (ADR 0051).
  const level = bot.temp_approval;
  const approval = level === undefined || APPROVALS.includes(level) ? [] : [{
    where,
    says: `${where} has a temp_approval of ${JSON.stringify(level)}, and the levels are ${APPROVALS.join(', ')}, so obk temp make holds the bot's temporary sessions to their maker's own approval. Set it with obk permission approval --temps.`,
  }];
  try {
    return [...tempRoles(home, bot).flatMap((role) => role.trouble.map((says) => ({ where, says }))), ...approval];
  } catch (error) {
    return [{ where, says: error.message }, ...approval];
  }
}

/** The kit's own hook, in the file of every harness this bot's sessions run on. */
const hooksOf = (bots, home, bot) => [...new Set(bot.sessions.map((session) => harnessOf(session, bot.harness)))]
  .filter((harness) => HARNESSES.includes(harness))
  .map((harness) => hookTrouble(home, harness, { bots, bot: bot.name }))
  .filter((trouble) => trouble !== undefined);

/**
 * Each session of this bot running in a tab Orca has, with what it runs on set
 * beside what the bot asks for now, added to `sessions`; a finding for each
 * one that runs on something else (#271, #272), or whose harness the kit's
 * launch line did not start (#318); and a finding for each one whose tab is
 * open with its harness gone from it (#300).
 *
 * Two questions, each answered from where the answer is written. The settings
 * from the harness's own record of the conversation the session is in now,
 * which is what the harness really used. The rules from the stamp the kit noted
 * in the book when the session last read them, against `AGENTS.md` now: nothing
 * the harness writes says which instructions it read.
 *
 * Only a mismatch and older rules are findings. What cannot be read is said as
 * unknown in `sessions`, and never taken for agreement.
 */
function runningOn(bots, home, bot, book, handles, sessions) {
  const real = realpathOf(home) ?? home;
  const records = new Map();
  const recordOf = (harness, id) => {
    if (!HARNESSES.includes(harness) || id === null) return undefined;
    if (!records.has(harness)) records.set(harness, new Map(transcriptsIn(harness, real).map((one) => [one.id, one.file])));
    return records.get(harness).get(id);
  };

  const stamp = rulesStamp(home);
  const found = [];
  for (const session of bot.sessions) {
    const entry = book.sessions[session.name];
    // Running is a tab Orca still has, with the session's harness in front of
    // it. A session whose tab is gone is not running whatever its record says,
    // and the missing tab is said already.
    if (!onTheBook(bot, session, entry)) continue;
    const handle = handles.get(entry.tab);
    if (handle === undefined) continue;

    // A harness can quit to the tab's shell and leave the tab open (#232), so
    // the tab alone is not the answer: who holds its terminal is, asked the way
    // the kit asks before it types into a tab. The shell in front is a session
    // that is not running, and a finding: `up` finds the tab open and types
    // nothing into it, so only a restart brings it back (#300). Anything else
    // that is not its own harness, or a front that cannot be read, leaves it
    // unsaid, and nothing unsaid is a finding.
    const restart = `${shellWord(ownCli())} restart --bots ${shellWord(bots)} --bot ${bot.name} --session ${session.name}`;
    // A Claude session is written to by its name, and Claude Code's own
    // messaging reaches every session on the machine. One under a name the kit
    // did not make, such as the bare <bot>.<session> every fleet had before
    // #286, can be written to by another fleet's session (#450). Its next start
    // through the kit gives it a name of its own; one that Orca brought back,
    // or that has run since, keeps the old one until then.
    const front = frontOfTab(handle);
    const address = entry.address;
    if (harnessOf(session, bot.harness) === 'claude' && typeof address === 'string' && address !== '' && !isAddressOf(bot.name, session.name, address)) {
      const shared = address === `${bot.name}.${session.name}`
        ? `the name every fleet's ${bot.name}/${session.name} was given before #286, so it is shared: a Claude session of another fleet with that bot and session can write to it, thinking it is its own`
        : `not one the kit made for it, so it may not be this session's alone: another session, in this fleet or another, can go by it too`;
      // A restart closes the tab, and with no conversation in the book it
      // refuses rather than end one that is running, so the fix starts there.
      // With only the shell in front there is nothing to end, and it goes.
      const fix = typeof entry.session === 'string' || front.front === 'shell'
        ? `${restart} starts it on an address of its own, <bot>.<session> and a token.`
        : `The book does not say which conversation it is running, and a restart refuses until it does: write the id into ${bookFile(home)} under ${session.name} as  session: <id>, then ${restart} starts it on an address of its own, <bot>.<session> and a token.`;
      found.push(finding('session', bookFile(home), `${bot.name}'s session ${session.name} goes by the address ${address}, ${shared}. ${fix}`, bot.name));
    }
    if (front.front === 'shell') {
      found.push(finding('session', entry.tab, `${bot.name}'s session ${session.name} is not running: its tab ${entry.tab} is open with only the tab's shell in front, so its harness quit or crashed. obk up finds the tab open and types nothing into it, so it does not bring the session back; ${restart} does.`, bot.name));
      continue;
    }
    const harness = harnessOf(session, bot.harness);
    // Orca starts an agy session with its own line, and the kit reads nothing
    // of agy's: no record, no settings, no launch line to compare (#870).
    if (harness === AGY) {
      sessions.push({ bot: bot.name, session: session.name, harness, running: 'unknown', conversation: typeof entry.session === 'string' ? entry.session : null, settings: {}, rules: { state: rulesState(entry, stamp) } });
      continue;
    }
    const running = runs(front, harness) ? 'yes' : 'unknown';
    const conversation = typeof entry.session === 'string' ? entry.session : null;
    const file = recordOf(harness, conversation);
    const settings = settingsInUse(harness, session, file, typeof entry.launched === 'string' ? entry.launched : undefined);
    const rules = { state: rulesState(entry, stamp) };
    // Remote Control on Claude Code: what was asked, and what Claude Code's own
    // registry says of the process in the tab (ADR 0058). A value sessionTrouble
    // refuses is said there, and not here.
    const asked = harness === 'claude' ? remoteControlOf(session) : undefined;
    const remote = asked !== undefined && REMOTE_CONTROL.includes(asked.value)
      ? { asked: asked.value, from: asked.from, ...remoteControlState(front.pid) }
      : undefined;
    sessions.push({ bot: bot.name, session: session.name, harness, running, conversation, settings, rules, ...(remote === undefined ? {} : { remote_control: remote }) });
    if (running !== 'yes') continue;

    // The registry shows a handle, not a connection, so nothing here says
    // connected: a failed or retrying connection keeps its handle.
    if (remote?.asked === 'on' && remote.state === 'not enabled') {
      found.push(finding('session', entry.tab, `Remote Control is not on for ${bot.name}'s session ${session.name}: Claude Code holds no Remote Control handle for it. Its tab says why, such as a login that cannot use Remote Control, no network, or an organization's policy. The session still runs.`, bot.name));
    }
    if (remote?.asked === 'off' && remote.state === 'enabled') {
      const hardOff = `put "disableRemoteControl": true in ${path.join(home, '.claude', 'settings.local.json')}`;
      // A restart sends the session's own --settings again, so it is no way off.
      const why = setsSettings(session)
        ? `Its own --settings in ${path.join(home, 'bot.yaml')} replaces the kit's, which is where the kit's off rides, so a restart does not turn it off. Take --settings out of its extra_args, or ${hardOff}.`
        : `This happens after Orca's cold restore: Orca brings a tab back with a bare claude --resume and none of the kit's line, and Claude Code turns Remote Control on again for a conversation that had it on before. ${restart} starts it on the kit's line, off. For an off that holds after a cold restore too, ${hardOff}.`;
      found.push(finding('session', entry.tab, `${bot.name}'s session ${session.name} is set off, but Remote Control is enabled in it. ${why}`, bot.name));
    }

    const off = Object.entries(settings).filter(([, one]) => one.state === 'mismatch');
    const parts = off.map(([name, one]) => `${name}: bot.yaml asks for ${one.configured}, and it runs on ${one.observed}`).join('; ');
    if (startedByKit(front.pid, entry.tab) === false) {
      // Orca brings its tabs back by itself after a restart or an update, with
      // a bare resume and none of the kit's launch line (#318). What health can
      // see may still match, by the harness's own defaults; the rest of what
      // bot.yaml asks for is not on it either way.
      const drift = off.length === 0 ? '' : ` ${parts}, as the harness's own record of its conversation ${conversation} says.`;
      // A Codex brought back this way also runs its commands in Codex's shared
      // background server, under whichever tab started it (#408).
      const daemon = harness !== 'codex' ? '' : ` Without the kit's line it also runs without --no-daemon, so its commands run in Codex's shared background server, under the tab of whichever session started that server: another tab's identity, not its own. So the kit refuses its commands that take the caller from its tab, such as reading its mail.`;
      const held = harness !== 'codex' ? '' : ` If Codex then shows "This conversation is open in another app", Codex's shared background server still holds the conversation, and it can outlive the session that started it: once every such session is back on the kit's line, stop the server with Codex's own \`codex app-server daemon stop\`, then restart this session again. That stops the server for everything using it, Codex sessions outside the kit included, so first check that nothing else needs it.`;
      found.push(finding('session', entry.tab, `${bot.name}'s session ${session.name} was not started by the kit: the harness in its tab ${entry.tab} carries nothing of the kit's launch line, as when Orca brings its tabs back by itself after a restart or an update. So it runs on the harness's own defaults and whatever Orca added, not on what ${path.join(home, 'bot.yaml')} asks for.${drift}${daemon} ${restart} starts it on bot.yaml.${held}`, bot.name));
    } else if (off.length > 0) {
      found.push(finding('session', file, `${bot.name}'s session ${session.name} does not run on what ${path.join(home, 'bot.yaml')} asks for. ${parts}. That is what the harness's own record of its conversation ${conversation} says. A session takes these when it starts, so if bot.yaml changed after it started, ${restart} starts it on them; if not, something else set them, such as a default of the harness's own or a change made inside the session.`, bot.name));
    }

    if (rules.state === 'older') {
      const older = olderRulesOf(bots, home, bot, session);
      found.push(finding('session', older.where, older.says, bot.name));
    }
  }
  return found;
}

/**
 * Each session of the bots in the folder, or of the one named, that runs now
 * on older rules, with the step that brings it the new ones: the sessions
 * health names so, in the same words, for `obk rules build` to say after it
 * writes (#757). `{ older }`, or `{ orca }` with the reason when Orca cannot
 * be asked. Orca is asked only about a session the book notes on rules that
 * are not the bot's `AGENTS.md` now, so a build that left every session
 * current asks it nothing.
 */
export function olderRules(bots, { bot: onlyBot } = {}) {
  const names = botNames(bots).filter((name) => onlyBot === undefined || name === onlyBot);
  const noted = names.flatMap((name) => {
    const home = botDir(bots, name);
    let bot;
    let book;
    try {
      bot = readBot(home, name);
      book = readBook(home);
    } catch {
      // A bot.yaml or a book that cannot be read is the build's to say, and
      // health's: no session of this bot can be named from it.
      return [];
    }
    const stamp = rulesStamp(home);
    const stale = bot.sessions.filter((session) => {
      const entry = book.sessions[session.name];
      return onTheBook(bot, session, entry) && rulesState(entry, stamp) === 'older';
    });
    return stale.length === 0 ? [] : [{ home, bot, book, stale }];
  });
  if (noted.length === 0) return { older: [] };

  const trouble = orcaTrouble();
  if (trouble !== undefined) return { orca: trouble };
  // The build has written by now, so an Orca that fails between two
  // questions is said rather than taken for the build's failure.
  try {
    return { older: askedOrca(bots, noted) };
  } catch (error) {
    return { orca: error.message };
  }
}

/** The sessions of `noted` that Orca shows running, each with what health says of it. */
function askedOrca(bots, noted) {
  const setups = projects();
  return noted.flatMap(({ home, bot, book, stale }) => {
    const real = realpathOf(home);
    const project = setups.find((setup) => setup.path === real || setup.path === home);
    if (project === undefined) return [];
    const handles = new Map(tabs(project.path).map((tab) => [tab.tabId, tab.handle]));
    return stale.flatMap((session) => {
      const handle = handles.get(book.sessions[session.name].tab);
      const harness = harnessOf(session, bot.harness);
      if (handle === undefined || !runs(frontOfTab(handle), harness)) return [];
      return [{ bot: bot.name, session: session.name, harness, ...olderRulesOf(bots, home, bot, session) }];
    });
  });
}

/**
 * Whether health asks after a session at all: one the book has an entry for,
 * and that is not paused. A paused bot or session was closed on purpose.
 */
const onTheBook = (bot, session, entry) =>
  bot.paused !== true && session.paused !== true && entry !== null && typeof entry === 'object';

/** Whether the front of a tab, as `frontOfTab` reads it, is the session's own harness. */
const runs = (front, harness) => front.front === 'program' && front.command === harness;

/**
 * Which rules a session runs on, by the stamp the kit noted in the book when
 * it last read them, against the bot's `AGENTS.md` now (`stamp`).
 */
const rulesState = (entry, stamp) => (typeof entry.rules !== 'string' ? 'unknown' : entry.rules === stamp ? 'current' : 'older');

/** What health says of a running session on older rules: `{ where, says }`. */
function olderRulesOf(bots, home, bot, session) {
  const agents = path.join(home, 'AGENTS.md');
  const restart = `${shellWord(ownCli())} restart --bots ${shellWord(bots)} --bot ${bot.name} --session ${session.name}`;
  // A clear reads the instructions again, as a start does, on both
  // harnesses (tech notes, sections 2 and 3; #391).
  const clear = `${shellWord(ownCli())} session clear --bots ${shellWord(bots)} --bot ${bot.name} --session ${session.name}`;
  return { where: agents, says: `${bot.name}'s session ${session.name} is running on older rules: ${agents} has changed since the kit noted which version this session read. A session reads it again when it is cleared: ${clear}, or when it starts: ${restart}` };
}

/**
 * How far, in seconds, the start that `startOfProcess` reads may come after
 * the one in `procStart`: both truncate to the second, so up to two, and one
 * more for a slow `ps`. A pid given out again within that time of the earlier
 * process's start is not a case that happens.
 */
const START_SLACK = 3;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * A registry entry's `procStart` in whole seconds since the epoch, or
 * undefined when it is not one. Claude Code writes it as `ps -o lstart=`
 * prints it in UTC and the C locale, `Sat Nov 14 22:28:50 2026` (ADR 0058).
 * A field out of range, a day its month does not have, or a weekday that is
 * not its date's makes it none: Date.UTC would roll such a field over into
 * another time, which could be the live process's own.
 */
function startWritten(text) {
  if (typeof text !== 'string') return undefined;
  const at = /^([A-Z][a-z]{2}) +([A-Z][a-z]{2}) +(\d{1,2}) +(\d{2}):(\d{2}):(\d{2}) +(\d{4})$/.exec(text.trim());
  if (at === null) return undefined;
  const [weekday, month] = [WEEKDAYS.indexOf(at[1]), MONTHS.indexOf(at[2])];
  const [day, hours, minutes, seconds, year] = at.slice(3).map(Number);
  const time = new Date(Date.UTC(year, month, day, hours, minutes, seconds));
  const exact = weekday !== -1 && month !== -1
    && time.getUTCFullYear() === year && time.getUTCMonth() === month && time.getUTCDate() === day
    && time.getUTCHours() === hours && time.getUTCMinutes() === minutes && time.getUTCSeconds() === seconds
    && time.getUTCDay() === weekday;
  return exact ? time.getTime() / 1000 : undefined;
}

/**
 * What Claude Code's own registry says of Remote Control in the process `pid`:
 * `{ state }`, with `why` when the state is unknown (ADR 0058). The entry is
 * `sessions/<pid>.json` under the first config folder that has one for this
 * process: `$CLAUDE_CONFIG_DIR`, `~/.claude`, then each of Orca's Claude
 * profiles, since a tab can run under a profile that is not the caller's. An
 * entry is this process's when its `pid` and its `procStart` match: a killed
 * session can leave an entry that a later process with the same pid finds,
 * and only the start time tells them apart. With no start time to compare,
 * the state is unknown, never a guess from the pid alone. A
 * `bridgeSessionId` that is a string is a Remote Control handle, which a failed
 * or retrying connection keeps: enabled, not connected.
 */
function remoteControlState(pid) {
  if (pid === undefined) return { state: 'unknown', why: 'the kit cannot see which process is in front of its tab' };
  const dirs = [...new Set([process.env.CLAUDE_CONFIG_DIR, path.join(homedir(), '.claude'), ...claudeProfileHomes()].filter(set))];
  // Read once, and only when an entry names the pid: the start time is what
  // tells this process's entry from one an earlier process with the same pid
  // left behind.
  let start;
  let stale = 0;
  for (const dir of dirs) {
    const file = path.join(dir, 'sessions', `${pid}.json`);
    if (!existsSync(file)) continue;
    let entry;
    try {
      entry = JSON.parse(readFileSync(file, 'utf8'));
    } catch (error) {
      return { state: 'unknown', why: `its entry in Claude Code's registry, ${file}, cannot be read: ${error.code ?? error.message}` };
    }
    // Another process's entry under this name is not this one's.
    if (entry === null || typeof entry !== 'object' || Number(entry.pid) !== Number(pid)) continue;
    start ??= startOfProcess(pid) ?? null;
    if (start === null) return { state: 'unknown', why: `the kit cannot read when its process ${pid} started, so it cannot tell its entry in Claude Code's registry from one an earlier process left` };
    const written = startWritten(entry.procStart);
    if (written === undefined || start - written < -1 || start - written > START_SLACK) {
      stale += 1;
      continue;
    }
    const bridge = entry.bridgeSessionId;
    if (bridge === undefined || bridge === null) return { state: 'not enabled' };
    if (typeof bridge === 'string' && bridge !== '') return { state: 'enabled' };
    return { state: 'unknown', why: `its entry in Claude Code's registry, ${file}, has a bridgeSessionId the kit cannot read: ${JSON.stringify(bridge)}` };
  }
  return {
    state: 'unknown',
    why: stale === 0
      ? `Claude Code's registry has no entry for its process ${pid}`
      : `Claude Code's registry has no entry that matches its process ${pid}: each entry with that pid has another start time, or none`,
  };
}

/**
 * Whether the kit's launch line started the process `pid` in the tab `tab`:
 * true when it carries the marker the line puts there, false when it carries
 * that tab's id and no marker, and undefined when its environment cannot be
 * read (tech notes, section 1). Only a whole word counts: an argument, such as
 * a start prompt, can hold anything.
 */
function startedByKit(pid, tab) {
  const words = pid === undefined ? undefined : wordsOfProcess(pid);
  if (words === undefined || !words.includes(`${TAB_ENV}=${tab}`)) return undefined;
  return words.some((word) => new RegExp(`^${SHELL_ENV}=[0-9]+$`).test(word));
}

/**
 * What Orca has of this bot against what the book says it should have: a
 * session whose tab is gone, a conversation nobody claims, and a tab in the
 * bot's project that the book does not name.
 */
function inOrca(bots, home, bot, setups, sessions) {
  // The book is read where it is read, and a book nothing can parse is a
  // finding like any other: it says which tab each session is in and which
  // conversation it is running, so without it nothing else here can be asked —
  // but the findings already made, and the bots still to come, are none of its
  // business.
  let book;
  try {
    book = readBook(home);
  } catch (error) {
    return [finding('config', bookFile(home), `${bookFile(home)} cannot be read (${error.message}), and it is where the kit keeps this bot's sessions: which Orca tab each one is in and which conversation it is running. Until it is readable the kit cannot say either. Fix it, or move it aside and let obk up write a new one.`, bot.name)];
  }

  const real = realpathOf(home);
  const project = setups.find((setup) => setup.path === real || setup.path === home);
  // Orca refuses to list the tabs of a folder it has no project for, rather
  // than answering with none (tech notes, section 1), so it is asked only when
  // there is one.
  const live = project === undefined ? [] : tabs(project.path);
  const there = new Set(live.map((tab) => tab.tabId));

  // A paused bot or session was closed on purpose, and its tab being gone is
  // what paused means rather than something lost.
  const closed = new Set(bot.sessions.filter((session) => bot.paused === true || session.paused === true).map((session) => session.name));

  // What the harness has on record in this bot's folder, read once: it is a walk
  // through every conversation on the machine.
  const onRecord = recordIn(real ?? home, bot, book);
  // A conversation the harness marks as a subagent's was never a session's, so a
  // note that holds one is not a loose end for it (#287). The note stays as it is.
  const helpers = new Set(onRecord.filter((one) => one.subagent).map((one) => one.id));

  const found = [];
  for (const [name, entry] of Object.entries(book.sessions)) {
    if (typeof entry?.tab === 'string' && !there.has(entry.tab) && !closed.has(name)) {
      found.push(finding('session', entry.tab, `${bot.name}'s session ${name} is in the book with tab ${entry.tab}, and Orca has no tab of that id: the tab was closed, or the machine was restarted. The conversation is in the book, and obk up opens a tab and brings it back.`, bot.name));
    }

    // A Run Orca does not have: Orca deleted it (1.4.262 and later, #820), or
    // the book was written on another machine (#508). Mail sent to it is
    // refused. The session's next start makes it a new one.
    const missing = typeof entry?.mailbox === 'string' && runMissing(entry.mailbox);
    if (missing) {
      // The bot's unpause leaves a session paused on its own as it is, so a
      // session under both marks needs both commands.
      const unpause = `${shellWord(ownCli())} unpause --bots ${shellWord(bots)} --bot ${bot.name}`;
      const steps = [
        ...(bot.paused === true ? [unpause] : []),
        ...(bot.sessions.some((session) => session.name === name && session.paused === true) ? [`${unpause} --session ${name}`] : []),
      ];
      const fix = steps.length > 0 ? steps.join(', then ') : `${shellWord(ownCli())} restart --bots ${shellWord(bots)} --bot ${bot.name} --session ${name}`;
      found.push(finding('session', bookFile(home), `${bot.name}'s session ${name} has the mailbox ${entry.mailbox} in the book, and Orca has no Run of that id: ${RUN_GONE_WHY}. Mail sent to it is refused, and any letters that waited in it are gone. The session's next start makes it a new one: ${fix}`, bot.name));
    }

    // Mail Orca has not told a running session of (#630). A session that is
    // paused or whose tab is gone reads no mail by design, or is named above.
    if (typeof entry?.mailbox === 'string' && there.has(entry.tab) && !closed.has(name)) {
      found.push(...unannounced(bots, home, bot, name, entry));
    }

    // Unread mail of a session with no open tab, which Orca 1.4.262 and later
    // deletes with its mailbox (#841). A Run Orca has not got is named above.
    if (typeof entry?.mailbox === 'string' && !missing && !there.has(entry.tab)) {
      found.push(...waitingWithNoTab(bots, home, bot, name, entry));
    }

    const unclaimed = (Array.isArray(entry?.unclaimed) ? entry.unclaimed : []).filter((id) => !helpers.has(id));
    if (unclaimed.length > 0) {
      found.push(finding('leftover', bookFile(home), `The book notes conversations under ${bot.name}'s session ${name} that no session of this bot claims: ${unclaimed.join(', ')}. They ran in this bot's folder, and the kit will not say whose they were. To give one back, write it into ${bookFile(home)} under ${name} as  session: <id>  and run obk up again.`, bot.name));
    }
  }

  found.push(...offTheBook(bots, real ?? home, bot, book, onRecord));

  // A tab outside the book is somebody else's, and in Bot Father's project it
  // is the ops tab: the one tab the kit deliberately keeps no record of, so it
  // cannot be a leftover (PRD 6.2).
  if (bot.name !== BOT_FATHER) {
    const known = tabIdsIn(book);
    for (const tab of live.filter((one) => !known.has(one.tabId))) {
      found.push(finding('leftover', tab.tabId, `Orca has a tab in ${bot.name}'s Orca project, ${tab.tabId}, that the book does not name, so it is none of this bot's sessions. The kit did not open it and does not touch it.`, bot.name));
    }
  }

  found.push(...runningOn(bots, home, bot, book, new Map(live.map((tab) => [tab.tabId, tab.handle])), sessions));
  return found;
}

/** How old an unread letter Orca has not rung for is before it counts as waiting (#630). */
const WAITING_MS = 60 * 60 * 1000;

/** How long the look at a session's tab waits for its harness to be idle. */
const IDLE_LOOK_MS = 2000;

/** How many of a mailbox's newest letters health reads: one read, whatever the mailbox holds. */
const MAIL_READ = 100;

/**
 * The session `name`'s mail that Orca has not told it of, while its harness is
 * idle now: one finding, or none (#630). Orca rings only a tab whose harness it
 * has seen go idle since Orca last started, so a session that sat idle through
 * an Orca restart or update is never told (tech notes, section 1). A busy one
 * is told when its turn ends, so it is not named. Only flags and times are
 * read: a letter's subject and text are the session's own. A mailbox or a tab
 * Orca will not answer about leaves it unsaid.
 *
 * One read of the newest letters (review of PR #632). Orca hands mail to its
 * reader oldest first, so a full read whose oldest letter is read is taken to
 * hold every unread one. That misses an older letter left unread below a letter
 * `orca orchestration reply` marked read out of order; the kit never runs it.
 * A full read whose oldest letter is unread may have more below it, and the
 * finding says so rather than count what it did not read.
 */
function unannounced(bots, home, bot, name, entry) {
  let mail;
  try {
    mail = mailIn(entry.mailbox, MAIL_READ);
  } catch {
    return [];
  }
  const before = Date.now() - WAITING_MS;
  const waiting = mail
    .filter((one) => one.read === 0 && one.delivered_at == null && Date.parse(one.created_at) < before)
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  const last = mail.at(-1);
  const more = mail.length >= MAIL_READ && last.read === 0;
  // Unread and never rung for, with more of the mailbox below it.
  const below = more && last.delivered_at == null;
  if (waiting.length === 0 && !below) return [];

  // The gate the kit's own keys go through tells an idle harness from a busy
  // one, a question on its screen or a shell; only its answer is kept.
  let look;
  try {
    look = tabToTypeInto(home, entry.tab, IDLE_LOOK_MS);
  } catch {
    return [];
  }
  if (look.handle === undefined || look.idle !== true) return [];

  const count = `${more ? 'at least ' : ''}${waiting.length}`;
  const letters = waiting.length === 1 && !more ? '1 letter' : `${count} letters`;
  const read = `Health reads the newest ${MAIL_READ} letters of a mailbox, and the oldest of those is unread too, so older letters may wait as well.`;
  const what = waiting.length === 0
    ? `has mail in its mailbox ${entry.mailbox} that Orca has not told it of: the oldest of the newest ${MAIL_READ} letters, from ${last.created_at}, is unread, and Orca has not rung for it. Older letters may wait below it, which health does not read.`
    : more
      ? `has ${letters} in its mailbox ${entry.mailbox} that it has not read and that Orca has not told it of, each more than an hour old; the oldest of them that health read is from ${waiting[0].created_at}. ${read}`
      : `has ${letters} in its mailbox ${entry.mailbox} that it has not read and that Orca has not told it of, the oldest from ${waiting[0].created_at}, more than an hour ago.`;
  const restart = `${shellWord(ownCli())} restart --bots ${shellWord(bots)} --bot ${bot.name} --session ${name}`;
  return [finding('mail', entry.mailbox, `${bot.name}'s session ${name} ${what} Its harness is idle now, and Orca tells an idle session of its mail within minutes, unless the session sat idle through an Orca restart or update: then Orca does not tell it until it takes a turn. ${restart} opens a new tab for it, which Orca tells. A restart drops what lives only in the old tab, such as Claude Code schedules, so the session makes them again.`, bot.name)];
}

/** How long after the last letter or read Orca 1.4.262 and later deletes the Run of a session with no open tab (#820). */
const RUN_KEPT_MS = 24 * 60 * 60 * 1000;

/**
 * The session `name`'s unread mail when it has no open tab: one finding, or
 * none (#841, ADR 0062). From Orca 1.4.262, Orca deletes the mailbox of a
 * session with no open tab, with the letters in it, 24 hours after the last
 * letter or read, unless the session starts first. So health says how many
 * letters wait, as at least that many (among the newest MAIL_READ, or in the
 * whole mailbox when none of those is unread), and the
 * earliest time of the deletion: 24 hours after the newest letter, since a
 * read or a rebind after it only puts the time later. Only flags and times
 * are read, never a subject or a body. Said on every Orca version. A mailbox
 * Orca will not answer about leaves it unsaid.
 */
function waitingWithNoTab(bots, home, bot, name, entry) {
  let mail;
  try {
    // A full read with no unread letter can still have one below it, which
    // Orca's `reply` marked read out of order. Orca's inbox has no cursor and
    // no unread filter, and no cap on its limit, so the mailbox is read again
    // with a larger limit until a read is not full or holds an unread letter:
    // the last read is then the whole of what matters (review of PR #842).
    for (let limit = MAIL_READ; ; limit *= 10) {
      mail = mailIn(entry.mailbox, limit);
      if (mail.length < limit || mail.some((one) => one.read === 0)) break;
    }
  } catch {
    return [];
  }
  const unread = mail.filter((one) => one.read === 0).length;
  if (unread === 0) return [];
  // A loop, not a spread: a whole mailbox can hold more letters than a call takes arguments.
  let newest = -Infinity;
  for (const one of mail) {
    const at = Date.parse(one.created_at);
    if (at > newest) newest = at;
  }
  const when = Number.isFinite(newest)
    ? `from ${new Date(newest + RUN_KEPT_MS).toISOString()}: 24 hours after the newest letter`
    : '24 hours after the newest letter, whose time health cannot read';
  const letters = `at least ${unread} unread letter${unread === 1 ? '' : 's'}`;
  return [finding('mail', entry.mailbox, `${bot.name}'s session ${name} has no open tab: it is paused, or its tab is gone. Its mailbox ${entry.mailbox} holds ${letters}. On Orca 1.4.262 and later, Orca can delete the mailbox, with these letters, ${when}, unless the session starts first. Start it:  ${startOf(bots, bot, name)}`, bot.name)];
}

/**
 * The command that starts a session with no open tab: the unpause of its bot
 * and its own, when they are paused, or `up`.
 */
function startOf(bots, bot, name) {
  // The bot's unpause leaves a session paused on its own as it is, so a
  // session under both marks needs both commands.
  const unpause = `${shellWord(ownCli())} unpause --bots ${shellWord(bots)} --bot ${bot.name}`;
  const steps = [
    ...(bot.paused === true ? [unpause] : []),
    ...(bot.sessions.some((session) => session.name === name && session.paused === true) ? [`${unpause} --session ${name}`] : []),
  ];
  return steps.length > 0 ? steps.join(', then ') : `${shellWord(ownCli())} up --bots ${shellWord(bots)} --bot ${bot.name} --session ${name}`;
}

/**
 * The conversations a harness has on record in this bot's folder that the book
 * does not name anywhere. The hook is how an id reaches the book, and when it
 * fails it fails quietly (ADR 0022), so this is where a stale book shows: the
 * harness's own record set beside it (ADR 0012). Pi has no hook of the kit's,
 * so for Pi it also names a session whose conversation in the book Pi has no
 * record of (#660).
 */
function offTheBook(bots, home, bot, book, onRecord) {
  // A retired session's conversations are in the book too, under `retired`.
  const named = sessionIdsIn(book);
  for (const entry of Object.values(book.sessions)) {
    for (const id of Array.isArray(entry?.unclaimed) ? entry.unclaimed : []) named.add(id);
  }

  // A subagent's conversation is no session's, so the book has no reason to name it.
  const stray = onRecord.filter((one) => !one.subagent && !named.has(one.id));
  const listed = (some) => some.map((one) => `${one.id} (begun ${one.at})`).join(', ');
  const give = `To give one to a session, write it into ${bookFile(home)} under that session as  session: <id>  and run obk up again.`;
  const found = [];

  const hooked = stray.filter((one) => one.harness !== 'pi');
  if (hooked.length > 0) {
    found.push(finding('session', bookFile(home), `The harness has conversations on record in ${bot.name}'s folder that the book does not name: ${listed(hooked)}. The kit's hook may have missed them: a clear it did not record, or a Codex hooks file trusted late. ${give}`, bot.name));
  }

  // The kit has no hook in Pi: it names a Pi session's conversation on the
  // launch line, so one the book does not name was begun inside Pi (#660).
  const onPi = stray.filter((one) => one.harness === 'pi');
  if (onPi.length === 0) return found;
  found.push(finding('session', bookFile(home), `Pi has conversations on record in ${bot.name}'s folder that the book does not name: ${listed(onPi)}. Pi begins one when /new is typed in its tab, and the kit's Pi extension tells the book of it, so these were missed: the tab ran without the extension (a tab Orca brought back by itself, or one the kit started before it had the extension), or the extension's record went wrong. ${give}`, bot.name));

  // A Pi session whose conversation in the book Pi has no record of, while Pi
  // has one the book does not name: it is in another conversation than the
  // book holds, and its next start would begin the book's one afresh. A book
  // id with no record and no such conversation is a session before its first
  // turn, which Pi has written nothing for yet, and is not said.
  for (const session of bot.sessions) {
    const id = book.sessions[session.name]?.session;
    if (harnessOf(session, bot.harness) !== 'pi' || bot.paused === true || session.paused === true || typeof id !== 'string' || hasConversation('pi', home, id)) continue;
    found.push(finding('session', bookFile(home), `${bot.name}'s session ${session.name} has the conversation ${id} in the book, and Pi has no record of it in this bot's folder, while Pi has conversations there that the book does not name. So it is likely in one of those, and its next start would begin ${id} afresh rather than go on with it. Write the one it is in into ${bookFile(home)} under ${session.name} as  session: <id>, then ${shellWord(ownCli())} restart --bots ${shellWord(bots)} --bot ${bot.name} --session ${session.name}`, bot.name));
  }
  return found;
}

/** Every conversation on record in the bot's folder, from every harness any of its sessions runs on or a retired one may have, as `obk usage` reads them. */
function recordIn(home, bot, book) {
  const harnesses = new Set(bot.sessions.map((session) => harnessOf(session, bot.harness)));
  if (harnesses.size === 0) harnesses.add(bot.harness);
  // The book does not say which harness a retired session ran on, so any is (#573).
  if (Array.isArray(book.retired) && book.retired.length > 0) for (const harness of HARNESSES) harnesses.add(harness);
  return [...harnesses]
    .filter((harness) => HARNESSES.includes(harness))
    .flatMap((harness) => transcriptsIn(harness, home).map((one) => ({ ...one, harness })));
}

/** What a directory holds, and nothing at all when there is no directory. */
/**
 * The files in the kit's folder of start prompts: in each bot's own folder
 * there (#534), and flat in the folder itself, where they were before.
 */
function promptFilesIn(dir) {
  return namesIn(dir).flatMap((name) => {
    const at = path.join(dir, name);
    try {
      return statSync(at).isDirectory() ? namesIn(at).map((file) => path.join(at, file)) : [at];
    } catch {
      return [];
    }
  });
}

function namesIn(dir) {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/** Where a path really leads, or undefined when it leads nowhere. */
function realpathOf(at) {
  try {
    return realpathSync(at);
  } catch {
    return undefined;
  }
}
