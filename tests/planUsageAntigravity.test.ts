// Antigravity's plan usage reader (electron/harness/planUsage/antigravity.cjs): `agy -p /usage --output-format json`
// only on 1.1.11+ (older versions bill a model turn), its quota groups as windows, and no self-update or sign-in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const antigravity = createRequire(import.meta.url)('../electron/harness/planUsage/antigravity.cjs');
const NOW = Date.parse('2026-12-01T08:00:00Z');
const WEEK = Date.parse('2026-12-09T03:41:03Z') / 1000;
const SESSION = Date.parse('2026-12-02T08:41:03Z') / 1000;
/** A home with agy's token file, so a read never probes this machine's keychain. */
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-usage-antigravity-home-'));
fs.mkdirSync(path.join(HOME, '.gemini', 'antigravity-cli'), { recursive: true });
fs.writeFileSync(path.join(HOME, '.gemini', 'antigravity-cli', 'antigravity-oauth-token'), '{}');

const envelope = (groups: unknown[]) =>
  JSON.stringify({
    status: 'SUCCESS',
    response: 'Gemini Models\tWeekly Limit Remaining\t91%\n',
    command: { name: 'usage', data: { groups } },
  });
const sample = () =>
  envelope([
    {
      name: 'Gemini Models',
      buckets: [
        {
          id: 'gemini-weekly',
          name: 'Weekly Limit Remaining',
          window: 'weekly',
          remaining_fraction: 0.906423807144165,
          reset_time: '2026-12-09T03:41:03Z',
        },
        {
          id: 'gemini-5h',
          name: 'Five Hour Limit Remaining',
          window: '5h',
          remaining_fraction: 0.642534077167511,
          reset_time: '2026-12-02T08:41:03Z',
        },
      ],
    },
    {
      name: 'Claude and GPT models',
      buckets: [
        {
          id: '3p-weekly',
          name: 'Weekly Limit Remaining',
          window: 'weekly',
          remaining_fraction: 1,
          reset_time: '1970-01-01T00:00:00Z',
        },
        {
          id: '3p-5h',
          name: 'Five Hour Limit Remaining',
          window: '5h',
          remaining_fraction: 1,
        },
      ],
    },
  ]);

test('quota groups become named windows: what is left, each group told apart, an epoch reset unknown', () => {
  assert.deepEqual(antigravity.parseUsage(sample(), NOW), {
    state: 'success',
    windows: [
      { label: 'Gemini models · Weekly', usedPercent: 9, resetsAt: WEEK },
      { label: 'Gemini models · 5h', usedPercent: 36, resetsAt: SESSION },
      {
        label: 'Claude and GPT models · Weekly',
        usedPercent: 0,
        resetsAt: null,
      },
      { label: 'Claude and GPT models · 5h', usedPercent: 0, resetsAt: null },
    ],
    plan: null,
  });
});

test('a disabled or malformed bucket is left out; an unknown window keeps its group name', () => {
  assert.deepEqual(
    antigravity.parseUsage(
      envelope([
        {
          name: 'Gemini Models',
          buckets: [
            { id: 'off', window: '5h', remaining_fraction: 0, disabled: true },
            { id: 'bad', window: '5h', remaining_fraction: 1.5 },
            { id: 'negative', window: '5h', remaining_fraction: -0.1 },
            { id: 'missing', window: '5h' },
            { id: 'other', window: 'daily', remaining_fraction: 0.5 },
          ],
        },
      ]),
      NOW,
    ),
    {
      state: 'success',
      windows: [{ label: 'Gemini models · Limit', usedPercent: 50, resetsAt: null }],
      plan: null,
    },
  );
  // nothing metered is a reason, not a reading with no meters
  assert.deepEqual(antigravity.parseUsage(envelope([]), NOW), {
    state: 'unavailable',
    reason: 'Antigravity reported no plan limits for this account',
  });
});

