// Two real Host sockets and paired owner proofs for a terminal migration, with only the SSH process boundary substituted.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { test } from 'node:test';
import { main } from '../host/src/cli.mjs';
import { momoMoveCommand } from '../host/src/momoMoveCommand.mjs';
import { createMomoMove } from '../host/src/momoMove.mjs';
import { encodeBinary } from '../shared/host/frames.mjs';
import { deferred } from './support/async-scenarios.ts';
import { waitFor } from './support/waitFor.ts';
import { A, B, host, studio } from './support/host/momoMoveWorld.ts';
import { servedHost } from './support/hostClientsWorld.ts';

type Mode = 'normal' | 'drop-commit' | 'drop-copy' | 'drop-discard';

async function fixture(t: Parameters<typeof studio>[0], targetAccount = 'a1') {
  const source = await studio(t);
  const target = await host(t, B, { granted: false });
  await target.home.grant({ account: targetAccount, features: ['momo'] });
  const from = await servedHost(t, { momo: source.home });
  const to = await servedHost(t, { momo: target.home });
  let mode: Mode = 'normal';
  const spawnRemote = (bin: string, args: string[]) => {
    assert.equal(bin, 'ssh');
    assert.deepEqual(args, ['-T', '-o', 'ConnectTimeout=20', '--', 'my-mini', 'mopilot-host', 'move-momo', '--target-protocol']);
    const stdin = new PassThrough();
    const wire = new PassThrough();
    const stdout = new PassThrough();
    const closed = Object.assign(new EventEmitter(), { stdin, stdout, exitCode: null as number | null, kill: () => stdin.end() });
    // Each pipe carries exactly the production bytes. Drop one answer, not the step itself, to model a broken SSH connection.
    let step = '';
    stdin.on('data', (chunk) => {
      const message = JSON.parse(chunk.toString('utf8'));
      step = message.op ?? 'connect';
    });
    wire.on('data', (chunk) => {
      if (
        (mode === 'drop-commit' && step === 'commit') ||
        (mode === 'drop-copy' && step === 'receive') ||
        (mode === 'drop-discard' && step === 'discard')
      ) {
        mode = 'normal';
        stdout.end();
        stdin.end();
      } else if (!stdout.writableEnded) stdout.write(chunk);
    });
    const end = (code: number) => {
      closed.exitCode = code;
      if (!stdout.writableEnded) stdout.end();
      closed.emit('close', code);
    };
    void momoMoveCommand({
      args: ['--target-protocol'],
      paths: to.paths,
      stdin,
      out: (line) => wire.write(`${line}\n`),
      err: assert.fail,
      spawnFn: spawn,
    }).then(end, () => end(1));
    return closed;
  };
  const run = async (args: string[] = [], codes?: string[]) => {
    const out: string[] = [];
    const err: string[] = [];
    const [first, second] = codes ?? [from.pairing.issueCode(), to.pairing.issueCode()];
    const exit = await main(['move-momo', 'my-mini', ...args, '--data-dir', from.paths.dataDir], {
      stdin: Readable.from([`${first}\n${second}\n`]),
      out: (s) => out.push(s),
      err: (s) => err.push(s),
      spawnFn: spawnRemote as unknown as typeof spawn,
    });
    const moveId = out.find((s) => s.startsWith('MoMo move '))?.split(' ')[2];
    return { exit, out, err, moveId };
  };
  return { from, to, source, target, run, fault: (value: Mode) => void (mode = value) };
}

test('a valid pairing on a target with a different MoMo account cannot take the source data', async (t) => {
  const w = await fixture(t, 'other-account');
  const result = await w.run();
  assert.equal(result.exit, 1);
  assert.match(result.err.join('\n'), /same MoMo account/);
  assert.equal(w.target.home.stamp(), null);
  assert.deepEqual(w.source.home.stamp(), { homeId: A.homeId, leaseEpoch: 1 });
  assert.match(JSON.stringify(await w.source.home.memory({ op: 'list' })), /Lives in Berlin/);
});

