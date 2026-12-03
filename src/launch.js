// What a session is started with: the one line typed into its tab, which brings
// the harness up and carries the session's start prompt with it.
//
// The flag mapping is PRD 6.4 and ADR 0015, re-checked against the installed
// CLIs (Claude Code 2.1.278, Codex 0.155.1, Pi 1.1.0). Every session is given its
// approval level explicitly, so a user's own global harness defaults cannot
// leak into a bot. The kit names no model: a session that sets none gets the
// harness's own.
//
// The text goes into the tab's ordinary shell, so every word is quoted the way
// a shell needs it. `claude --model sonnet[1m]` would be a glob to zsh.

import { createHash, randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The approval levels, and what each one is called on each harness. */
const APPROVAL = {
  claude: {
    auto: ['--permission-mode', 'auto'],
    ask: ['--permission-mode', 'manual'],
    'dangerously-skip': ['--dangerously-skip-permissions'],
  },
  codex: {
    auto: ['--approve-for-me'],
    ask: ['-a', 'on-request'],
    'dangerously-skip': ['--dangerously-bypass-approvals-and-sandbox'],
  },
  // Pi asks before no tool call and has no rule for each command, so it has
  // one level, and no flag for it (the owner, #547).
  pi: {
    'dangerously-skip': [],
  },
};

export const APPROVALS = Object.keys(APPROVAL.claude);

/** The values of a Claude session's `remote_control` (ADR 0058). */
export const REMOTE_CONTROL = ['on', 'off'];

/**
 * How a permission bypass is spelled on a harness: the flags the
 * `dangerously-skip` level puts on the launch line, and the same ones Orca's
 * own default launch arguments carry when they carry a bypass (PRD 6.5).
 */
export const bypassFlags = (harness) => APPROVAL[harness]['dangerously-skip'];

export const HARNESSES = Object.keys(APPROVAL);

/**
 * Antigravity CLI. The kit never runs it, reads or writes nothing of its own,
 * and types no line into its tab: Orca starts and runs every agy session, and
 * the kit only asks Orca, through Orca's public command line (the owner,
 * #870). So it is not one of the harnesses above, which the kit launches.
 */
export const AGY = 'agy';

/**
 * The refusal of a command that would type into an agy session's tab, which
 * the kit does not do yet (#870): it was not checked live, and a key typed
 * into a tab whose screen the kit cannot read could answer a question of
 * agy's. `what` is the verb, `who` the session, `nothing` what was not done.
 */
export const agyNotYet = (who, what, nothing = 'Nothing was typed.') =>
  `${who} runs on agy, and the kit does not ${what} an agy session yet: Orca starts and runs agy, and the kit types nothing into its tab (#870). ${nothing}`;

/** Every harness a session may name: the ones the kit launches, and agy. */
export const ALL_HARNESSES = [...HARNESSES, AGY];

/** How wide a level is: `ask` is narrower than `auto`, and `auto` than `dangerously-skip`. */
export const approvalRank = (level) => ['ask', 'auto', 'dangerously-skip'].indexOf(level);

/**
 * The harness flags that set approval or permissions, or widen what a session
 * may write or run, which only `obk permission approval` may change, not an
 * extra argument (ADR 0051, ADR 0059). Codex's short flags take their value
 * glued on too. Pi's `--approve` and `-a` make it trust the folder's own
 * files, which the kit's `--no-approve` keeps it from (#578).
 */
const APPROVAL_FLAGS = {
  claude: [
    '--permission-mode', '--dangerously-skip-permissions', '--allow-dangerously-skip-permissions', '--allowedTools', '--allowed-tools',
    '--add-dir', '--settings', '--setting-sources', '--plugin-dir', '--plugin-url', '--mcp-config', '--agents', '--agent', '--debug-file', '--bare', '--restricted',
  ],
  codex: [
    '-a', '--ask-for-approval', '--approve-for-me', '--dangerously-bypass-approvals-and-sandbox', '-s', '--sandbox',
    '--add-dir', '-C', '--cd', '-p', '--profile', '--enable', '--disable', '--remote', '--remote-auth-token-env',
  ],
  pi: ['--approve', '-a'],
};

/**
 * The Codex `-c` keys an extra argument may set, with any value or with only
 * the values named. Every other key is refused: Codex 0.163.0's config has
 * dozens that widen a session, and more in each release (ADR 0059).
 */
const CONFIG_KEYS = {
  model: true,
  model_reasoning_effort: true,
  model_reasoning_summary: true,
  model_verbosity: true,
  model_context_window: true,
  model_auto_compact_token_limit: true,
  plan_mode_reasoning_effort: true,
  service_tier: true,
  hide_agent_reasoning: true,
  show_raw_agent_reasoning: true,
  tool_output_token_limit: true,
  'tui.animations': true,
  'tui.show_tooltips': true,
  'tui.notifications': true,
  'tui.notification_method': true,
  'tui.notification_condition': true,
  'tui.alternate_screen': true,
  'tui.theme': true,
  'tui.vim_mode_default': true,
  'tui.status_line': true,
  'tui.terminal_title': true,
  'tui.raw_output_mode': true,
  'tui.disable_paste_burst': true,
  'tui.fullscreen_transcript': true,
  'tui.mouse_scroll_speed': true,
  'tui.show_server_version_notice': true,
  // The network the kit turns on, which a user may turn off (NETWORK_ACCESS).
  'sandbox_workspace_write.network_access': ['true', 'false'],
  // These only narrow: `false` is Codex's default.
  'sandbox_workspace_write.exclude_tmpdir_env_var': ['true', 'false'],
  'sandbox_workspace_write.exclude_slash_tmp': ['true', 'false'],
  'features.sleep_tool': ['false'],
  // No update check at start, so no update offer (#581).
  check_for_update_on_startup: ['false'],
};

/**
 * The one trust a `-c` may give: one folder, an absolute path in a TOML basic
 * string, trusted. It is what the kit's own answer to Codex's trust screen
 * gives, for that run only and with nothing written to config.toml (ADR 0059).
 */
const TRUST = /^\{[ \t]*"([^"\\\x00-\x1f\x7f]*)"[ \t]*=[ \t]*\{[ \t]*trust_level[ \t]*=[ \t]*"trusted"[ \t]*\}[ \t]*\}$/;

