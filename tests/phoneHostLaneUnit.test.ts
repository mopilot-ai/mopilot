// The Host lane on the link, with a clock the test moves and fake relay sockets: dialled when used, dialled again when lost, let go when idle, and told what is owed.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { CONNECT_MS, createHostLane, IDLE_MS, LANE_LOST } from '../mobile/src/remote/hostLane.ts';

/** The lanes the tests made: each is let go of at the end, so no socket being dialled keeps its timeout alive. */
const made: { close: () => void }[] = [];
after(() => made.forEach((lane) => lane.close()));

/** Lets the token fetch, the socket's hello and the link's own turns settle. */
const turns = async (n = 6) => {
  for (let i = 0; i < n; i++) await new Promise((resolve) => setImmediate(resolve));
};

function rig(o: { tokens?: () => Promise<string>; exp?: number } = {}) {
  let t = 1000;
  const timers: { at: number; fn: () => void }[] = [];
  const sockets: any[] = [];
  const lost: number[] = [];
  const idle: number[] = [];
  const frames: unknown[] = [];
  const events: unknown[] = [];
  const absent: string[] = [];
  const state = { answerPings: true, minted: 0, forced: [] as boolean[] };
  const lane = createHostLane({
    url: 'wss://r/v1/ws?as=hostlink',
    open: (url, token) => {
      const ws: any = {
        url,
        token,
        sent: [] as any[],
        closed: null as { code?: number; reason?: string } | null,
        send(text: string) {
          const m = JSON.parse(text);
          ws.sent.push(m);
          if (m.t === 'ping' && state.answerPings)
            setImmediate(() => ws.onmessage({ data: JSON.stringify({ t: 'ok', op: 'ping', rid: m.rid }) }));
        },
        close(code?: number, reason?: string) {
          ws.closed = { code, reason };
        },
      };
      sockets.push(ws);
      return ws;
    },
    auth: {
      relayToken: async (force?: boolean) => {
        state.forced.push(!!force);
        state.minted++;
        return o.tokens ? o.tokens() : `tok${state.minted}`;
      },
      relayExpiresAt: () => o.exp ?? 0,
    },
    onFrame: (f) => frames.push(f),
    onEvent: (e) => events.push(e),
    onAbsent: (pair) => absent.push(pair),
    onLost: () => lost.push(t),
    onIdle: () => idle.push(t),
    now: () => t,
    setTimer: (fn, ms) => {
      const timer = { at: t + ms, fn };
      timers.push(timer);
      return () => void timers.splice(timers.indexOf(timer) >>> 0, timers.includes(timer) ? 1 : 0);
    },
    random: () => 0,
  });
  made.push(lane);
  /** Moves the clock, running each timer when it is due. */
  const advance = async (ms: number) => {
    const end = t + ms;
    for (;;) {
      await turns();
      const due = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      timers.splice(timers.indexOf(due), 1);
      t = Math.max(t, due.at);
      due.fn();
    }
    t = end;
    await turns();
  };
  const hello = (ws: any, over: object = {}) => ws.onmessage({ data: JSON.stringify({ t: 'hello', ...over }) });
  /** The lane up on its first socket. */
  const up = async () => {
    const connecting = lane.connect();
    await turns();
    hello(sockets[0]);
    await connecting;
  };
  return { lane, sockets, lost, idle, frames, events, absent, state, advance, hello, up, turns, now: () => t };
}

test('connect dials the Host lane with the account token, resolves when the relay says hello, and is quick when already up', async () => {
  const r = rig();
  const connecting = r.lane.connect();
  await r.turns();
  assert.deepEqual([r.sockets.length, r.sockets[0].url, r.sockets[0].token], [1, 'wss://r/v1/ws?as=hostlink', 'tok1']);
  assert.equal(r.lane.connected(), false);
  r.hello(r.sockets[0]);
  await connecting;
  assert.equal(r.lane.connected(), true);
  await r.lane.connect();
  assert.equal(r.sockets.length, 1, 'no second socket');
  // frames and events the relay sends reach the sessions
  r.sockets[0].onmessage({ data: JSON.stringify({ t: 'frame', pair: 'p', dir: 'm2p', ctr: 1 }) });
  r.sockets[0].onmessage({ data: JSON.stringify({ t: 'event', ev: 'peer', pair: 'p', online: true }) });
  assert.equal(r.frames.length, 1);
  assert.equal(r.events.length, 1);
});

