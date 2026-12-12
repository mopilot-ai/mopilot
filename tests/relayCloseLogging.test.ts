// What the relay logs about a socket's life: why it ended (set where the relay ends it, never read from the 1006 code), how old it was, whether a connect replaced one, and presence transitions.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { logWriter } from '../relay/src/main.mjs';
import { makeDb, makeHub, settle } from './support/relayKit.ts';

const { db, reset } = await makeDb();
beforeEach(reset);
const closes = (r: any) => r.logs.filter(([e]: [string]) => e === 'close').map(([, d]: [string, any]) => d);

test('a close line says what ended the socket and how old it was: client, ping_miss, token_expired, replaced', async () => {
  const r = makeHub(db);
  const leaver = await r.join('u1', 'macLeaves', 'desktop');
  r.clock.advance(5000);
  leaver.h.close(1000);
  const silent = await r.join('u1', 'macSilent', 'desktop');
  for (let i = 0; i < 4; i++) r.hub.tick();
  const expiring = await r.join('u1', 'macExpires', 'desktop', r.clock.t + 1000);
  r.clock.advance(1000 + 60_000 + 1);
  r.hub.tick();
  const first = await r.join('u1', 'macReplaced', 'desktop');
  await r.join('u1', 'macReplaced', 'desktop');
  first.h.close(1006); // the replaced socket closing is logged too, as replaced
  await settle(r.hub);
  // the ticked sockets' own close events arrive afterwards: still one line each
  silent.h.close(1006);
  expiring.h.close(4401);
  await settle(r.hub);
  assert.deepEqual(
    closes(r)
      .filter((c: any) => ['macSilent', 'macExpires'].includes(c.device))
      .map((c: any) => c.device),
    ['macSilent', 'macExpires'],
  );
  const by = (device: string) => closes(r).find((c: any) => c.device === device);
  assert.deepEqual(by('macLeaves'), { device: 'macLeaves', kind: 'desktop', code: 1000, ageMs: 5000, reason: 'client' });
  assert.equal(by('macSilent').reason, 'ping_miss');
  assert.equal(by('macSilent').code, 1006);
  assert.equal(by('macExpires').reason, 'token_expired');
  assert.equal(by('macReplaced').reason, 'replaced');
  assert.equal(silent.socket.terminated, true);
  assert.equal(expiring.socket.closedWith?.code, 4401);
});

test('a connect line says whether it replaced a socket, and presence lines say each change once', async () => {
  const r = makeHub(db);
  const mac = await r.join('u1', 'mac1', 'desktop');
  await mac.say({ t: 'presence', state: 'sleeping', rid: 'a' });
  await mac.say({ t: 'presence', state: 'sleeping', rid: 'b' }); // the heartbeat: no new line
  await mac.say({ t: 'presence', state: 'online', rid: 'c' });
  await r.join('u1', 'mac1', 'desktop');
  const events = (name: string) => r.logs.filter(([e]) => e === name).map(([, d]) => d);
  assert.deepEqual(
    events('connect').map((c: any) => c.replaced),
    [false, true],
  );
  assert.deepEqual(events('presence'), [
    { device: 'mac1', state: 'online' },
    { device: 'mac1', state: 'sleeping' },
    { device: 'mac1', state: 'online' },
  ]);
});

test('a Mac whose socket closed without having said sleeping logs presence gone; one that said sleeping does not', async () => {
  const r = makeHub(db);
  const awake = await r.join('u1', 'macAwake', 'desktop');
  const asleep = await r.join('u1', 'macAsleep', 'desktop');
  await asleep.say({ t: 'presence', state: 'sleeping', rid: 'a' });
  awake.h.close(1006);
  asleep.h.close(1006);
  await settle(r.hub);
  const gone = r.logs.filter(([e, d]: any) => e === 'presence' && d.state === 'gone').map(([, d]: any) => d.device);
  assert.deepEqual(gone, ['macAwake']);
});

test('a socket refused before it started has a real age, and a Mac that returns is logged online again', async () => {
  const r = makeHub(db);
  r.hub.draining = true;
  const early = await r.join('u1', 'macEarly', 'desktop');
  r.clock.advance(7);
  early.h.close(1012);
  await settle(r.hub);
  assert.equal(closes(r)[0].ageMs, 7);
  r.hub.draining = false;
  const mac = await r.join('u1', 'macBack', 'desktop');
  mac.h.close(1006);
  await settle(r.hub);
  const back = await r.join('u1', 'macBack', 'desktop');
  await r.hub.revoke({ userId: 'u1', deviceId: 'macBack' });
  await settle(r.hub);
  assert.deepEqual(
    r.logs.filter(([e]) => e === 'presence').map(([, d]: any) => d.state),
    ['online', 'gone', 'online', 'gone'],
  );
  assert.equal(back.socket.closedWith?.code, 4403);
});

test('a token refresh is logged at debug level only', async () => {
  const r = makeHub(db);
  const mac = await r.join('u1', 'mac1', 'desktop');
  r.identities.set('fresh', { userId: 'u1', deviceId: 'mac1', kind: 'desktop', expMs: r.clock.t + 5_000_000 });
  await mac.say({ t: 'auth', token: 'fresh', rid: 'a' });
  assert.deepEqual(
    r.logs.filter(([e]) => e === 'auth_refresh'),
    [['auth_refresh', { device: 'mac1', kind: 'desktop', level: 'debug' }]],
  );
});

test('debug lines are written only with RELAY_LOG_DEBUG set, everything else always', () => {
  const lines: string[] = [];
  const out = mock.method(console, 'log', (l: string) => void lines.push(l));
  try {
    logWriter({})('close', { code: 1006 });
    logWriter({})('auth_refresh', { level: 'debug' });
    logWriter({ RELAY_LOG_DEBUG: '0' })('auth_refresh', { level: 'debug' });
    logWriter({ RELAY_LOG_DEBUG: '1' })('auth_refresh', { level: 'debug' });
  } finally {
    out.mock.restore();
  }
  assert.deepEqual(lines, ['{"event":"close","code":1006}', '{"event":"auth_refresh","level":"debug"}']);
});
