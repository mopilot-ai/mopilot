// MiMo Code over ACP: `mimo acp`. Its sessions open on Xiaomi's default model with no credential, and a turn then
// ends at once with no output (its own log has the 401). `setup.ready` reads it Signed out until it has a login or key.
const { fs } = require('../../platform/ports/fs.cjs');
const os = require('node:os');
const path = require('node:path');
const { noteIgnored } = require('../../ignored.cjs');

/**
 * Provider keys MiMo Code takes from the environment: its default Xiaomi provider's, and the common providers' it
 * picks up the way opencode (which it forks) does (`mimo auth list` lists them under Environment).
 */
const KEY_VARS = Object.freeze([
  'XIAOMI_API_KEY',
  'MIMO_API_KEY',
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  'OPENROUTER_API_KEY',
  'GEMINI_API_KEY',
  'GOOGLE_GENERATIVE_AI_API_KEY',
  'GROQ_API_KEY',
  'XAI_API_KEY',
  'DEEPSEEK_API_KEY',
  'MISTRAL_API_KEY',
]);
const CONFIG_NAMES = ['config.json', 'mimocode.json', 'mimocode.jsonc'];

/** A file's text, or null when it isn't there; any other read failure is noted. */
function readOptional(file, read) {
  try {
    return read(file);
  } catch (error) {
    noteIgnored('read MiMo Code settings', error, ['ENOENT', 'ENOTDIR']);
    return null;
  }
}

/**
 * Whether MiMo Code has something to run a turn on: a provider key in the environment, a credential from
 * `mimo auth login` (its auth.json), or a settings file of the user's own that names a provider.
 * @param {{ env: Record<string, string | undefined> }} ctx
 * @param {{ read?: (file: string) => string, platform?: NodeJS.Platform }} [io] tests
 */
function hasProvider({ env }, { read = (f) => fs.readFileSync(f, 'utf8'), platform = process.platform } = {}) {
  if (KEY_VARS.some((k) => !!env[k])) return true;
  // its own home folder: on Windows the profile folder, not a HOME a Unix-style shell may set
  const home = (platform === 'win32' ? env.USERPROFILE : env.HOME) || os.homedir();
  const data = env.XDG_DATA_HOME || path.join(home, '.local', 'share');
  const auth = readOptional(path.join(data, 'mimocode', 'auth.json'), read);
  if (auth !== null) {
    try {
      const parsed = JSON.parse(auth);
      if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0) return true;
    } catch (error) {
      noteIgnored("read MiMo Code's logins", error);
    }
  }
  // a provider the user set up by hand (an API key in its settings): its settings are JSONC, so only the key is looked
  // for, and a commented-out one counts too (it reads Ready, and a turn then says what is wrong)
  const config = env.XDG_CONFIG_HOME || path.join(home, '.config');
  const files = [env.MIMOCODE_CONFIG, ...CONFIG_NAMES.map((name) => path.join(config, 'mimocode', name))].filter(Boolean);
  return files.some((file) => /"provider"\s*:/.test(readOptional(/** @type {string} */ (file), read) ?? ''));
}

module.exports = {
  loginCommand: ['mimo', 'auth', 'login'],
  setup: {
    // the login shell's env is read only when MoPilot starts (platform/env.cjs), so a key exported later needs a restart
    reason:
      'Sign in to MiMo Code first: run `mimo auth login` in a terminal, then Re-check (or export XIAOMI_API_KEY in your shell profile and restart MoPilot)',
    ready: (ctx) => hasProvider(ctx),
  },
  // helpers for tests
  _test: { hasProvider, KEY_VARS },
};
