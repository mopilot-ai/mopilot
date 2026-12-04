// The files a notification may Allow an edit of (Lock Screen triage), by their path inside the chat's folder: an allow-list of source and document types. Anything hidden, anything that runs by itself or configures what runs, any other type and any name outside plain ASCII needs the app.

/** The types of ordinary sources and documents. Configuration formats (json, yaml, toml, ini) and notebooks are not among them. */
const ORDINARY = /\.(ts|tsx|js|jsx|mjs|cjs|py|go|rs|rb|java|kt|swift|c|h|cc|cpp|hpp|m|cs|php|css|scss|less|html|md|mdx|txt|rst|csv)$/;
/** Folders whose files are run as they are. */
const RUN_DIRS = new Set(['bin', 'scripts', 'hooks', 'launchagents', 'launchdaemons']);
/** Files of an ordinary type that build tools, test runners, interpreters or agents take instructions from. */
const NAMES = new Set([
  'setup.py',
  'conftest.py',
  'noxfile.py',
  'sitecustomize.py',
  'usercustomize.py',
  'requirements.txt',
  'constraints.txt',
  'cmakelists.txt',
  'build.rs',
  'package.swift',
  'agents.md',
  'claude.md',
  'gemini.md',
  'skill.md',
]);
const RUNS = [/(^|[-.])(config|conf|workspace)\.[cm]?[jt]s$/, /^(gulpfile|gruntfile|jakefile|rakefile)\./];

/** Whether an edit of this file, named relative to the chat's folder, may be allowed from a notification. @param {string} relative */
export function safeEditPath(relative) {
  // a name outside ASCII can fold onto another on this volume (`package.jſon` writes package.json)
  if (!/^[\x20-\x7e]+$/.test(relative)) return false;
  const parts = relative.toLowerCase().split('/');
  if (parts.some((p) => !p || p.startsWith('.') || /[. ]$/.test(p))) return false;
  const name = /** @type {string} */ (parts.pop());
  if (parts.some((p) => RUN_DIRS.has(p)) || NAMES.has(name) || !ORDINARY.test(name)) return false;
  return !RUNS.some((re) => re.test(name));
}
