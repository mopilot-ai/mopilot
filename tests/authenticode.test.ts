// A Windows program's Authenticode signature (electron/platform/authenticode.cjs), which the updater and the Chrome extension's native host rely on, over a scripted PowerShell.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { authenticode } = require('../electron/platform/authenticode.cjs');
const { system32 } = require('../electron/platform/windowsTools.cjs');

const SIGNER = 'CN=MoPilot LLC, O=MoPilot LLC, C=US';

/** A PowerShell that answers `answer`; `ran`: each start's program, script and options. */
function powershell(answer: string | Error) {
  const ran: { cmd: string; script: string; o: any }[] = [];
  const run = (cmd: string, args: string[], o: any, cb: (e: Error | null, out?: string) => void) => {
    ran.push({ cmd, script: args.at(-1) as string, o });
    return answer instanceof Error ? cb(answer) : cb(null, answer);
  };
  return { run, ran };
}

test('each file’s status and signer come back in order, and a quote in a path stays inside its PowerShell literal', async () => {
  const ps = powershell(`Valid|${SIGNER}\r\nNotSigned|\r\n`);
  assert.deepEqual(await authenticode(["C:\\Users\\O'Neil\\setup.exe", 'C:\\app.exe'], ps), [
    { status: 'Valid', subject: SIGNER },
    { status: 'NotSigned', subject: '' },
  ]);
  assert.match(ps.ran[0].script, /-LiteralPath 'C:\\Users\\O''Neil\\setup\.exe'; .* -LiteralPath 'C:\\app\.exe'; /);
});

test('an answer that isn’t one line for each file is no signature, and the error says whose', async () => {
  const files = ['C:\\setup.exe', 'C:\\app.exe'];
  const reads = (answer: string | Error, o = {}) => authenticode(files, { ...powershell(answer), ...o });
  await assert.rejects(reads(new Error('timed out')), /^Error: Could not read the update's signature: timed out$/);
  await assert.rejects(reads('Valid|x'), /^Error: Could not read the update's signature\.$/);
  await assert.rejects(reads('Valid|x\nnonsense', { what: "the browser's" }), /^Error: Could not read the browser's signature\.$/);
});

test('Windows’ own PowerShell reads it, with its own modules whatever started MoPilot, for as long as the caller waits', async (t) => {
  const had = process.env.PSModulePath;
  t.after(() => (had === undefined ? delete process.env.PSModulePath : (process.env.PSModulePath = had)));
  process.env.PSModulePath = 'C:\\Program Files\\PowerShell\\7\\Modules';
  const ps = powershell(`Valid|${SIGNER}`);
  await authenticode(['C:\\app.exe'], ps);
  await authenticode(['C:\\app.exe'], { ...ps, timeout: 5 });
  const [{ cmd, o }] = ps.ran;
  assert.equal(cmd, system32(['WindowsPowerShell', 'v1.0', 'powershell.exe']));
  assert.deepEqual([o.windowsHide, 'PSModulePath' in o.env, o.env.PATH], [true, false, process.env.PATH]);
  assert.deepEqual(
    ps.ran.map((r) => r.o.timeout),
    [60_000, 5],
  );
});
