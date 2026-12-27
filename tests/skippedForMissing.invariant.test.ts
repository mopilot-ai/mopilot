// A test that is skipped where a file is missing still runs on CI: there nobody reads what was skipped, so it would run nowhere (#6696).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { parseAst } from 'rolldown/parseAst';

export const GUARDS = ['tests/'];

const ROOT = path.resolve(import.meta.dirname, '..');
type Node = Record<string, any>;
const some = (value: unknown, match: (node: Node) => boolean): boolean => {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some((child) => some(child, match));
  return match(value) || Object.values(value).some((child) => some(child, match));
};
const named = (node: Node, name: string) => node?.name === name || node?.property?.name === name;
const readsCi = (node: Node) => node.type === 'MemberExpression' && named(node, 'CI') && named(node.object, 'env');
/** Whether a `skip` in this code asks if a file exists, and would skip on CI too. */
const skipsQuietly = (code: string) =>
  some(
    parseAst(code, { lang: 'ts' }),
    (node) =>
      node.type === 'Property' &&
      node.key.name === 'skip' &&
      some(node.value, (call) => call.type === 'CallExpression' && named(call.callee, 'existsSync')) &&
      !some(node.value, readsCi),
  );

test('no test is skipped on CI because a file is missing there', () => {
  const files = readdirSync(path.join(ROOT, 'tests'), { recursive: true })
    .map((file) => `tests/${String(file).split(path.sep).join('/')}`)
    .filter((file) => file.endsWith('.test.ts'));
  assert.ok(files.length > 1_000, `the tests were found: ${files.length} files`);
  const quiet = files.filter((file) => {
    const text = readFileSync(path.join(ROOT, file), 'utf8');
    return text.includes('skip') && text.includes('existsSync') && skipsQuietly(text);
  });
  assert.deepEqual(
    quiet,
    [],
    "add `&& !process.env.CI`, so a machine of CI that lacks the file fails; for a tool of one system name that system, as in `skip: process.platform !== 'linux'`",
  );
});

test('the guard tells a skip that CI would not notice from one it would', () => {
  for (const code of [`test('x', { skip: !fs.existsSync(tool) }, run);`, `test('x', { skip: !existsSync(tool) && 'no tool' }, run);`])
    assert.equal(skipsQuietly(code), true, code);
  for (const code of [
    `test('x', { skip: !existsSync(tool) && !process.env.CI }, run);`,
    `test('x', { skip: process.platform !== 'linux' }, run);`,
    `const text = "{ skip: !existsSync(tool) }";`,
    `walk(dir, { skip: (file) => file === own });`,
  ])
    assert.equal(skipsQuietly(code), false, code);
});