test('a Host that is not connected is told by its pair; the relay’s other refusals of a frame are not that', async () => {
  const r = rig();
  await r.up();
  await r.lane.send({ pair: 'p', dir: 'p2m', ctr: 1 });
  r.sockets[0].onmessage({ data: JSON.stringify({ t: 'error', code: 'bad_frame', pair: 'p', ctr: 1 }) });
  assert.deepEqual(r.absent, []);
  r.sockets[0].onmessage({ data: JSON.stringify({ t: 'error', code: 'peer_offline', pair: 'p', ctr: 1 }) });
  assert.deepEqual(r.absent, ['p']);
  assert.equal(r.lane.connected(), true, 'the lane itself is fine');
});

test('a lost socket ends the sessions once and the lane is dialled again at once, with the want kept', async () => {
  const r = rig();
  await r.up();
  r.sockets[0].onclose({ code: 1006 });
  assert.equal(r.lost.length, 1, 'the sessions on the lost socket end, once');
  assert.equal(r.lane.connected(), false);
  await r.advance(1100);
  assert.equal(r.sockets.length, 2, 'dialled again without anyone asking');
  r.hello(r.sockets[1]);
  await r.turns();
  assert.equal(r.lane.connected(), true);
  assert.equal(r.lost.length, 1);
  // a use that arrives while the lane is down finds it up as soon as it is
  r.sockets[1].onclose({ code: 1006 });
  assert.equal(r.lost.length, 2);
  const waiting = r.lane.connect();
  await r.advance(1500);
  r.hello(r.sockets[2]);
  await waiting;
  assert.equal(r.lane.connected(), true);
});

test('what was sealed for the sessions of a lost socket is not written on the next one', async () => {
  const r = rig();
  await r.up();
  const sealed = (ctr: number) => ({ pair: 'p_old', dir: 'p2m', ctr, nonce: '', box: '' }) as never;
  await r.lane.send(sealed(5));
  r.sockets[0].onclose({ code: 1006 });
  await r.turns();
  await assert.rejects(r.lane.send(sealed(6)), /relay disconnected/);
  await r.advance(1500);
  r.hello(r.sockets[1]);
  await r.turns();
  assert.equal(
    r.sockets[1].sent.some((m: any) => m.t === 'frame'),
    false,
  );
});

test('connect rejects when a dial that began after it failed, and the link goes on trying while the lane is wanted', async () => {
  const r = rig();
  const connecting = r.lane.connect();
  await r.turns();
  const failing = assert.rejects(connecting, /relay connection closed/);
  r.sockets[0].onclose({ code: 1006 });
  await failing;
  await r.advance(2000);
  assert.ok(r.sockets.length >= 2, 'still dialling');
  r.hello(r.sockets.at(-1));
  await r.turns();
  assert.equal(r.lane.connected(), true);
});

test('an account the relay refuses ends a connect with the refusal, and a later connect starts the link again', async () => {
  const r = rig({ tokens: async () => Promise.reject(new Error('sign in required')) });
  await assert.rejects(r.lane.connect(), /sign in required/);
  // asked again, it tries again (a dial waits out the second the relay's connect bucket needs)
  const again = assert.rejects(r.lane.connect(), /sign in required/);
  await r.advance(1500);
  await again;
  assert.equal(r.sockets.length, 0);
});

test('close lets the socket go without telling the sessions it was lost, ends a connect that waits and dials no more', async () => {
  const r = rig();
  const connecting = r.lane.connect();
  const ended = assert.rejects(connecting, new RegExp(LANE_LOST));
  await r.turns();
  r.lane.close();
  await ended;
  assert.ok(r.sockets[0].closed, 'the socket being opened is let go of');
  await r.advance(10_000);
  assert.equal(r.sockets.length, 1, 'nothing dials again');
  // used again later: wanted anew
  const again = r.lane.connect();
  await r.turns();
  r.hello(r.sockets[1]);
  await again;
  r.lane.close();
  assert.equal(r.sockets[1].closed?.code, 1000);
  assert.equal(r.lost.length, 0, 'a lane closed on purpose is not a lost one');
  assert.equal(r.lane.connected(), false);
});