test('the terminal moves an existing home directly, preserving notes and advancing the lease', async (t) => {
  const { run, source, target, from, to } = await fixture(t);
  const result = await run();
  assert.equal(result.exit, 0, result.err.join('\n'));
  assert.equal(source.home.stamp(), null);
  assert.deepEqual(target.home.stamp(), { homeId: B.homeId, leaseEpoch: 2 });
  assert.match(JSON.stringify(await target.home.memory({ op: 'list' })), /Lives in Berlin/);
  assert.equal(source.home.status().home.movedTo.homeId, B.homeId);
  await waitFor(() => from.pairing.list().length === 0 && to.pairing.list().length === 0, 'the two temporary owner pairings to leave');
  assert.deepEqual(fs.readdirSync(path.join(from.paths.configDir, 'momo-moves')), []);
});

for (const fault of ['drop-commit', 'drop-copy'] as const) {
  test(`a closed SSH connection after ${fault} settles on the target’s signed answer`, async (t) => {
    const w = await fixture(t);
    w.fault(fault);
    const first = await w.run();
    assert.equal(first.exit, 1);
    assert.ok(first.moveId);
    assert.match(first.err.join('\n'), /--recover/);
    assert.equal(w.source.home.status().home.state, 'moving');
    assert.equal(w.source.home.stamp(), null, 'the old Host must not resume merely because SSH broke');
    const settled = await w.run(['--recover', first.moveId]);
    assert.equal(settled.exit, 0, settled.err.join('\n'));
    if (fault === 'drop-commit') {
      assert.equal(w.target.home.stamp()?.leaseEpoch, 2);
      assert.equal(w.source.home.status().home.movedTo.homeId, B.homeId);
    } else {
      assert.equal(w.target.home.stamp(), null);
      assert.deepEqual(w.source.home.stamp(), { homeId: A.homeId, leaseEpoch: 1 });
    }
  });
}

test('a target without its own owner pairing refuses before pausing the source', async (t) => {
  const w = await fixture(t);
  const result = await w.run([], [w.from.pairing.issueCode(), 'BAD-CODE']);
  assert.equal(result.exit, 1);
  assert.equal(result.moveId, undefined);
  assert.equal(w.source.home.stamp()?.leaseEpoch, 1);
  assert.equal(w.target.home.stamp(), null);
  assert.equal(w.from.pairing.list().length, 0, 'the temporary source owner was removed');
});

test('a sealed move survives a lost offer, and an explicit reclaim cannot be redirected to a different identity', async (t) => {
  const w = await fixture(t);
  w.fault('drop-copy');
  const first = await w.run();
  assert.equal(first.exit, 1);
  assert.ok(first.moveId);
  // The restarted target has a disk but no in-memory offer or one-time signing key.
  w.target.home.move = createMomoMove({ home: w.target.home });
  const recover = await w.run(['--recover', first.moveId]);
  assert.equal(recover.exit, 1);
  assert.equal(w.source.home.stamp(), null);
  const journal = path.join(w.from.paths.configDir, 'momo-moves', `${first.moveId}.json`);
  const saved = fs.readFileSync(journal, 'utf8');
  fs.writeFileSync(journal, JSON.stringify({ ...JSON.parse(saved), to: 'a'.repeat(32) }));
  const wrong = await w.run(['--reclaim', first.moveId]);
  assert.equal(wrong.exit, 1);
  assert.match(wrong.err.join('\n'), /not the Host that began this move/);
  assert.equal(w.source.home.stamp(), null);
  fs.writeFileSync(journal, saved);
  const reclaim = await w.run(['--reclaim', first.moveId]);
  assert.equal(reclaim.exit, 0, reclaim.err.join('\n'));
  assert.deepEqual(w.source.home.stamp(), { homeId: A.homeId, leaseEpoch: 3 });
  assert.equal(w.target.home.stamp(), null);
});

test('even an explicit reclaim cannot resume the source on a missing target answer', async (t) => {
  const w = await fixture(t);
  w.fault('drop-copy');
  const first = await w.run();
  assert.ok(first.moveId);
  w.fault('drop-discard');
  const lost = await w.run(['--reclaim', first.moveId]);
  assert.equal(lost.exit, 1);
  assert.equal(w.source.home.stamp(), null);
  assert.equal(w.source.home.status().home.leaseEpoch, 1);
  const retry = await w.run(['--recover', first.moveId]);
  assert.equal(retry.exit, 0, retry.err.join('\n'));
  assert.equal(w.source.home.stamp()?.leaseEpoch, 1, 'a signed discard needs no lease bump');
});