test('a numeric reset in seconds or milliseconds is a real reset', () => {
  const at = Math.floor(NOW / 1000) + 3_600;
  const group = (reset: number) =>
    envelope([{ name: 'Gemini Models', buckets: [{ id: 'one', window: '5h', remaining_fraction: 0.5, reset_time: reset }] }]);
  const expected = [{ label: 'Gemini models · 5h', usedPercent: 50, resetsAt: at }];
  assert.deepEqual(antigravity.parseUsage(group(at), NOW)?.windows, expected);
  assert.deepEqual(antigravity.parseUsage(group(at * 1000), NOW)?.windows, expected);
});

test('another answer, a failed status or no usage command is not this reading', () => {
  for (const bad of [
    '',
    'no json',
    '{bad}',
    '} {',
    JSON.stringify({
      status: 'ERROR',
      command: { name: 'usage', data: { groups: [] } },
    }),
    JSON.stringify({
      status: 'SUCCESS',
      command: { name: 'models', data: { groups: [] } },
    }),
    JSON.stringify({ status: 'SUCCESS', command: 'usage' }),
    JSON.stringify({ status: 'SUCCESS' }),
  ])
    assert.equal(antigravity.parseUsage(bad, NOW), null, bad);
  // no groups or only unusable ones is a failed answer, not a reading with no meters
  const empty = {
    state: 'unavailable',
    reason: 'Antigravity reported no plan limits for this account',
  };
  assert.deepEqual(antigravity.parseUsage(JSON.stringify({ status: 'SUCCESS', command: { name: 'usage' } }), NOW), empty);
  assert.deepEqual(
    antigravity.parseUsage(
      JSON.stringify({
        status: 'SUCCESS',
        command: {
          name: 'usage',
          data: { groups: [null, 3, { name: 'x', buckets: 'y' }] },
        },
      }),
      NOW,
    ),
    empty,
  );
  assert.deepEqual(
    antigravity.parseUsage(JSON.stringify({ status: 'SUCCESS', command: { name: 'usage', data: { groups: 'none' } } }), NOW),
    empty,
  );
});

test('versions compare by major, minor and patch', () => {
  assert.deepEqual(antigravity.parsedVersion('1.5.18\n'), [1, 5, 18]);
  assert.deepEqual(antigravity.parsedVersion('agy 1.5.18'), [1, 5, 18]);
  assert.equal(antigravity.parsedVersion('dev'), null);
  assert.equal(antigravity.versionAtLeast([1, 1, 11], [1, 1, 11]), true);
  assert.equal(antigravity.versionAtLeast([1, 1, 10], [1, 1, 11]), false);
  assert.equal(antigravity.versionAtLeast([1, 2, 0], [1, 1, 11]), true);
  assert.equal(antigravity.versionAtLeast([2, 0, 0], [1, 1, 11]), true);
});

function binary(t: { after: (f: () => void) => void }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-usage-antigravity-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'agy');
  fs.writeFileSync(bin, 'v1');
  return bin;
}

/** A runner answering each argv: version, then usage. */
function runner(answers: Record<string, { code: number | null; output: string; timedOut?: boolean }>) {
  const calls: { argv: string[]; env: any; timeoutMs: number }[] = [];
  const run = async (argv: string[], o: any) => {
    calls.push({ argv, env: o.env, timeoutMs: o.timeoutMs });
    return { timedOut: false, ...answers[argv[1]] };
  };
  return { run, calls };
}
const ctx = (bin: string | null, run: any, home = HOME) => ({
  env: { PATH: '/bin' },
  home,
  now: () => NOW,
  fetch: null,
  bin,
  run,
});
const usageArgv = ['-p', '/usage', '--output-format', 'json', '--print-timeout', '20s'];

test('a sign-in is looked for without a prompt: token file, keychain attributes, or a locked keychain', async (t) => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-usage-antigravity-empty-'));
  t.after(() => fs.rmSync(empty, { recursive: true, force: true }));
  const answer =
    (code: number | null, timedOut = false) =>
    async () => ({ code, output: '', timedOut });
  assert.equal(await antigravity.signInPresence(ctx(null, null), 'darwin'), 'present');
  assert.equal(await antigravity.signInPresence(ctx(null, null, empty), 'linux'), 'unknown');
  assert.equal(await antigravity.signInPresence(ctx(null, null, empty), 'win32'), 'unknown');
  assert.equal(await antigravity.signInPresence(ctx(null, answer(44), empty), 'darwin'), 'absent');
  assert.equal(await antigravity.signInPresence(ctx(null, answer(0), empty), 'darwin'), 'present');
  assert.equal(await antigravity.signInPresence(ctx(null, answer(51), empty), 'darwin'), 'locked');
  assert.equal(await antigravity.signInPresence(ctx(null, answer(null, true), empty), 'darwin'), 'locked');
});

