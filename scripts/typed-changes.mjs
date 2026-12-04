// Typed changes: the lines a change adds outside tests have no implicit `any` and no `any` written in a JSDoc type.
// Main, the Host, the relay and the scripts are JavaScript checked through JSDoc under tsconfig.node.json, which leaves
// noImplicitAny off: thousands of parameters and members there have no type yet, and Biome's noExplicitAny reads
// TypeScript only, so `@param {any}` passes it. Turning the option on for the whole program is a change of its own; this
// holds what a change writes to it meanwhile, the way changed-code coverage holds what a change tests
// (scripts/diff-coverage.mjs): the program is checked once with the option on, and only the lines added since the merge
// base count. docs/code-quality.md#typed-changes.
//
//   npm run typecheck:changes [-- --base=<ref>]     (default origin/main)
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { addedLines } from './diff-coverage.mjs';
import { inHiddenFolder } from './source-tree.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const CODE = /\.(?:[cm]?[jt]s|tsx)$/;
/** The JavaScript tsconfig.node.json checks, whose types are JSDoc. Tests may hold partial fixtures (docs/code-quality.md). */
const JSDOC_TYPED = /^(?:electron|shared|relay|host|scripts|bench)\/.+\.[cm]?js$/;
const JSDOC_ANY = 'a JSDoc type says `any`: name the type, or `unknown` for a value that is checked before it is used';

/** Whether a file's added lines are held: code outside the tests. */
export const held = (/** @type {string} */ file) => CODE.test(file) && !file.startsWith('tests/');

/**
 * tsc's errors as it prints them without colors: `file(line,column): error TS7006: message`.
 * @param {string} output
 * @returns {{ file: string, line: number, message: string }[]}
 */
export function parseErrors(output) {
  const errors = [];
  for (const m of output.matchAll(/^(.+?)\((\d+),\d+\): error (TS\d+: .*)$/gm))
    errors.push({ file: m[1], line: Number(m[2]), message: m[3] });
  return errors;
}

/**
 * The lines (from 1) where a JSDoc type names `any`: inside the braces after a tag (a parameter that is `any`, a record of
 * `any`, a type that runs over several lines), not in the words around it, in a string literal (`'any' | 'shown'`) or as a
 * key (`any: boolean`).
 * @param {string} text
 */
export function jsdocAnyLines(text) {
  /** @type {number[]} */
  const lines = [];
  let line = 1;
  let at = 0;
  // offsets only grow, so the newlines are counted once
  const lineOf = (/** @type {number} */ offset) => {
    for (; at < offset; at++) if (text[at] === '\n') line++;
    return line;
  };
  for (const block of text.matchAll(/\/\*\*[\s\S]*?\*\//g)) {
    const body = block[0];
    for (const tag of body.matchAll(/@\w+\s*\{/g)) {
      const start = tag.index + tag[0].length;
      let end = start;
      // the type runs to the brace that closes it, or to the end of a comment that never does
      for (let depth = 1; end < body.length; end++) {
        if (body[end] === '{') depth++;
        else if (body[end] === '}' && --depth === 0) break;
      }
      const type = body.slice(start, end).replace(/'[^'\n]*'|"[^"\n]*"|`[^`\n]*`/g, (s) => ' '.repeat(s.length));
      for (const any of type.matchAll(/\bany\b(?!\s*\??:)/g)) lines.push(lineOf(block.index + start + any.index));
    }
  }
  return [...new Set(lines)];
}

/**
 * What a change left untyped on the lines it added, sorted by file and line.
 * @param {{ added: Map<string, Set<number>>, errors: ReturnType<typeof parseErrors>, read: (file: string) => string }} o
 */
export function untyped({ added, errors, read }) {
  const found = errors.filter((e) => held(e.file) && added.get(e.file)?.has(e.line));
  for (const [file, lines] of added) {
    if (!JSDOC_TYPED.test(file)) continue;
    for (const line of jsdocAnyLines(read(file))) if (lines.has(line)) found.push({ file, line, message: JSDOC_ANY });
  }
  return found.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

/**
 * The Node program checked with noImplicitAny on, as tsc prints it. It exits 1 or 2 when it has errors to report (it
 * has thousands), so a run counts only when what it printed can be read: a tsc that could not start, or failed saying
 * nothing, throws, and the check never passes for want of an answer.
 */
export function strictOutput(repoRoot = root, run = spawnSync) {
  const args = ['tsc', '--noEmit', '-p', 'tsconfig.node.json', '--noImplicitAny', '--pretty', 'false'];
  const result = run('npx', args, { cwd: repoRoot, encoding: 'utf8', maxBuffer: 1 << 28 });
  const output = String(result.stdout ?? '');
  if (result.error || (result.status !== 0 && !parseErrors(output).length))
    throw new Error(
      `tsc did not check the Node program${result.error ? ` (${result.error.message})` : `: ${String(result.stderr ?? '').trim() || `exit ${result.status}`}`}.`,
    );
  return output;
}

/**
 * @param {string[]} args
 * @param {{ git?: (args: string[]) => string, run?: typeof spawnSync, read?: (file: string) => string, log?: (line: string) => void, repoRoot?: string }} [deps]
 * @returns {number} the exit code: 1 when an added line is untyped
 */
export function main(
  args,
  {
    repoRoot = root,
    git = (a) => execFileSync('git', a, { cwd: repoRoot, encoding: 'utf8', maxBuffer: 1 << 28 }),
    run = spawnSync,
    read = (file) => readFileSync(path.join(repoRoot, file), 'utf8'),
    log = console.log,
  } = {},
) {
  const base = args.find((a) => a.startsWith('--base='))?.slice(7) ?? 'origin/main';
  const mergeBase = git(['merge-base', base, 'HEAD']).trim();
  const added = addedLines(git(['diff', '--unified=0', '--no-color', '--no-ext-diff', '--diff-filter=AMR', mergeBase]));
  // a file git does not track yet is all new; a hidden folder's are a running test's fixtures, not changes
  for (const file of git(['ls-files', '--others', '--exclude-standard']).split('\n')) {
    if (!file || inHiddenFolder(file) || !held(file)) continue;
    const count = read(file).split('\n').length;
    added.set(file, new Set(Array.from({ length: count }, (_, i) => i + 1)));
  }
  const files = [...added.keys()].filter(held);
  if (!files.length) {
    log(`Typed changes: no code outside tests changed since ${base}.`);
    return 0;
  }
  const found = untyped({ added, errors: parseErrors(strictOutput(repoRoot, run)), read });
  if (!found.length) {
    log(`Typed changes: the lines added since ${base} in ${files.length} ${files.length === 1 ? 'file' : 'files'} are typed.`);
    return 0;
  }
  log(`${found.length} untyped ${found.length === 1 ? 'place' : 'places'} on lines added since ${base}:`);
  for (const f of found) log(`  ${f.file}:${f.line}  ${f.message}`);
  log('Give each a type (JSDoc in JavaScript). docs/code-quality.md#typed-changes.');
  return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(/** @type {Error} */ (error).message);
    process.exitCode = 1;
  }
}
