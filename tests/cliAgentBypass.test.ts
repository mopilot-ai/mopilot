// An agent's own shell can't get into the `mopilot` command line by leaving the app's process tree (electron/cli/server.cjs).
// A shell detaches a child (`nohup sh -c '… mopilot …' &`) and exits; the child is re-parented to init or a subreaper, so
// its ancestry no longer names the app and the ancestry check alone lets it in (PR #5856's review). The token is readable
// by any process of the user, so what stops it is the user: a connection the ancestry check doesn't refuse waits for the
// user to allow its terminal session in MoPilot's own dialog, which no agent can answer. The dialog can't be used to wear
// the user down (one question at a time, a Deny is kept and quiets every question for a while), and an allowance is
// short, never covers a process init adopted, and is withdrawn with the clients that asked for it.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { waitFor } from './support/waitFor.ts';

const require = createRequire(import.meta.url);
const { CommandLineServer, inspectPeer, PROTOCOL } = require('../electron/cli/server.cjs');

const roots: string[] = [];
after(() => {
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
});
const tmp = () => {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-bypass-'));
  roots.push(r);
  return path.join(r, 'cli');
};
const syncWriter = {
  append: (file: string, lines: string[], opts: { mode?: number }) => fs.appendFileSync(file, lines.join(''), { mode: opts.mode }),
};

/** A server whose peer is `peer.chain`, whose clock is `clock.now`, and whose user answers through `asked`. */
function server(o: any = {}) {
  const ran: any[] = [];
  const clock = { now: 1_000_000 };
  const peer = { chain: [10, 20, 30] };
  const asked: { chain: number[]; signal: AbortSignal; answer: (yes: boolean) => void }[] = [];
  const dir = tmp();
  const s = new CommandLineServer({
    dir,
    remote: () => ({ call: async (...a: any[]) => (ran.push(a), { chats: [] }), ops: { reachable: () => true } }),
    registry: () => null,
    records: () => new Map(),
    writer: syncWriter,
    now: () => clock.now,
    started: async (pid: number) => 1000 + pid,
    peerCheck: async () => ({ why: null, chain: peer.chain }),
    approve: (q: any) => new Promise<boolean>((answer) => asked.push({ ...q, answer })),
    ...o,
  });
  return { s, ran, dir, clock, peer, asked };
}
/** The audit's answers and refusals, as [event, session, reason?]. */
const audit = (dir: string) =>
  fs.existsSync(path.join(dir, 'audit.jsonl'))
    ? fs
        .readFileSync(path.join(dir, 'audit.jsonl'), 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l))
        .filter((e) => e.event !== 'command')
        .map((e) => [e.event, e.session ?? null, ...(e.reason ? [e.reason] : [])])
    : [];

/** One `mopilot chat list`: its hello and request; `result()` waits for 'in' or the refusal's code, `hangUp()` ends it. */
function chatList(address: string, token: string) {
  const socket = net.connect(address);
  const got: any[] = [];
  let buf = '';
  const done = new Promise<void>((resolve) => {
    socket.on('data', (c) => {
      buf += c;
      for (let i = buf.indexOf('\n'); i !== -1; i = buf.indexOf('\n')) {
        got.push(JSON.parse(buf.slice(0, i)));
        buf = buf.slice(i + 1);
      }
      if (got.some((m) => m.id === 1 || m.type === 'error')) resolve();
    });
    socket.once('close', () => resolve());
  });
  socket.once('connect', () =>
    socket.write(
      `${JSON.stringify({ type: 'hello', token, version: PROTOCOL })}\n${JSON.stringify({ id: 1, command: 'chat.list', args: {} })}\n`,
    ),
  );
  return {
    result: async () => {
      await done;
      socket.destroy();
      const last = got.at(-1);
      return last?.ok === true ? 'in' : last?.error?.code;
    },
    hangUp: () => socket.destroy(),
  };
}
const once = (s: any) => chatList(s.address, s.token).result();

/** A process's parent, from /proc (Linux). */
const parentOf = (pid: number) =>
  Number(
    fs
      .readFileSync(`/proc/${pid}/stat`, 'utf8')
      .replace(/^.*\) /s, '')
      .split(' ')[1],
  );
/** A process's ancestry as the core's caps.ancestry reads it: nearest first, stopping before pid 1 (core/crates/caps). */
function ancestry(pid: number) {
  const chain: number[] = [];
  for (let p = pid; p > 1 && chain.length < 64; p = parentOf(p)) chain.push(p);
  return chain;
}
const childrenOf = (pid: number) => {
  try {
    return fs.readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8').trim().split(/\s+/).filter(Boolean).map(Number);
  } catch {
    return [];
  }
};