test('invalid SSH destinations and unknown recovery IDs fail before starting either Host operation', async (t) => {
  const w = await fixture(t);
  const err: string[] = [];
  const run = (args: string[]) =>
    momoMoveCommand({
      args,
      paths: w.from.paths,
      stdin: Readable.from([]),
      out: assert.fail,
      err: (line) => err.push(line),
      spawnFn: () => assert.fail('SSH must not start'),
    });
  assert.equal(await run(['-oProxyCommand=whoami']), 1);
  assert.match(err.pop() ?? '', /Usage/);
  assert.equal(await run([]), 1);
  assert.match(err.pop() ?? '', /Usage/);
  assert.equal(await run(['my-mini', '--recover', 'unrecorded-id']), 1);
  assert.match(err.pop() ?? '', /no readable record/);
  assert.equal(w.source.home.stamp()?.leaseEpoch, 1);
});

test('a malformed common CLI option cannot dispatch a move or spawn SSH', async (t) => {
  const w = await fixture(t);
  for (const flag of ['--data-dir', '--method', '--manifest']) {
    const err: string[] = [];
    assert.equal(
      await main(['move-momo', 'my-mini', flag], {
        home: w.from.paths.dataDir,
        stdin: Readable.from([]),
        out: assert.fail,
        err: (line) => err.push(line),
        spawnFn: () => assert.fail('invalid arguments must not start SSH'),
      }),
      1,
    );
    assert.match(err.at(-1)!, /Usage: mopilot-host <serve/);
  }
  const err: string[] = [];
  assert.equal(
    await main(['move-momo', 'my-mini', '--method', 'host.status', '--manifest', 'unused.json', '--data-dir', w.from.paths.dataDir], {
      stdin: Readable.from([]),
      out: assert.fail,
      err: (line) => err.push(line),
      spawnFn: () => assert.fail('a move without the two codes must not start SSH'),
    }),
    1,
  );
  assert.match(err.at(-1)!, /Both pairing codes are required/);
});

test('the target terminal rejects a source-only operation and does not expose the Host protocol', async (t) => {
  const w = await fixture(t);
  const run = async (stdin: NodeJS.ReadableStream) => {
    const replies: any[] = [];
    const code = await momoMoveCommand({
      args: ['--target-protocol'],
      paths: w.from.paths,
      stdin,
      out: (line) => replies.push(JSON.parse(line)),
      err: assert.fail,
      spawnFn: () => assert.fail('the target does not open another SSH connection'),
    });
    return { code, replies };
  };
  t.mock.method(os, 'hostname', () => '  ');
  const code = w.from.pairing.issueCode();
  const result = await run(Readable.from([`${JSON.stringify({ code })}\n`, '{"op":"begin","moveId":"move-12345"}\n']));
  assert.equal(result.code, 0);
  assert.equal(result.replies[0].ok, true);
  assert.equal(result.replies[0].result.name, 'Target Host');
  assert.deepEqual(result.replies[1], { ok: false, message: 'That is not a target-side move step.' });
  assert.equal(w.source.home.stamp()?.leaseEpoch, 1);
  assert.deepEqual(await run(Readable.from([encodeBinary({}, Buffer.from('not a command'))])), { code: 1, replies: [] });
  assert.deepEqual(await run(Readable.from(['{"op":"offer"}\n'])), {
    code: 1,
    replies: [{ ok: false, message: 'A target pairing code is required.' }],
  });
});

test('if retiring the temporary owner is refused, a signed move still finishes', async (t) => {
  const w = await fixture(t);
  const remove = t.mock.method(w.from.pairing, 'remove', () => {
    throw new Error('the source stopped writing its pairing table');
  });
  const result = await w.run();
  assert.equal(result.exit, 0, result.err.join('\n'));
  assert.equal(remove.mock.callCount(), 1);
  assert.equal(w.source.home.stamp(), null);
  assert.equal(w.target.home.stamp()?.leaseEpoch, 2);
  assert.deepEqual(fs.readdirSync(path.join(w.from.paths.configDir, 'momo-moves')), []);
});