/** Whether a Codex `-c` value, `key=value`, sets only what an extra argument may. */
function allowedConfig(setting) {
  const at = setting.indexOf('=');
  if (at === -1) return false;
  const key = setting.slice(0, at).trim();
  const value = setting.slice(at + 1).trim();
  if (key === 'projects') {
    const folder = TRUST.exec(value)?.[1];
    return folder !== undefined && folder.startsWith('/') && !folder.split('/').includes('..');
  }
  if (!/^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*$/.test(key) || !Object.hasOwn(CONFIG_KEYS, key)) return false;
  return CONFIG_KEYS[key] === true || CONFIG_KEYS[key].includes(value);
}

/**
 * Refuse extra arguments that set a session's approval or permissions on
 * `harness`, or widen what it may write or run, before anything is written,
 * naming the command that does it (ADR 0051, ADR 0059).
 * `args` is a list, or, as a user may write `extra_args` by hand, one string
 * of shell text. The kit types such a string into the tab's shell as it
 * stands, so the guard takes it only when it can be sure of the words the
 * shell makes of it, and refuses it otherwise (#565).
 */
export function refuseApprovalArgs(harness, args) {
  const words = Array.isArray(args) ? args.map(String) : set(args) ? sureWords(String(args)) : [];
  if (words === undefined) {
    throw new Error(`extra_args is written as one string, ${quoted(String(args))}, with shell syntax the kit cannot be sure of the words of, so it cannot tell whether it sets the session's approval or permissions. Write extra_args as a list, one --extra-arg for each argument. Nothing was changed.`);
  }
  for (let at = 0; at < words.length; at += 1) {
    const arg = words[at];
    // Not a widening, but a second switch beside the session's own (ADR 0059).
    if (harness === 'claude' && isRemoteControlArg(arg)) {
      throw new Error(`--extra-arg=${arg} turns on Claude Code's Remote Control, and the session's own setting is the only switch for it. Remove the argument, and set the session with --remote-control on|off instead: on is the kit's default, and off keeps it off. Nothing was changed.`);
    }
    if ((APPROVAL_FLAGS[harness] ?? []).some((flag) => arg === flag
      || arg.startsWith(`${flag}=`)
      || (/^-[asCp]$/.test(flag) && arg.startsWith(flag) && !arg.startsWith('--')))) {
      throw new Error(`--extra-arg=${arg} sets the session's approval or permissions on ${harness}, or widens what it may write or run, and only obk permission approval changes those, after the user's yes. Nothing was changed.`);
    }
    // Codex's config override: the value is the next word, or after `=`, or glued on.
    const setting = harness !== 'codex' ? undefined
      : arg === '-c' || arg === '--config' ? (at += 1, words[at] ?? '')
        : arg.startsWith('--config=') ? arg.slice('--config='.length)
          : arg.startsWith('-c') && !arg.startsWith('--') ? arg.slice(2).replace(/^=/, '')
            : undefined;
    if (setting !== undefined && !allowedConfig(setting)) {
      throw new Error(`--extra-arg=-c ${setting} sets a Codex setting that an extra argument may not set: the kit takes -c only for the model, the display, the network switch and a few settings that narrow (ADR 0059). Set the others in your own ~/.codex/config.toml; the session's approval and sandbox change only through obk permission approval, after the user's yes. Nothing was changed.`);
    }
  }
}

/**
 * The words of the shell text `text`, when the kit can be sure they are the
 * ones the tab's shell makes of it, and undefined when it cannot (#565). Sure
 * means plain words of the characters `quoted` leaves bare, separated by
 * spaces, with no unquoted `=` before any other character of its word, empty
 * quotes included (zsh's equals expansion makes `''=sh` into /bin/sh); single quotes with no
 * backslash (fish reads `\'` and `\\` there) and no control character; and
 * double quotes with none of `$`, backquote, backslash or `!`, and no control
 * character. Read so, it is the same words in zsh, bash and fish. Everything
 * else, a newline or a tab included, is shell syntax this does not read.
 */