test('a lane nobody uses is let go of after the idle time, and what uses it keeps it', async () => {
  const r = rig();
  await r.up();
  r.lane.use({ sessions: 1, owed: 0, watchers: 0 });
  await r.advance(IDLE_MS * 3);
  assert.equal(r.lane.connected(), true, 'a session keeps the lane');
  r.lane.use({ sessions: 0, owed: 0, watchers: 1 });
  await r.advance(IDLE_MS * 3);
  assert.equal(r.lane.connected(), true, 'a screen that watches keeps it');
  r.lane.use({ sessions: 0, owed: 0, watchers: 0 });
  await r.advance(IDLE_MS - 1000);
  assert.equal(r.lane.connected(), true);
  // used again before the time ends: the clock starts over
  r.lane.use({ sessions: 1, owed: 0, watchers: 0 });
  r.lane.use({ sessions: 0, owed: 0, watchers: 0 });
  await r.advance(IDLE_MS - 1000);
  assert.equal(r.lane.connected(), true);
  await r.advance(1500);
  assert.equal(r.lane.connected(), false, 'let go 30 s after the last use');
  assert.ok(r.sockets[0].closed);
  assert.equal(r.lost.length, 0);
  assert.equal(r.idle.length, 1, 'the sessions left on it are told once');
  await r.advance(60_000);
  assert.equal(r.sockets.length, 1, 'and not dialled again');
});

test('a connect nobody follows with a session is let go of after the idle time too', async () => {
  const r = rig();
  await r.up();
  await r.advance(IDLE_MS + 1000);
  assert.equal(r.lane.connected(), false);
});

test('a use before the lane is wanted starts nothing, and a request of the lane’s own keeps it while it waits', async () => {
  const r = rig();
  r.lane.use({ sessions: 0, owed: 0, watchers: 1 });
  await r.advance(IDLE_MS * 2);
  assert.equal(r.sockets.length, 0);
  await r.up();
  const registering = r.lane.request({ t: 'host.register' });
  await r.turns();
  const asked = r.sockets[0].sent.find((m: any) => m.t === 'host.register');
  await r.advance(IDLE_MS * 2);
  assert.equal(r.lane.connected(), true, 'a request in flight is a use');
  r.sockets[0].onmessage({ data: JSON.stringify({ t: 'ok', rid: asked.rid }) });
  await registering;
  r.lane.use({ sessions: 0, owed: 0, watchers: 0 });
  await r.advance(IDLE_MS + 1000);
  assert.equal(r.lane.connected(), false);
  // a failed request frees the lane the same way
  const again = r.lane.connect();
  await r.turns();
  r.hello(r.sockets[1]);
  await again;
  const failing = assert.rejects(r.lane.request({ t: 'host.revoke' }), /relay disconnected/);
  await r.turns();
  r.lane.close();
  await failing;
  assert.equal(r.idle.length, 1, 'only the idle clock tells the sessions');
});

test('a token that is about to end is renewed on the open socket, with a new token from the account service', async () => {
  const r = rig({ exp: 1000 + 90_000 });
  await r.up();
  r.lane.use({ sessions: 1, owed: 0, watchers: 0 });
  assert.deepEqual(r.state.forced, [false]);
  await r.advance(31_000);
  const auth = r.sockets[0].sent.find((m: any) => m.t === 'auth');
  assert.ok(auth, 'the renewal is asked of the relay on the same socket');
  assert.equal(auth.token, 'tok2');
  assert.deepEqual(r.state.forced, [false, true], 'a token minted new, not the one in hand');
  r.sockets[0].onmessage({ data: JSON.stringify({ t: 'ok', op: 'auth', rid: auth.rid }) });
  await r.advance(1000);
  assert.equal(r.sockets.length, 1);
  assert.equal(r.lane.connected(), true);
});

test('a Host that owes an answer makes the link ask the relay sooner; with nothing owed it waits for the idle question', async () => {
  const r = rig();
  await r.up();
  r.lane.use({ sessions: 1, owed: 0, watchers: 0 });
  await r.advance(5000);
  assert.equal(r.sockets[0].sent.filter((m: any) => m.t === 'ping').length, 0);
  r.state.answerPings = false;
  r.lane.use({ sessions: 1, owed: 1, watchers: 0 });
  await r.advance(2500);
  assert.equal(r.sockets[0].sent.filter((m: any) => m.t === 'ping').length, 1, 'asked within the silence budget');
  // no answer: the link gives the socket up and dials another, and the sessions end once
  await r.advance(6000);
  assert.equal(r.lost.length, 1);
  assert.ok(r.sockets.length >= 2);
});

