// Muse's plan usage reader (electron/harness/planUsage/muse.cjs): `usage --json` only once `--help` lists it, with no
// self-update or sign-in, and its schemaVersion 1 answer as windows or the reason it has none.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const muse = createRequire(import.meta.url)('../electron/harness/planUsage/muse.cjs');
const NOW = Date.parse('2026-11-29T12:00:00Z');
const RESET = NOW + 3_600_000;
const HELP =
  '\u001b[1mUsage:\u001b[0m muse [command]\n\nCommands:\n  acp       Run as an agent\n  usage     Show allowance\n\nOptions:\n  --help\n';
const answer = (allowance: unknown, extra: Record<string, unknown> = {}) => JSON.stringify({ schemaVersion: 1, allowance, ...extra });

test('help lists usage only among its commands', () => {
  assert.equal(muse.helpListsUsage(HELP), true);
  assert.equal(muse.helpListsUsage('Commands:\n  usage\n'), true);
  assert.equal(muse.helpListsUsage('Commands:\n  acp  Run\nOptions:\n  usage  not a command\n'), false);
  assert.equal(muse.helpListsUsage('Usage: muse usage'), false);
});

test('usage --json as windows, its tier as the plan, and the reasons it reports none', () => {
  assert.deepEqual(
    muse.parseUsage(
      `warn: old config\n${answer({ window: { usedPercent: 130, resetsAtMs: RESET }, weekly: { usedPercent: 20 }, tier: 'Pro' })}\n`,
      NOW,
    ),
    {
      state: 'success',
      windows: [
        { label: '5h', usedPercent: 100, resetsAt: RESET / 1000 },
        { label: 'Weekly', usedPercent: 20, resetsAt: null },
      ],
      plan: 'Pro',
    },
  );
  assert.deepEqual(muse.parseUsage(answer({ weekly: { usedPercent: 5 } }), NOW), {
    state: 'success',
    windows: [{ label: 'Weekly', usedPercent: 5, resetsAt: null }],
    plan: null,
  });
  assert.deepEqual(muse.parseUsage(answer(null, { reason: 'api_key' }), NOW), {
    state: 'unavailable',
    reason: 'Muse is signed in with an API key, which has no plan limits',
  });
  assert.deepEqual(muse.parseUsage(answer(null, { reason: 'no_allowance' }), NOW), {
    state: 'unavailable',
    reason: 'This Muse account has no subscription allowance',
  });
  assert.deepEqual(muse.parseUsage(answer({}, { reason: 'server_sent_no_usage' }), NOW), {
    state: 'unavailable',
    reason: 'Muse reported no subscription allowance',
  });
  for (const bad of [
    '',
    'no json',
    '{bad}',
    '} {',
    JSON.stringify({ schemaVersion: 2, allowance: null }),
    JSON.stringify({ schemaVersion: 1 }),
    answer(3),
    answer({ window: { usedPercent: -1 } }),
    answer({ weekly: { usedPercent: 'x' } }),
    answer({ window: 'x' }),
  ])
    assert.equal(muse.parseUsage(bad, NOW), null, bad);
});

function binary(t: { after: (f: () => void) => void }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-usage-muse-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'muse');
  fs.writeFileSync(bin, 'v1');
  return bin;
}

/** A runner answering by argv: help, then usage. */
function runner(answers: Record<string, { code: number | null; output: string; timedOut?: boolean }>) {
  const calls: { argv: string[]; env: any; timeoutMs: number }[] = [];
  const run = async (argv: string[], o: any) => {
    calls.push({ argv, env: o.env, timeoutMs: o.timeoutMs });
    return { timedOut: false, ...answers[argv[1]] };
  };
  return { run, calls };
}
const ctx = (bin: string | null, run: any) => ({ env: { PATH: '/bin' }, home: '/h', now: () => NOW, fetch: null, bin, run });

test('a read runs help once per binary, then usage with no update or sign-in, within its deadlines', async (t) => {
  muse.resetHelpCache();
  const bin = binary(t);
  const r = runner({ '--help': { code: 0, output: HELP }, usage: { code: 0, output: answer({ weekly: { usedPercent: 10 } }) } });
  assert.equal((await muse.read(ctx(bin, r.run))).state, 'success');
  assert.equal((await muse.read(ctx(bin, r.run))).state, 'success');
  assert.deepEqual(
    r.calls.map((c) => [c.argv.slice(1).join(' '), c.timeoutMs]),
    [
      ['--help', 2000],
      ['usage --json', 6000],
      ['usage --json', 6000],
    ],
  );
  assert.deepEqual(r.calls[1].env, { PATH: '/bin', MUSE_NO_AUTO_UPDATE: '1', MUSE_LOGIN: '0', MUSE_LAUNCHER_INSTALL: '0' });
  // the binary changed (an update): help is asked again
  fs.writeFileSync(bin, 'v2 longer');
  await muse.read(ctx(bin, r.run));
  assert.equal(r.calls.filter((c) => c.argv[1] === '--help').length, 2);
});

test('an old Muse without usage is never sent it; a missing binary, a silent help or usage, signed out and a bad answer are said', async (t) => {
  muse.resetHelpCache();
  const bin = binary(t);
  assert.deepEqual(await muse.read(ctx(null, null)), { state: 'unavailable', reason: "Muse isn't installed" });
  const old = runner({ '--help': { code: 0, output: 'Commands:\n  acp  Run\n' } });
  assert.deepEqual(await muse.read(ctx(bin, old.run)), {
    state: 'unavailable',
    reason: 'This Muse version has no usage command; update Muse to see its plan limits',
  });
  assert.deepEqual(
    old.calls.map((c) => c.argv[1]),
    ['--help'],
  );
  muse.resetHelpCache();
  assert.deepEqual(await muse.read(ctx(bin, runner({ '--help': { code: 1, output: '' } }).run)), {
    state: 'error',
    reason: "Muse didn't answer --help",
  });
  assert.deepEqual(await muse.read(ctx(bin, runner({ '--help': { code: 0, output: HELP, timedOut: true } }).run)), {
    state: 'error',
    reason: "Muse didn't answer --help",
  });
  const help = { code: 0, output: HELP };
  assert.deepEqual(await muse.read(ctx(bin, runner({ '--help': help, usage: { code: null, output: '', timedOut: true } }).run)), {
    state: 'error',
    reason: "Muse didn't answer in time",
  });
  assert.deepEqual(
    await muse.read(ctx(bin, runner({ '--help': help, usage: { code: 1, output: 'not logged in: run `muse login` first' } }).run)),
    {
      state: 'unavailable',
      reason: 'Not signed in to Muse',
    },
  );
  assert.deepEqual(await muse.read(ctx(bin, runner({ '--help': help, usage: { code: 2, output: 'server error' } }).run)), {
    state: 'error',
    reason: 'The Muse usage request failed',
  });
  assert.deepEqual(await muse.read(ctx(bin, runner({ '--help': help, usage: { code: 0, output: 'hello' } }).run)), {
    state: 'error',
    reason: "Muse's usage answer wasn't understood",
  });
  // a binary that can't be looked at asks help every time
  muse.resetHelpCache();
  const gone = runner({ '--help': help, usage: { code: 0, output: answer({ weekly: { usedPercent: 1 } }) } });
  await muse.read(ctx(path.join(bin, 'missing'), gone.run));
  await muse.read(ctx(path.join(bin, 'missing'), gone.run));
  assert.equal(gone.calls.filter((c) => c.argv[1] === '--help').length, 2);
});