test('the exact bypass: the child of a shell an agent detached passes the ancestry check, and gets nothing without the user', {
  skip: process.platform !== 'linux',
}, async () => {
  // this test process stands in for MoPilot's main, and the shell it runs for the agent's. That shell detaches a shell
  // that runs `mopilot` (here `sleep`, which is the peer), then exits: the detached shell is re-parented away
  const out = spawnSync('sh', ['-c', 'nohup sh -c "sleep 20; :" >/dev/null 2>&1 & echo $!'], { encoding: 'utf8' });
  const orphan = Number(out.stdout.trim());
  let peer = 0;
  try {
    peer = await waitFor(() => childrenOf(orphan)[0], 'the detached shell to start its child');
    const chain = await waitFor(() => {
      const c = ancestry(peer);
      return c.includes(process.pid) ? null : c;
    }, 'the detached shell to be re-parented away from the app');
    assert.ok(!chain.includes(process.pid), `re-parented away from the app: ${chain.join(' ← ')}`);
    assert.deepEqual(chain.slice(0, 2), [peer, orphan]);
    // the kernel names that process as the peer; its ancestry, as the core reads it, no longer has the app in it
    const answers: Record<string, unknown> = { 'caps.peerPid': peer, 'caps.ancestry': chain };
    const seen = await inspectPeer({ socket: { _handle: { fd: 3 } }, call: async (route: string) => answers[route] });
    assert.deepEqual(seen, { why: null, chain }, 'the ancestry check alone lets it in');
    // with the token it read from the endpoint file, it still gets nothing without the user's yes
    const { s, ran, dir, asked } = server({ peerCheck: async () => seen });
    await s.listen();
    try {
      const attempt = chatList(s.address, s.token);
      await waitFor(() => asked.length, 'the user to be asked');
      assert.deepEqual(asked[0].chain, chain, 'the user is asked, and told which processes it came from');
      asked[0].answer(false);
      assert.equal(await attempt.result(), 'unauthorized');
      assert.deepEqual(ran, [], 'nothing ran');
      // adopted by init, the orphan shell has no parent of its own: no session to remember, whatever the answer
      const session = chain.length >= 3 ? `${orphan}:${1000 + orphan}` : null;
      assert.deepEqual(audit(dir), [
        ['declined', session],
        ['refused', null, 'not allowed'],
      ]);
    } finally {
      s.close();
    }
  } finally {
    for (const pid of [peer, orphan])
      try {
        if (pid) process.kill(pid);
      } catch {
        /* already gone */
      }
  }
});

test('a peer init adopted directly, or one that connected, forked and exited, is refused before anyone is asked', async () => {
  for (const chain of [[4321], []]) {
    const answers: Record<string, unknown> = { 'caps.peerPid': 4321, 'caps.ancestry': chain };
    const seen = await inspectPeer({ socket: { _handle: { fd: 3 } }, call: async (route: string) => answers[route] });
    assert.equal(seen.why, 'peer gone');
    const { s, ran, asked } = server({ peerCheck: async () => seen });
    await s.listen();
    try {
      assert.equal(await once(s), 'unauthorized');
      assert.deepEqual([ran, asked], [[], []]);
    } finally {
      s.close();
    }
  }
});

test('without an approver nothing gets in, and an approver that fails is a no', async () => {
  for (const approve of [undefined, async () => Promise.reject(new Error('no window'))]) {
    const { s, ran } = server({ approve });
    await s.listen();
    try {
      assert.equal(await once(s), 'unauthorized');
      assert.deepEqual(ran, []);
    } finally {
      s.close();
    }
  }
});

test('an allowed session is asked once, its connections share the question, and the allowance ends after 15 minutes', async () => {
  const { s, ran, dir, clock, asked } = server();
  await s.listen();
  try {
    const a = chatList(s.address, s.token);
    const b = chatList(s.address, s.token);
    await waitFor(() => asked.length, 'the user to be asked');
    await new Promise((r) => setTimeout(r, 30));
    asked[0].answer(true);
    assert.deepEqual([await a.result(), await b.result()], ['in', 'in']);
    clock.now += 14 * 60_000;
    assert.equal(await once(s), 'in');
    assert.equal(asked.length, 1);
    clock.now += 2 * 60_000;
    const c = chatList(s.address, s.token);
    await waitFor(() => asked.length >= 2, 'the next question');
    asked[1].answer(true);
    assert.equal(await c.result(), 'in');
    assert.equal(ran.length, 4);
    assert.deepEqual(audit(dir), [
      ['allowed', '20:1020'],
      ['allowed', '20:1020'],
    ]);
  } finally {
    s.close();
  }
});

