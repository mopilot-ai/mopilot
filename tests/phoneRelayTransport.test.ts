// The relay as the link's transport (relayTransport.ts): the token and the socket of a dial, a socket that closes before it is up, renewals, pings and the words kept for the person.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RelayRefused } from '../shared/remote/relayRefusal.mjs';
import type { LinkHooks } from '../mobile/src/link.ts';
import { createRelayTransport, pingRelay, type RelaySocket } from '../mobile/src/relayTransport.ts';

const flush = () => new Promise((r) => setTimeout(r, 0));
const HELLO = { t: 'hello', acks: true };

function rig() {
  const log: string[] = [];
  const hooksLog: string[] = [];
  const r = {
    log,
    hooksLog,
    tokens: [] as boolean[],
    expiresAt: 5000,
    tokenError: null as unknown,
    /** What a connect does: answers with the hello, or is left for the test to settle. */
    connect: (async () => HELLO) as (url: string, token: string) => Promise<unknown>,
    request: (async () => ({ t: 'ok' })) as (m: { t: string }) => Promise<unknown>,
    authenticate: (async () => ({ t: 'ok' })) as (token: string) => Promise<unknown>,
    gate: null as null | Promise<void>,
  };
  const socket: RelaySocket = {
    connect: (url, token) => {
      log.push(`connect ${url} ${token}`);
      return r.connect(url, token);
    },
    request: (m) => r.request(m),
    authenticate: (token) => {
      log.push(`authenticate ${token}`);
      return r.authenticate(token);
    },
    drop: (code, reason) => void log.push(`drop ${code} ${reason}`),
  };
  let minted = 0;
  const transport = createRelayTransport({
    url: 'wss://relay.example/v1/ws',
    relay: () => socket,
    opening: () => void log.push('opening'),
    auth: () => ({
      async relayToken(force) {
        r.tokens.push(force === true);
        await r.gate;
        if (r.tokenError) throw r.tokenError;
        return `token${++minted}`;
      },
      relayExpiresAt: () => r.expiresAt,
    }),
  });
  const hooks = (name = 'a'): LinkHooks => ({
    closed: (code) => void hooksLog.push(`${name} closed ${code}`),
    progress: (event) => void hooksLog.push(`${name} progress ${event}`),
    incoming: (bytes) => void hooksLog.push(`${name} incoming ${bytes}`),
  });
  return { r, transport, hooks, log };
}

test('a dial asks for a token, opens the socket with it and brings the relay hello and the token expiry', async () => {
  const { r, transport, hooks } = rig();
  const up = await transport.transport.dial(3, new AbortController().signal, hooks());
  assert.deepEqual(r.log, ['opening', 'connect wss://relay.example/v1/ws token1']);
  assert.deepEqual(r.tokens, [false]);
  assert.deepEqual(up, { socket: 3, hello: { acks: true, tokenExpiresAt: 5000, info: HELLO } });
  assert.equal(transport.lastError(), null);
  assert.equal(transport.failures(), 0);
});

test('a relay that does not acknowledge, and a token without an expiry, are said as they are', async () => {
  const { r, transport, hooks } = rig();
  r.connect = async () => ({ t: 'hello' });
  r.expiresAt = 0;
  const up = await transport.transport.dial(1, new AbortController().signal, hooks());
  assert.deepEqual(up.hello, { acks: false, tokenExpiresAt: null, info: { t: 'hello' } });
});

test('a failed dial is kept for the person, counted, and tells a refusal and a close code to the link', async () => {
  const { r, transport, hooks } = rig();
  r.connect = async () => {
    throw new RelayRefused('account_limit');
  };
  const error = await transport.transport.dial(1, new AbortController().signal, hooks()).catch((e) => e);
  assert.equal(error.refusal, 'account_limit');
  assert.equal(error.unauthorized, false);
  assert.equal(error.halt, undefined);
  assert.equal(transport.failures(), 1);
  assert.equal(transport.refusal(), 'account_limit');
  assert.ok(transport.lastError() instanceof RelayRefused);
  r.connect = async () => {
    throw new Error('relay connection timed out');
  };
  await transport.transport.dial(2, new AbortController().signal, hooks()).catch(() => undefined);
  assert.equal(transport.failures(), 2);
  assert.equal(transport.refusal(), null);
  assert.equal((transport.lastError() as Error).message, 'relay connection timed out');
  r.connect = async () => HELLO;
  await transport.transport.dial(3, new AbortController().signal, hooks());
  assert.equal(transport.lastError(), null, 'a dial that came up clears it');
  assert.equal(transport.failures(), 2, 'and the count stays');
});

test('a failure the account service ends the link with says so, and a thrown word that is no error is a plain failure', async () => {
  const { r, transport, hooks } = rig();
  r.tokenError = new Error('sign in required');
  const error = await transport.transport.dial(1, new AbortController().signal, hooks()).catch((e) => e);
  assert.equal(error.unauthorized, true);
  assert.equal(error.halt, 'unauthorized');
  assert.equal(error.message, 'sign in required');
  assert.equal((transport.lastError() as Error).message, 'sign in required');
  r.tokenError = 'boom';
  const plain = await transport.transport.dial(2, new AbortController().signal, hooks()).catch((e) => e);
  assert.equal(plain.message, 'Connection failed');
  assert.equal(plain.halt, undefined);
  assert.equal(transport.lastError(), 'boom');
});

