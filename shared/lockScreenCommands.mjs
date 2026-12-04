// The commands a notification may Allow (Lock Screen triage): an allow-list of commands that read named files or the repository's state and run none of the project's code. Anything else, test runners and builds included (an edit and a test run, each allowed unseen, would add up to running anything), and anything the shell would expand or chain, needs the app.

/** What lets a shell expand, chain, redirect or hide something: refused anywhere in a command, quoted or not. */
const SHELL = /[;&|<>`$\\\n\r(){}*?[\]#!]/;
const WRAPPER = /^(?:\/(?:usr\/)?bin\/)?(?:bash|zsh|sh)$/;
const WRAPPED = /^(?:\/(?:usr\/)?bin\/)?(?:bash|zsh|sh) -l?c (.+)$/s;
/** What a program or a shell reads as something other than the word: zsh's `=name`, an `@file` of arguments. */
const REREAD = /^[=@]/;

/** A path argument as written: relative, plain ASCII, naming nothing hidden. Where it leads is the folder's to judge. */
const plainPath = (/** @type {string} */ arg) =>
  /^[\x20-\x7e]*$/.test(arg) &&
  !/^[/~-]/.test(arg) &&
  arg.split('/').every((part) => part === '.' || part === '...' || !part.startsWith('.'));

/** The words of a command line with simple quoting, or null where a quote is left open. @param {string} line */
function wordsOf(line) {
  const words = [];
  const piece = /\s*((?:'[^']*'|"[^"]*"|[^\s'"])+)/gy;
  let end = 0;
  for (let m = piece.exec(line); m; m = piece.exec(line)) {
    words.push(m[1].replace(/'([^']*)'|"([^"]*)"/g, (_, a, b) => a ?? b));
    end = piece.lastIndex;
  }
  return line.slice(end).trim() ? null : words;
}

/** The command a harness asks about, with one shell wrapper (`zsh -lc '…'`) taken off. @param {unknown} command */
function parsed(command) {
  if (Array.isArray(command)) {
    const words = command.map(String);
    if (words.length === 3 && WRAPPER.test(words[0]) && /^-l?c$/.test(words[1])) return parsed(words[2]);
    return words.some((w) => SHELL.test(w)) ? null : words;
  }
  if (typeof command !== 'string') return null;
  const wrapped = WRAPPED.exec(command.trim());
  if (wrapped) {
    const inner = wordsOf(wrapped[1]);
    return inner?.length === 1 ? parsed(inner[0]) : null;
  }
  return SHELL.test(command) ? null : wordsOf(command);
}

/** @typedef {(file: string) => 'file' | 'directory' | null} Readable what a path leads to, followed through links, where it stays in the folder at an ordinary place: a regular file or a folder; null for anything else (a pipe, a device, a path not there) */

/**
 * The readers, each with the only flags it may carry and what its other words are. None walks a folder: a walk reaches
 * hidden files (`.env`, `.git`) that no word of the command names, so recursive grep, rg, du, find and `ls -a` are not
 * here. `valued`: flags whose next word is a number. `pattern`: the first other word is not a path (grep's). `files`:
 * what each path must lead to; `least`: how many there must be (with none a reader waits on its input).
 * @typedef {{ flags: RegExp, valued?: RegExp, pattern?: boolean, files: string[], least: number }} Reader
 * @type {Record<string, Reader>}
 */
const READERS = {
  ls: { flags: /^-[l1htrSGF]+$/, files: ['file', 'directory'], least: 0 },
  cat: { flags: /^-n$/, files: ['file'], least: 1 },
  // no -f or -F: following a file never ends
  head: { flags: /^-[0-9]+$/, valued: /^-[nc]$/, files: ['file'], least: 1 },
  tail: { flags: /^-[0-9]+$/, valued: /^-[nc]$/, files: ['file'], least: 1 },
  wc: { flags: /^-[lwcm]+$/, files: ['file'], least: 1 },
  grep: { flags: /^-[inwxvcloHhEFq]+$/, pattern: true, files: ['file'], least: 1 },
  stat: { flags: /^$/, files: ['file', 'directory'], least: 1 },
  df: { flags: /^-h$/, files: ['file', 'directory'], least: 0 },
};

/** Whether a reader's words are only its flags, its pattern and paths that lead to what it reads. @param {Reader} reader @param {string[]} args @param {Readable} readable */
function reads(reader, args, readable) {
  let waiting = !!reader.pattern;
  let paths = 0;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (reader.valued?.test(arg)) {
      if (!/^[0-9]+$/.test(args[++i] ?? '')) return false;
    } else if (arg.startsWith('-')) {
      if (!reader.flags.test(arg)) return false;
    } else if (waiting) waiting = false;
    else {
      const kind = plainPath(arg) ? readable(arg) : null;
      if (!kind || !reader.files.includes(kind)) return false;
      paths++;
    }
  }
  return !waiting && paths >= reader.least;
}

const BARE = new Set(['pwd', 'whoami', 'date']);
const GIT_READS = new Set(['status', 'diff', 'log', 'show', 'ls-files', 'rev-parse', 'blame']);
/** The only git flags read here: git takes abbreviations and flags that write or run, so the rest need the app. */
const GIT_FLAGS =
  /^(-[0-9]+|-n|-p|-s|-u|-v|--|--oneline|--stat|--numstat|--shortstat|--name-only|--name-status|--cached|--staged|--short|--branch|--porcelain|--graph|--all|--patch|--no-color|--show-toplevel|--abbrev-ref|--verify|--max-count=[0-9]+)$/;
/** A word git may read as a revision or a range of them, which need not be a file. */
const REVISION = /^(origin\/)?\w[\w.-]*([~^][0-9]*)*(\.\.\.?((origin\/)?\w[\w.-]*)?([~^][0-9]*)*)?$/;

/** @param {string[]} words after `git` @param {Readable} readable */
function git(words, readable) {
  const [sub, ...args] = words;
  if (sub === '--version') return args.length === 0;
  if (sub === 'branch') return args.every((a) => /^(-a|-r|-v|-vv|--all|--remotes|--list|--show-current)$/.test(a));
  if (sub === 'remote') return args.every((a) => a === '-v');
  if (!GIT_READS.has(sub)) return false;
  // `rev:path` reads any file of any revision, hidden ones too
  return args.every((a) =>
    a.startsWith('-') ? GIT_FLAGS.test(a) : !a.includes(':') && plainPath(a) && (REVISION.test(a) || !!readable(a)),
  );
}

/**
 * Whether a notification may Allow this command. The only version check is git's: a shim of `node`, `npm` or `python`
 * may run the project's own files.
 * @param {unknown} command a command line or an argument list
 * @param {Readable} readable judges each path argument against the chat's folder
 */
export function safeCommand(command, readable) {
  const words = parsed(command);
  if (!words?.length || words.some((w) => REREAD.test(w))) return false;
  const [program, ...args] = words;
  if (program === 'git') return git(args, readable);
  if (program === 'which') return args.length > 0 && args.every((a) => a === '-a' || /^[\w+][\w.+-]*$/.test(a));
  if (BARE.has(program)) return args.length === 0;
  return Object.hasOwn(READERS, program) && reads(READERS[program], args, readable);
}