function sureWords(text) {
  const words = [];
  let word;
  let quote;
  for (const char of text) {
    if (/[\x00-\x1f\x7f]/.test(char)) return undefined;
    if (quote === "'") {
      if (char === '\\') return undefined;
      if (char === "'") quote = undefined;
      else word += char;
    } else if (quote === '"') {
      if ('$`\\!'.includes(char)) return undefined;
      if (char === '"') quote = undefined;
      else word += char;
    } else if (char === ' ') {
      if (word !== undefined) words.push(word);
      word = undefined;
    } else if (char === "'" || char === '"') {
      word ??= '';
      quote = char;
    } else if (/^[A-Za-z0-9,._+:@%/=-]$/.test(char) && !(char === '=' && !word)) {
      word = (word ?? '') + char;
    } else {
      return undefined;
    }
  }
  if (quote !== undefined) return undefined;
  if (word !== undefined) words.push(word);
  return words;
}

/** The level a session that names none runs at (ADR 0015). */
export const DEFAULT_APPROVAL = 'auto';

/** The level a session on `harness` is written with when it names none: Pi has only one (#547). */
export const defaultApproval = (harness) => (harness === 'pi' || harness === AGY ? 'dangerously-skip' : DEFAULT_APPROVAL);

/**
 * Why a level is refused on Pi, or undefined when it is taken there. The
 * owner's decision (#547): every Pi session counts as dangerously-skip.
 */
export function piApprovalTrouble(level, who = 'this session') {
  if (!set(level) || level === 'dangerously-skip') return undefined;
  return `${who} runs on Pi and is set to approval ${level}. Pi has no approval prompt and no permission rules, so every Pi session runs as dangerously-skip (the owner's decision, #547); auto and ask are refused on Pi. Set it to dangerously-skip, or run the session on claude or codex.`;
}

/**
 * Why a level is refused on agy, or undefined when it is taken there. Orca
 * starts every agy session with --dangerously-skip-permissions (seen live,
 * Orca 1.4.287), and the kit cannot ask it for another level (#870).
 */
export function agyApprovalTrouble(level, who = 'this session') {
  if (!set(level) || level === 'dangerously-skip') return undefined;
  return `${who} runs on agy and is set to approval ${level}. Orca starts every agy session with --dangerously-skip-permissions, and the kit cannot ask Orca for another level, so every agy session runs as dangerously-skip (#870); auto and ask are refused on agy. Set it to dangerously-skip, or run the session on claude or codex.`;
}

/** Why a level is refused on a harness with one level, Pi or agy, or undefined. */
export const oneLevelTrouble = (harness, level, who) => (harness === 'pi' ? piApprovalTrouble(level, who)
  : harness === AGY ? agyApprovalTrouble(level, who) : undefined);

/** A setting the user left out. An empty string is one too: it means the harness's own. */
export const set = (value) => value !== undefined && value !== null && String(value).trim() !== '';

/** Which harness a session runs on: its own, or the bot's. */
export const harnessOf = (session, botHarness) => (set(session.harness) ? session.harness : botHarness);

/** Whether a bot runs on Pi: as its own harness, or in one of its sessions. */
export const runsOnPi = (bot) => bot.harness === 'pi'
  || bot.sessions.some((session) => harnessOf(session, bot.harness) === 'pi');

/**
 * The folder a Pi session loads its bot's skills from: the bot's own
 * `.agents/skills`, which the kit links every bot's skills into for Codex
 * (`SKILL_DIRS` in skills.js). `--no-approve` keeps Pi from the folder's own
 * skills, and a folder named with `--skill` loads whatever the trust (tech
 * notes, section 6, #659).
 */
export const piSkillsDir = (home) => path.join(home, '.agents', 'skills');

/**
 * A session's name on Claude Code, which is also the address another Claude
 * session writes to (ADR 0062). It goes on the launch line as `-n`, and it is
 * re-applied every time the session is started: a resume keeps the name by
 * itself (tech notes, section 2), and the kit does not depend on that.
 *
 * `<bot>.<session>` alone is not an address: every fleet with that bot and
 * session answers to it, old runs and throwaway test fleets included, and
 * Claude Code refuses a send to a name more than one session holds (#286). So
 * the name ends in a token of its own, made for each new conversation: eight
 * letters and digits, 36^8 names, so that no two conversations draw the same
 * one by chance.
 */
export const addressOf = (bot, session) =>
  `${bot}.${session}.${Array.from({ length: 8 }, () => randomInt(36).toString(36)).join('')}`;

/** Whether `address` is one `addressOf` made for this bot and session. */
export function isAddressOf(bot, session, address) {
  const own = `${bot}.${session}.`;
  return typeof address === 'string' && address.startsWith(own) && /^[a-z0-9]{8}$/.test(address.slice(own.length));
}

