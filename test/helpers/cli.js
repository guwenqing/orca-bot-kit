// Runs the kit the way a user would: `obk` on PATH, in a throwaway directory.
//
// Every sandbox is its own temp tree under os.tmpdir():
//
//   <root>/bin/obk       symlink to the repo's src/cli.js (what `npm link` makes)
//   <root>/bin/orca      fake Orca (helpers/fake-orca.js), what OBK_ORCA names
//   <root>/bin/fake-ps   fake ps (helpers/fake-ps.js), where /bin/ps goes
//   <root>/bin/fake-osascript
//                        fake osascript (helpers/fake-osascript.js), where
//                        /usr/bin/osascript goes
//   <root>/bin/fake-lsof, <root>/bin/fake-stty
//                        fake lsof and stty (helpers/fake-tty.js), where
//                        /usr/sbin/lsof and /bin/stty go
//   <root>/bin/fake-kill fake kill (helpers/fake-kill.js), where /bin/kill
//                        goes: it writes down each signal and changes the fake
//                        ps's process table, and sends nothing (#537)
//   <root>/orca-fake/    the fake Orca's world: state.json and calls.log
//   <root>/cwd           the working directory the CLI is spawned from
//   <root>/home          HOME, so a stray write to the home dir shows up here
//   <root>/tmp           TMPDIR, the kit's system temp folder
//   <root>/Orca.app      only after `orcaApp`: a fake of the installed app, with
//                        Orca's runtime client in it, and bin/orca linked into it
//
//   <root>/home/Library/Application Support/orca/profiles/local-default/orca-data.json
//                        Orca's own settings, where Orca keeps them on this
//                        machine (tech notes, section 1)
//
// The kit runs those five programs by their fixed paths, and reads no setting
// that changes them (#652). So every process a sandbox starts loads
// helpers/fake-tools.js first, through NODE_OPTIONS, and that test code sends
// each fixed path to the fake that OBK_TEST_PS, OBK_TEST_LSOF, OBK_TEST_STTY,
// OBK_TEST_OSASCRIPT or OBK_TEST_KILL names. Those five are the suite's
// variables, read by the suite's own code; the kit reads none of them. A test
// that wants a tool to fail points its variable at something else.
//
// `bin` goes first on PATH, so the CLI under test is the real entry point, and
// `<root>/bin/obk` is the path the kit is started by: the one it names itself
// by wherever it calls itself back (#220), link and all. The
// kit resolves the Orca CLI through OBK_ORCA, which every sandbox points at its
// own fake, and the same fake is on PATH as well: no test can reach the real
// Orca, whichever of the two ways it looks for it.
//
// That last file is there because a sandbox invents a home directory, and a
// home directory with no Orca settings in it is a machine Orca has never run
// on. No user is in that state while the kit is working — the kit refuses
// every command when Orca is down — so leaving it out would be the sandbox
// lying, and every run would carry a finding about settings that could not be
// read. Each sandbox is therefore given the file, holding default launch
// arguments that carry no permission bypass, and a test that is about that
// setting says what it holds through `orca.settings`.
//
// The kit reads it and must never write it (PRD 6.5), which is what
// `assertHomeUntouched` is for.
//
// The kit runs with a temp folder of the sandbox's own, `<root>/tmp`, beside
// `cwd` and holding none of it, so what the kit makes in its temp folder (a
// copy of Orca's database) stays in the sandbox. Until #652 it was also
// how a fleet in the sandbox was told from a throwaway one under the temp
// folder, whose Orca projects the kit marked (#401); the kit marks none now.

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { access, chmod, constants, lstat, mkdir, mkdtemp, readFile, readdir, readlink, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse, stringify } from 'yaml';

import { answerScript, osascriptCalls, osascriptScript } from './fake-osascript.js';

export const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
/** This checkout's own CLI, by its full path: what the tests run, whatever `obk` is on PATH. */
export const cliEntry = path.join(repoRoot, 'src', 'cli.js');
const fakeOrcaEntry = fileURLToPath(new URL('./fake-orca.js', import.meta.url));
const fakePsEntry = fileURLToPath(new URL('./fake-ps.js', import.meta.url));
const fakeTtyEntry = fileURLToPath(new URL('./fake-tty.js', import.meta.url));
const fakeKillEntry = fileURLToPath(new URL('./fake-kill.js', import.meta.url));
const asPlatformEntry = fileURLToPath(new URL('./as-platform.js', import.meta.url));
/**
 * The preload that sends the kit's fixed tool paths to the sandbox's fakes
 * (helpers/fake-tools.js), as NODE_OPTIONS names it. Never imported here: it
 * changes `node:child_process` for the process that loads it.
 */
export const FAKE_TOOLS_IMPORT = `--import=${pathToFileURL(fileURLToPath(new URL('./fake-tools.js', import.meta.url))).href}`;
/** The suite's variables that name the fakes, for helpers/fake-tools.js. */
const FAKE_TOOL_VARS = ['OBK_TEST_PS', 'OBK_TEST_LSOF', 'OBK_TEST_STTY', 'OBK_TEST_OSASCRIPT', 'OBK_TEST_KILL'];

/** Where the fake Orca keeps its world, inside a sandbox. */
const FAKE_ORCA_DIR = 'orca-fake';

/** What the fake Orca knows before a test says otherwise: an Orca that is up and empty. */
const FRESH_ORCA = { reachable: true, waitIdle: true, setups: [], terminals: [], fail: {}, nextId: 1 };

/** Where Orca keeps its own settings, inside a home directory (tech notes, section 1). */
const ORCA_SETTINGS = path.join('Library', 'Application Support', 'orca', 'profiles', 'local-default', 'orca-data.json');

/**
 * What those settings say before a test says otherwise: a default set of launch
 * arguments for each harness Orca starts, neither carrying a permission bypass,
 * so an ordinary run hears nothing about them.
 */
const FRESH_ORCA_SETTINGS = { agentDefaultArgs: { claude: '', codex: '' } };

/** Orca's settings file is JSON with everything under one `settings` key. */
const writeSettings = (file, settings) => writeFile(file, `${JSON.stringify({ settings }, null, 2)}\n`);

/** The version the CLI is expected to print. */
export async function packageVersion() {
  const pkg = JSON.parse(await readFile(path.join(repoRoot, 'package.json'), 'utf8'));
  return pkg.version;
}

/**
 * Spawn a program and capture its exit code and streams. Never rejects on a
 * non-zero exit.
 *
 * With no `stdin` the child gets none at all, which is how a command run from
 * a script gets it and how every command but one is used here. `stdin: <text>`
 * gives it a pipe carrying that text and closes it, the way a harness runs a
 * hook and hands it the event on standard input. An empty string is a pipe
 * that closes with nothing in it, which is not the same as no pipe.
 */
function capture(command, args, options = {}) {
  const { stdin, ...rest } = options;
  // A sandbox's environment without the preload would run the real ps, lsof,
  // stty, osascript and kill: refused before anything starts.
  if (rest.env !== undefined && FAKE_TOOL_VARS.some((name) => rest.env[name] !== undefined)
    && !(rest.env.NODE_OPTIONS ?? '').split(' ').includes(FAKE_TOOLS_IMPORT)) {
    return Promise.reject(new Error(`this environment names the sandbox's fake tools, but its NODE_OPTIONS lacks ${FAKE_TOOLS_IMPORT}, `
      + 'so the kit would run the real ps, lsof, stty, osascript and kill. Add to box.env.NODE_OPTIONS; do not replace it.'));
  }
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...rest, stdio: [stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code, signal) => resolve({ code, signal, stdout, stderr }));
    if (stdin !== undefined) {
      // A hook that never reads its input leaves the pipe to be broken when it
      // exits; that is the hook's business, not a failure of the run.
      child.stdin.on('error', () => {});
      child.stdin.end(stdin);
    }
  });
}

/**
 * The suite's own git config, which is none: a developer's global and system
 * settings (a signed tag, a hook, an object format) must not change what a
 * test's own git calls do (#512). The kit's own git calls are not run here.
 *
 * And no automatic maintenance: after a commit it goes to the background and
 * can repack the repository while a test clones it (#526).
 */
const SUITE_GIT_CONFIG = {
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_COUNT: '1',
  GIT_CONFIG_KEY_0: 'maintenance.auto',
  GIT_CONFIG_VALUE_0: 'false',
};

/** Run git in `cwd` and report the result without throwing. */
export function git(args, cwd) {
  return capture('git', args, { cwd, env: { ...process.env, ...SUITE_GIT_CONFIG } });
}

/**
 * Run `text` as a shell command line, the way the tab's own shell runs what the
 * kit types into it. Used to prove a launch command means what it says: the
 * harness it starts is a fake on PATH that writes down the arguments it got, so
 * the test reads the argv a real harness would have been given.
 *
 * `options.stdin` gives the line an input to read, which is how a harness runs
 * the kit's hook: the event goes in on standard input.
 */
export function sh(text, options) {
  return capture('/bin/sh', ['-c', text], options);
}

/** The version the sandbox's default fake `claude` gives for `claude --version` (#769). */
export const FAKE_CLAUDE_VERSION = '2.1.325';

/**
 * Build a sandbox for one test. Cleaned up when the test ends.
 * Returns { root, cwd, home, env, path, run, orca }.
 */
