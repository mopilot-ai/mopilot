// opencode's local usage reader (electron/harness/localUsage/opencode.cjs): the totals `opencode stats` reports, asked
// only of opencode 2.x, and found by name; a shape it doesn't know is a failed count, never a zero.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { read, parseStats, majorVersion } = require('../electron/harness/localUsage/opencode.cjs');
const { localReaderFor } = require('../electron/harness/localUsage/index.cjs');

const stats = (p: Record<string, unknown> = {}) =>
  JSON.stringify({ sessions: 3, tokens: { input: 1000, output: 200, reasoning: 30, cache: { read: 4000, write: 5 } }, cost: 3.1, ...p });

test("a reader is the harness's own file here", () => {
  assert.equal(typeof localReaderFor('opencode')?.read, 'function');
  assert.equal(localReaderFor('muse'), null);
  assert.equal(localReaderFor('index'), null);
  assert.equal(localReaderFor('../x'), null);
  const dependency = () => {
    throw Object.assign(new Error("Cannot find module 'dep'\nRequire stack:\n- /localUsage/x.cjs"), { code: 'MODULE_NOT_FOUND' });
  };
  assert.throws(() => localReaderFor('x', dependency), /dep/);
  assert.throws(
    () =>
      localReaderFor('x', () => {
        throw new SyntaxError('bad');
      }),
    SyntaxError,
  );
});

test('the totals are every counted token and the cost opencode reports; no cost is no figure', () => {
  assert.deepEqual(parseStats(`warming up\r\n${stats()}\r\n`), { state: 'success', days: 30, tokens: 5235, costUsd: 3.1 });
  for (const cost of [0, 0.004, undefined, -1, '3']) assert.equal(parseStats(stats({ cost })).costUsd, null, String(cost));
  for (const bad of [
    '',
    '} {',
    '{ not json }',
    '[{}]',
    stats({ tokens: null }),
    stats({ tokens: { input: 1, output: 1, reasoning: 1 } }),
    stats({ tokens: { input: '1', output: 1, reasoning: 1, cache: { read: 1, write: 1 } } }),
    stats({ tokens: { input: -1, output: 1, reasoning: 1, cache: { read: 1, write: 1 } } }),
  ])
    assert.equal(parseStats(bad), null, bad);
});

test('the version opencode names', () => {
  assert.equal(majorVersion('opencode v2.4.3\n'), 2);
  assert.equal(majorVersion('1.0.220'), 1);
  assert.equal(majorVersion('opencode'), null);
});

function ctx(answers: Record<string, any>, bin: string | null = '/bin/opencode') {
  const asked: any[] = [];
  return {
    asked,
    bin,
    env: { HOME: '/h' },
    run: async (argv: string[], o: any) => {
      asked.push([argv.slice(1).join(' '), o]);
      return { code: 0, output: '', timedOut: false, ...answers[argv[1]] };
    },
  };
}

test('opencode 2.x is asked for 30 days from a private server, without updating itself', async () => {
  const c = ctx({ '--version': { output: 'opencode v2.4.3' }, stats: { output: stats() } });
  assert.equal((await read(c)).tokens, 5235);
  assert.deepEqual(
    c.asked.map(([a]) => a),
    ['--version', 'stats --days 30 --json --standalone'],
  );
  assert.deepEqual(c.asked[1][1].env, { HOME: '/h', OPENCODE_DISABLE_AUTOUPDATE: 'true' });
  assert.equal(c.asked[1][1].maxOutput, 1_000_000);
});

test('without an opencode 2.x that answers there is no figure, and 1.x is never asked for statistics', async () => {
  assert.deepEqual(await read(ctx({}, null)), { state: 'unavailable', reason: "opencode isn't installed" });
  const old = ctx({ '--version': { output: '1.0.220' } });
  assert.equal((await read(old)).state, 'unavailable');
  assert.equal(old.asked.length, 1);
  for (const version of [{ timedOut: true }, { code: 1 }, { output: 'what' }])
    assert.deepEqual(await read(ctx({ '--version': version })), { state: 'error', reason: "opencode didn't answer --version" });
  const v2 = { output: 'v2.0.0' };
  for (const [answer, reason] of [
    [{ timedOut: true }, "opencode didn't answer in time"],
    [{ code: 2 }, 'The opencode statistics request failed'],
    [{ output: 'nothing' }, "opencode's statistics weren't understood"],
  ] as const)
    assert.deepEqual(await read(ctx({ '--version': v2, stats: answer })), { state: 'error', reason });
});