test('a read asks the version once per build, then usage without an update or a sign-in', async (t) => {
  antigravity.resetVersionCache();
  const bin = binary(t);
  const r = runner({
    '--version': { code: 0, output: '1.5.18\n' },
    '-p': { code: 0, output: sample() },
  });
  assert.equal((await antigravity.read(ctx(bin, r.run))).state, 'success');
  assert.equal((await antigravity.read(ctx(bin, r.run))).state, 'success');
  assert.deepEqual(
    r.calls.map((c) => [c.argv.slice(1), c.timeoutMs]),
    [
      [['--version'], 5000],
      [usageArgv, 30_000],
      [usageArgv, 30_000],
    ],
  );
  assert.deepEqual(r.calls[1].env, {
    PATH: '/bin',
    AGY_CLI_DISABLE_AUTO_UPDATE: 'true',
  });
  // an update changes the build: the version is asked again, and an old one never gets the usage command
  fs.writeFileSync(bin, 'v2 longer');
  const updated = runner({ '--version': { code: 0, output: '1.1.9\n' } });
  assert.equal((await antigravity.read(ctx(bin, updated.run))).state, 'unavailable');
  assert.deepEqual(
    updated.calls.map((c) => c.argv[1]),
    ['--version'],
  );
});

test('no binary, no version, an old version, a known sign-in and a failed read each say what they are', async (t) => {
  antigravity.resetVersionCache();
  const bin = binary(t);
  assert.deepEqual(await antigravity.read(ctx(null, null)), {
    state: 'unavailable',
    reason: "Antigravity isn't installed",
  });
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-usage-antigravity-empty-'));
  t.after(() => fs.rmSync(empty, { recursive: true, force: true }));
  const absent = {
    ...ctx(bin, runner({ 'find-generic-password': { code: 44, output: '' } }).run, empty),
    platform: 'darwin',
  };
  assert.deepEqual(await antigravity.read(absent), {
    state: 'unavailable',
    reason: 'Not signed in to Antigravity',
  });
  const locked = {
    ...ctx(bin, runner({ 'find-generic-password': { code: 51, output: '' } }).run, empty),
    platform: 'darwin',
  };
  assert.deepEqual(await antigravity.read(locked), {
    state: 'error',
    reason: 'Antigravity sign-in cannot be read now; unlock the keychain and refresh',
  });
  assert.deepEqual(await antigravity.read(ctx(bin, runner({ '--version': { code: 1, output: '' } }).run)), {
    state: 'error',
    reason: "Antigravity didn't answer --version",
  });
  assert.deepEqual(await antigravity.read(ctx(bin, runner({ '--version': { code: 0, output: '1.5.18', timedOut: true } }).run)), {
    state: 'error',
    reason: "Antigravity didn't answer --version",
  });
  antigravity.resetVersionCache();
  assert.deepEqual(await antigravity.read(ctx(bin, runner({ '--version': { code: 0, output: '1.1.9\n' } }).run)), {
    state: 'unavailable',
    reason: 'This Antigravity version cannot report plan usage; update Antigravity to see its plan limits',
  });
  antigravity.resetVersionCache();
  assert.deepEqual(await antigravity.read(ctx(bin, runner({ '--version': { code: 0, output: 'dev build' } }).run)), {
    state: 'error',
    reason: "Antigravity didn't answer --version",
  });
  // a binary the file system can't look at is still asked; its version just isn't remembered
  const gone = runner({
    '--version': { code: 0, output: '1.5.18\n' },
    '-p': { code: 0, output: envelope([]) },
  });
  assert.deepEqual(await antigravity.read(ctx(path.join(bin, 'missing'), gone.run)), {
    state: 'unavailable',
    reason: 'Antigravity reported no plan limits for this account',
  });
  antigravity.resetVersionCache();
  const version = { '--version': { code: 0, output: '1.5.18\n' } };
  assert.deepEqual(await antigravity.read(ctx(bin, runner({ ...version, '-p': { code: 0, output: '', timedOut: true } }).run)), {
    state: 'error',
    reason: "Antigravity didn't answer in time",
  });
  assert.deepEqual(
    await antigravity.read(
      ctx(
        bin,
        runner({
          ...version,
          '-p': {
            code: 1,
            output: 'Error: not signed in. Run agy and sign in first.',
          },
        }).run,
      ),
    ),
    { state: 'unavailable', reason: 'Not signed in to Antigravity' },
  );
  const failing = async (output: string) => antigravity.read(ctx(bin, runner({ ...version, '-p': { code: 2, output } }).run));
  // agy's own reason is shown instead of a generic failure
  assert.deepEqual(await failing('Error: server error'), { state: 'error', reason: 'Antigravity: server error' });
  assert.deepEqual(await failing('\n  \n'), { state: 'error', reason: 'The Antigravity usage request failed' });
  // the JSON envelope's error wins over the stderr preamble, even one holding `{"`, and its links are dropped
  assert.deepEqual(
    await failing(
      `Error: request {"model":"x"} failed\n${JSON.stringify({ status: 'ERROR', error: 'Quota down, see https://x.test/a?plt=SECRET now\nmore' })}`,
    ),
    { state: 'error', reason: 'Antigravity: Quota down, see [link] now' },
  );
  // links with no scheme carry tokens too, and a host name is not words
  assert.deepEqual(await failing('Error: see accounts.google.com/v3/signin/continue?plt=TOKEN or www.x.test'), {
    state: 'error',
    reason: 'Antigravity: see [link] or [link]',
  });
  assert.deepEqual(await failing('Error: connection refused (login.googleapis.com)'), {
    state: 'error',
    reason: 'Antigravity: connection refused [link]',
  });
  // "not eligible" alone is not the account check
  assert.deepEqual(await failing('Error: model x is not eligible for this tier'), {
    state: 'error',
    reason: 'Antigravity: model x is not eligible for this tier',
  });
  // an envelope with no error, or a brace line that isn't JSON, falls back to the plain output
  assert.deepEqual(await failing('Error: boom\n{"status":"ERROR"}'), { state: 'error', reason: 'Antigravity: boom' });
  assert.deepEqual(await failing('Error: bad\n{"x'), { state: 'error', reason: 'Antigravity: bad' });
  const long = await failing(`Error: ${'x'.repeat(300)}`);
  assert.equal(long.state === 'error' && long.reason.length, 'Antigravity: '.length + 200);
  assert.ok(long.state === 'error' && long.reason.endsWith('…'));
  // the cut never splits an emoji in half
  assert.deepEqual(await failing(`${'x'.repeat(198)}😀😀`), {
    state: 'error',
    reason: `Antigravity: ${'x'.repeat(198)}…`,
  });
  // an account Google wants verified (agy 1.5.21's own answer) needs the user, so asking again won't help
  const eligibility =
    'Eligibility check failed: Your current account is not eligible for Antigravity. Verify your account to continue.\n\n' +
    'Alternatively, try signing in with another personal Google account.\n\n' +
    'Please verify your account in your browser to continue:\nhttps://accounts.google.com/v3/signin/continue?plt=TOKEN';
  const verify = {
    state: 'unavailable',
    reason: 'Google asks you to verify this account for Antigravity; run agy in a terminal to continue',
  };
  assert.deepEqual(await failing(`Error: ${eligibility}\n${JSON.stringify({ status: 'ERROR', error: eligibility })}`), verify);
  // each phrase alone is enough, and it wins over a sign-in hint in the same answer
  assert.deepEqual(await failing('Error: Eligibility check failed.'), verify);
  assert.deepEqual(await failing('Error: Verify your account, then sign in again.'), verify);
  assert.deepEqual(await antigravity.read(ctx(bin, runner({ ...version, '-p': { code: 0, output: 'hello' } }).run)), {
    state: 'error',
    reason: "Antigravity's usage answer wasn't understood",
  });
});