/**
 * The Codex setting without which a bot cannot reach Orca at all.
 *
 * Inside Codex's workspace-write sandbox the Orca CLI runs but cannot connect
 * to the running app, so `orca orchestration` is refused and a Codex bot can
 * neither read nor send fleet mail. With this switch on, the same session at
 * the same approval level reaches it (tech notes, section 3, proved live).
 * The widening is real and said plainly where the user sees the launch line:
 * that sandbox gains network access, there being no localhost-only setting.
 */
const NETWORK_ACCESS = 'sandbox_workspace_write.network_access';

/**
 * Whether the user has settled that switch themselves in this session's extra
 * arguments. Theirs wins, whichever way they set it: the kit adds nothing
 * beside it, and a session that turned it off is reported as out of reach of
 * fleet mail rather than quietly failing to answer.
 */
export const setsNetworkAccess = (session) =>
  extraWords(session.extra_args).some((word) => word.includes(NETWORK_ACCESS));

/**
 * Whether fleet mail can reach this session at all: everything but a Codex
 * session whose user turned the sandbox switch off.
 */
export const reachesMail = (session, harness) =>
  harness !== 'codex' || !turnedOff(session);

/** Codex's flag for running without its shared background server (0.156.1 on). */
const NO_DAEMON = '--no-daemon';

// A string is shell text, so it is read as the shell will split it: `'--no-daemon'`
// is the flag, and `'/tmp/a --no-daemon b'` is one path that merely says it.
const extraArgWords = (extra) => (Array.isArray(extra) ? extra.map(String) : set(extra) ? shellWords(String(extra)) : []);

const setsNoDaemon = (session) => extraArgWords(session.extra_args).includes(NO_DAEMON);

/** Whether the session's own extra arguments hold Claude Code's `--settings`. */
export const setsSettings = (session) => extraArgWords(session.extra_args).some((word) => word === '--settings' || word.startsWith('--settings='));

/**
 * Claude Code's own switches for Remote Control. As extra arguments they are
 * refused: the session's `remote_control` is the only switch (ADR 0058,
 * ADR 0059). `--remote-control-session-name-prefix` is not one of them.
 */
const REMOTE_CONTROL_ARGS = ['--remote-control', '--rc'];
const isRemoteControlArg = (word) => REMOTE_CONTROL_ARGS.some((flag) => word === flag || word.startsWith(`${flag}=`));

/** Whether the session's own extra arguments, written by hand in bot.yaml, hold `--remote-control` or `--rc`. */
export const setsRemoteControl = (session) => extraArgWords(session.extra_args).some(isRemoteControlArg);

/**
 * A Claude session's Remote Control, and where that came from: `{ value, from }`
 * with `value` on or off, and `from` the session or the kit's default, which
 * is on (ADR 0058). `sessionTrouble` has already refused any other value.
 */
export const remoteControlOf = (session) => (set(session.remote_control)
  ? { value: String(session.remote_control), from: 'session' }
  : { value: 'on', from: 'kit default' });

/**
 * What a Claude session's launch line does with Remote Control, for the
 * launch report: as `remoteControlOf`, except that an on session whose own
 * extra arguments carry the flag is on by that argument, not the kit's.
 */
export const remoteControlLaunched = (session) => {
  const remote = remoteControlOf(session);
  return remote.value === 'on' && setsRemoteControl(session) ? { value: 'on', from: 'extra argument' } : remote;
};

/** How the launch report and `obk health` name the off that a session's own `--settings` loses. */
export const REMOTE_CONTROL_LOST = 'Remote Control off';

/**
 * What a session runs without because its own `--settings` replaces the
 * kit's: Claude Code keeps only the last one on the line. That is always its
 * bot's own memory folder, and Remote Control off when the session is set
 * off. Empty when the session is not on Claude Code or carries no
 * `--settings` of its own. `obk up`, `obk restart` and `obk health` name
 * these, so the loss is never silent (#752, ADR 0058, ADR 0060).
 */
export const lostToOwnSettings = (session, harness) =>
  harness === 'claude' && setsSettings(session)
    ? ["its bot's own memory folder", "the kit's main text", ...(remoteControlOf(session).value === 'off' ? [REMOTE_CONTROL_LOST] : [])]
    : [];

/**
 * The words a shell makes of `text`: split on blanks outside quotes, quotes
 * removed, a backslash keeping the next character. Nothing is expanded.
 */
function shellWords(text) {
  const words = [];
  let word;
  let quote;
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at];
    if (quote === "'") {
      if (char === "'") quote = undefined;
      else word += char;
    } else if (quote === '"') {
      if (char === '"') quote = undefined;
      else if (char === '\\' && '"\\$`'.includes(text[at + 1] ?? ' ')) word += text[(at += 1)];
      else word += char;
    } else if (/\s/.test(char)) {
      if (word !== undefined) words.push(word);
      word = undefined;
    } else {
      word ??= '';
      if (char === "'" || char === '"') quote = char;
      else if (char === '\\') word += text[(at += 1)] ?? '';
      else word += char;
    }
  }
  if (word !== undefined) words.push(word);
  return words;
}