test('a corrupt or wrong-source recovery journal does not contact the target', async (t) => {
  const w = await fixture(t);
  const id = 'move-source-pin';
  const dir = path.join(w.from.paths.configDir, 'momo-moves');
  fs.mkdirSync(dir, { recursive: true });
  const journal = path.join(dir, `${id}.json`);
  fs.writeFileSync(journal, 'null');
  const invalid = await w.run(['--recover', id]);
  assert.match(invalid.err.join('\n'), /no readable record/);
  assert.equal(invalid.moveId, undefined);
  fs.writeFileSync(journal, JSON.stringify({ from: 'a'.repeat(32), to: 'b'.repeat(32) }));
  const wrong = await w.run(['--recover', id]);
  assert.match(wrong.err.join('\n'), /source Host is not the one/);
  assert.equal(wrong.moveId, undefined);
  assert.equal(w.source.home.stamp()?.leaseEpoch, 1);
  assert.equal(w.target.home.stamp(), null);
});

test('missing input or a Host that is no longer home refuses before opening SSH', async (t) => {
  const w = await fixture(t);
  const err: string[] = [];
  const run = (stdin: NodeJS.ReadableStream | null) =>
    momoMoveCommand({
      args: ['my-mini'],
      paths: w.to.paths,
      stdin,
      out: assert.fail,
      err: (line) => err.push(line),
      spawnFn: () => assert.fail('SSH must not start'),
    });
  assert.equal(await run(null), 1);
  assert.match(err.pop()!, /Usage/);
  assert.equal(await run(Readable.from([`${w.to.pairing.issueCode()}\n`])), 1);
  assert.match(err.pop()!, /Both pairing codes are required/);
  assert.equal(await run(Readable.from([`${w.to.pairing.issueCode()}\nother-code\n`])), 1);
  assert.match(err.pop()!, /MoMo is not running on this source Host/);
  assert.equal(w.source.home.stamp()?.leaseEpoch, 1);
});

test('the source stays home when SSH returns no target identity, a malformed one or its own', async (t) => {
  const w = await fixture(t);
  for (const [result, reason] of [
    [{ ok: false }, /target Host refused/],
    [{ ok: true }, /valid MoPilot Host identity/],
    [{ ok: true, result: { homeId: 'not-a-host', name: 'Target' } }, /valid MoPilot Host identity/],
    [{ ok: true, result: { homeId: 'b'.repeat(32) } }, /valid MoPilot Host identity/],
    [{ ok: true, result: { homeId: w.from.pairing.hostId(), name: 'Same machine' } }, /destination is this Host/],
  ] as const) {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const child = Object.assign(new EventEmitter(), { stdin, stdout, exitCode: null, kill: () => stdin.end() });
    stdin.once('data', () => stdout.end(`${JSON.stringify(result)}\n`));
    stdin.once('finish', () => setImmediate(() => child.emit('close', 0)));
    const err: string[] = [];
    assert.equal(
      await momoMoveCommand({
        args: ['my-mini'],
        paths: w.from.paths,
        stdin: Readable.from([`${w.from.pairing.issueCode()}\nunused-code\n`]),
        out: assert.fail,
        err: (line) => err.push(line),
        spawnFn: (() => child) as unknown as typeof spawn,
      }),
      1,
    );
    assert.match(err.at(-1)!, reason);
    assert.equal(w.source.home.stamp()?.leaseEpoch, 1);
  }
});

test('an SSH executable that cannot start does not pause the source', async (t) => {
  const w = await fixture(t);
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const kill = t.mock.fn(() => stdin.end());
  const child = Object.assign(new EventEmitter(), { stdin, stdout, exitCode: null, kill });
  const err: string[] = [];
  stdin.once('finish', () => setImmediate(() => child.emit('close', 1)));
  const spawnFailed = (() => {
    queueMicrotask(() => {
      child.emit('error', new Error('spawn ssh ENOENT'));
      stdout.end();
    });
    return child;
  }) as unknown as typeof spawn;
  assert.equal(
    await momoMoveCommand({
      args: ['my-mini'],
      paths: w.from.paths,
      stdin: Readable.from([`${w.from.pairing.issueCode()}\nunused-code\n`]),
      out: assert.fail,
      err: (line) => err.push(line),
      spawnFn: spawnFailed,
    }),
    1,
  );
  assert.match(err.at(-1)!, /did not answer over SSH/);
  assert.equal(stdin.writableEnded, true);
  assert.equal(kill.mock.callCount(), 0, 'there was no running process to stop');
  assert.equal(w.source.home.stamp()?.leaseEpoch, 1);
  assert.equal(w.target.home.stamp(), null);
});

