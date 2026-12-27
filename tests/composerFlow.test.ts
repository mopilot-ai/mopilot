// The composer's flow keys (src/components/composer): Send and go on, the send key with messages waiting, and "/plan <text>". Data is made up.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { act } from 'react';
import { dispatchComposerCommand } from '../src/lib/shortcutFocus.ts';
import { resetStash } from '../src/lib/promptStash.ts';
import { SENT_GO } from '../src/session/sentGo.ts';
import { all, fx, last, mountComposer, reset, settle, setSessionState, store } from './support/composer-setup.ts';
import { deferred } from './support/async-scenarios.ts';

beforeEach(() => {
  reset();
  localStorage.clear();
  resetStash();
});
const command = (name: Parameters<typeof dispatchComposerCommand>[0], detail?: unknown) =>
  act(async () => void dispatchComposerCommand(name, { detail }));
const heard = (name: string) => {
  const seen: any[] = [];
  window.addEventListener(name, (e: any) => seen.push(e.detail));
  return seen;
};
const queued = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  text: id,
  attachments: [],
  opts: {},
  origin: null,
  queuedAt: 0,
  ...extra,
});

test('Send and go on sends as Enter does and moves on only once the message went out', async () => {
  const seen = heard(SENT_GO);
  const m = await mountComposer({ threadId: 't1' });
  try {
    await command('send-and-go', { to: 'next' });
    await settle();
    assert.equal(all('send').length, 0, 'nothing to send');
    assert.deepEqual(seen, []);
    await m.type('first');
    await command('send-and-go', { to: 'next' });
    await settle();
    assert.equal(last('send')?.[2], 'first');
    assert.deepEqual(seen, [{ from: 't1', to: 'next' }]);
    // a send main refused goes back to the box and goes nowhere
    fx.sendAnswer = () => false;
    await m.type('second');
    await command('send-and-go', { to: 'new' });
    await settle();
    assert.equal(m.text, 'second');
    assert.equal(seen.length, 1);
  } finally {
    await m.unmount();
  }
});

test('with nothing typed, the send key sends the first queued message now; typed text sends as before', async () => {
  setSessionState('t1', { turn: 'running', queue: [queued('held', { waitingFor: 'hostRefused' }), queued('q1'), queued('q2')] });
  store.set({ runtime: { t1: { activeTurnId: 'turn' } } });
  const m = await mountComposer({ threadId: 't1' });
  try {
    await m.key('Enter');
    await settle();
    assert.deepEqual(last('sendNow'), ['sendNow', 't1', 'q1']);
    assert.equal(all('send').length, 0);
    // a second press while that one is under way is the same press
    const pending = deferred<any>();
    fx.sendNowAnswer = () => pending.promise;
    await m.key('Enter');
    await m.key('Enter');
    await settle();
    assert.equal(all('sendNow').length, 2);
    pending.resolve({ status: 'sent' });
    await settle();
    // typed text is a message to queue, not a key to send the queue
    await m.type('typed');
    await m.key('Enter');
    await settle();
    assert.equal(all('sendNow').length, 2);
    assert.equal(last('send')?.[2], 'typed');
    // nothing queued: the key does nothing
    setSessionState('t1', { queue: [] });
    await m.rerender();
    await m.key('Enter');
    await settle();
    assert.equal(all('sendNow').length, 2);
  } finally {
    await m.unmount();
  }
});

const planLine = (v: string) =>
  v.trim().startsWith('/plan') ? { kind: 'ui', command: { name: 'plan' }, args: v.trim().slice(5).trim() } : { kind: 'none' };

test('/plan <text> turns Plan mode on and sends the text now as a plan turn; plain /plan still toggles', async () => {
  fx.resolve = planLine;
  const m = await mountComposer({ threadId: 't1' });
  try {
    await m.type('/plan fix the flaky test');
    await m.key('Escape');
    await m.key('Enter');
    await settle();
    assert.deepEqual(last('session'), ['session', 't1', { plan: true }]);
    const sent = last('send')!;
    assert.equal(sent[2], 'fix the flaky test');
    assert.equal(sent[4].plan, true);
    assert.equal(m.text, '');
    // a refused send keeps what was written, without the command
    fx.sendAnswer = () => false;
    await m.type('/plan second try');
    await m.key('Escape');
    await m.key('Enter');
    await settle();
    assert.equal(m.text, 'second try');
    fx.sendAnswer = undefined;
    // plain /plan is the toggle it was
    await m.type('/plan');
    await m.key('Escape');
    await m.key('Enter');
    await settle();
    assert.equal(all('send').length, 2);
  } finally {
    await m.unmount();
  }
});

test('/plan <text> on a machine that takes no Plan keeps the line and says why', async () => {
  fx.resolve = planLine;
  fx.location = { machine: 'box', pending: false };
  const m = await mountComposer({ threadId: 't1' });
  try {
    await m.type('/plan do it');
    await m.key('Escape');
    await m.key('Enter');
    await settle();
    assert.equal(all('send').length, 0);
    assert.match(String(last('toast')?.[1]), /Plan mode.*box/);
    assert.equal(m.text, '/plan do it');
  } finally {
    await m.unmount();
  }
});