test('the app leaving, coming back and the network changing reach the link', async () => {
  const r = rig();
  await r.up();
  r.lane.use({ sessions: 1, owed: 0, watchers: 0 });
  r.lane.network('cellular');
  await r.advance(1500);
  assert.ok(r.sockets.length >= 2 || r.sockets[0].sent.some((m: any) => m.t === 'ping'), 'a new network replaces or asks the socket');
  const open = r.sockets.at(-1);
  r.lane.left();
  r.lane.returned(12_000);
  await r.advance(1500);
  assert.ok(r.sockets.length >= 2 || open.sent.some((m: any) => m.t === 'ping'));
});

test('a use while the app is behind is wanted urgently, so the lane opens for it', async () => {
  const r = rig();
  r.lane.left();
  const connecting = r.lane.connect();
  await r.turns();
  assert.equal(r.sockets.length, 1);
  r.hello(r.sockets[0]);
  await connecting;
});

test('a connect on a socket that never says hello ends after the limit, frees the lane for the idle clock and the link goes on dialling', async () => {
  const r = rig();
  const connecting = r.lane.connect();
  const failing = assert.rejects(connecting, /relay connection failed|closed/);
  await r.advance(CONNECT_MS + 100);
  await failing;
  assert.ok(r.sockets.length >= 1);
  r.hello(r.sockets.at(-1));
  await r.turns();
  assert.equal(r.lane.connected(), true, 'the link was still trying');
});

test('a connect made while the app is behind ends at the limit, before the link parks, and the lane is let go of when nothing uses it', async () => {
  const r = rig();
  r.lane.left();
  const failing = assert.rejects(r.lane.connect());
  await r.advance(CONNECT_MS + 100);
  await failing;
  assert.equal(r.lane.connected(), false);
  await r.advance(IDLE_MS + 1000);
  assert.equal(r.idle.length, 1, 'nothing holds the lane open any more');
});

test('a request of the lane opens a lane that was let go of, so a revoke after a long wait goes out', async () => {
  const r = rig();
  await r.up();
  await r.advance(IDLE_MS + 1000);
  assert.equal(r.lane.connected(), false);
  const revoking = r.lane.request({ t: 'host.revoke', host: 'h1' });
  await r.turns();
  const next = r.sockets.at(-1);
  r.hello(next);
  await r.turns();
  const asked = next.sent.find((m: any) => m.t === 'host.revoke');
  assert.ok(asked, 'revoke written on the new socket');
  next.onmessage({ data: JSON.stringify({ t: 'ok', rid: asked.rid }) });
  await revoking;
});

test('a connect made while the relay holds a refusal gets the refusal at once', async () => {
  const r = rig();
  const first = r.lane.connect();
  const refused = assert.rejects(first, /capacity|refus|busy/i);
  await r.turns();
  r.sockets[0].onmessage({ data: JSON.stringify({ t: 'error', code: 'capacity' }) });
  r.sockets[0].onclose({ code: 4503 });
  await refused;
  const second = r.lane.connect();
  await assert.rejects(Promise.race([second, r.advance(1000).then(() => 'pending')]), /capacity|refus|busy/i);
});

test('a lane the relay switched off (4423) is not dialled again by every use, only once the person is back or it is let go of', async () => {
  const r = rig();
  const off = async (socket: number) => {
    const connecting = r.lane.connect().then(
      () => 'up',
      (error: Error) => error.message,
    );
    await r.turns();
    r.sockets[socket].onclose({ code: 4423 });
    return connecting;
  };
  const words = await off(0);
  assert.notEqual(words, 'up');
  assert.equal(r.lane.link.snapshot().state, 'idle');
  await assert.rejects(r.lane.connect(), { message: words }, 'a later use hears the same reason at once');
  await r.advance(IDLE_MS * 2);
  await assert.rejects(r.lane.connect(), { message: words }, 'also after nobody used it for a while');
  assert.equal(r.sockets.length, 1);
  // the person comes back to the app: asked once more
  r.lane.returned(60_000);
  await r.turns();
  assert.equal(await off(1), words);
  await assert.rejects(r.lane.connect(), { message: words });
  // a lane that was closed (another account signs in) begins anew
  r.lane.close();
  await r.advance(5000);
  const again = r.lane.connect();
  await r.turns();
  assert.equal(r.sockets.length, 3);
  r.hello(r.sockets[2]);
  await again;
  assert.equal(r.lane.connected(), true);
});
