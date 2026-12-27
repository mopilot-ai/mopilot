// Which unit tests need a real Mac, so the CI checks run everything else on Linux, where far more machines are free.
// A test needs a Mac when it compares process.platform to 'darwin' (a test skipped elsewhere, or a check only a Mac
// makes) or builds sage-mcp with Swift; every other test stubs the platform it needs. docs/unit-coverage.md#runners.
//
//   node scripts/mac-only-tests.mjs --changed=<base>   the PR check: mac=true|false for $GITHUB_OUTPUT (the related tests)
//   node scripts/mac-only-tests.mjs --all              main's run: the macOS-only unit tests, one per line
import { appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCoverageArgs } from './focused-unit-coverage.mjs';
import { allUnitTests } from './unit-coverage.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

// `process.platform !== 'darwin'`, `'darwin' === process.platform`; a bare ensureSageMcp( call, not a method
// (tests/nativeBuilders.test.ts calls sageMcp.ensureSageMcp with fakes). Only top-level test files are read, so the
// shared helpers keep no such check (tests/macOnlyHelpers.invariant.test.ts)
export const MAC_ONLY =
  /process\.platform\s*[!=]==?\s*['"]darwin['"]|['"]darwin['"]\s*[!=]==?\s*process\.platform|(?<![.\w])ensureSageMcp\(/;

/** The test files among `files` that need a Mac. */
export function macOnly(files, read = (f) => readFileSync(path.join(root, f), 'utf8')) {
  return files.filter((file) => MAC_ONLY.test(read(file)));
}

/**
 * The command line: what to print, and for --changed what to add to $GITHUB_OUTPUT.
 * @param {string[]} args
 * @param {{ env?: Record<string, string | undefined>, log?: (line: string) => void,
 *   append?: (file: string, text: string) => void, parse?: (args: string[]) => { files: string[], nothingToRun?: boolean },
 *   all?: () => string[], read?: (file: string) => string }} [deps]
 */
export function main(
  args,
  { env = process.env, log = console.log, append = appendFileSync, parse = parseCoverageArgs, all = allUnitTests, read } = {},
) {
  const [arg] = args;
  if (arg === '--all' && args.length === 1) {
    for (const file of macOnly(all(), read)) log(file);
    return 0;
  }
  if (!arg?.startsWith('--changed=') || arg === '--changed=' || args.length !== 1) {
    console.error('Usage: node scripts/mac-only-tests.mjs --changed=<base> | --all');
    return 2;
  }
  const opts = parse([arg, '--related']);
  const mac = opts.nothingToRun ? [] : macOnly(opts.files, read);
  log(mac.length ? `The related tests need macOS: ${mac.join(', ')}` : 'No related test needs macOS: the tests run on Linux.');
  if (env.GITHUB_OUTPUT) append(env.GITHUB_OUTPUT, `mac=${mac.length > 0}\n`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