test('a goal that went out moves on too', async () => {
  const seen = heard(SENT_GO);
  store.set({ drafts: { t1: { text: 'ship the release', attachments: [], goal: true } } });
  const m = await mountComposer({ threadId: 't1' });
  try {
    await command('send-and-go', { to: 'next' });
    await settle();
    assert.equal(all('send').length, 1);
    assert.deepEqual(seen.at(-1), { from: 't1', to: 'next' });
  } finally {
    await m.unmount();
  }
});

test('with only a picture in the box, the hint says what Enter does with it, not that it sends the queue', async () => {
  setSessionState('t1', { turn: 'running', queue: [queued('q1')] });
  store.set({
    runtime: { t1: { activeTurnId: 'turn' } },
    drafts: {
      t1: { text: '', attachments: [{ kind: 'image', path: '/tmp/a.png', name: 'a.png', previewUrl: 'data:image/png;base64,AA==' }] },
    },
  });
  const m = await mountComposer({ threadId: 't1' });
  try {
    assert.doesNotMatch(m.editor().dataset.placeholder, /first queued message/);
    await m.key('Enter');
    await settle();
    assert.equal(all('sendNow').length, 0);
    assert.equal(all('send').length, 1, 'the picture went');
  } finally {
    await m.unmount();
  }
});

test('Enter held down, or pressed again just after a send, never sends the queue it just filled; a fresh press does', async () => {
  setSessionState('t1', { turn: 'running', queue: [queued('q1')] });
  store.set({ runtime: { t1: { activeTurnId: 'turn' } } });
  const m = await mountComposer({ threadId: 't1' });
  try {
    assert.match(m.editor().dataset.placeholder, /to send the first queued message/);
    await m.key('Enter', { repeat: true });
    await settle();
    assert.equal(all('sendNow').length, 0, 'a held key');
    await m.type('typed');
    await m.key('Enter');
    await settle();
    assert.equal(all('send').length, 1);
    await m.key('Enter');
    await settle();
    assert.equal(all('sendNow').length, 0, 'the second press of a double press');
    // a second later it is a press of its own
    const realNow = Date.now;
    Date.now = () => realNow() + 1500;
    try {
      await m.key('Enter');
      await settle();
    } finally {
      Date.now = realNow;
    }
    assert.equal(all('sendNow').length, 1);
    // nothing queued: the hint is the usual one
    setSessionState('t1', { queue: [] });
    await m.rerender();
    assert.match(m.editor().dataset.placeholder, /to queue for later/);
  } finally {
    await m.unmount();
  }
});

test('/plan <text> gives the line back whenever the send did not go: references that failed, a chat left meanwhile', async () => {
  fx.resolve = planLine;
  const m = await mountComposer({ threadId: 't1' });
  try {
    fx.refs = async () => {
      throw new Error('cannot read');
    };
    await m.type('/plan first');
    await m.key('Escape');
    await m.key('Enter');
    await settle();
    assert.equal(all('send').length, 0);
    assert.equal(m.text, '/plan first', 'the line as typed, back in the box');
    // references that went stale: the chat changed while they were read
    const refs = deferred<any[]>();
    fx.refs = () => refs.promise;
    await m.type('/plan second');
    await m.key('Escape');
    await m.key('Enter');
    await m.rerender({ threadId: 't2' });
    refs.resolve([]);
    await settle();
    assert.equal(all('send').length, 0);
    const kept = all('draft')
      .filter((d) => d[1] === 't1')
      .at(-1)![2];
    assert.equal(kept.text, '/plan second', 'saved as the line was typed');
  } finally {
    await m.unmount();
  }
});

test('Send and go moves on from a new chat that started a cloud task', async () => {
  const seen = heard(SENT_GO);
  store.set({ newChatCloudEnv: { id: 'env', label: 'Env' }, drafts: { home: { text: 'run it in the cloud', attachments: [] } } });
  fx.caps.cloud = 'native';
  fx.cloudExec = async () => ({ ok: true, id: 'task-1', output: '' });
  const m = await mountComposer({ threadId: null });
  try {
    await command('send-and-go', { to: 'new' });
    await settle();
    assert.equal(all('cloudExec').length, 1);
    assert.deepEqual(seen.at(-1), { from: null, to: 'new' });
  } finally {
    await m.unmount();
  }
});
test('Send and go moves on after a ! command that went out, and not after one that did not', async () => {
  const seen = heard(SENT_GO);
  fx.caps.shell = 'sage';
  store.set({ harnessOf: { t1: 'claude' }, threads: { t1: { cwd: '/proj' } }, drafts: { t1: { text: '!git status', attachments: [] } } });
  const m = await mountComposer({ threadId: 't1' });
  try {
    await command('send-and-go', { to: 'next' });
    await settle();
    assert.equal(all('send').length, 1);
    assert.deepEqual(seen.at(-1), { from: 't1', to: 'next' });
    const before = seen.length;
    fx.sendAnswer = () => false;
    await m.type('!ls');
    await command('send-and-go', { to: 'next' });
    await settle();
    assert.equal(seen.length, before);
  } finally {
    await m.unmount();
  }
});