const turnedOff = (session) =>
  extraWords(session.extra_args).some((word) => word.includes(`${NETWORK_ACCESS}=false`));

/** Where a session's work dir is: under the bot home, or wherever it says. */
export function workDirOf(session, home) {
  if (!set(session.work_dir)) return undefined;
  return path.resolve(home, session.work_dir);
}

/**
 * What a session asks for that cannot be done, in the user's own terms.
 *
 * Both commands that write a session check this, and so does the run that
 * starts one: a session can also arrive by hand, and a bot.yaml the user edited
 * is worth the same plain sentence rather than a stray flag typed into a tab.
 */
export function sessionTrouble(session, harness, home) {
  if (set(session.prompt) && set(session.prompt_file)) {
    return `${where(session)} has both a prompt and a prompt file, and a session is told its duty once. Keep the one you meant.`;
  }
  // The file is the prompt, so a session that cannot be read cannot be started,
  // and saying so now beats a tab that comes up with nothing to do.
  if (set(session.prompt_file)) {
    try {
      readFileSync(promptFile(session, home), 'utf8');
    } catch (error) {
      return `${where(session)} has its prompt in ${session.prompt_file}, and that file cannot be read (${error.code}): ${promptFile(session, home)}. Write it, or point the session at the file you meant.`;
    }
  }
  if (!ALL_HARNESSES.includes(harness)) {
    return `${where(session)} runs on ${harness}, and the harnesses are ${ALL_HARNESSES.join(' and ')}.`;
  }
  // Remote Control is Claude Code's alone (ADR 0058), and it takes on or off:
  // YAML 1.2 reads both as text, and a `true` or `yes` is not taken as either.
  if (set(session.remote_control) && harness !== 'claude') {
    return `${where(session)} runs on ${harness} and sets remote_control, and Remote Control is a Claude Code setting. Leave remote_control out of this session.`;
  }
  if (set(session.remote_control) && !REMOTE_CONTROL.includes(session.remote_control)) {
    return `${where(session)} sets remote_control to ${session.remote_control}, and it takes on or off.`;
  }
  if (set(session.approval) && !APPROVALS.includes(session.approval)) {
    return `${where(session)} is set to approval ${session.approval}, and the levels are ${APPROVALS.join(', ')}.`;
  }
  if (harness === AGY) {
    const trouble = agyApprovalTrouble(session.approval, where(session));
    if (trouble !== undefined) return trouble;
    // Orca's `agent launch` takes an agent, a model, an effort and a prompt,
    // and nothing else for agy, and the kit types no launch line of its own
    // into an agy tab (#870).
    if (set(session.context)) {
      return `${where(session)} sets a context of ${session.context} on agy. The kit asks Orca to start an agy session, and Orca takes no context setting for agy. Leave the context out.`;
    }
    if (Array.isArray(session.extra_args) ? session.extra_args.some(set) : set(session.extra_args)) {
      return `${where(session)} runs on agy and has extra launch arguments. The kit asks Orca to start an agy session and types no launch line, and Orca takes no extra arguments for agy. Leave the extra arguments out.`;
    }
    if (set(session.effort) && !set(session.model)) {
      return `${where(session)} sets an effort of ${session.effort} on agy with no model, and Orca takes an effort for agy only with a model. Give the session a model too, or leave the effort out.`;
    }
  }
  if (harness === 'pi') {
    const trouble = piApprovalTrouble(session.approval, where(session));
    if (trouble !== undefined) return trouble;
    // Pi has no context setting: a model's own name carries it, as in
    // cursor/claude-opus-5-5@1m (tech notes, section 6).
    if (set(session.context)) {
      return `${where(session)} sets a context of ${session.context} on Pi, and Pi has no context setting: the model's name carries it, as in cursor/claude-opus-5-5@1m. Name such a model, or leave the context out.`;
    }
    // Pi 1.1.0 reads a word after `--` that starts with `@` as a file to
    // attach, and has no escape for it, so such a prompt cannot arrive as
    // written (tech notes, section 6). It is checked trimmed, as it is sent.
    const said = set(session.prompt_file) ? readFileSync(promptFile(session, home), 'utf8') : session.prompt;
    if (set(said) && String(said).trim().startsWith('@')) {
      return `${where(session)} runs on Pi, and its prompt begins with @. Pi would read the prompt as a file to attach, not as text. Give it a prompt that does not begin with @.`;
    }
  }
  // Codex is given the context window as a number of tokens. `1m` is what a
  // Claude session would say, and copying it here does not fail at the kit but
  // in Codex, which exits with a type error the moment it starts.
  if (harness === 'codex' && set(session.context) && !/^\d+$/.test(String(session.context).trim())) {
    return `${where(session)} sets a context of ${session.context} on Codex, and Codex counts that in tokens, as a whole number: 200000, for example. A context like 1m belongs on Claude Code, where it is part of the model name.`;
  }
  // On Claude Code the context window is a suffix on the model name, so there
  // is nothing to hang it on when no model was named.
  if (harness === 'claude' && set(session.context) && !set(session.model)) {
    return `${where(session)} sets a context on Claude Code but no model. On Claude Code the context is part of the model name (--model 'sonnet[1m]'), so give the session a model as well, or leave the context out.`;
  }
  return undefined;
}

