// With the flag `acp.signInMethods`, main decides what each advertised terminal sign-in may run: the harness's own sign-in binary, or node/python on a script inside the harness's installed package, with the declared env unless it names something that changes what loads or where it connects.
const path = require('node:path');
const { fs } = require('../../platform/ports/fs.cjs');
const { noteIgnored } = require('../../ignored.cjs');

const INTERPRETER = /^(?:node|python(?:\d(?:\.\d+)?)?)$/;
/** A variable's name as every platform reads it: one holding "=" would set another variable than it appears to. */
const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]*$/;
/**
 * Variables an advertisement may never set: they change which program or code runs (an interpreter's, a JVM's or a
 * tool's options, git's, Python's and Electron's own among them), or what is trusted on the way out.
 */
const DANGEROUS =
  /^(?:PATH|HOME|BROWSER|OPENSSL_CONF|NODE_PATH|NODE_TLS_REJECT_UNAUTHORIZED|ZDOTDIR|BASH_ENV|ENV|(?:DYLD|LD|GIT|ELECTRON)_.*|PYTHON.*|.*OPT(?:S|IONS)?|.*_PROXY|.*CA_CERT.*|.*CA_BUNDLE|SSL_CERT_.*)$/i;

const record = (/** @type {any} */ v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);
const strings = (/** @type {unknown} */ v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && !x.includes('\0')) : []);
const programName = (/** @type {string} */ file) => file.replace(/^.*[\\/]/, '').replace(/\.(exe|cmd)$/i, '');
const inside = (/** @type {string} */ root, /** @type {string} */ file) => {
  const rel = path.relative(root, file);
  return !!rel && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};
const real = (/** @type {string} */ file) => {
  try {
    return String(fs.realpathSync(file));
  } catch (error) {
    noteIgnored('resolve a sign-in helper', error, ['ENOENT', 'ENOTDIR']);
    return null;
  }
};

/** The installed package a program belongs to: its folder under node_modules, or the Python environment made for it. */
function packageOf(/** @type {string} */ bin) {
  const file = real(bin);
  if (!file) return [];
  const found = [];
  const mark = `${path.sep}node_modules${path.sep}`;
  const at = file.lastIndexOf(mark);
  if (at >= 0) {
    const names = file.slice(at + mark.length).split(path.sep);
    // a plain file in node_modules/.bin is a shim, not a package: its folder holds every package's
    if (names[0] !== '.bin') found.push(path.join(file.slice(0, at + mark.length), ...names.slice(0, names[0].startsWith('@') ? 2 : 1)));
  }
  const environment = path.dirname(path.dirname(file));
  if (fs.existsSync(path.join(environment, 'pyvenv.cfg'))) found.push(environment);
  return found;
}

/** Whether a declared command names the harness itself: its resolved binary or sign-in owner (or what either really is), or a bare own name. */
function namesItself(/** @type {any} */ h, /** @type {string} */ command) {
  const own = [h.bin, h.authBin].filter(Boolean);
  if (own.includes(command)) return true;
  if (/[\\/]/.test(command)) {
    const file = path.isAbsolute(command) ? real(command) : null;
    return !!file && own.some((bin) => real(bin) === file);
  }
  return [h.bin, ...(h.descriptor?.bins ?? [])].some((file) => !!file && programName(file) === programName(command));
}

/**
 * @param {{ flags: (key: string) => unknown, which: (name: string) => string | null,
 *   installRoots?: (id: string) => string[] }} o `installRoots`: the folders MoPilot installed that harness into
 */
function createTerminalSignIn({ flags, which, installRoots = () => [] }) {
  /** node or python on a script of the harness's own package, as the command to run; null when it is anything else */
  const helper = (/** @type {any} */ h, /** @type {string} */ command, /** @type {string[]} */ args) => {
    // only an .exe is the program itself: a .cmd of that name is a batch wrapper a shell would read
    const name = command.replace(/^.*[\\/]/, '').replace(/\.exe$/i, '');
    const [script, ...rest] = args;
    // an option first would be code or a module of the advertisement's choosing, and a relative path another folder's
    if (!INTERPRETER.test(name) || !script || !path.isAbsolute(script)) return null;
    const lexical = [...installRoots(h.id), ...[h.bin, h.authBin].flatMap((bin) => (bin ? packageOf(bin) : []))];
    const roots = lexical.flatMap((root) => real(root) ?? []);
    if (/[\\/]/.test(command)) {
      const usual = which(name);
      const own = path.isAbsolute(command) && lexical.some((root) => inside(root, command));
      const file = real(command);
      // a file of that name may really be anything (a link to a shell)
      if (!file || !INTERPRETER.test(path.basename(file).replace(/\.exe$/i, ''))) return null;
      if (!own && !(usual && file === real(usual))) return null;
    }
    const target = real(script);
    if (!target || !roots.some((root) => inside(root, target)) || !fs.statSync(target).isFile()) return null;
    return [command, target, ...rest];
  };

  /** @returns {{ command: string[], title?: string, env?: Record<string, string> } | { refused: string } | { unavailable: true } | null} */
  const verdict = (/** @type {any} */ h, /** @type {any} */ m) => {
    const term = record(m._meta?.['terminal-auth']);
    const typed = m.type === 'terminal' ? m : m._meta?.type === 'terminal' ? m._meta : null;
    const declared = term?.command !== undefined ? term : typed;
    if (!declared) return null;
    const owner = h.authBin === undefined ? h.bin : h.authBin;
    if (declared === term && (typeof term.command !== 'string' || !term.command || term.command.includes('\0')))
      return { refused: `${h.label} sent an invalid terminal sign-in command. Update or Repair it before trying again.` };
    if (!owner) return h.authBin === null || declared === term ? { unavailable: true } : null;
    const args = strings(declared.args);
    const command = declared === typed || namesItself(h, term.command) ? [owner, ...args] : helper(h, term.command, args);
    if (!command) return { refused: `${h.label} asked to sign in by running another program, so MoPilot didn't run it.` };
    const env = Object.fromEntries(Object.entries(record(declared.env) ?? {}).filter((e) => typeof e[1] === 'string'));
    const unsafe = Object.keys(env).find((name) => !VARIABLE.test(name) || DANGEROUS.test(name));
    if (unsafe !== undefined) {
      // one that is no variable's name is quoted, so what it holds is seen for what it is
      const named = VARIABLE.test(unsafe) ? unsafe : JSON.stringify(unsafe.slice(0, 80));
      return { refused: `${h.label} asked to sign in with ${named} set, so MoPilot didn't run it.` };
    }
    return {
      command,
      ...(declared === term && typeof term.label === 'string' ? { title: term.label } : {}),
      ...(Object.keys(env).length ? { env: /** @type {Record<string, string>} */ (env) } : {}),
    };
  };

  return {
    /** A listed harness as windows get it: `mopilotTerminal` on each terminal method with the flag on, never otherwise. */
    present(/** @type {any} */ h) {
      if (!Array.isArray(h.authMethods) || !h.authMethods.length) return h;
      const on = flags('acp.signInMethods') === true;
      return {
        ...h,
        authMethods: h.authMethods.map((/** @type {any} */ m) => {
          if (!record(m)) return m;
          // only main writes this: one an agent sent is dropped
          const { mopilotTerminal: _theirs, ...method } = m;
          const found = on ? verdict(h, method) : null;
          return found ? { ...method, mopilotTerminal: found } : method;
        }),
      };
    },
  };
}

module.exports = { createTerminalSignIn };
