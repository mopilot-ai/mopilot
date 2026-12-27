// The real relay client, transport and link on one hand-driven clock: how often the relay is asked while only the computer is slow, and what a page that is not the account service does to a dial.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPhoneRelay } from '../shared/remote/phoneRelay.mjs';
import { createLink } from '../mobile/src/link.ts';
import { createRelayTransport } from '../mobile/src/relayTransport.ts';

const turns = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
};

function rig(o: { token?: () => Promise<string> } = {}) {
  let now = 0;
  const timers: Array<{ at: number; fn: () => void; dead: boolean }> = [];
  const pings: number[] = [];
  const halts: string[] = [];
  let ws: any;
  let transport: ReturnType<typeof createRelayTransport>;
  const relay = createPhoneRelay({
    open: () => {
      ws = {
        send(text: string) {
          const m = JSON.parse(text);
          if (m.t !== 'ping') return;
          pings.push(now);
          setImmediate(() => ws.onmessage({ data: JSON.stringify({ t: 'ok', op: 'ping', rid: m.rid }) }));
        },
        close() {},
      };
      setImmediate(() => ws.onmessage({ data: JSON.stringify({ t: 'hello', acks: true }) }));
      return ws;
    },
    onFrame: () => {},
    onEvent: () => {},
    onHeard: (kind) => transport.heard(kind === 'event'),
    onClose: (refusal, code) => transport.closed(refusal, code),
  });
  transport = createRelayTransport({
    url: 'wss://relay.example/v1/ws',
    relay: () => relay as any,
    auth: () => ({ relayToken: o.token ?? (async () => 'token'), relayExpiresAt: () => 0 }),
  });
  const link = createLink({
    transport: transport.transport,
    now: () => now,
    setTimer: (fn, ms) => {
      const t = { at: now + ms, fn, dead: false };
      timers.push(t);
      return () => void (t.dead = true);
    },
    random: () => 0.5,
    net: () => 'wifi',
  });
  link.onHalt((reason) => halts.push(reason));
  /** Moves the clock, running each timer when it is due. */
  const advance = async (ms: number) => {
    const target = now + ms;
    for (;;) {
      await turns();
      const next = timers.filter((t) => !t.dead).sort((a, b) => a.at - b.at)[0];
      if (!next || next.at > target) break;
      next.dead = true;
      now = Math.max(now, next.at);
      next.fn();
    }
    now = target;
    await turns();
  };
  return { link, relay, pings, halts, advance, now: () => now };
}

test('a relay that answers every question while the computer is busy is asked ever more rarely', async () => {
  const r = rig();
  r.link.event({ type: 'want', reason: 'selected', on: true });
  await r.advance(22_000);
  assert.equal(r.link.snapshot().state, 'up');
  const from = r.now();
  r.pings.length = 0;
  r.link.event({ type: 'waiting', on: true, queuedBytes: 0 });
  await r.advance(30_000);
  assert.deepEqual(
    r.pings.map((t) => t - from),
    [1500, 4500, 10_500, 20_500],
    'the answer to a question is no word of the computer',
  );
  r.link.stop();
});

test('a page that is not the account service (a proxy, a firewall) is waited out, not taken for a sign-in that is over', async () => {
  for (const status of [403, 404, 407, 503]) {
    let asked = 0;
    const r = rig({
      token: async () => {
        asked++;
        throw new Error(`Account service returned HTTP ${status}`);
      },
    });
    r.link.event({ type: 'want', reason: 'selected', on: true });
    await r.advance(120_000);
    assert.deepEqual(r.halts, [], `HTTP ${status}`);
    assert.equal(r.link.snapshot().state, 'down');
    assert.ok(asked >= 5, `HTTP ${status}: asked ${asked} times`);
    r.link.stop();
  }
});

test('a sign-in the account service refuses ends the link', async () => {
  const r = rig({
    token: async () => {
      throw new Error('Account service returned HTTP 401');
    },
  });
  r.link.event({ type: 'want', reason: 'selected', on: true });
  await r.advance(5000);
  assert.deepEqual(r.halts, ['unauthorized']);
  r.link.stop();
});