const where = (session) => (set(session.name) ? `session ${session.name}` : 'this session');

/**
 * The line that starts the harness in a session's tab, with the session's start
 * prompt on the end of it as the harness's own prompt argument.
 *
 * Nothing is added for a setting the session left out, and the order is fixed:
 * approval, model, effort, context, work dir, whatever the user added, and the
 * prompt last, where a positional argument goes.
 *
 * The prompt rides on this line rather than being typed in afterwards, which is
 * what a first run in a fresh bots repo taught us: the harness may be showing
 * its folder-trust question, Claude Code's reads as idle to Orca, and a second
 * send would land on that list and answer it. A prompt given as an argument is
 * held by the harness until it is ready for it (tech notes, section 1).
 */
export function launchCommand(session, { harness, home, workDir, prompt, promptFile: fromFile, resume, address, kit, sessionId, name, memoryFolder, systemFile, mainFile }) {
  const trouble = sessionTrouble(session, harness, home);
  if (trouble !== undefined) throw new Error(trouble);
  // Pi is told which conversation it is, a new one too: the kit names it, and
  // that is how the book knows it (tech notes, section 6).
  if (harness === 'pi' && resume === undefined && sessionId === undefined) {
    throw new Error(`${where(session)} runs on Pi, and a Pi session is started with the id the book gives it, so the kit names one before it launches. None was given.`);
  }

  const words = harnessWords(session, { harness, home, workDir, resume, address, kit, sessionId, name, memoryFolder, systemFile, mainFile });

  return [
    // The shell's own pid, so the session's hook can tell the harness this line
    // starts — the shell's child — from anything the session starts later inside
    // the tab. `$$` is the shell's, and it is not quoted for that reason.
    `${SHELL_ENV}=$$`,
    `${CLI_ENV}=${quoted(ownCli())}`,
    ...words.map(quoted),
    ...extraWords(session.extra_args),
    ...resumeWords(harness, resume),
    // `--` first: a prompt of the user's own may start with a dash — a
    // Markdown bullet does — and both harnesses would read it as an option of
    // theirs and refuse to start.
    ...promptWords(prompt, fromFile),
  ].join(' ');
}

/**
 * The words that start the harness, before the user's extra arguments, a
 * resume and the prompt: the harness, its approval and every flag the kit
 * sets.
 */
