// A prompt the harness rejects: a lost session is opened again once, any other failure (or a harness with no quirks) ends the turn with its words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { sendPrompt } = require('../electron/harness/acp/prompt.cjs');
const settle = () => new Promise((r) => setImmediate(r));

function world(opts: { quirks?: any; request?: () => Promise<any>; ensure?: () => Promise<any> }) {
  const finished: any[] = [];
  const chat: any = {
    key: 'k',
    harness: 'fake',
    sessionId: 's',
    cwd: '/x',
    prompting: null,
    agent: { caps: {}, request: opts.request ?? (() => Promise.reject(new Error('Session not found'))) },
  };
  const host: any = {
    chats: new Map([['k', chat]]),
    starting: new Map(),
    quirksOf: () => opts.quirks,
    ensure: opts.ensure ?? (async () => chat),
    now: () => 1,
    label: () => 'Fake',
    signedInFn: () => {},
    authFailed: (_h: string, e: any) => e,
    items: { append: () => {} },
    emitEvent: () => {},
    cancelPermissions: () => {},
    unbindSession: () => {},
    endTools: () => {},
    finish: (c: any, reason: any, error: any) => {
      finished.push({ reason, error });
      c.prompting = null;
    },
  };
  return { host, finished };
}
const send = (host: any) => sendPrompt(host, 'k', { cwd: '/x', blocks: [{ type: 'text', text: 'hi' }] }, {});

test('a harness with no quirks, or none for a lost session, ends the turn with the failure words', async () => {
  for (const quirks of [undefined, {}]) {
    const { host, finished } = world({ quirks });
    await send(host);
    await settle();
    assert.equal(finished.length, 1);
    assert.match(String(finished[0].error), /Session not found/);
  }
});

test('a lost session that cannot be opened again ends the turn with the error words, whether an Error or a string', async () => {
  for (const [thrown, want] of [
    [new Error('boom'), 'boom'],
    ['plain words', 'plain words'],
  ] as const) {
    const { host, finished } = world({ quirks: { sessionLost: () => true } });
    let n = 0;
    const first = host.ensure;
    host.ensure = async (...a: any[]) => {
      if (n++ === 0) return first(...a);
      throw thrown;
    };
    await send(host);
    await settle();
    await settle();
    assert.equal(finished.at(-1).error, want);
  }
});

test('opening again leaves a newer start marker alone', async () => {
  const { host, finished } = world({ quirks: { sessionLost: () => true } });
  let n = 0;
  const first = host.ensure;
  host.ensure = async (...a: any[]) => {
    if (n++ === 0) return first(...a);
    host.starting.set('k', { cancelled: false });
    throw new Error('later');
  };
  await send(host);
  await settle();
  await settle();
  assert.equal(finished.at(-1).error, 'later');
  assert.equal(host.starting.size, 1);
});

test('a cause with no message is read as itself, and a second loss after reopening, a Stop, or a newer run each end the turn without another reopen', async () => {
  const lost = { sessionLost: () => true };
  // a plain-string cause
  let w = world({ quirks: lost, request: () => Promise.reject('gone') });
  w.host.ensure = async () => w.host.chats.get('k');
  await send(w.host);
  await settle();
  await settle();
  assert.ok(w.finished.length >= 1);
  // the reopened session loses it again: that is final
  let requests = 0;
  w = world({
    quirks: lost,
    request: () => {
      requests++;
      return Promise.reject(new Error('Session not found'));
    },
  });
  await send(w.host);
  for (let i = 0; i < 6; i++) await settle();
  assert.equal(requests, 2);
  assert.equal(w.finished.length, 1);
  // a run that was stopped is not reopened
  requests = 0;
  w = world({
    quirks: lost,
    request: () => {
      requests++;
      return Promise.reject(new Error('Session not found'));
    },
  });
  const origRequest = w.host.chats.get('k').agent.request;
  w.host.chats.get('k').agent.request = (...a: any[]) => {
    w.host.chats.get('k').prompting.cancelled = true;
    return origRequest(...a);
  };
  await send(w.host);
  for (let i = 0; i < 4; i++) await settle();
  assert.equal(requests, 1);
  // a newer run took the chat while it reopened: this one stops quietly
  w = world({ quirks: lost });
  const chat = w.host.chats.get('k');
  const ensure = w.host.ensure;
  w.host.ensure = async (...a: any[]) => {
    const again = await ensure(...a);
    chat.prompting = { other: true };
    return again;
  };
  let n = 0;
  const realEnsure = w.host.ensure;
  w.host.ensure = (...a: any[]) => (n++ === 0 ? ensure(...a) : realEnsure(...a));
  await send(w.host);
  for (let i = 0; i < 4; i++) await settle();
  assert.equal(w.finished.length, 0);
});