test('a token the relay refused (4401 or 4403) is replaced by a new one from the account service on the next dial only', async () => {
  for (const code of [4401, 4403]) {
    const { r, transport, hooks } = rig();
    await transport.transport.dial(1, new AbortController().signal, hooks());
    transport.closed(null, code);
    await transport.transport.dial(2, new AbortController().signal, hooks());
    await transport.transport.dial(3, new AbortController().signal, hooks());
    assert.deepEqual(r.tokens, [false, true, false], `close ${code}`);
  }
  const other = rig();
  await other.transport.transport.dial(1, new AbortController().signal, other.hooks());
  other.transport.closed(null, 1012);
  other.transport.closed('disabled');
  await other.transport.transport.dial(2, new AbortController().signal, other.hooks());
  assert.deepEqual(other.r.tokens, [false, false]);
});

test('a token refusal that arrives while the dial is still opening forces the new token too', async () => {
  const { r, transport, hooks } = rig();
  r.connect = async () => {
    transport.closed(null, 4401);
    return HELLO;
  };
  const error = await transport.transport.dial(1, new AbortController().signal, hooks()).catch((e) => e);
  assert.equal(error.closeCode, 4401);
  r.connect = async () => HELLO;
  await transport.transport.dial(2, new AbortController().signal, hooks());
  assert.deepEqual(r.tokens, [false, true]);
});

test('a dial given up while its token is on its way never opens a socket and keeps what the token was needed for', async () => {
  const { r, transport, hooks } = rig();
  await transport.transport.dial(1, new AbortController().signal, hooks());
  transport.closed(null, 4401);
  let release = () => {};
  r.gate = new Promise<void>((resolve) => (release = resolve));
  const controller = new AbortController();
  const dial = transport.transport.dial(2, controller.signal, hooks()).catch((e) => e);
  controller.abort();
  release();
  const error = await dial;
  assert.equal(error.message, 'Connection cancelled');
  assert.deepEqual(
    r.log.filter((l) => l.startsWith('connect')),
    ['connect wss://relay.example/v1/ws token1'],
  );
  assert.equal(transport.failures(), 0, 'giving a dial up is no failure');
  assert.equal((transport.lastError() as Error).message, 'Relay disconnected', 'and it leaves the words of the earlier loss alone');
  r.gate = null;
  await transport.transport.dial(3, new AbortController().signal, hooks());
  assert.deepEqual(r.tokens, [false, true, true], 'the cancelled dial did not use up the new token');
});

test('a dial given up while its socket is on its way lets that socket go once, and a newer dial keeps its own', async () => {
  const { r, transport, hooks, log } = rig();
  let fail = (_e: Error) => {};
  r.connect = () => new Promise((_, reject) => (fail = reject));
  const controller = new AbortController();
  const dial = transport.transport.dial(1, controller.signal, hooks()).catch((e) => e);
  await flush();
  controller.abort();
  controller.abort();
  assert.deepEqual(
    log.filter((l) => l.startsWith('drop')),
    ['drop 1000 dial cancelled'],
  );
  fail(new Error('relay connection failed'));
  assert.equal((await dial).message, 'relay connection failed');
  assert.equal(transport.failures(), 0);
  assert.equal(transport.lastError(), null);

  const first = new AbortController();
  const older = transport.transport.dial(2, first.signal, hooks('older')).catch((e) => e);
  await flush();
  r.connect = async () => HELLO;
  const newer = await transport.transport.dial(3, new AbortController().signal, hooks('newer'));
  assert.equal(newer.socket, 3);
  log.length = 0;
  first.abort();
  assert.deepEqual(log, [], 'the abort of an older dial does not touch the newer socket');
  fail(new Error('gone'));
  await older;
});

test('a socket that closes in the batch of its hello fails the dial with its close code or its refusal', async () => {
  const { r, transport, hooks } = rig();
  r.connect = async () => {
    transport.closed(null, 1012);
    return HELLO;
  };
  const closed = await transport.transport.dial(1, new AbortController().signal, hooks()).catch((e) => e);
  assert.equal(closed.message, 'relay connection closed');
  assert.equal(closed.closeCode, 1012);
  assert.equal(transport.failures(), 1);
  r.connect = async () => {
    transport.closed('capacity');
    return HELLO;
  };
  const refused = await transport.transport.dial(2, new AbortController().signal, hooks()).catch((e) => e);
  assert.equal(refused.refusal, 'capacity');
  assert.equal(refused.closeCode, 4503);
  assert.equal(transport.refusal(), 'capacity');
  assert.ok(transport.lastError() instanceof RelayRefused);
});