export async function createSandbox(t) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'obk-')));
  t.after(() => rm(root, { recursive: true, force: true }));

  const bin = path.join(root, 'bin');
  const cwd = path.join(root, 'cwd');
  const home = path.join(root, 'home');
  await mkdir(bin);
  const tmp = path.join(root, 'tmp');
  await mkdir(cwd);
  await mkdir(home);
  await mkdir(tmp);

  // The bin entry is a symlink, so the CLI must carry its own shebang and exec bit.
  const obk = path.join(bin, 'obk');
  await symlink(cliEntry, obk);

  // A bin entry that cannot be executed does not stop the PATH search: the
  // tests would walk on and silently run whatever `obk` is installed on this
  // machine. Refuse here, once per sandbox, rather than test the wrong CLI.
  try {
    await access(obk, constants.X_OK);
  } catch (error) {
    throw new Error(
      `the sandbox cannot run ${cliEntry} (${error.code}), so \`obk\` on PATH would fall through ` +
      'to another copy of the CLI; give the entry point its exec bit back (chmod +x)',
    );
  }

  // The fake Orca: a shim with the fake's world baked into it, so it answers
  // the same whatever environment the CLI hands its child.
  const fakeDir = path.join(root, FAKE_ORCA_DIR);
  await mkdir(fakeDir);
  const stateFile = path.join(fakeDir, 'state.json');
  await writeFile(stateFile, `${JSON.stringify(FRESH_ORCA, null, 2)}\n`);

  // Orca's own settings, as they are on a machine Orca is running on.
  const settingsFile = path.join(home, ORCA_SETTINGS);
  await mkdir(path.dirname(settingsFile), { recursive: true });
  await writeSettings(settingsFile, FRESH_ORCA_SETTINGS);

  const fakeOrca = path.join(bin, 'orca');
  await writeFile(fakeOrca, [
    '#!/usr/bin/env node',
    `process.env.OBK_FAKE_ORCA_DIR = ${JSON.stringify(fakeDir)};`,
    `import(${JSON.stringify(pathToFileURL(fakeOrcaEntry).href)}).catch((error) => {`,
    "  process.stderr.write(`fake orca: ${error && error.stack || error}\\n`);",
    '  process.exit(70);',
    '});',
    '',
  ].join('\n'));
  await chmod(fakeOrca, 0o755);

  // The fake ps, reading the same world: who is in front of each tab is part
  // of what Orca's tabs hold (#232). Not called `ps`, so nothing that looks for
  // `ps` on PATH finds it; only helpers/fake-tools.js sends /bin/ps to it.
  const fakePs = path.join(bin, 'fake-ps');
  await writeFile(fakePs, [
    '#!/usr/bin/env node',
    `process.env.OBK_FAKE_ORCA_DIR = ${JSON.stringify(fakeDir)};`,
    `import(${JSON.stringify(pathToFileURL(fakePsEntry).href)}).then((ps) => ps.runPs()).catch((error) => {`,
    "  process.stderr.write(`fake ps: ${error && error.stack || error}\\n`);",
    '  process.exit(70);',
    '});',
    '',
  ].join('\n'));
  await chmod(fakePs, 0o755);

  // The fake lsof and stty (#498), reading the same world: whether a new tab's
  // shell is ready for the launch line is read off its tty. Not called `lsof`
  // or `stty`, for the same reason as the fake ps; only helpers/fake-tools.js
  // sends /usr/sbin/lsof and /bin/stty to them. Left as they are, every tab's
  // shell is at a ready prompt.
  const fakeTty = {};
  for (const [tool, run] of [['lsof', 'runLsof'], ['stty', 'runStty']]) {
    fakeTty[tool] = path.join(bin, `fake-${tool}`);
    await writeFile(fakeTty[tool], [
      '#!/usr/bin/env node',
      `process.env.OBK_FAKE_ORCA_DIR = ${JSON.stringify(fakeDir)};`,
      `import(${JSON.stringify(pathToFileURL(fakeTtyEntry).href)}).then((tty) => tty.${run}()).catch((error) => {`,
      `  process.stderr.write(\`fake ${tool}: \${error && error.stack || error}\\n\`);`,
      '  process.exit(70);',
      '});',
      '',
    ].join('\n'));
    await chmod(fakeTty[tool], 0o755);
  }

  // The fake kill (#537), changing the same world: a retire stops what its
  // session left running, and the suite must never send a real signal. Not
  // called `kill`, for the same reason as the fake ps; only
  // helpers/fake-tools.js sends /bin/kill to it.
  const fakeKill = path.join(bin, 'fake-kill');
  await writeFile(fakeKill, [
    '#!/usr/bin/env node',
    `process.env.OBK_FAKE_ORCA_DIR = ${JSON.stringify(fakeDir)};`,
    `import(${JSON.stringify(pathToFileURL(fakeKillEntry).href)}).then((kill) => kill.runKill()).catch((error) => {`,
    "  process.stderr.write(`fake kill: ${error && error.stack || error}\\n`);",
    '  process.exit(70);',
    '});',
    '',
  ].join('\n'));
  await chmod(fakeKill, 0o755);

  // The fake osascript (#343): the kit reloads Orca's window through it, and
  // the real one would reach System Events and the real Orca's menu. Not called
  // `osascript`, for the same reason as the fake ps; only helpers/fake-tools.js
  // sends /usr/bin/osascript to it.
  // A shell script, unlike the other fakes, so that it has written the call
  // down before the kit's 5 s are up however busy the machine (#381).
  const fakeOsascript = path.join(bin, 'fake-osascript');
  await writeFile(fakeOsascript, osascriptScript(fakeDir));
  await chmod(fakeOsascript, 0o755);

  // A fake `claude` (#769): the kit asks `claude --version` at each Claude
  // Code launch and in health, and a sandbox must never run the real one on
  // this machine, nor find none in CI. It answers every call with the version
  // and exits 0. A test that is about the harness puts its own fake in its
  // place (fakeProgram), which logs each call.
  const fakeClaude = path.join(bin, 'claude');
  await writeFile(fakeClaude, `#!/bin/sh\nprintf '%s\\n' '${FAKE_CLAUDE_VERSION} (Claude Code)'\n`);
  await chmod(fakeClaude, 0o755);

  // The suite is often run from an Orca tab of its own, and Orca puts that
  // tab's variables in everything started there. None of them names a terminal
  // in the fake's world, and a kit that read them would behave one way on a
  // laptop and another in CI. So the kit starts as a plain shell outside Orca
  // does, with none, and a test that means it to run in a tab says which.
  //
  // A tab the kit launched also has OBK_CLI and OBK_TAB_SHELL from its launch
  // line (#220, #318). A sandbox starts without those too; a test that is
  // about them sets them.
  //
  // OBK_ORCA_DATA names the folder another build of Orca keeps its data in,
  // and the kit reads Orca's profiles there (#551). A shell that has it set
  // would have every run read that real folder, not the sandbox's home. A
  // sandbox starts without it too; a test that is about it sets it.
  //
  // CLAUDE_CONFIG_DIR names the Claude config dir whose `sessions` folder is
  // the registry of live Claude sessions, which `obk message to` reads (#700).
  // A suite run from a Claude tab Orca started with a profile of its own has it
  // set to that real profile, and CI has it unset. A sandbox starts without it,
  // so its registry is `<sandbox home>/.claude/sessions`; a test that is about
  // it sets it (helpers/claude-registry.js).
  const outsideOrca = Object.fromEntries(Object.entries(process.env)
    .filter(([name]) => !name.startsWith('ORCA_') && name !== 'OBK_CLI' && name !== 'OBK_TAB_SHELL' && name !== 'OBK_ORCA_DATA'
      && name !== 'CLAUDE_CONFIG_DIR'));
  const env = {
    ...outsideOrca,
    PATH: `${bin}${path.delimiter}${process.env.PATH}`,
    HOME: home,
    TMPDIR: tmp,
    OBK_ORCA: fakeOrca,
    // The fakes, reached from test code only (helpers/fake-tools.js, #652).
    NODE_OPTIONS: [process.env.NODE_OPTIONS, FAKE_TOOLS_IMPORT].filter(Boolean).join(' '),
    OBK_TEST_PS: fakePs,
    OBK_TEST_OSASCRIPT: fakeOsascript,
    OBK_TEST_LSOF: fakeTty.lsof,
    OBK_TEST_STTY: fakeTty.stty,
    OBK_TEST_KILL: fakeKill,
  };

  const readState = async () => JSON.parse(await readFile(stateFile, 'utf8'));
  // Saved whole or not at all, as the fake saves it (#438): a plain write
  // empties the file before it fills it, and a read in between, the test's own
  // or the fake's, finds it half written.
  let saves = 0;
  const saveState = async (state) => {
    const next = `${stateFile}.${process.pid}.${saves++}.tmp`;
    await writeFile(next, `${JSON.stringify(state, null, 2)}\n`);
    await rename(next, stateFile);
  };

  /** One of the fake lsof's, stty's or kill's logs, one object per call, oldest first. */
  const ttyLog = async (name) => {
    try {
      return (await readFile(path.join(fakeDir, name), 'utf8'))
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => JSON.parse(line));
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  };

  /** One of the fake osascript's logs, `{ args }` per call, oldest first. */
  const osascriptLog = async (name) => {
    try {
      return osascriptCalls(await readFile(path.join(fakeDir, name), 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  };

  /** How many times the fake Orca has answered `terminal wait` so far. */
  const waitsSoFar = async () => {
    try {
      return (await readFile(path.join(fakeDir, 'calls.log'), 'utf8'))
        .split('\n')
        .filter((line) => line !== '')
        .filter((line) => orcaCommand(JSON.parse(line)) === 'terminal wait')
        .length;
    } catch (error) {
      if (error.code === 'ENOENT') return 0;
      throw error;
    }
  };

  /** What Orca's settings say now, or nothing at all when the file has been taken away. */
  const readSettings = async () => {
    try {
      return JSON.parse(await readFile(settingsFile, 'utf8')).settings ?? {};
    } catch {
      return {};
    }
  };

  return {
    root,
    cwd,
    home,
    /** The kit's system temp folder, TMPDIR: beside `cwd`, not around it. */
    tmp,
    /** The home directory as the sandbox seeded it: what `assertHomeUntouched` holds it to. */
    homeSeeded: await snapshot(home),
    /** The environment the CLI is spawned with: `bin` first on PATH, HOME and OBK_ORCA inside the sandbox. */
    env,
    /**
     * The path `run` starts the kit by: the link in `bin`, not the file it
     * leads to. It is what the kit names itself by wherever it calls itself
     * back — its hook, its launch line, the commands it gives a bot (#220).
     */
    cli: obk,
    /** Path inside the sandbox's working directory. */
    path: (...parts) => path.join(cwd, ...parts),
    /**
     * Run `obk <args>` from the sandbox working directory (or `options.cwd`),
     * with `options.env`. `options.stdin` hands the run that text on standard
     * input; with nothing given it gets no input at all, as a command run from
     * a script does.
     */
    run: (args, options = {}) => capture('obk', args, {
      cwd: options.cwd ?? cwd,
      env: options.env ?? env,
      stdin: options.stdin,
    }),
    /**
     * The fake ps: what it is, every argv the kit handed it, `{ args, at }` in
     * order, and `tableReads`, each read of the whole process table it
     * answered, `{ at, done }` in order (helpers/fake-ps.js, #537).
     */
    ps: {
      cli: fakePs,
      tableReads: () => ttyLog('ps-table.log'),
      async calls() {
        try {
          return (await readFile(path.join(fakeDir, 'ps.log'), 'utf8'))
            .split('\n')
            .filter((line) => line !== '')
            .map((line) => JSON.parse(line));
        } catch (error) {
          if (error.code === 'ENOENT') return [];
          throw error;
        }
      },
    },
    /**
     * The fake lsof and stty (helpers/fake-tty.js): what each is, and every argv
     * the kit handed it, `{ args, at }` in order. How a tab's tty reads is set
     * through `orca.set`, as `tty` or under `byName`.
     */
    lsof: { cli: fakeTty.lsof, calls: () => ttyLog('lsof.log') },
    stty: { cli: fakeTty.stty, calls: () => ttyLog('stty.log') },
    /**
     * The fake kill (helpers/fake-kill.js): what it is, and every call the kit
     * made to it, `{ args, at, caller, tabs }` in order. It signals nothing.
     * The process table it changes is `processes`, set through `orca.set`.
     */
    kill: { cli: fakeKill, calls: () => ttyLog('kill.log') },
    /**
     * The fake osascript (helpers/fake-osascript.js): what it is, every argv the
     * kit handed it, `{ args }` in order, and `answer`, which tells it what to
     * answer from the next call on: one of its OSASCRIPT answers, or
     * `{ stdout, stderr, code, delayMs }`. Untold, it refuses. `answered`
     * is the calls that got as far as answering, which a killed one never does.
     */
    osascript: {
      cli: fakeOsascript,
      calls: () => osascriptLog('osascript.log'),
      answered: () => osascriptLog('osascript-answered.log'),
      answer: (told) => writeFile(path.join(fakeDir, 'osascript.answer'), answerScript(told)),
    },
    /** The fake Orca: what it is, what it knows, and what it was asked. */
    orca: {
      /** The CLI path OBK_ORCA names. */
      cli: fakeOrca,
      /** Everything the fake Orca knows right now. */
      state: readState,
      /** The workspaces Orca has, newest last. */
      async setups() {
        return (await readState()).setups;
      },
      /** The tabs Orca has, newest last. Each carries what was typed into it. */
      async terminals() {
        return (await readState()).terminals;
      },
      /** The Run mailboxes Orca has made, oldest first. */
      async runs() {
        return (await readState()).runs ?? [];
      },
      /**
       * Every message queued in the mailbox, oldest first, with the `acked`
       * flag a read takes off: whether a message was acknowledged is the whole
       * difference between a check and a `--peek`.
       */
      async messages() {
        return (await readState()).messages ?? [];
      },
      /**
       * Put one terminal, by its handle, into the orphaned state Orca 1.4.207
       * lists it in (`tabId: pty:<ptyId>`, `orphaned: true`), or with
       * `orphaned: false` back out of it. Every other terminal is left as it is.
       */
      async orphan(handle, orphaned = true) {
        const state = await readState();
        const terminal = state.terminals.find((entry) => entry.handle === handle);
        if (terminal === undefined) throw new Error(`the fake Orca has no terminal ${handle} to orphan`);
        terminal.orphaned = orphaned;
        await saveState(state);
      },
      /**
       * One entry per harness that came up in a session's tab, in order, from
       * `harnessUp` (`harnessComesUp` below): { session, argv, status, stdout,
       * stderr }. Not in `ranDuring`, which lists a test's own runs alone.
       */
      async harnessesUp() {
        try {
          return (await readFile(path.join(fakeDir, 'harness-up.log'), 'utf8'))
            .split('\n')
            .filter((line) => line !== '')
            .map((line) => JSON.parse(line));
        } catch (error) {
          if (error.code === 'ENOENT') return [];
          throw error;
        }
      },
      /**
       * One more harness to come up in a session's tab, kept beside any
       * already waiting (helpers/fake-orca.js `harnessUp`; `harnessComesUp`
       * below says what it does).
       */
      async harnessUp(entry) {
        const state = await readState();
        await saveState({ ...state, harnessUp: [...(state.harnessUp ?? []), entry] });
      },
      /**
       * Change what the fake Orca knows or how it misbehaves; see
       * helpers/fake-orca.js. A `waitIdle` given here starts from the next
       * `terminal wait`, however many were answered before it.
       */
      async set(changes) {
        const from = 'waitIdle' in changes ? { waitIdleFrom: await waitsSoFar() } : {};
        await saveState({ ...await readState(), ...changes, ...from });
      },
      /**
       * Orca's own settings file in the sandbox home — its per-agent default
       * launch arguments and whatever else it keeps there. The kit reads it and
       * never writes it (PRD 6.5).
       *
       * `set` changes what it says, the way `set` above changes what the fake
       * knows: the keys given are merged into `settings` and the rest stay.
       * `remove` takes the file away, which is a machine whose Orca settings
       * the kit cannot read at all.
       */
      settings: {
        /** Where it is. */
        file: settingsFile,
        /** What it says now. */
        read: readSettings,
        async set(changes) {
          await mkdir(path.dirname(settingsFile), { recursive: true });
          await writeSettings(settingsFile, { ...await readSettings(), ...changes });
        },
        remove: () => rm(settingsFile, { force: true }),
      },
      /**
       * One entry per program the fake ran in the middle of a call, from
       * `runDuring`: { command, argv, status, stdout, stderr }. A test that
       * means to overlap two writers reads this to be sure the second one
       * really ran, rather than passing because it never did.
       */
      async ranDuring() {
        try {
          return (await readFile(path.join(fakeDir, 'ran-during.log'), 'utf8'))
            .split('\n')
            .filter((line) => line !== '')
            .map((line) => JSON.parse(line));
        } catch (error) {
          if (error.code === 'ENOENT') return [];
          throw error;
        }
      },
      /**
       * Every mailbox step the fake ran in a tab, from a launch line typed
       * there, in order: { handle, tabId, step, status, stdout, stderr }. What
       * the step said is what the tab's screen would show.
       */
      async steps() {
        try {
          return (await readFile(path.join(fakeDir, 'steps.log'), 'utf8'))
            .split('\n')
            .filter((line) => line !== '')
            .map((line) => JSON.parse(line));
        } catch (error) {
          if (error.code === 'ENOENT') return [];
          throw error;
        }
      },
      /**
       * One entry per call made to Orca: { args, cwd, caller }, in order. The
       * kit's own calls and those of a step the fake ran in a tab are both
       * here; `caller` is the terminal the calling process ran in, and is not
       * there for a process outside Orca.
       */
      /**
       * When each call reached Orca: { args, at } per call, in the order of
       * `calls`, `at` in ms since the epoch.
       */
      async clock() {
        try {
          return (await readFile(path.join(fakeDir, 'clock.log'), 'utf8'))
            .split('\n')
            .filter((line) => line !== '')
            .map((line) => JSON.parse(line));
        } catch (error) {
          if (error.code === 'ENOENT') return [];
          throw error;
        }
      },
      async calls() {
        try {
          return (await readFile(path.join(fakeDir, 'calls.log'), 'utf8'))
            .split('\n')
            .filter((line) => line !== '')
            .map((line) => JSON.parse(line));
        } catch (error) {
          if (error.code === 'ENOENT') return [];
          throw error;
        }
      },
    },
  };
}

/**
 * From here on, every run of `box` that takes its environment from `box.env`
 * believes it is on `platform` ('darwin', 'linux'): its `process.platform`
 * says so (helpers/as-platform.js). The kit reloads Orca's window only on
 * macOS (#343), and CI is Linux.
 */
export function asPlatform(box, platform) {
  box.env.NODE_OPTIONS = [box.env.NODE_OPTIONS, `--import=${pathToFileURL(asPlatformEntry).href}`].filter(Boolean).join(' ');
  box.env.OBK_TEST_PLATFORM = platform;
}

/**
 * Where Orca's runtime client is inside the app's `Contents` folder, as a real
 * Orca lays it out (#844, `orcaApp` below).
 */
export const RUNTIME_CLIENT_IN_CONTENTS = ['Resources', 'app.asar.unpacked', 'out', 'cli', 'runtime', 'client.js'];

/** How long a fake runtime client told to hang keeps its process alive: far past any wait the kit should make. */
const CLIENT_HANG_MS = 30_000;

/**
 * How long every fake Orca app's binary takes to start unless a test says,
 * from OBK_TEST_ORCA_START_DELAY_MS in the environment of the test run: 0
 * when it is not set. So a whole run of the test files can be given a slow
 * Orca start from outside (#384).
 */
function startDelayFromOutside() {
  const told = process.env.OBK_TEST_ORCA_START_DELAY_MS;
  if (told === undefined || told === '') return 0;
  if (!/^\d+$/.test(told)) throw new Error(`OBK_TEST_ORCA_START_DELAY_MS should be a number of milliseconds, got: ${told}`);
  return Number(told);
}

/**
 * Lay out a fake Orca app in `box`, the way the installed one is laid out, and
 * make it the Orca the kit runs:
 *
 *   <root>/Orca.app/Contents/Resources/bin/orca     the fake Orca CLI, moved in here
 *   <root>/Orca.app/Contents/MacOS/Orca             the app's binary (`executable`)
 *   <root>/Orca.app/Contents/Resources/app.asar.unpacked/out/cli/runtime/client.js
 *                                                   Orca's own runtime client (`client`)
 *
 * The client is where a real Orca has it (#844): the installed Orca 1.4.263 has
 * `out/cli/runtime/client.js` and no `out/cli/runtime-client.js`. In Orca's
 * source, `src/cli/runtime/client.ts` is at every tag from v1.4.205 to
 * v1.4.267; the old `src/cli/runtime-client.ts` only exported the same class
 * again, and is gone from v1.4.259 (docs/tech-notes.md). So the fake puts
 * nothing at the old place, as a current Orca does.
 *
 * `<root>/bin/orca`, which OBK_ORCA names, becomes a symlink to the CLI in the
 * app, the way an install links it onto PATH: the kit finds `Contents` by
 * following it to its real path and going three levels up.
 *
 * The binary acts as plain Node only with ELECTRON_RUN_AS_NODE=1, as the real
 * one does; without it the real one would open Orca's window, so the fake stops
 * there and says so.
 *
 * `startDelayMs` slows the binary's start by that many milliseconds, before
 * Node runs and so before the runtime client loads: where the real Orca spends
 * its start time, which a busy machine stretches (#384). The kit takes
 * NODE_OPTIONS out of the client's environment, so a slower Node cannot be
 * had that way (#381); the binary is a shell script, and sleeps. Unless a test
 * says, it is OBK_TEST_ORCA_START_DELAY_MS from the environment of the test
 * run, or 0. A binary killed while it sleeps takes its sleep with it.
 *
 * `client` is how the runtime client behaves:
 *   'answers'            as Orca's runtime does: `project.update` on a project
 *                        Orca has resolves `{ id, ok: true, result, _meta }`, on
 *                        one it has not rejects with `Project not found`; and
 *                        `terminal.inspectProcess` on a terminal Orca has, by
 *                        its handle, resolves the same envelope with
 *                        `result: { process }`, on one it has not rejects (#298).
 *                        The `process` is what is in front of that tab, from
 *                        the same world the fake `ps` reads (`runtimeViewOf` in
 *                        helpers/fake-ps.js), unless the terminal in state.json
 *                        carries `inspect`, which says what the runtime answers
 *                        for that tab alone:
 *                          { process }   the envelope, with this `process`
 *                          { resolves }  `call` resolves this, as it is, in
 *                                        place of the envelope
 *                          { rejects }   `call` rejects with this message
 *   'missing'            there is no client file at the real place above (and,
 *                        as with every mode, none at the old place either)
 *   'no-export'          the file loads but exports no `RuntimeClient`
 *   'method-not-found'   `call` rejects with an error whose code is `method_not_found`
 *   'project-not-found'  `call` rejects with `Project not found`, whatever it was given
 *   'never-settles'      `call` never settles, and nothing else holds the process
 *   'hangs'              `call` never settles, and the process stays up for
 *                        `hangMs` (CLIENT_HANG_MS unless told) before it ends
 *                        by itself, and writes down that it did, which
 *                        `ended()` reads back: one the kit killed never does
 *
 * The client writes one line per load and per call to a log in the fake's
 * world, which `loads()` and `calls()` read back. A load carries the variables
 * of its environment the kit is meant to set or leave out; a call, what its
 * client was made with, which `clients()` reads back. A client process that
 * ends by itself writes down its exit code and how long after its binary was
 * started it ended, which `exits()` reads back: one the kit killed never does.
 */
export async function orcaApp(box, {
  client = 'answers',
  executable = true,
  hangMs = CLIENT_HANG_MS,
  startDelayMs = startDelayFromOutside(),
} = {}) {
  const contents = path.join(box.root, 'Orca.app', 'Contents');
  const cli = path.join(contents, 'Resources', 'bin', 'orca');
  const binary = path.join(contents, 'MacOS', 'Orca');
  const clientFile = path.join(contents, ...RUNTIME_CLIENT_IN_CONTENTS);
  const fakeDir = path.join(box.root, FAKE_ORCA_DIR);
  const log = path.join(fakeDir, 'runtime-client.log');
  // Written by the binary as it starts, so the client can say how long after.
  const started = path.join(fakeDir, 'orca-app-started');
  if (!Number.isInteger(startDelayMs) || startDelayMs < 0) throw new Error(`startDelayMs should be a whole number of milliseconds, got: ${startDelayMs}`);
  const shellWord = (text) => `'${text.replaceAll("'", "'\\''")}'`;

  await mkdir(path.dirname(cli), { recursive: true });
  await writeFile(cli, await readFile(box.orca.cli, 'utf8'));
  await chmod(cli, 0o755);
  await rm(box.orca.cli);
  await symlink(cli, box.orca.cli);

  if (executable) {
    await mkdir(path.dirname(binary), { recursive: true });
    await writeFile(binary, [
      '#!/bin/sh',
      'if [ "$ELECTRON_RUN_AS_NODE" != 1 ]; then',
      '  echo "fake Orca: started without ELECTRON_RUN_AS_NODE=1, which would open Orca\'s window" >&2',
      '  exit 70',
      'fi',
      `printf '%s\\n' "$$" > ${shellWord(started)}`,
      ...(startDelayMs === 0 ? [] : [
        "trap 'kill \"$!\" 2>/dev/null; exit 143' TERM",
        `sleep ${startDelayMs / 1000} > /dev/null 2>&1 &`,
        'wait "$!"',
        'trap - TERM',
      ]),
      `exec ${shellWord(process.execPath)} "$@"`,
      '',
    ].join('\n'));
    await chmod(binary, 0o755);
  }

  if (client !== 'missing') {
    await mkdir(path.dirname(clientFile), { recursive: true });
    await writeFile(clientFile, [
      "'use strict';",
      "const { appendFileSync, readFileSync, statSync } = require('node:fs');",
      `const LOG = ${JSON.stringify(log)};`,
      `const STARTED = ${JSON.stringify(started)};`,
      `const STATE = ${JSON.stringify(path.join(fakeDir, 'state.json'))};`,
      `const MODE = ${JSON.stringify(client)};`,
      `const FAKE_DIR = ${JSON.stringify(fakeDir)};`,
      `const FAKE_PS = ${JSON.stringify(pathToFileURL(fakePsEntry).href)};`,
      "const note = (entry) => appendFileSync(LOG, JSON.stringify(entry) + '\\n');",
      'const { ELECTRON_RUN_AS_NODE, NODE_OPTIONS, NODE_REPL_EXTERNAL_MODULE } = process.env;',
      "note({ event: 'load', env: { ELECTRON_RUN_AS_NODE, NODE_OPTIONS, NODE_REPL_EXTERNAL_MODULE } });",
      '// A process the kit killed never gets here.',
      "process.on('exit', (code) => {",
      '  let sinceStartMs = null;',
      '  try { sinceStartMs = Date.now() - statSync(STARTED).mtimeMs; } catch {}',
      "  note({ event: 'exit', code, sinceStartMs });",
      '});',
      'const refusal = (message, code) => Object.assign(new Error(message), code === undefined ? {} : { code });',
      'let answered = 0;',
      '// What is in front of one tab, by its handle (#298). The envelope is the one the real call answers with.',
      'async function inspect(params) {',
      "  const state = JSON.parse(readFileSync(STATE, 'utf8'));",
      '  const terminal = (state.terminals || []).find((one) => params != null && one.handle === params.terminal);',
      "  if (terminal === undefined) throw refusal(`Terminal not found: ${params == null ? params : params.terminal}`);",
      '  const told = terminal.inspect || {};',
      "  if ('rejects' in told) throw refusal(told.rejects);",
      "  if ('resolves' in told) return told.resolves;",
      "  const inFront = 'process' in told ? told.process : (await import(FAKE_PS)).runtimeViewOf(state, terminal, FAKE_DIR);",
      '  answered += 1;',
      '  return { id: `rpc_${answered}`, ok: true, result: { process: inFront }, _meta: { durationMs: 1 } };',
      '}',
      'class RuntimeClient {',
      '  constructor(profile, timeoutMs) {',
      '    this.profile = profile;',
      '    this.timeoutMs = timeoutMs;',
      '  }',
      '  call(method, params) {',
      "    note({ event: 'call', method, params, profileIsUndefined: this.profile === undefined, timeoutMs: this.timeoutMs });",
      "    if (MODE === 'method-not-found') return Promise.reject(refusal(`Unknown method: ${method}`, 'method_not_found'));",
      "    if (MODE === 'project-not-found') return Promise.reject(refusal('Project not found'));",
      "    if (MODE === 'never-settles') return new Promise(() => {});",
      `    if (MODE === 'hangs') { setTimeout(() => note({ event: 'ended' }), ${hangMs}); return new Promise(() => {}); }`,
      "    if (method === 'terminal.inspectProcess') return inspect(params);",
      "    if (method !== 'project.update') return Promise.reject(refusal(`Unknown method: ${method}`, 'method_not_found'));",
      "    const setups = JSON.parse(readFileSync(STATE, 'utf8')).setups || [];",
      '    const setup = setups.find((one) => params != null && one.projectId === params.projectId);',
      "    if (setup === undefined) return Promise.reject(refusal('Project not found'));",
      '    answered += 1;',
      '    // The envelope is the one the real call answers with; what is inside `result` is this fake\'s own.',
      '    return Promise.resolve({ id: `rpc_${answered}`, ok: true, result: { project: { id: setup.projectId } }, _meta: { durationMs: 1 } });',
      '  }',
      '}',
      "module.exports = MODE === 'no-export' ? {} : { RuntimeClient };",
      '',
    ].join('\n'));
  }

  const entries = async (event) => {
    try {
      return (await readFile(log, 'utf8'))
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => JSON.parse(line))
        .filter((entry) => entry.event === event);
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  };

  return {
    contents,
    /** The full path of the runtime client file, where a real Orca has it: there or not, as `client` says. */
    clientFile,
    /** Every call made through the client, in order: { method, params }. */
    calls: async () => (await entries('call')).map(({ method, params }) => ({ method, params })),
    /** Every time the client file was loaded, with the environment it was loaded in. */
    loads: () => entries('load'),
    /** What the client of each call was made with, in order: { profileIsUndefined, timeoutMs }. */
    clients: async () => (await entries('call')).map(({ profileIsUndefined, timeoutMs }) => ({ profileIsUndefined, timeoutMs })),
    /** Every time a client told to hang ran its hang out and ended by itself. */
    ended: () => entries('ended'),
    /**
     * Every client process that ended by itself, in order: { code, sinceStartMs },
     * its exit code (0 only once it has printed the runtime's answer) and how
     * many milliseconds after its binary was started it ended.
     */
    exits: async () => (await entries('exit')).map(({ code, sinceStartMs }) => ({ code, sinceStartMs })),
  };
}

/** The leading words of an Orca call: 'status', 'repo add', 'terminal create'. */
export function orcaCommand(call) {
  const words = [];
  for (const arg of call.args) {
    if (arg.startsWith('-')) break;
    words.push(arg);
  }
  return words.join(' ');
}

/** Every Orca call of one command, in order. */
export const orcaCallsOf = (calls, command) => calls.filter((call) => orcaCommand(call) === command);

/** The value an Orca call gave a flag, or undefined when the flag is not there. */
export function orcaFlag(call, name) {
  const at = call.args.indexOf(name);
  return at >= 0 && at + 1 < call.args.length ? call.args[at + 1] : undefined;
}

/** The flags an Orca call carries, sorted: what it asked for, without the values. */
export const orcaFlags = (call) => call.args.filter((arg) => arg.startsWith('--')).sort();

/**
 * The titles Bot Father's two tabs carry, exactly. The kit always writes them —
 * at creation and again on every `up` — and reads only the ops tab's, because
 * the ops tab is the one tab that is not in the book. A session is its tab id.
 */
export const TAB_TITLES = { daily: 'Bot Father daily', ops: 'Bot Father ops' };

/**
 * What every launch line puts in front of the harness word: the pid of the
 * shell the line is running in, which the tab's own shell fills in as it reads
 * the line.
 *
 * It is how the kit later tells the session's own harness from one the session
 * started inside itself. A `codex exec` a session runs inherits `ORCA_TAB_ID`
 * and reports its own conversation through the same hook; without this, the
 * book took the child's id for the session's and `up` resumed the child's
 * conversation (round 2, finding 2).
 */
export const TAB_SHELL = 'OBK_TAB_SHELL=$$';

/**
 * What a command run in `terminal` inherits from the kit's launch line, when
 * the first line typed into that tab was one: the tab shell's pid and the CLI
 * (#220, #318), and nothing when it was not. The kit refuses a Codex tab's
 * tab-bound commands without it (#408), so a test that runs one "in" a tab
 * the kit launched gives it this, as the tab would. The pid stands for the
 * shell's; the fake world has no real one.
 */
export const kitLaunchMark = (box, terminal) => ((terminal.typed?.[0]?.text ?? '').includes(TAB_SHELL) ? launchLineEnv(box) : {});

/** What the kit's launch line gives the harness it starts, and every command that harness runs: see `kitLaunchMark`. */
export const launchLineEnv = (box) => ({ OBK_TAB_SHELL: String(process.pid), OBK_CLI: box.cli });

/**
 * One word of a shell line as the kit writes it: bare when it holds nothing a
 * shell would read as more than letters, and otherwise in single quotes, with
 * each quote inside written `'\''`. The same form the kit has always given a
 * bots folder in its hook. A word that starts with `=` is quoted too: zsh
 * would expand it to the path of a command (#769).
 */
export const shellWord = (text) => (/^[A-Za-z0-9,._+:@%/=-]+$/.test(text) && !text.startsWith('=')
  ? text
  : `'${text.replaceAll("'", "'\\''")}'`);

/**
 * Every way a shell line can spell `text` as one word that the kit may write:
 * its own `shellWord` form, and in single quotes whether it needs them or not.
 * Which one the kit picks is its own business; both reach a shell as the same
 * word, and the tests that run the lines prove it.
 */
export const spellingsOf = (text) => [...new Set([shellWord(text), `'${text.replaceAll("'", "'\\''")}'`])];

/** A path of nothing but the characters `shellWord` leaves bare, in single quotes it does not need. */
const NEEDLESSLY_QUOTED = String.raw`'([A-Za-z0-9,._+:@%/=-]+)'`;

/**
 * A line the kit typed or wrote, with the CLI it names spelled the `shellWord`
 * way: `OBK_CLI='/a/b/obk'` read as `OBK_CLI=/a/b/obk`, and a hook's or a
 * launch line's leading `'/a/b/obk' session record` or `'/a/b/obk' session
 * mailbox` as `/a/b/obk session …`. The two spellings are the same word to a
 * shell, so a test that pins the rest of a line exactly does not pin which of
 * them the kit chose (#220).
 */
export const plainCli = (line) => line
  .replace(new RegExp(String.raw`(^|; )(OBK_TAB_SHELL=\$\$ OBK_CLI=)${NEEDLESSLY_QUOTED}(?= )`), '$1$2$3')
  .replace(new RegExp(String.raw`^${NEEDLESSLY_QUOTED}(?= session (?:record|mailbox) )`), '$1');

/**
 * What a launch line carries after the pid: the CLI that typed it, for every
 * `obk` the session runs to reach the same one (#220). A variable set on the
 * line survives into both harnesses' shells where a PATH does not: Codex's
 * shell reads the user's startup files again and puts the machine's own `obk`
 * ahead of anything the line put first (measured, #220).
 */
export const cliOnLine = (cli) => `OBK_CLI=${shellWord(cli)}`;

/**
 * The one line the kit types into a Codex session it has just resumed in a
 * new tab, so Orca lists it (#226), in the architect's words of #709, word for
 * word. It names the kit's own mail check as the bot's built AGENTS.md names
 * it in "Writing to another session": `cli` is the CLI that ran the command,
 * and `bots` the bots folder by its absolute path, each a `shellWord`, quoted
 * only when it needs to be (rules-build.test.js). The backticks are part of
 * the line. Before #709 the line asked for "ok" alone, and a session that read
 * its mail just before it dropped the mail's work.
 */
export const listLineOf = (cli, bots) => 'obk: this session was resumed in a new tab, and the kit types this line so Orca lists it.'
  + ` Read your mail with \`${shellWord(cli)} message check --bots ${shellWord(bots)}\`, and do what it asks.`
  + ' That includes mail you read just before this line. If there is none, reply "ok".';

/**
 * The one line the kit types into a session that `obk restart` closed the live
 * tab of and resumed in a new tab where the harness came up, on every harness
 * (#726), in the architect's words, word for word. It tells the session that
 * the close ended the harness's background shells, to look at its scheduled
 * jobs before it makes one again, and to read its mail as `listLineOf` does:
 * `cli` is the CLI that ran the command, and `bots` the bots folder by its
 * absolute path, each a `shellWord`. The backticks are part of the line. On
 * the restart road it takes the place of the list line for Codex.
 */
export const restartLineOf = (cli, bots) => 'obk: obk restart closed this session\'s old tab and resumed the conversation in this new one.'
  + ' Closing the old tab ended the harness there, and the background shells it ran ended with it.'
  + ' The kit cannot tell which shells ran, or whether a scheduled job of the harness still runs.'
  + ' Look at the harness\'s scheduled jobs before you make one again, so that only one of each runs.'
  + ' Start again the shells you still need.'
  + ` Read your mail with \`${shellWord(cli)} message check --bots ${shellWord(bots)}\`, and do what it asks.`
  + ' That includes mail you read just before this line. If nothing needs doing, reply "ok".';

/**
 * The one line the kit types into a session that `obk unpause` took off pause
 * and resumed in a new tab where the harness came up, on every harness
 * (#732), in the architect's words, word for word. It tells the session that
 * the pause closed its old tab, which ended the harness's background shells,
 * to look at its scheduled jobs before it makes one again, and to read its
 * mail as `restartLineOf` does: `cli` is the CLI that ran the command, and
 * `bots` the bots folder by its absolute path, each a `shellWord`. The
 * backticks are part of the line. On the unpause road it takes the place of
 * the list line for Codex.
 */
export const unpauseLineOf = (cli, bots) => 'obk: obk unpause took this session off pause and resumed its conversation in this new tab.'
  + ' Its old tab is closed, which ended the harness there, and the background shells it ran ended with it.'
  + ' The kit cannot tell which shells ran, or whether a scheduled job of the harness still runs.'
  + ' Look at the harness\'s scheduled jobs before you make one again, so that only one of each runs.'
  + ' Start again the shells you still need.'
  + ` Read your mail with \`${shellWord(cli)} message check --bots ${shellWord(bots)}\`, and do what it asks.`
  + ' That includes mail you read just before this line. If nothing needs doing, reply "ok".';

/**
 * The step a launch line starts with, for a session that can have a mailbox
 * (#317): the kit's own CLI, run in the new tab before the harness, giving the
 * session its mailbox bound to that tab. Orca 1.4.210 lets a process in a tab
 * bind a Run to that tab and to no other, so this is done from inside the tab,
 * never by the `obk` that opened it. Every word as `shellWord` spells it.
 * `bots` is the sandbox's own `bots` folder unless it is named.
 */
export const mailboxStep = (box, { bots = box.path('bots'), bot, session }) =>
  `${shellWord(box.cli)} session mailbox --bots ${shellWord(bots)} --bot ${shellWord(bot)} --session ${shellWord(session)}`;

/**
 * A launch line: the mailbox step, joined by `;` so the harness starts whatever
 * became of it; then the tab shell's pid, the CLI that typed it, and the harness
 * and its flags. `box` is the sandbox whose `obk` ran the `up`; a line typed by
 * the kit started some other way takes `{ cli }` instead, and names `bots`.
 *
 * `mailbox` says whose step it is: `{ bot, session }`, with `bots` when it is
 * not the sandbox's own folder. `null` is a session that cannot have a mailbox
 * (a Codex session whose sandbox switch is off), whose line is today's with no
 * step. It has to be said either way, so a line nobody said has no step cannot
 * be expected by accident.
 */
export function launchLine(box, rest, mailbox) {
  if (mailbox === undefined) {
    throw new Error('launchLine: say whose mailbox step the line starts with ({ bot, session }), or null for a session that has none (#317)');
  }
  const harness = `${TAB_SHELL} ${cliOnLine(box.cli)} ${rest}`;
  return mailbox === null ? harness : `${mailboxStep(box, mailbox)}; ${harness}`;
}

/** A launch line with its mailbox step taken off: what starts the harness, and nothing before it. */
export function harnessPartOf(line) {
  const at = line.indexOf(`${TAB_SHELL} `);
  return at < 0 ? line : line.slice(at);
}

/**
 * A Claude session's name, which is also the address it is reached at:
 * `<bot>.<session>.<token>` (PRD 6.9, ADR 0063). Proved live that the name
 * survives a resume, and the kit passes it on every launch anyway (tech notes,
 * section 2).
 *
 * The token is exactly eight lowercase letters and digits, and new each time
 * the kit starts a session on a fresh conversation (#286). Without it every
 * fleet's Bot Father answered to `bot-father.daily` — old runs, other
 * machines, the fleets system tests bring up — and Claude Code refuses a send
 * to a name more than one session answers to. Eight characters give 36^8
 * names, so that sessions of the same name across every fleet do not meet by
 * chance (review of PR #314).
 *
 * So a test can only say what shape an address has, and that the line, the
 * book and `obk message to` all give the same one.
 */
export const addressPattern = (bot, session) => new RegExp(
  `^${[bot, session].map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\.')}\\.[a-z0-9]{8}$`,
);

/** What `tokenless` writes in place of the token, so a line can be pinned whole. */
export const TOKEN = '<token>';

/**
 * A launch line, or one word of one, with the token of the Claude address
 * after `-n` written `TOKEN`: the rest of the line is then pinned exactly, as
 * `bareLaunch` spells it. Only a token of the right shape is replaced — an
 * address with none, like the old `<bot>.<session>`, or with one that is not
 * exactly eight lowercase letters and digits, is left as it was and fails the
 * comparison. Which token it is, and that the book holds the same one, is for
 * the tests of the address itself (session-address, session-resume, message-to).
 */
export const tokenlessWord = (word) => word.replace(/^([^ .]+\.[^ .]+\.)[a-z0-9]{8}$/, `$1${TOKEN}`);
export const tokenless = (line) => systemless(line.replace(/( -n )([^ ]+)/, (all, flag, word) => `${flag}${tokenlessWord(word)}`));

/**
 * The flag that names a Claude Code session's appended system text, a file the
 * kit builds from its bot's `main` and `both` rule units (#768, request
 * claude-session-trim, R6). Every kit launch of a Claude Code session carries
 * it; no Codex or Pi line does.
 */
export const SYSTEM_FLAG = '--append-system-prompt-file';

/**
 * What `tokenless` (and `systemless`) write in place of the path after
 * `SYSTEM_FLAG`, so a line can be pinned whole, as `bareLaunch` spells it.
 * The file's name carries a checksum of its content, so which file it is, and
 * that it is the bot's current one, is for test/rule-placement.test.js.
 */
export const SYSTEM = '<system>';

/** One shell word as the kit writes it: bare, or in single quotes with `'\''` inside. */
const SHELL_WORD = String.raw`(?:'(?:[^']|'\\'')*'|[^\s']+)+`;

/** A line with the path after `SYSTEM_FLAG`, one shell word, written `SYSTEM`. A line without the flag is left as it is. */
export const systemless = (line) => line.replace(new RegExp(`( ${SYSTEM_FLAG} )${SHELL_WORD}`, 'g'), `$1${SYSTEM}`);

/** The same for the arguments a harness was handed: the word after `SYSTEM_FLAG` is `SYSTEM`. */
export const systemlessArgv = (argv) => argv.map((word, at) => (argv[at - 1] === SYSTEM_FLAG ? SYSTEM : word));

/**
 * A shell line split into the words a shell hands a program, for the lines the
 * kit writes: words bare or in single quotes (with `'\''` for a quote inside),
 * a backslash outside quotes taken as escaping the next character. Enough for
 * `shellWord`'s spellings; not a shell.
 */
export function shellWordsOf(line) {
  const words = [];
  let word;
  for (let at = 0; at < line.length; at += 1) {
    const char = line[at];
    if (/\s/.test(char)) {
      if (word !== undefined) words.push(word);
      word = undefined;
    } else if (char === "'") {
      const end = line.indexOf("'", at + 1);
      if (end < 0) throw new Error(`shellWordsOf: an open quote in ${line}`);
      word = (word ?? '') + line.slice(at + 1, end);
      at = end;
    } else if (char === '\\' && at + 1 < line.length) {
      word = (word ?? '') + line[at + 1];
      at += 1;
    } else {
      word = (word ?? '') + char;
    }
  }
  if (word !== undefined) words.push(word);
  return words;
}

/**
 * What the harness a launch line starts is handed: the harness word and its
 * arguments, without the mailbox step and the `NAME=value` words in front.
 */
export function harnessWordsOf(line) {
  const words = shellWordsOf(harnessPartOf(line));
  const at = words.findIndex((word) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(word));
  return at < 0 ? [] : words.slice(at);
}

/**
 * The last launch line the kit typed into the tab `tabId`, as the fake Orca
 * holds it, or undefined when the kit typed none there (a tab Orca restored,
 * a tab no session owns).
 */
export async function launchLineInTab(box, tabId) {
  const terminal = (await box.orca.terminals()).find((one) => one.tabId === tabId);
  return (terminal?.typed ?? []).map((entry) => entry.text).filter((text) => text.includes(`${TAB_SHELL} `)).at(-1);
}

/** The name a Claude launch line carries after `-n`, as the kit typed it, or undefined for a line with none. */
export const nameOnLine = (line) => / -n ([^ ]+)/.exec(line)?.[1];

/**
 * Every value the words a harness was launched with can give a setting, each
 * one whole: a word of its own (`-m opus`, `--effort xhigh`), what follows a
 * short option's letter (`-mopus`, `-cmodel=opus`), what follows the `=` of a
 * `key=value` word (`-c model_reasoning_effort=xhigh`, `--model=opus`), in
 * quotes or not, and the model and the context of Claude Code's `opus[1m]`.
 * Each value is read again the same way, so `--config=model=opus` gives
 * `model=opus` and then `opus`. Never a piece of a word: a folder on the line,
 * such as a sandbox's random `obk-1m9rET` or the system's temp folder, is not a
 * setting (#639).
 */
export const settingValuesOf = (argv) => argv.flatMap(valuesIn);

/** One word, and every value inside it, as `settingValuesOf` reads them. */
function valuesIn(word) {
  const inside = [
    /^-[A-Za-z]=?(.+)$/s.exec(word)?.[1],
    /^[\w.-]+\s*=\s*(.*)$/s.exec(word)?.[1].trim().replace(/^(["'])(.*)\1$/s, '$2'),
    ...(/^([^[\]]+)\[([^[\]]+)\]$/.exec(word)?.slice(1) ?? []),
  ];
  return [word, ...inside.filter((one) => one !== undefined && one !== word).flatMap(valuesIn)];
}

/**
 * A line or a text with the sandbox's own folder, wherever it names it, written
 * `<sandbox>`. That folder is in the system's temp folder, which the user
 * chooses and which can hold any word, and its own name is random (#639). So a
 * check that a word is not on a line, or is, looks at the line this way.
 */
export const withoutSandbox = (box, text) => [box.root, box.root.replaceAll("'", "'\\''")]
  .reduce((rest, root) => rest.replaceAll(root, '<sandbox>'), text);

/**
 * The one Codex setting that lets a sandboxed session reach the Orca CLI at
 * all. Proved live: at the kit's default approval level Codex answers
 * `runtime_unavailable` for every Orca call without it, and reaches the
 * mailbox with it (tech notes, section 3).
 */
export const CODEX_NETWORK = '-c sandbox_workspace_write.network_access=true';

/**
 * A bot's memory folder as the kit names it on a Claude launch line (KIT-51,
 * ADR 0060): `claude-memory` in the real path of the bot folder. On macOS a
 * temporary folder under /var is /private/var, so the real path is taken.
 */
export function memoryFolderOf(bots, bot) {
  const home = path.resolve(botHomeOf(bots, bot));
  let real;
  try {
    real = realpathSync(home);
  } catch {
    real = path.join(realpathSync(path.resolve(bots)), 'bots', bot);
  }
  return path.join(real, 'claude-memory');
}

/**
 * The two words a Claude launch line carries for the bot's memory folder, as
 * the harness receives them: `--settings` and a JSON object. For a session with
 * Remote Control on, which is every session that did not set it off, the object
 * holds only `autoMemoryDirectory`. A session set off gets the same one
 * `--settings` with `"disableRemoteControl": true` after that key (ADR 0060),
 * which these words do not give. They come after `-n`, `--model` and
 * `--effort`, and before the user's extra arguments, a resume and the prompt.
 */
export const memoryArgs = (bots, bot) => ['--settings', JSON.stringify({ autoMemoryDirectory: memoryFolderOf(bots, bot) })];

/** `memoryArgs` as the kit types them on the line: each one shell word. */
export const memoryWords = (bots, bot) => memoryArgs(bots, bot).map(shellWord).join(' ');

/**
 * The launch command a session with nothing set is started with. Every session
 * carries an explicit approval flag (ADR 0015), so a user's global harness
 * defaults cannot leak into a bot, and `auto` is what a session that named no
 * level takes. What makes the session reachable comes straight after
 * it: a Claude session's own name, and on Codex the switch that widens the
 * sandbox that flag chose far enough to reach Orca. On Codex `--no-daemon`
 * sits between the two (#330): Codex 0.157 starts a shared background server
 * by default, and a resume through it was seen to fail. In front of all of it, the
 * step that gives the session its mailbox (#317), which names the bot and the
 * session on either harness; `bots` is the sandbox's own folder unless given.
 * A Claude session with nothing set has Remote Control on (#755): the word
 * `--remote-control` comes first after `claude`, before the approval flag.
 * A Claude line ends with the bot's memory folder (`memoryArgs`), as every
 * Claude line does unless a folder is named by hand or the session carries its
 * own `--settings`; `memory: false` gives the line without it. After the
 * memory folder, every Claude line carries the bot's appended system text
 * (#768): `SYSTEM_FLAG` and `SYSTEM`, which `tokenless` writes for its path.
 */
export function bareLaunch(box, harness, bot, session, { bots, memory = true } = {}) {
  if (bot === undefined || session === undefined) {
    throw new Error('bareLaunch: name the bot and the session; the line\'s mailbox step names them (#317)');
  }
  const folder = memory ? ` ${memoryWords(bots ?? box.path('bots'), bot)}` : '';
  return launchLine(box, harness === 'claude'
    ? `claude --remote-control --permission-mode auto -n ${bot}.${session}.${TOKEN}${folder} ${SYSTEM_FLAG} ${SYSTEM}`
    : `codex --approve-for-me --no-daemon ${CODEX_NETWORK} ${kitAddDirs(bots ?? box.path('bots'), bot).map(shellWord).join(' ')}`, { bots, bot, session });
}

/**
 * The folders of the kit's own beside the bots folder that a Codex session of
 * `bot` writes in, and no other bot's session may (#534): its long message
 * bodies, its start prompts and its locks. Codex's sandbox lets a session
 * write only its bot home and the folders its launch line names, so every
 * Codex launch line names these three.
 */
export const kitDirsOf = (bots, bot) => [`${bots}.messages/${bot}`, `${bots}.prompts/${bot}`, `${bots}.locks/${bot}`];

/**
 * The words that name `kitDirsOf` on a Codex launch line, one `--add-dir`
 * each. Where they go is the place the line gives `--add-dir` (the order in
 * test/launch-command.test.js): after the context, after a work dir's own
 * `--add-dir`, and before the user's extra arguments.
 */
export const kitAddDirs = (bots, bot) => kitDirsOf(bots, bot).flatMap((dir) => ['--add-dir', dir]);

/** One session's start-prompt file, in its bot's folder of `<bots>.prompts` (#534). */
export const promptFileOf = (bots, bot, session) => path.join(`${bots}.prompts`, bot, `${session}.txt`);

/**
 * Where one bot's locks are (#534): its own folder of `<bots>.locks`, with
 * each file named as it was before #534. The book's lock is `<bot>.lock` and
 * a session's turns are `<bot>.<session>.<kind>.lock`, kind `mailbox`,
 * `typing`, `lines` or `name`. A test that holds a lock from outside the kit
 * takes it on this file.
 */
export const bookLockFile = (bots, bot) => path.join(`${bots}.locks`, bot, `${encodeURIComponent(bot)}.lock`);
export const turnLockFile = (bots, bot, session, kind) => path.join(`${bots}.locks`, bot, `${bot}.${session}.${kind}.lock`);
/** The bot lock (#595), beside the book's: taken while a command changes the bot's bot.yaml. */
export const botLockFile = (bots, bot) => path.join(`${bots}.locks`, bot, `${encodeURIComponent(bot)}.bot.lock`);

/** Where a bot lives inside a bots folder. */
export const botHomeOf = (bots, bot = 'bot-father') => path.join(bots, 'bots', bot);

/**
 * Give one session of a bot a work dir by writing it into its bot.yaml, the
 * way a user edits the file by hand. Since #585 `session add` and `session
 * change` refuse a Codex session a work dir outside the bot home, and `up`
 * still takes one the user wrote there: a test of what `up` does with such a
 * work dir writes it this way.
 */
export async function workDirByHand(bots, bot, session, workDir) {
  const file = path.join(botHomeOf(bots, bot), 'bot.yaml');
  const doc = parse(await readFile(file, 'utf8'));
  const entry = (doc.sessions ?? []).find((one) => one?.name === session);
  assert.ok(entry, `${bot} should have a session called ${session} to give a work dir, got: ${JSON.stringify(doc.sessions)}`);
  entry.work_dir = workDir;
  await writeFile(file, stringify(doc));
}

/** The tabs Orca holds for one bot's Orca project, in the order it made them. */
export async function tabsOfBot(box, bots, bot) {
  const home = botHomeOf(bots, bot);
  return (await box.orca.terminals()).filter((terminal) => terminal.worktreePath === home);
}

/** The book: what the kit knows about one bot's Orca project and its sessions. */
export const bookOf = (bots, bot = 'bot-father') => path.join(bots, 'bots', bot, 'sessions.yaml');

/** The book, parsed, or an empty mapping when the run never wrote one. */
export async function bookIn(bots, bot = 'bot-father') {
  try {
    return parse(await readFile(bookOf(bots, bot), 'utf8')) ?? {};
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
}

/** What the book says about one session of one bot: its tab, its harness session, its history. */
export const sessionIn = async (bots, bot, session) => (await bookIn(bots, bot)).sessions?.[session];

/**
 * What a harness hands a SessionStart hook on standard input. Proven live on
 * both harnesses (Claude Code 2.1.278, Codex 0.155.1): the same JSON, the same
 * five keys, and `source` one of `startup`, `resume`, `clear`, `compact`.
 * Each harness adds a key or two of its own; nothing the kit does reads them.
 *
 * `event` is there because the kit's answer echoes the event it was sent rather
 * than naming one of its own.
 */
export const sessionStart = ({
  session,
  source = 'startup',
  event = 'SessionStart',
  cwd = '/nowhere',
  transcript = '/nowhere/transcript.jsonl',
}) => `${JSON.stringify({
  session_id: session,
  transcript_path: transcript,
  cwd,
  hook_event_name: event,
  source,
})}\n`;

/**
 * The stand-ins that build the process chain a real harness makes, so a test can
 * run the kit's hook where the kit will believe it.
 *
 * The kit decides whose conversation a report is about from the process tree
 * (round 2, finding 2): the tab id says which session, and the ancestry says
 * whether this is that session's own harness or one the session started for
 * itself. Measured live on both harnesses, the chain is
 *
 *     the hook       /bin/sh <the hook command>   parent: the harness
 *     the harness    claude … / codex …           parent: the tab's shell
 *
 * and the tab's shell is the one whose pid the launch line carries. So a hook
 * run any other way is ignored, and a test that ran it any other way would pass
 * or fail for a reason that has nothing to do with what it meant to check.
 *
 * Node rather than shell, because a shell asked to run one command often
 * replaces itself with it, and then the parent the chain needs is never there.
 */
const CHAIN = {
  'tab-shell.cjs': `
    const { spawnSync } = require('node:child_process');
    const words = JSON.parse(process.env.OBK_TEST_HARNESS_ARGS || '[]');
    const ran = spawnSync(process.execPath, [process.env.OBK_TEST_HARNESS, ...words], {
      stdio: 'inherit',
      env: { ...process.env, OBK_TAB_SHELL: String(process.pid) },
    });
    process.exit(ran.status ?? 0);
  `,
  'harness.cjs': `
    const { spawnSync } = require('node:child_process');
    const { appendFileSync } = require('node:fs');
    // The words its launch line gave it, for the fake ps to answer (#768).
    if (process.env.OBK_TEST_PS_ARGS && process.argv.length > 2) {
      appendFileSync(process.env.OBK_TEST_PS_ARGS, JSON.stringify({ pid: process.pid, command: process.argv.slice(2).join(' ') }) + '\\n');
    }
    // A session that starts a harness of its own: the same environment, one
    // generation further from the tab's shell.
    if (process.env.OBK_TEST_NESTED === '1') {
      const env = { ...process.env };
      delete env.OBK_TEST_NESTED;
      const inner = spawnSync(process.execPath, [__filename], { stdio: 'inherit', env });
      process.exit(inner.status ?? 0);
    }
    const ran = spawnSync('/bin/sh', ['-c', process.env.OBK_TEST_HOOK], {
      input: process.env.OBK_TEST_PAYLOAD ?? '',
      stdio: ['pipe', 'inherit', 'inherit'],
    });
    process.exit(ran.status ?? 0);
  `,
};

/**
 * The chain's files, written into the sandbox, and what it takes to drive them:
 * the program to run and the environment it needs.
 *
 * Split out because the chain has to be startable from somewhere other than
 * this helper — the fake Orca runs a hook in the middle of a call, to put a
 * writer inside a run, and what it starts has to be the chain and not the hook
 * command on its own, or the kit rightly ignores the report.
 */
export async function harnessChain(box, command, { stdin = '', nested = false, line } = {}) {
  const dir = path.join(box.root, 'harness');
  await mkdir(dir, { recursive: true });
  for (const [name, body] of Object.entries(CHAIN)) {
    await writeFile(path.join(dir, name), `${body.trim()}\n`);
  }

  return {
    argv: [process.execPath, path.join(dir, 'tab-shell.cjs')],
    env: {
      OBK_TEST_HARNESS: path.join(dir, 'harness.cjs'),
      OBK_TEST_HOOK: command,
      OBK_TEST_PAYLOAD: stdin,
      OBK_TEST_HARNESS_ARGS: JSON.stringify(line ?? []),
      OBK_TEST_PS_ARGS: psArgsLog(box),
      ...(nested ? { OBK_TEST_NESTED: '1' } : {}),
    },
  };
}

/**
 * The harness's side of a launch, as the fake Orca runs it in the tab
 * (helpers/fake-orca.js `harnessUp`, #792). The tab's shell gives the harness
 * the words of the kit's line; the harness writes the start prompt into its
 * own record and runs the kit's hook under the process chain. CommonJS, as
 * the chain's other steps are.
 */
const HARNESS_UP = `
const { appendFileSync, existsSync, mkdirSync, readdirSync, statSync } = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const up = JSON.parse(process.env.OBK_TEST_HARNESS_UP);
const line = process.env.OBK_TEST_LAUNCH_LINE ?? '';

// What the tab's shell hands the harness: the line's harness part, run by
// /bin/sh, with a stand-in for the harness first on PATH that writes down the
// words it got. A long prompt comes out of its file that way, as it does in a tab.
const at = line.indexOf('OBK_TAB_SHELL=$$ ');
const shell = at < 0 ? undefined : spawnSync('/bin/sh', ['-c', line.slice(at)], {
  encoding: 'utf8',
  env: { ...process.env, PATH: up.words + path.delimiter + process.env.PATH },
});
if (shell === undefined || shell.status !== 0) {
  process.stderr.write('no launch line the shell could run: ' + (shell?.stderr ?? line) + '\\n');
  process.exit(1);
}
const got = JSON.parse(shell.stdout);
const dash = got.argv.lastIndexOf('--');
const prompt = dash < 0 ? undefined : got.argv[dash + 1];

/** The first file under dir whose name passes, depth first. */
const find = (dir, passes) => {
  if (!existsSync(dir)) return undefined;
  for (const name of readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    const found = statSync(full).isDirectory() ? find(full, passes) : passes(name) ? full : undefined;
    if (found !== undefined) return found;
  }
  return undefined;
};

// The record, where and as the harness keeps it (tech notes, sections 2 and 3):
// a conversation it has already goes on in the same file.
const now = new Date().toISOString();
const lines = [];
let file;
if (up.harness === 'codex') {
  const sessions = path.join(up.root, '.codex', 'sessions');
  file = find(sessions, (name) => name.endsWith('-' + up.id + '.jsonl'));
  if (file === undefined) {
    file = path.join(sessions, ...now.slice(0, 10).split('-'), 'rollout-' + now.replaceAll(':', '-').replace(/[.].*$/, '') + '-' + up.id + '.jsonl');
    const version = up.version === undefined ? {} : { cli_version: up.version };
    lines.push({ timestamp: now, type: 'session_meta', payload: { id: up.id, cwd: up.cwd, timestamp: now, ...version } });
  }
  if (prompt !== undefined) {
    lines.push({ timestamp: now, type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: prompt }] } });
  }
} else {
  file = path.join(up.root, '.claude', 'projects', up.cwd.replace(/[^A-Za-z0-9]/g, '-'), up.id + '.jsonl');
  if (prompt !== undefined) {
    lines.push({
      parentUuid: null,
      isSidechain: false,
      type: 'user',
      message: { role: 'user', content: prompt },
      uuid: randomUUID(),
      timestamp: now,
      userType: 'external',
      cwd: up.cwd,
      sessionId: up.id,
      ...(up.version === undefined ? {} : { version: up.version }),
    });
  }
}
mkdirSync(path.dirname(file), { recursive: true });
appendFileSync(file, lines.map((one) => JSON.stringify(one) + '\\n').join(''));

// Then the kit's hook, under the chain the kit reads ownership from, with the
// words this harness was given for the fake ps.
const input = { session_id: up.id, transcript_path: file, cwd: up.cwd, hook_event_name: 'SessionStart', source: up.source, ...up.input };
const [program, ...rest] = up.chain.argv;
const hook = spawnSync(program, rest, {
  encoding: 'utf8',
  env: { ...process.env, ...got.env, ...up.chain.env, OBK_TEST_PAYLOAD: JSON.stringify(input) + '\\n', OBK_TEST_HARNESS_ARGS: JSON.stringify(got.argv) },
});
process.stdout.write(hook.stdout ?? '');
process.stderr.write(hook.stderr ?? '');
process.exit(hook.status ?? 1);
`;

/** The stand-in the tab's shell starts for the harness: it gives back its words and the line's CLI. */
const HARNESS_WORDS = `#!/usr/bin/env node
process.stdout.write(JSON.stringify({
  argv: process.argv.slice(2),
  env: process.env.OBK_CLI === undefined ? {} : { OBK_CLI: process.env.OBK_CLI },
}));
`;

/**
 * The harness that the kit's next launch of `bot`/`session` starts, coming up
 * the way a real one does, during the kit's run (#792). Without it no harness
 * in the sandbox writes a record, and the kit waits out its whole bound for
 * the start prompt at every launch (src/up.js `RECORD_MS`).
 *
 * At the kit's first look at the tab it launched (helpers/fake-orca.js
 * `harnessUp`), the harness takes the words the tab's shell gives it for the
 * kit's line, writes the start prompt (the word after `--`) as a user turn
 * into its record of conversation `id`, in its own place and shape, and runs
 * the kit's hook under the process chain with the SessionStart input
 * `{ session_id: id, source, cwd, transcript_path, ... input }`:
 *
 *   claude  ~/.claude/projects/<slug>/<id>.jsonl, the user line as Claude Code
 *           2.1.328 wrote a start prompt
 *   codex   ~/.codex/sessions/<yyyy>/<mm>/<dd>/rollout-<stamp>-<id>.jsonl, a
 *           `session_meta` line first, then the user's `response_item`
 *
 * `version` is the harness's own, as it writes it into the record: Codex's
 * `cli_version` in the `session_meta` line of a new rollout, Claude Code's
 * `version` on the user line. Left out, the record names none.
 *
 * A record of `id` that is there already goes on in the same file. Once per
 * call, for that session's next launch only. `box.orca.harnessesUp()` lists
 * each run. A test whose harness never reports, or that checks the wait
 * itself, does not call it.
 */
export async function harnessComesUp(box, { bots, bot, session, harness = 'claude', id, source = 'startup', input = {}, version }) {
  const dir = path.join(box.root, 'harness');
  const words = path.join(dir, 'words');
  await mkdir(words, { recursive: true });
  const start = path.join(dir, 'harness-up.cjs');
  await writeFile(start, `${HARNESS_UP.trim()}\n`);
  for (const name of ['claude', 'codex', 'pi']) {
    await writeFile(path.join(words, name), HARNESS_WORDS);
    await chmod(path.join(words, name), 0o755);
  }

  const home = await realpath(botHomeOf(bots, bot));
  const hook = [box.cli, 'session', 'record', '--bots', bots, '--bot', bot].map(shellWord).join(' ');
  const chain = await harnessChain(box, hook);
  await box.orca.harnessUp({
    worktree: home,
    session,
    argv: [process.execPath, start],
    env: { OBK_TEST_HARNESS_UP: JSON.stringify({ harness, id, source, input, version, root: box.home, cwd: home, words, chain }) },
  });
}

/**
 * Whether a bare `ps` runs here (#791): the kit's hook reads the process table
 * with the `ps` it finds on PATH (src/record.js), to tell the tab's own harness
 * and to read its launch line. Where it cannot run, as in a sandbox that
 * refuses it, every test that runs the hook under a process chain would fail
 * on a later premise and say nothing of the cause. So those helpers ask first,
 * once per process, with the suite's own environment: a test that breaks `ps`
 * on purpose does it in the environment it hands the run, not here.
 *
 * Undefined when it runs and lists processes; otherwise why it does not.
 */
let psTrouble;
let psAsked = false;

function psCannotRun() {
  if (psAsked) return psTrouble;
  psAsked = true;
  const listed = spawnSync('ps', ['-Ao', 'pid=,ppid=,comm='], { encoding: 'utf8', env: process.env, timeout: 20_000 });
  const firstLine = (text) => (text ?? '').split('\n').map((one) => one.trim()).find((one) => one !== '');
  if (listed.error !== undefined) psTrouble = listed.error.code ?? listed.error.message;
  else if (listed.status !== 0) psTrouble = firstLine(listed.stderr) ?? `it exited with status ${listed.status ?? listed.signal}`;
  else if (!/^\s*[0-9]+\s+[0-9]+\s+\S/m.test(listed.stdout)) psTrouble = firstLine(listed.stderr) ?? 'it listed no process';
  return psTrouble;
}

/** Throw, saying why, when a bare `ps` cannot run here; see `psCannotRun`. */
export function assertPsRuns() {
  const trouble = psCannotRun();
  if (trouble === undefined) return;
  throw new Error(`\`ps\` cannot run here (${trouble}): \`ps -Ao pid=,ppid=,comm=\` gave no process table. `
    + 'The kit\'s SessionStart hook needs it to tell the tab\'s own harness and to read its launch line, '
    + 'so this test cannot run here. Run the suite where ps runs.');
}

/**
 * Run `command` — one shell line — the way a harness runs its hook, under the
 * chain above. `tab` is the Orca tab the session lives in, `stdin` the event,
 * and `nested: true` puts a second harness under the first, which is what a
 * session running `codex exec` does.
 *
 * Answers like `box.run`: the hook's own exit code, stdout and stderr, because
 * every process in the chain passes them straight through.
 */
export async function throughAHarness(box, command, { env, tab, stdin = '', nested = false, line } = {}) {
  assertPsRuns();
  const chain = await harnessChain(box, command, { stdin, nested, line });
  const [program, ...rest] = chain.argv;

  return capture(program, rest, {
    cwd: box.cwd,
    env: {
      ...(env ?? box.env),
      ...(tab === undefined ? {} : { ORCA_TAB_ID: tab }),
      ...chain.env,
    },
  });
}

/**
 * One step of the chain `throughATab` builds: take the name the plan gives
 * this step, then start the next step, and at the end of the plan run the hook
 * the way a harness does, with the event on standard input.
 */
const TAB_STEP = `
  const { spawnSync } = require('node:child_process');
  const plan = JSON.parse(process.env.OBK_TEST_CHAIN);
  const at = Number(process.argv[2]);
  process.title = plan[at];
  if (process.env.OBK_TEST_PS_ARGS && ['claude', 'codex', 'pi'].includes(plan[at])) {
    require('node:fs').appendFileSync(process.env.OBK_TEST_PS_ARGS, JSON.stringify({ pid: process.pid, command: plan[at] }) + '\\n');
  }
  if (at + 1 < plan.length) {
    const ran = spawnSync(process.execPath, [__filename, String(at + 1)], { stdio: 'inherit' });
    process.exit(ran.status ?? 0);
  }
  const ran = spawnSync('/bin/sh', ['-c', process.env.OBK_TEST_HOOK], {
    input: process.env.OBK_TEST_PAYLOAD ?? '',
    stdio: ['pipe', 'inherit', 'inherit'],
  });
  process.exit(ran.status ?? 0);
`;

/**
 * Run `command` — one shell line — the way a harness in an Orca tab runs its
 * hook, under the ancestry a tab really has, and with nothing of the kit's
 * launch line in the environment: no OBK_TAB_SHELL and no OBK_CLI. That is a
 * tab Orca brought back by itself after a restart (#318). Measured live on Orca
 * 1.4.210 with Claude Code 2.1.282 and Codex, for restored and kit-launched
 * harnesses alike (tech notes, section 1):
 *
 *     the pane         /usr/bin/login
 *     the tab's shell  -/bin/zsh          parent: the pane
 *     the harness      claude / codex     parent: the tab's shell
 *     the hook         /bin/sh -c <hook>  parent: the harness
 *
 * The kit reads that tree with the machine's own `ps`, so each stand-in is a
 * real Node process that sets its `process.title` to the name above before it
 * starts the next. That is what reaches `ps -o comm=` on both systems: libuv
 * writes the title over the process's original argv, which is what macOS `ps`
 * shows, and on Linux also gives it to prctl(PR_SET_NAME), which is what
 * Linux `ps` shows. The name of the file run does not do it: on Linux, Node 25
 * names its main thread `node-MainThread` whatever it was started as (seen on
 * CI, #318). Linux keeps 15 characters of a name, and every name here fits.
 *
 * `harness` is the one the tab runs. `shape` bends the chain:
 *   'tab'       as above
 *   'nested'    a second harness under the first, one generation further down:
 *               a session running a harness of its own, like `codex exec`
 *   'no-login'  the shell with no `login` above it, its parent this test
 *   'no-shell'  the harness straight under `login`, no shell between them
 * `direct: true` leaves no shell between the harness and the hook: the shell
 * the harness runs the hook in replaces itself with it (`exec`), which a
 * shell does of its own accord with a single command.
 *
 * `env` is the environment to start from, the sandbox's by default, and is
 * taken as it is: a test that wants a marker in it puts one there. Answers
 * like `box.run`: the hook's own exit code, stdout and stderr.
 */
export async function throughATab(box, command, { tab, stdin = '', harness = 'claude', shape = 'tab', direct = false, env } = {}) {
  assertPsRuns();
  const dir = path.join(box.root, 'tab');
  await mkdir(dir, { recursive: true });
  const step = path.join(dir, 'step.cjs');
  await writeFile(step, `${TAB_STEP.trim()}\n`);

  const login = '/usr/bin/login';
  const shell = '-/bin/zsh';
  const inner = harness === 'claude' ? 'codex' : 'claude';
  const plan = {
    tab: [login, shell, harness],
    nested: [login, shell, harness, inner],
    'no-login': [shell, harness],
    'no-shell': [login, harness],
  }[shape];
  if (plan === undefined) throw new Error(`throughATab: no chain of the shape ${shape}`);

  return capture(process.execPath, [step, '0'], {
    cwd: box.cwd,
    env: {
      ...(env ?? box.env),
      ...(tab === undefined ? {} : { ORCA_TAB_ID: tab }),
      OBK_TEST_CHAIN: JSON.stringify(plan),
      OBK_TEST_HOOK: direct ? `exec ${command}` : command,
      OBK_TEST_PAYLOAD: stdin,
      OBK_TEST_PS_ARGS: psArgsLog(box),
    },
  });
}

/**
 * Run the kit's hook the way a harness runs it: the event on standard input,
 * the Orca pane's own `ORCA_TAB_ID` in the environment (proven live: Orca's
 * variables reach a program started in a tab and its children), and under the
 * process chain the kit reads ownership from.
 *
 * `tab` left out is a hook that ran somewhere Orca did not set one. `stdin`
 * overrides the event, for the inputs a harness should never send but might.
 * `nested` is a harness the session started for itself. `raw` runs the command
 * on its own, with no chain at all, which is how a test reaches the case of a
 * report whose owner cannot be established.
 *
 * The harness process carries the words of its launch line (#768): `line`, a
 * launch line or the harness's words as a list, or by default the last launch
 * line the kit typed into `tab`, as a real harness carries the line that
 * started it. `null` gives it none. The kit's hook reads them off the process
 * (with a bare `ps`, or through the fake ps, which answers for it).
 */
export async function recordSession(box, { bots, bot, tab, env, stdin, raw = false, nested = false, line, ...payload }) {
  assertPsRuns();
  const args = ['session', 'record', '--bots', bots, '--bot', bot];
  const input = stdin ?? sessionStart(payload);
  if (raw) {
    return box.run(args, {
      env: { ...(env ?? box.env), ...(tab === undefined ? {} : { ORCA_TAB_ID: tab }) },
      stdin: input,
    });
  }
  const typed = line === undefined && tab !== undefined ? await launchLineInTab(box, tab) : line;
  const words = typed === undefined || typed === null ? [] : Array.isArray(typed) ? typed : harnessWordsOf(typed);
  return throughAHarness(box, [box.cli, ...args].map(shellWord).join(' '), { env, tab, stdin: input, nested, line: words });
}

/** Where the harness stand-ins write the words they carry, for the fake ps (helpers/fake-ps.js). */
const psArgsLog = (box) => path.join(box.root, FAKE_ORCA_DIR, 'ps-args.log');

/**
 * Leave a conversation on the harness's own record, the way the harness does
 * once the conversation has had a turn: a file under the sandbox's home, named
 * by the id (tech notes, sections 2 and 3). A session whose book id has one
 * behind it is resumed; an id with none has nothing to resume (#295).
 *
 *   claude  ~/.claude/projects/<slug>/<id>.jsonl, where <slug> is `cwd`'s real
 *           path with everything but a letter or a digit turned into a dash
 *   codex   ~/.codex/sessions/<yyyy>/<mm>/<dd>/rollout-<stamp>-<id>.jsonl,
 *           filed under the day `at` falls on
 *
 * `cwd` is the folder the conversation ran in: the bot home, for a session.
 * The file's first line is the one each harness starts it with. `cliVersion`
 * puts Codex's `cli_version` in that line's payload, as Codex writes it (the
 * kit reads it, #391); left out, the line carries none. Returns its path.
 */
export async function conversationOnRecord(box, { harness, cwd, id, at = new Date(), cliVersion }) {
  const real = await realpath(cwd);
  const stamp = at.toISOString();
  const file = harness === 'codex'
    ? path.join(box.home, '.codex', 'sessions', ...stamp.slice(0, 10).split('-'), `rollout-${stamp.replaceAll(':', '-').replace(/\..*$/, '')}-${id}.jsonl`)
    : path.join(box.home, '.claude', 'projects', real.replaceAll(/[^A-Za-z0-9]/g, '-'), `${id}.jsonl`);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, harness === 'codex'
    ? `${JSON.stringify({ timestamp: stamp, type: 'session_meta', payload: { id, cwd: real, timestamp: stamp, ...(cliVersion === undefined ? {} : { cli_version: cliVersion }) } })}\n`
    : `${JSON.stringify({ type: 'system', sessionId: id, cwd: real, timestamp: stamp })}\n`);
  return file;
}

/**
 * Where each harness reads a project's hooks from, inside a bot home. Both
 * were proven live on this machine: Claude Code fires a `SessionStart` hook
 * out of `<cwd>/.claude/settings.json` and Codex out of `<cwd>/.codex/hooks.json`,
 * with no user-level settings involved either side (ADR 0022).
 */
export const HOOK_FILES = {
  claude: path.join('.claude', 'settings.json'),
  codex: path.join('.codex', 'hooks.json'),
};

/** The file a bot's `<harness>` hooks live in. */
export const hookFileOf = (bots, bot, harness) => path.join(botHomeOf(bots, bot), HOOK_FILES[harness]);

/** The parsed hook file, or undefined when the kit wrote none. */
export async function hooksIn(bots, bot, harness) {
  let text;
  try {
    text = await readFile(hookFileOf(bots, bot, harness), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`${hookFileOf(bots, bot, harness)} should be JSON a harness can read, got (${error.message}):\n${text}`);
  }
}

/**
 * The object in a parsed hook file that holds the events, wherever the harness
 * keeps it: the one with a `SessionStart` key. Every hook file the kit writes
 * has one, because `SessionStart` is the one event it asks about.
 */
export function eventsIn(hooks) {
  if (hooks === null || typeof hooks !== 'object' || Array.isArray(hooks)) return undefined;
  if ('SessionStart' in hooks) return hooks;
  for (const held of Object.values(hooks)) {
    const found = eventsIn(held);
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * The kit's own hook commands in a parsed hook file, by the event each sits
 * under: `{ SessionStart: ['<the command>'] }` for a file the kit has written.
 * An event carrying none of them is not in the answer at all.
 *
 * How the file is arranged is the implementer's — a harness's hook format is
 * the harness's — but two things are not. The kit's entry is a shell line that
 * runs `<cli> session record`, and it belongs to one named event.
 */
export function kitEventsIn(hooks) {
  const events = eventsIn(hooks) ?? {};
  return Object.fromEntries(
    Object.entries(events)
      .map(([event, held]) => [event, stringsIn(held).filter((text) => /\bsession record\b/.test(text))])
      .filter(([, commands]) => commands.length > 0),
  );
}

/** The kit's own hook commands under `SessionStart`, which is where they belong. */
export const kitHooksIn = (hooks) => kitEventsIn(hooks).SessionStart ?? [];

/** Every string anywhere under a value, however the shape around it is arranged. */
function stringsIn(value) {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(stringsIn);
  if (value !== null && typeof value === 'object') return Object.values(value).flatMap(stringsIn);
  return [];
}

/**
 * The tab ids the book holds, as sessions. The shape around them is the
 * implementer's; that they are sessions is not, because a session is what
 * grooming and the later slices read.
 */
export function sessionTabIds(book) {
  const parsed = parse(book) ?? {};
  return { parsed, sessions: new Set(stringsIn(parsed.sessions)) };
}

/**
 * Bot Father's tabs, split the only way the kit can tell them apart: the ones
 * whose ids are in the book, and the leftovers. The kit tracks nothing about
 * the ops tab — no id, no title — so to the kit it is simply a tab outside the
 * book, and so it is here. No title is read, because the kit reads none.
 */
export async function botFatherTabs(box, bots) {
  const book = await readFile(bookOf(bots), 'utf8');
  const { parsed, sessions } = sessionTabIds(book);
  const terminals = await box.orca.terminals();
  return {
    book,
    parsed,
    terminals,
    inBook: terminals.filter((terminal) => sessions.has(terminal.tabId)),
    leftovers: terminals.filter((terminal) => !sessions.has(terminal.tabId)),
  };
}

/**
 * What was typed into a tab, in order: the text of each `terminal send`, with
 * the kit's own CLI spelled one way (`plainCli`).
 */
export const typedInto = (terminal) => (terminal.typed ?? []).map((entry) => plainCli(entry.text));

/** Each `terminal send` into a tab, `{ text, enter }`, the text as `typedInto` gives it. */
export const sentInto = (terminal) => (terminal.typed ?? []).map((entry) => ({ ...entry, text: plainCli(entry.text) }));

/**
 * The only Orca commands the kit may use (the slice interface, amendment 5,
 * and the mailbox commands PRD 6.9 needs). `orchestration reply` is not one of
 * them: proved live, a reply is filed under the replier's own Run and the
 * recipient's read never returns it (tech notes, section 1).
 */
export const ALLOWED_ORCA_COMMANDS = [
  'status',
  'project setups',
  'repo add',
  'project setup-update',
  'terminal list',
  'terminal show',
  'terminal create',
  'terminal rename',
  'terminal wait',
  'terminal send',
  // Read-only: what a tab shows, so nothing typed answers a harness's own question (#329).
  'terminal read',
  // Read-only: each pane's pid, the one place Orca gives it (#232).
  'diagnostics memory',
  'orchestration run-create',
  'orchestration run-use',
  // Read-only: Orca's record of one Run, its coordinator among it (1.4.209).
  'orchestration run-show',
  // Read-only: every Run, newest first, where a session's step finds a Run of its own it left behind (#908).
  'orchestration run-list',
  'orchestration send',
  'orchestration check',
  // Read-only: a Run's newest mail with its read and delivered marks, which health reads (#630).
  'orchestration inbox',
  'automations list',
  'automations create',
  'automations edit',
  // With no field: makes Orca's window load a new project's tabs (#676).
  'worktree set',
];

/**
 * The rules that hold for every Orca call the kit makes: one of the commands
 * above, `--json` on all of them because the human text is never parsed,
 * and never a close — closing a tab drops the user's work and Orca's resume
 * record with it.
 */
export function assertOrcaCallsAllowed(calls) {
  for (const call of calls) {
    const command = orcaCommand(call);
    const shown = call.args.join(' ');
    assert.ok(ALLOWED_ORCA_COMMANDS.includes(command), `orca ${shown}: this slice may not use that command`);
    assert.ok(call.args.includes('--json'), `orca ${shown}: every Orca call must ask for --json`);
  }
  assert.deepEqual(
    calls.filter((call) => call.args.includes('close')).map((call) => call.args),
    [],
    'orca terminal close must never be called, with any argument',
  );
}

/**
 * The kit wrote nothing in the user's home directory: it holds exactly what the
 * sandbox seeded there and no more, byte for byte.
 *
 * Orca's own settings file is in there, so "the home directory is empty" is no
 * longer the question. This one is stricter than that was: it catches a kit
 * that leaves a file of its own in the home directory, and it catches a kit
 * that writes back into Orca's settings, which is the one thing PRD 6.5 says
 * it must not do.
 */
export async function assertHomeUntouched(box) {
  assert.deepEqual(
    await snapshot(box.home),
    box.homeSeeded,
    'nothing of the kit\'s belongs in the user\'s home directory, and Orca\'s own settings are Orca\'s',
  );
}

/**
 * A handled failure: exit 1, a message on stderr, nothing on stdout, and no
 * crash — an uncaught exception would also exit 1 with text on stderr, so the
 * stack frames are what tells the two apart.
 */
export function assertCleanFailure(result) {
  assert.equal(result.code, 1);
  assert.equal(result.stdout, '');
  assert.notEqual(result.stderr.trim(), '');
  assert.ok(!/^\s+at /m.test(result.stderr), `expected a message, got a crash:\n${result.stderr}`);
}

/**
 * A refusal a person can act on: exit 1, no crash, and a reason that names
 * what they asked about. Which stream the reason comes out on is the command's
 * own business — the message commands answer in the same report shape whether
 * they could do it or not — so both are read here.
 */
export function assertRefused(result, ...named) {
  assert.equal(result.code, 1, `this should have been refused, got:\n${result.stdout}${result.stderr}`);
  const said = result.stdout + result.stderr;
  assert.notEqual(said.trim(), '', 'a refusal with nothing said is no use to anybody');
  assert.ok(!/^\s+at /m.test(said), `expected a message, got a crash:\n${said}`);
  for (const word of named) {
    assert.ok(said.includes(word), `the refusal should name ${word}, got:\n${said}`);
  }
}

/**
 * Everything the user put in the file is still theirs: every key they wrote
 * still carries the value they gave it, and every comment is still there, in
 * order. `changed` names the keys this edit was allowed to touch, which the
 * caller checks itself.
 *
 * Not byte for byte. The file is edited through the YAML library, which writes
 * the document back in its own hand — an inline list comes back spaced, the
 * padding in front of a comment goes — and how it lays a file out is its
 * business. What is the user's is what they said, not how it was printed.
 */
export function assertKeptWhatTheyWrote(before, after, { changed = [] } = {}) {
  const was = parse(before) ?? {};
  const now = parse(after) ?? {};
  assert.ok(now !== null && typeof now === 'object' && !Array.isArray(now), `the file should still be a mapping, got:\n${after}`);

  for (const [key, value] of Object.entries(was)) {
    if (changed.includes(key)) continue;
    assert.deepEqual(
      now[key],
      value,
      `the user's ${key} should still say what they wrote:\n--- before ---\n${before}\n--- after ---\n${after}`,
    );
  }

  const theirs = commentsIn(before);
  assert.deepEqual(
    commentsIn(after).filter((comment) => theirs.includes(comment)),
    theirs,
    `every comment the user wrote should still be there, in order:\n--- before ---\n${before}\n--- after ---\n${after}`,
  );
}

/**
 * The comments in a YAML file, in order: what follows a `#` on each line.
 * A `#` inside a quoted value would be read as one too, so the files here are
 * written without one.
 */
const commentsIn = (text) => text
  .split('\n')
  .map((line) => /(?:^|\s)#(.*)$/.exec(line)?.[1].trim())
  .filter((comment) => comment !== undefined);

/** Nothing the kit writes leaves whitespace hanging at the end of a line. */
export function assertNoTrailingSpace(text) {
  const loose = text.split('\n').filter((line) => line !== line.trimEnd());
  assert.deepEqual(loose, [], `no line should end in whitespace, got: ${JSON.stringify(loose)}`);
}

/** Skip a repo's `.git` when snapshotting or walking a tree. */
export const skipGit = (rel) => rel === '.git' || rel.startsWith('.git/');

/**
 * Skip the fake Orca's own world when snapshotting a whole sandbox. What Orca
 * remembers is Orca's, not something the kit wrote to the user's disk.
 */
export const skipOrcaFake = (rel) => rel === FAKE_ORCA_DIR || rel.startsWith(`${FAKE_ORCA_DIR}/`);

/**
 * Map every path under `dir` to a description of its bytes:
 * 'dir', 'symlink:<target>' or 'file:<sha256>'. Used to prove a tree did not change.
 */
export async function snapshot(dir, skip = () => false) {
  const out = {};
  async function walk(rel) {
    const abs = rel === '' ? dir : path.join(dir, rel);
    const entries = await readdir(abs, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const childRel = rel === '' ? entry.name : `${rel}/${entry.name}`;
      if (skip(childRel)) continue;
      const childAbs = path.join(abs, entry.name);
      if (entry.isSymbolicLink()) {
        out[childRel] = `symlink:${await readlink(childAbs)}`;
      } else if (entry.isDirectory()) {
        out[childRel] = 'dir';
        await walk(childRel);
      } else {
        out[childRel] = `file:${createHash('sha256').update(await readFile(childAbs)).digest('hex')}`;
      }
    }
  }
  await walk('');
  return out;
}

async function readYaml(file) {
  return parse(await readFile(file, 'utf8'));
}

/**
 * Everything `init --harness <harness>` must leave at <path>. Shared: later
 * slices seed more here.
 */
export async function assertSeededBotsFolder(bots, harness) {
  assert.ok(harness === 'claude' || harness === 'codex', `the test must say which harness it seeded with, got: ${harness}`);
  assert.ok((await lstat(bots)).isDirectory(), `${bots} should be a directory`);
  assert.ok((await lstat(path.join(bots, '.git'))).isDirectory(), '.git should be a directory');

  const defaults = await readYaml(path.join(bots, 'defaults.yaml'));
  assert.deepEqual(defaults, { rules: [], skills: [] });

  const skills = await readYaml(path.join(bots, 'skills.yaml'));
  assert.deepEqual(skills, { sources: [] });

  assert.deepEqual(await readdir(path.join(bots, 'rules')), ['.gitkeep']);
  assert.deepEqual(await readdir(path.join(bots, 'skills')), ['.gitkeep']);

  const botFather = await readYaml(path.join(bots, 'bots', 'bot-father', 'bot.yaml'));
  assert.deepEqual(
    Object.keys(botFather).sort(),
    ['allow', 'charter', 'harness', 'name', 'rules', 'sessions', 'skills'],
  );
  assert.equal(botFather.name, 'bot-father');
  assert.equal(botFather.harness, harness);
  assert.equal(typeof botFather.charter, 'string');
  assert.notEqual(botFather.charter.trim(), '');
  assert.ok(Array.isArray(botFather.rules), 'bot.yaml rules should be a list');
  assert.ok(Array.isArray(botFather.skills), 'bot.yaml skills should be a list');
  assert.ok(Array.isArray(botFather.sessions), 'bot.yaml sessions should be a list');
  // #527: init writes the kit's default rules into Bot Father's allow; which
  // rules they are is test/permissions-defaults.test.js's to check.
  assert.ok(
    Array.isArray(botFather.allow) && botFather.allow.length > 0 && botFather.allow.every((rule) => typeof rule === 'string' && rule !== ''),
    `bot.yaml allow should be a list of the kit's default rules, got: ${JSON.stringify(botFather.allow)}`,
  );
}

/** Run `node <args>` in `cwd` and report the result without throwing. */
export function node(args, options) {
  return capture(process.execPath, args, options);
}

/**
 * Put a fake `<name>` first on PATH in `box`, in place of the real program.
 * Every call appends what it was given to a log; `calls()` reads them back, one
 * `{ args, cwd, env }` per call. The fake writes `stdout` and `stderr` on the
 * way out — which only reaches the caller if it was spawned so it could — and
 * exits with `exitCode`.
 *
 * `createsFileNamedBy` is the name of an environment variable: the fake creates
 * the file it names, so a test can prove the caller cleans up after itself.
 */
export async function fakeProgram(box, name, { exitCode = 0, stdout = '', stderr = '', createsFileNamedBy = null } = {}) {
  const log = path.join(box.root, `${name}.log`);
  const file = path.join(box.root, 'bin', name);
  await writeFile(file, [
    '#!/usr/bin/env node',
    "const { appendFileSync, writeFileSync, writeSync } = require('node:fs');",
    `appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), env: process.env }) + '\\n');`,
    `const creates = ${JSON.stringify(createsFileNamedBy)};`,
    "if (creates && process.env[creates]) writeFileSync(process.env[creates], '{}\\n');",
    `writeSync(1, ${JSON.stringify(stdout)});`,
    `writeSync(2, ${JSON.stringify(stderr)});`,
    `process.exit(${exitCode});`,
    '',
  ].join('\n'));
  await chmod(file, 0o755);

  return {
    async calls() {
      try {
        return (await readFile(log, 'utf8')).split('\n').filter((line) => line !== '').map((line) => JSON.parse(line));
      } catch (error) {
        if (error.code === 'ENOENT') return [];
        throw error;
      }
    },
  };
}