test('a Deny is kept for its session and quiets every question for 30 seconds; one question is up at a time', async () => {
  const { s, dir, clock, peer, asked } = server();
  await s.listen();
  try {
    const first = chatList(s.address, s.token);
    await waitFor(() => asked.length, 'the user to be asked');
    // another session while the question is up: refused, not asked
    peer.chain = [11, 21, 31];
    assert.equal(await once(s), 'unauthorized');
    asked[0].answer(false);
    assert.equal(await first.result(), 'unauthorized');
    // within the quiet time nobody is asked; the denied session never again on this endpoint
    assert.equal(await once(s), 'unauthorized');
    clock.now += 31_000;
    peer.chain = [10, 20, 30];
    assert.equal(await once(s), 'unauthorized');
    assert.equal(asked.length, 1);
    peer.chain = [11, 21, 31];
    const later = chatList(s.address, s.token);
    await waitFor(() => asked.length >= 2, 'the next question');
    asked[1].answer(true);
    assert.equal(await later.result(), 'in');
    assert.deepEqual(audit(dir), [
      ['not asked', '21:1021', 'another question is up'],
      ['refused', null, 'another question is up'],
      ['declined', '20:1020'],
      ['refused', null, 'not allowed'],
      ['not asked', '21:1021', 'just denied'],
      ['refused', null, 'just denied'],
      ['refused', null, 'not allowed'],
      ['allowed', '21:1021'],
    ]);
  } finally {
    s.close();
  }
});

test('when every client waiting on the question hangs up, it is withdrawn and a late Allow is not kept', async () => {
  const { s, dir, clock, asked } = server();
  await s.listen();
  try {
    const a = chatList(s.address, s.token);
    const b = chatList(s.address, s.token);
    await waitFor(() => asked.length, 'the user to be asked');
    await new Promise((r) => setTimeout(r, 30));
    a.hangUp();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(asked[0].signal.aborted, false, 'one still waits');
    b.hangUp();
    await waitFor(() => asked[0].signal.aborted, 'the question to be withdrawn');
    asked[0].answer(true);
    await new Promise((r) => setTimeout(r, 20));
    // not kept; a withdrawn question quiets the next ones as a Deny does, then the session is asked again
    assert.equal(await once(s), 'unauthorized');
    clock.now += 31_000;
    const c = chatList(s.address, s.token);
    await waitFor(() => asked.length >= 2, 'the next question');
    asked[1].answer(true);
    assert.equal(await c.result(), 'in');
    assert.deepEqual(audit(dir).slice(0, 1), [['withdrawn', '20:1020']]);
  } finally {
    s.close();
  }
});

test('a session that can’t be named is asked about every time: no start time, or a parent init adopted', async () => {
  for (const [o, chain] of [
    [{ started: async () => null }, [10, 20, 30]],
    [{}, [10, 20]],
  ] as const) {
    const { s, peer, asked } = server(o);
    peer.chain = [...chain];
    await s.listen();
    try {
      for (let n = 1; n <= 2; n++) {
        const c = chatList(s.address, s.token);
        await waitFor(() => asked.length >= n, 'the next question');
        asked[n - 1].answer(true);
        assert.equal(await c.result(), 'in');
      }
    } finally {
      s.close();
    }
  }
});

test('closing the endpoint withdraws the question up and forgets every answer', async () => {
  const { s, asked } = server();
  await s.listen();
  const c = chatList(s.address, s.token);
  await waitFor(() => asked.length, 'the user to be asked');
  s.close();
  assert.equal(asked[0].signal.aborted, true);
  asked[0].answer(true);
  await c.result();
  await s.listen();
  try {
    const d = chatList(s.address, s.token);
    await waitFor(() => asked.length >= 2, 'the next question');
    asked[1].answer(true);
    assert.equal(await d.result(), 'in');
  } finally {
    s.close();
  }
});

test('a client that hangs up before its question is up withdraws it: no dialog stays up for nobody', async () => {
  let release: () => void = () => undefined;
  const checked = new Promise<void>((r) => (release = r));
  const { s, asked, clock } = server({ peerCheck: async () => (await checked, { why: null, chain: [10, 20, 30] }) });
  await s.listen();
  try {
    const gone = chatList(s.address, s.token);
    await new Promise((r) => setTimeout(r, 30));
    gone.hangUp();
    await new Promise((r) => setTimeout(r, 20));
    release();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(asked.length, 0, 'a client gone during the check is not asked about');
    // gone while the session's start time is read, after the check: the question it would have put is withdrawn at once
    let started: () => void = () => undefined;
    const slow = server({ started: () => new Promise((r) => (started = () => r(5))) });
    await slow.s.listen();
    const late = chatList(slow.s.address, slow.s.token);
    await new Promise((r) => setTimeout(r, 30));
    late.hangUp();
    await new Promise((r) => setTimeout(r, 20));
    started();
    await waitFor(() => slow.asked.length, 'the user to be asked');
    assert.equal(slow.asked[0].signal.aborted, true);
    slow.asked[0].answer(true);
    slow.s.close();
    clock.now += 0;
  } finally {
    s.close();
  }
});