function harnessWords(session, { harness, home, workDir, resume, address, kit, sessionId, name, memoryFolder, systemFile, mainFile }) {
  const words = [harness];
  // Remote Control on: directly after `claude`, where the next word is always
  // the approval flag, so its optional name never takes a word of the kit's.
  // No name: the `-n` address is the remote title too (ADR 0058). A user's own
  // in bot.yaml stands in for it.
  const remote = harness === 'claude' ? remoteControlOf(session).value : undefined;
  if (remote === 'on' && !setsRemoteControl(session)) words.push('--remote-control');
  // Codex resumes through a subcommand, which has to come first; Claude Code
  // resumes through a flag, which goes with the session id at the end. Both
  // take every other flag exactly as a fresh session does.
  if (resume !== undefined && harness === 'codex') words.push('resume');
  words.push(...APPROVAL[harness][set(session.approval) ? session.approval : defaultApproval(harness)]);
  // Codex 0.157 shares one background server between sessions by default, and
  // a resume through it was seen to fail; without it Codex runs as 0.156 did
  // (tech notes, section 3, #330). Codex refuses the flag twice, so the user's
  // own wins.
  if (harness === 'codex' && !setsNoDaemon(session)) words.push(NO_DAEMON);

  if (harness === 'claude') {
    // The name is the address other Claude sessions write to, so it goes on
    // every launch line, a resume included (ADR 0062).
    if (address !== undefined) words.push('-n', address);
    // The context window rides on the model name: `sonnet[1m]`.
    if (set(session.model)) words.push('--model', set(session.context) ? `${session.model}[${session.context}]` : session.model);
    if (set(session.effort)) words.push('--effort', String(session.effort));
    // These keys and no other: `--settings` can carry rules, folders and
    // hooks, which is why a user's extra argument may not use it (ADR 0060,
    // ADR 0059). Off is `disableRemoteControl`, which also holds at a resume,
    // where `remoteControlAtStartup` does not (ADR 0058). Claude Code reads
    // only the last `--settings`, so a hand-written one in bot.yaml is the
    // user's, wins, and the kit sends none.
    const kitSettings = {
      ...(memoryFolder === undefined ? {} : { autoMemoryDirectory: memoryFolder }),
      ...(remote === 'off' ? { disableRemoteControl: true } : {}),
    };
    if (Object.keys(kitSettings).length > 0 && !setsSettings(session)) words.push('--settings', JSON.stringify(kitSettings));
    // The main text the kit built from Claude Code's own (R5, ADR 0055),
    // directly before the appended units, which follow it.
    if (mainFile !== undefined) words.push('--system-prompt-file', mainFile);
    // The bot's main and both units, appended to whatever main text the
    // session runs on, so that no session loses a main unit (R6, ADR 0055).
    // A resume carries it too: the process reads it once, as it starts.
    if (systemFile !== undefined) words.push('--append-system-prompt-file', systemFile);
  } else if (harness === 'pi') {
    // Pi trusts none of the folder's own files (`.pi/`, `.agents/skills`), so it
    // shows no trust screen and runs nothing the kit has not looked at (#578).
    words.push('--no-approve');
    // So it is given the bot's skills by name, from the bot folder and nowhere
    // every Pi session reads (#659).
    words.push('--skill', piSkillsDir(home));
    // The kit's own extension, from this kit's own folder: Pi has no hooks, so
    // this is how the book hears of a `/new` in the tab (#662). Pi loads a file
    // named here whatever the trust.
    words.push('--extension', PI_EXTENSION);
    // The id the book holds, resumed or new: Pi opens the conversation with it,
    // and makes it when there is none (tech notes, section 6).
    words.push('--session-id', resume ?? sessionId);
    if (name !== undefined) words.push('--name', name);
    if (set(session.model)) words.push('--model', session.model);
    if (set(session.effort)) words.push('--thinking', String(session.effort));
  } else {
    // Without this the Orca CLI cannot reach Orca from inside the sandbox, so
    // the session is in no fleet at all. The user's own setting of it wins.
    if (!setsNetworkAccess(session)) words.push('-c', `${NETWORK_ACCESS}=true`);
    if (set(session.model)) words.push('-m', session.model);
    if (set(session.effort)) words.push('-c', `model_reasoning_effort=${session.effort}`);
    if (set(session.context)) words.push('-c', `model_context_window=${session.context}`);
    // In Codex's auto mode the sandbox lets it write in the folder it was
    // started in, and nowhere else (ADR 0015), so a work dir outside the bot
    // home has to be named.
    if (workDir !== undefined && !inside(home, workDir)) words.push('--add-dir', workDir);
    // And the kit's own folders for this bot beside the bots folder: its long
    // message bodies, its start prompts and its locks (#534). The bot's, and no
    // other bot's: a session never gets to write another bot's mail.
    if (kit !== undefined) for (const folder of Object.values(kit)) words.push('--add-dir', folder);
  }
  return words;
}

/**
 * The launch of a Claude Code session, as far as it shapes the main text that
 * Claude Code records (R5): the kit's launch words without what changes from
 * one conversation to the next (the address, a resume, the prompt and the
 * kit's own text files), the user's extra arguments, `cuts`, the bot's tool
 * and skill cuts, and `settings`, a sum of each Claude Code settings file the
 * session reads. Two launches of one shape get the same main text from the
 * same Claude Code version.
 */