test('what the relay client hears of an open socket reaches the dial that owns it, and nothing else', async () => {
  const { transport, hooks, r } = rig();
  transport.heard(false);
  transport.incoming(10);
  transport.closed(null, 1006);
  await transport.transport.dial(1, new AbortController().signal, hooks('a'));
  transport.heard(false);
  transport.heard(true);
  transport.incoming(4000);
  transport.closed(null, 1012);
  transport.heard(false);
  transport.closed(null, 1012);
  assert.deepEqual(r.hooksLog, ['a progress false', 'a progress true', 'a incoming 4000', 'a closed 1012'], 'a close is told once');
  assert.equal((transport.lastError() as Error).message, 'Relay disconnected');
});

test('a socket closed with a refusal is told to the link by its code and kept as the refusal', async () => {
  const { transport, hooks, r } = rig();
  await transport.transport.dial(1, new AbortController().signal, hooks());
  transport.closed('disabled', 4423);
  assert.deepEqual(r.hooksLog, ['a closed 4423']);
  assert.equal(transport.refusal(), 'disabled');
});

test('the transport closes only the socket of the dial the link names, and restart lets an open socket go for a new one', async () => {
  const { transport, hooks, r, log } = rig();
  transport.restart('network changed');
  assert.deepEqual(log, []);
  await transport.transport.dial(1, new AbortController().signal, hooks());
  log.length = 0;
  transport.transport.close(9, 1000, 'old');
  assert.deepEqual(log, []);
  transport.restart('network changed');
  assert.deepEqual(log, ['drop 1000 network changed']);
  assert.deepEqual(r.hooksLog, ['a closed undefined']);
  transport.restart('again');
  transport.transport.close(1, 1000, 'late');
  assert.deepEqual(log, ['drop 1000 network changed']);
  await transport.transport.dial(2, new AbortController().signal, hooks('b'));
  transport.transport.close(2, 4000, 'ping unanswered');
  assert.equal(log.at(-1), 'drop 4000 ping unanswered');
  transport.closed(null, 1006);
  assert.deepEqual(r.hooksLog, ['a closed undefined'], 'a socket the link closed is not reported back');
});

test('a socket that is still opening is not restarted', async () => {
  const { transport, hooks, r, log } = rig();
  r.connect = () => new Promise(() => undefined);
  void transport.transport.dial(1, new AbortController().signal, hooks());
  await flush();
  log.length = 0;
  transport.restart('network changed');
  assert.deepEqual(log, []);
});

test('a renewal gets a new token from the account service, hands it to the open socket and brings the new expiry', async () => {
  const { transport, r } = rig();
  r.expiresAt = 9000;
  assert.deepEqual(await transport.transport.renewToken(), { expiresAt: 9000 });
  assert.deepEqual(r.tokens, [true]);
  assert.deepEqual(r.log, ['authenticate token1']);
});

test('a renewal whose socket is gone before its token comes is dropped: the next socket opens with its own token', async () => {
  const { transport, r, hooks } = rig();
  await transport.transport.dial(1, new AbortController().signal, hooks());
  let release = () => {};
  r.gate = new Promise<void>((resolve) => (release = resolve));
  const renewal = transport.transport.renewToken().catch((e) => e);
  transport.transport.close(1, 4000, 'ping unanswered');
  release();
  const error = await renewal;
  assert.equal(error.message, 'Connection cancelled');
  assert.equal(error.unauthorized, false);
  assert.equal(r.log.filter((l) => l.startsWith('authenticate')).length, 0, 'the old token was never handed to a socket it was not for');
});

test('a renewal that fails is tried again in silence; one the account refuses ends the link with its words', async () => {
  const { transport, r } = rig();
  r.authenticate = async () => {
    throw new Error('relay connection closed');
  };
  const soft = await transport.transport.renewToken().catch((e) => e);
  assert.equal(soft.unauthorized, false);
  assert.equal(transport.lastError(), null);
  r.authenticate = async () => ({ t: 'ok' });
  r.tokenError = new Error('Account service returned HTTP 401');
  const hard = await transport.transport.renewToken().catch((e) => e);
  assert.equal(hard.unauthorized, true);
  assert.equal(hard.halt, 'unauthorized');
  assert.equal((transport.lastError() as Error).message, 'Account service returned HTTP 401');
});

test('a ping asks the relay; its error answer, even from a relay that predates ping, counts as an answer', async () => {
  const { transport, r } = rig();
  const asked: string[] = [];
  r.request = async (m) => {
    asked.push(m.t);
    return { t: 'pong' };
  };
  await transport.transport.ping(1);
  r.request = async () => {
    throw new Error('relay: error');
  };
  await transport.transport.ping(1);
  assert.deepEqual(asked, ['ping']);
});

test('a ping on a gone socket rejects, and one that timed out never settles', async () => {
  await assert.rejects(
    pingRelay(async () => {
      throw new Error('relay disconnected');
    }),
    /relay disconnected/,
  );
  await assert.rejects(
    pingRelay(async () => {
      throw 'plain';
    }),
    /plain/,
  );
  let settled = false;
  pingRelay(async () => {
    throw new Error('relay acknowledgement timed out');
  }).then(
    () => (settled = true),
    () => (settled = true),
  );
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(settled, false);
});