test('each Deny or withdrawn question since the last Allow doubles the quiet time, up to 15 minutes', async () => {
  const { s, clock, peer, asked } = server();
  await s.listen();
  try {
    const waits: number[] = [];
    for (let n = 0; n < 7; n++) {
      peer.chain = [100 + n, 200 + n, 300 + n];
      const c = chatList(s.address, s.token);
      await waitFor(() => asked.length > n, 'the next question');
      asked[n].answer(false);
      assert.equal(await c.result(), 'unauthorized');
      // the shortest wait after which a new session is asked again
      let waited = 0;
      peer.chain = [900 + n, 901 + n, 902 + n];
      for (const step of [30_000, 30_000, 60_000, 120_000, 240_000, 480_000, 900_000]) {
        if (s.admission.quietUntil <= clock.now) break;
        clock.now += step;
        waited += step;
      }
      waits.push(waited);
    }
    assert.deepEqual(waits.slice(0, 2), [30_000, 60_000]);
    assert.ok(s.admission.quietUntil - clock.now <= 15 * 60_000);
    // an Allow starts the count again
    clock.now = s.admission.quietUntil;
    peer.chain = [50, 60, 70];
    const ok = chatList(s.address, s.token);
    await waitFor(() => asked.length >= 8, 'the next question');
    asked[7].answer(true);
    assert.equal(await ok.result(), 'in');
    assert.equal(s.admission.strikes, 0);
  } finally {
    s.close();
  }
});

test('while the app can’t ask (an X11 desktop, a quit) nobody is asked, and the command line is told why', async () => {
  const { s, dir, asked } = server({ canAsk: () => 'x11' });
  await s.listen();
  try {
    const socket = net.connect(s.address);
    const got: any[] = [];
    socket.on('data', (c) =>
      got.push(
        ...String(c)
          .trim()
          .split('\n')
          .map((l) => JSON.parse(l)),
      ),
    );
    await new Promise((r) => socket.once('connect', r));
    socket.write(`${JSON.stringify({ type: 'hello', token: s.token, version: PROTOCOL })}\n`);
    await new Promise((r) => socket.once('close', r));
    assert.equal(got[0].error.code, 'unauthorized');
    assert.match(got[0].error.message, /X11 desktop/);
    assert.deepEqual(asked, []);
    assert.deepEqual(audit(dir), [
      ['not asked', '20:1020', 'x11'],
      ['refused', null, 'x11'],
    ]);
  } finally {
    s.close();
  }
});

test('a command line refused in the quiet time is told how long is left and where the questions are logged', async () => {
  const { s, dir, clock, peer, asked } = server();
  await s.listen();
  try {
    const first = chatList(s.address, s.token);
    await waitFor(() => asked.length, 'the user to be asked');
    asked[0].answer(false);
    await first.result();
    peer.chain = [11, 21, 31];
    const messages: string[] = [];
    for (const later of [0, 29_000]) {
      clock.now += later;
      const socket = net.connect(s.address);
      let buf = '';
      socket.on('data', (c) => (buf += c));
      await new Promise((r) => socket.once('connect', r));
      socket.write(`${JSON.stringify({ type: 'hello', token: s.token, version: PROTOCOL })}\n`);
      await new Promise((r) => socket.once('close', r));
      messages.push(JSON.parse(buf.trim()).error.message);
    }
    assert.match(messages[0], /asks again in 1 minute\. If you didn't see that question, another program asked: see /);
    assert.ok(messages[0].includes(path.join(dir, 'audit.jsonl')));
    assert.match(messages[1], /in 1 minute\./);
    // a longer quiet time is counted in minutes
    s.admission.quietUntil = clock.now + 5 * 60_000;
    const socket = net.connect(s.address);
    let buf = '';
    socket.on('data', (c) => (buf += c));
    await new Promise((r) => socket.once('connect', r));
    socket.write(`${JSON.stringify({ type: 'hello', token: s.token, version: PROTOCOL })}\n`);
    await new Promise((r) => socket.once('close', r));
    assert.match(JSON.parse(buf.trim()).error.message, /in 5 minutes\./);
  } finally {
    s.close();
  }
});