export function launchShape(session, { home, memoryFolder, cuts, settings = [] }) {
  // A hand-written string of extra words goes to the shell as it stands, so it
  // goes into the shape as it stands.
  const extra = Array.isArray(session.extra_args) ? session.extra_args.map(String)
    : typeof session.extra_args === 'string' ? [session.extra_args] : [];
  const words = [...harnessWords(session, { harness: 'claude', home, memoryFolder }), ...extra];
  const text = JSON.stringify({ words, tools: [...cuts.tools].sort(), skills: [...cuts.skills].sort(), settings });
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

/**
 * What the session is told when it comes up, or undefined when it has nothing
 * to say. The work dir is named here and nowhere else: it is an instruction to
 * the session, not something the harness is told (PRD 6.4).
 *
 * A long prompt lives in a file in the bot home and the session points at it;
 * a short one is written in the session itself. Either way it is word for word
 * as the user wrote it: it travels as one argument, quoted for the shell it is
 * typed into, so nothing has to be flattened to keep it whole — the two
 * spaces, the newlines and the indentation of a prompt carrying a piece of
 * text or code are the user's, and none of the kit's business.
 */
export function startPrompt(session, { home, workDir }) {
  const note = workDir === undefined
    ? undefined
    : `Your work dir is ${workDir}. It is a plain folder the kit made for you, not a git worktree.`;

  // Only the ends are taken off — a `prompt: |` in YAML, and a file, both carry
  // a newline the user never typed. What is inside is theirs.
  const said = [set(session.prompt_file) ? readFileSync(promptFile(session, home), 'utf8') : session.prompt, note]
    .filter(set)
    .map((part) => String(part).trim());
  return said.length === 0 ? undefined : said.join('\n\n');
}

/** Where a session's prompt file is: in the bot home, where the user put it. */
export const promptFile = (session, home) => path.resolve(home, String(session.prompt_file));

/**
 * A prompt short and simple enough to type into the launch line as it is: one
 * line, and not a long one. Everything else goes to the harness out of a file,
 * which keeps a page of text out of a tab's shell and its history.
 */
export const isShortPrompt = (prompt) => !prompt.includes('\n') && prompt.length <= SHORT_PROMPT;

const SHORT_PROMPT = 200;

/**
 * The prompt on the launch line: the text itself when it is short, and
 * otherwise the file the kit wrote it to, read back by the shell that types the
 * line. `"$(cat …)"` hands the harness one argument whatever is in the file.
 */
function promptWords(prompt, fromFile) {
  if (fromFile !== undefined) return ['--', `"$(cat ${quoted(fromFile)})"`];
  return prompt === undefined ? [] : ['--', quoted(prompt)];
}

/**
 * The session the harness is told to pick up again, when there is one: a flag
 * on Claude Code, the argument of the `resume` subcommand on Codex. Pi's is
 * its `--session-id`, which goes with its other flags.
 */
const resumeWords = (harness, resume) => {
  if (resume === undefined || harness === 'pi') return [];
  return harness === 'claude' ? ['--resume', quoted(resume)] : [quoted(resume)];
};

/**
 * The kit's own folders for one bot, beside the bots folder: `messages` for
 * the bodies of its long fleet mail, `prompts` for its sessions' start
 * prompts, `locks` for its book's and its sessions' turns. Each is a folder of
 * the bot's own, so that a Codex session, whose sandbox writes only where its
 * launch line says, can be given its bot's and no other's (#534).
 */
export const kitFolders = (bots, bot) => ({
  messages: path.join(`${bots}.messages`, bot),
  prompts: path.join(`${bots}.prompts`, bot),
  locks: path.join(`${bots}.locks`, bot),
});

/**
 * The kit's folder for a Claude Code bot's main text (R5): its notes, its
 * saved originals, its main files and the kit's copy of its system text. It is
 * not one of the kit folders, so no launch line names it: a Codex session of
 * the bot, whose sandbox may write the kit folders, cannot write here.
 */
export const claudeTextFolder = (bots, bot) => path.join(`${bots}.claude-text`, bot);

/** Whether `target` is the folder at `home` or something inside it. */
const inside = (home, target) => target === home || target.startsWith(home + path.sep);

/**
 * The user's own `extra_args`. A list is a list of arguments, each quoted as
 * one. A plain string is the user's own shell text, typed as they wrote it.
 */
function extraWords(extra) {
  if (Array.isArray(extra)) return extra.filter(set).map((arg) => quoted(String(arg)));
  return set(extra) ? [String(extra).trim()] : [];
}

/**
 * Where the launch line tells the session's hook which shell typed the harness
 * in. One tab holds one session: the harness this shell starts. Anything that
 * session starts inside the tab is not the session and can never be it.
 */
export const SHELL_ENV = 'OBK_TAB_SHELL';

/** A word as a shell needs it. Anything a shell would read as more than a word is quoted. */
// A word that starts with = is quoted too: zsh takes a bare =name for the
// path of the command name on PATH.
const quoted = (word) => (/^[A-Za-z0-9,._+:@%/-][A-Za-z0-9,._+:@%/=-]*$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`);

/** The same, for anything else of the kit's that has to build a shell line. */
export const shellWord = quoted;

/**
 * What a launch line starts with for a session that can have a mailbox: the
 * kit itself, run by the new tab's shell before the harness, giving the session
 * its mailbox bound to that tab. Orca 1.4.210 lets a process in a tab bind a
 * Run to that tab and to no other, so the `obk` that opened the tab cannot do
 * it (#317). The line joins it with `;`, so the harness starts whatever became
 * of it.
 */
export const mailboxStep = (bots, bot, session) =>
  [ownCli(), 'session', 'mailbox', '--bots', bots, '--bot', bot, '--session', session].map(quoted).join(' ');

/** The kit's Pi extension, beside this file (src/pi-record.js). */
const PI_EXTENSION = fileURLToPath(new URL('./pi-record.js', import.meta.url));

/**
 * The CLI that is running, by the path it was started by: the kit calls itself
 * back with this, never with the bare name `obk`, because the bare name is
 * whatever PATH says, and PATH is not the kit's to decide (#220). A user's
 * install is started through npm's bin link, and the link is kept rather than
 * resolved, so the path survives an upgrade of the package; a system test that
 * runs a checkout's `src/cli.js` gets that checkout. What an environment
 * variable claims is not asked: the kit says who it is from how it was started.
 */
export const ownCli = () => (process.argv[1] === undefined
  // Nothing started as a script, as with `node -e`: the kit's own entry file.
  ? fileURLToPath(new URL('./cli.js', import.meta.url))
  : path.resolve(process.argv[1]));

/**
 * Where the launch line hands the session the CLI that started it, so a bot's
 * own commands can call the same one. A plain variable, because a harness's
 * shell keeps those where it rearranges PATH (#220).
 */
export const CLI_ENV = 'OBK_CLI';
