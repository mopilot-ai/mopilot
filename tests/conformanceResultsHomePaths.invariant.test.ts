// Committed conformance and admission results never name a real user's home directory.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const DIRS = ['conformance/results', 'tests/conformance/results'];
// a home path as the probes would leak it; the scrubbed forms are ~, /Users/<user> and /home/<user>
const HOME = /(?:\/Users\/|\/home\/|[A-Za-z]:\\{1,2}Users\\{1,2})(?!<user>)[^/\\\s"'<]+/;

function files(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? files(p) : e.name.endsWith('.json') ? [p] : [];
  });
}

function homePaths(text: string): string[] {
  return text.split('\n').filter((line) => HOME.test(line));
}

test('the home-path pattern finds real homes and accepts scrubbed ones', () => {
  assert.deepEqual(homePaths('"/home/ada/.cache/x"\n"/Users/bo/x"\n"C:\\\\Users\\\\cy\\\\x"').length, 3);
  assert.deepEqual(homePaths('"~/.cache/x"\n"/Users/<user>/x"\n"/home/<user>/x"\n"C:\\Users\\<user>"'), []);
});

test('committed conformance results carry no user home path', () => {
  const found = DIRS.flatMap((d) => files(path.join(ROOT, d))).flatMap((f) =>
    homePaths(fs.readFileSync(f, 'utf8')).map((line) => `${path.relative(ROOT, f)}: ${line.trim()}`),
  );
  assert.ok(
    DIRS.some((d) => files(path.join(ROOT, d)).length),
    'no results found; the directories moved',
  );
  assert.deepEqual(found, []);
});