test('the terminal reports a plain refusal even when the SSH adapter throws a non-Error value', async (t) => {
  const w = await fixture(t);
  const err: string[] = [];
  const result = await momoMoveCommand({
    args: ['my-mini'],
    paths: w.from.paths,
    stdin: Readable.from([`${w.from.pairing.issueCode()}\nunused-code\n`]),
    out: assert.fail,
    err: (line) => err.push(line),
    spawnFn: () => {
      throw null;
    },
  });
  assert.equal(result, 1);
  assert.equal(err.at(-1), 'The MoMo move did not finish.');
  assert.equal(w.source.home.stamp()?.leaseEpoch, 1);
});

test('an SSH process that never answers is stopped and the source remains active', async (t) => {
  const w = await fixture(t);
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const asked = deferred<void>();
  const kill = t.mock.fn(() => {
    stdout.end();
    stdin.end();
  });
  const child = Object.assign(new EventEmitter(), { stdin, stdout, exitCode: null, kill });
  const err: string[] = [];
  stdin.once('data', () => asked.resolve());
  stdin.once('finish', () => setImmediate(() => child.emit('close', 0)));
  const running = momoMoveCommand({
    args: ['my-mini'],
    paths: w.from.paths,
    stdin: Readable.from([`${w.from.pairing.issueCode()}\nunused-code\n`]),
    out: assert.fail,
    err: (line) => err.push(line),
    spawnFn: (() => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      return child;
    }) as unknown as typeof spawn,
  });
  await asked.promise;
  t.mock.timers.tick(50_000);
  assert.equal(await running, 1);
  assert.equal(kill.mock.callCount(), 1);
  assert.match(err.at(-1)!, /did not answer over SSH/);
  assert.equal(w.source.home.stamp()?.leaseEpoch, 1);
  assert.equal(w.target.home.stamp(), null);
});

test('a settled move reports a journal cleanup failure without undoing the signed switch', async (t) => {
  const w = await fixture(t);
  const moveDir = path.join(w.from.paths.configDir, 'momo-moves');
  const rmSync = fs.rmSync;
  const removal = t.mock.method(fs, 'rmSync', (file, options) => {
    if (typeof file === 'string' && path.dirname(file) === moveDir) throw new Error('journal still in use');
    return rmSync(file, options);
  });
  try {
    const result = await w.run();
    assert.equal(result.exit, 0);
    assert.match(result.err.join('\n'), /local recovery record could not be removed/);
    assert.equal(w.source.home.stamp(), null);
    assert.equal(w.target.home.stamp()?.leaseEpoch, 2);
    assert.ok(fs.existsSync(path.join(moveDir, `${result.moveId}.json`)));
  } finally {
    removal.mock.restore();
  }
});

test('a signed switch with source cleanup offline keeps the recovery record until cleanup can finish', async (t) => {
  const w = await fixture(t);
  const finish = w.source.home.move.finish;
  w.source.home.move.finish = async () => {
    throw new Error('source storage temporarily unavailable');
  };
  const first = await w.run();
  assert.ok(first.moveId);
  assert.equal(first.exit, 1);
  assert.match(first.err.join('\n'), /source copy is still paused and waiting for cleanup/);
  const journal = path.join(w.from.paths.configDir, 'momo-moves', `${first.moveId}.json`);
  assert.ok(fs.existsSync(journal));
  assert.equal(w.source.home.stamp(), null);
  assert.equal(w.target.home.stamp()?.leaseEpoch, 2);
  const pending = await w.run(['--recover', first.moveId]);
  assert.equal(pending.exit, 1);
  assert.match(pending.err.join('\n'), /source copy is still paused and waiting for cleanup/);
  assert.ok(fs.existsSync(journal));
  w.source.home.move.finish = finish;
  const done = await w.run(['--recover', first.moveId]);
  assert.equal(done.exit, 0, done.err.join('\n'));
  assert.equal(fs.existsSync(journal), false);
  assert.equal(w.source.home.status().home.movedTo.homeId, B.homeId);
});
