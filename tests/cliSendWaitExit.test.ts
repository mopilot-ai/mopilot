// What `mopilot chat send --wait` ends the program with (host/src/appCli.mjs): a code per outcome that says whether sending again is safe, the real program run against a stand-in endpoint.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { main, WAIT_SECONDS } from '../host/src/appCli.mjs';
import { controller, waiting, run, end } from './support/cli-wait.ts';

/** A stand-in for the app's endpoint: it welcomes, reads the command and does what `answer` says with the connection. */
async function endpointApp(t: { after: (fn: () => void) => void }, answer: (socket: net.Socket) => void, welcome = true, hello = '') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-exit-'));
  const address = path.join(dir, 's.sock');
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
    let lines = 0;
    socket.on('data', () => {
      lines += 1;
      if (lines === 1 && hello) socket.write(`${hello}\n`);
      else if (lines === 1 && welcome) socket.write(`${JSON.stringify({ type: 'welcome' })}\n`);
      else if (lines === 2) answer(socket);
    });
  });
  await new Promise<void>((resolve) => server.listen(address, resolve));
  const file = path.join(dir, 'endpoint.json');
  fs.writeFileSync(file, JSON.stringify({ address, token: 't', pid: process.pid }));
  t.after(() => {
    for (const s of sockets) s.destroy();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return file;
}

/** Runs the real `mopilot` program against that endpoint: its exit code and `--json` answer. */
const mopilot = (endpoint: string, ...argv: string[]) =>
  new Promise<{ exit: number; out: any }>((resolve) => {
    execFile(
      process.execPath,
      [fileURLToPath(new URL('../host/bin/mopilot.mjs', import.meta.url)), ...argv, '--json'],
      { env: { ...process.env, MOPILOT_CLI_ENDPOINT: endpoint }, timeout: 60_000 },
      (error, stdout) => resolve({ exit: Number(error?.code ?? 0), out: stdout ? JSON.parse(stdout) : null }),
    );
  });

const fails = (code: string) => (socket: net.Socket) =>
  void socket.write(`${JSON.stringify({ id: 1, ok: false, error: { code, message: code } })}\n`);

test('the mopilot program exits by what a wait came to, so a script knows whether sending again is safe', {
  skip: process.platform === 'win32',
}, async (t) => {
  const send = ['chat', 'send', 'c1', '--wait', 'go'];
  const done = await endpointApp(t, (s) => void s.write(`${JSON.stringify({ id: 1, ok: true, result: { reply: 'Done.' } })}\n`));
  assert.equal((await mopilot(done, ...send)).exit, 0);
  for (const [outcome, exit] of [
    ['turn_not_finished', 1],
    ['turn_cut_off', 1],
    ['turn_failed', 1],
    ['wait_unsupported', 1],
    ['still_queued', 21],
    ['not_started', 21],
    ['joined_turn', 21],
    ['turn_shared', 21],
    ['awaiting_approval', 22],
  ] as const) {
    const ran = await mopilot(await endpointApp(t, fails(outcome)), ...send);
    assert.deepEqual([ran.exit, ran.out.error.code], [exit, outcome]);
  }
  // an approval left open, from the wait itself to the program's exit
  const h = controller();
  const asking = await endpointApp(t, (socket) => {
    const ask = () => {
      h.state.approvals = [{ id: 1 }];
      end(h, true)();
    };
    waiting(h, [run(h), ask]).result.catch((error: any) => fails(error.code)(socket));
  });
  assert.equal((await mopilot(asking, ...send)).exit, 22);
  // the time runs out, or the app goes, after it took the message
  const silent = await mopilot(await endpointApp(t, () => {}), ...send, '--timeout', '1');
  assert.deepEqual([silent.exit, silent.out.error.code], [21, 'timeout']);
  assert.equal(silent.out.error.message, "The message was sent; the turn may still be running. Don't resend.");
  const gone = await mopilot(await endpointApp(t, (s) => void s.destroy()), ...send);
  assert.deepEqual([gone.exit, gone.out.error.code], [21, 'closed']);
  const garbled = await mopilot(await endpointApp(t, (s) => void s.write('not json\n')), ...send);
  assert.deepEqual([garbled.exit, garbled.out.error.code], [21, 'bad_reply']);
  // before the app takes the message nothing was sent; without --wait the codes are as they were
  const never = await mopilot(await endpointApp(t, () => {}, false), ...send, '--timeout', '1');
  assert.deepEqual([never.exit, never.out.error.message], [20, 'MoPilot did not answer in time. Nothing was sent.']);
  // the general codes stay what they were, with or without --wait: usage, not running, refused
  assert.equal((await mopilot(done, 'chat', 'send', '--wait')).exit, 2);
  assert.equal((await mopilot('/nowhere/endpoint.json', ...send)).exit, 3);
  const refusing = await endpointApp(t, () => {}, false, JSON.stringify({ type: 'error', error: { code: 'unauthorized', message: 'no' } }));
  assert.equal((await mopilot(refusing, ...send)).exit, 4);
  const plain = await mopilot(await endpointApp(t, fails('still_queued')), 'chat', 'send', 'c1', 'go');
  assert.equal(plain.exit, 1);
});

test('a wait gives up after 30 minutes unless --timeout says otherwise, 0 meaning never', async () => {
  const asked: unknown[] = [];
  const run1 = (...argv: string[]) =>
    main({
      argv,
      env: {},
      stdout: { write: () => {} },
      stderr: { write: () => {} },
      endpoint: () => ({ address: 'a', token: 't' }),
      send: (async (_e: unknown, _c: unknown, _a: unknown, o: unknown) => (asked.push(o), {})) as any,
    });
  await run1('chat', 'send', 'c1', '--wait', 'go');
  await run1('chat', 'send', 'c1', '--wait', '--timeout', '0', 'go');
  await run1('chat', 'send', 'c1', '--wait', '--timeout', '5', 'go');
  await run1('chat', 'send', 'c1', 'go');
  assert.deepEqual(asked, [
    { timeoutMs: WAIT_SECONDS * 1000, wait: true },
    { timeoutMs: null, wait: true },
    { timeoutMs: 5000, wait: true },
    { timeoutMs: null },
  ]);
});
