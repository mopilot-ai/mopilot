// A send made before the chat's capabilities are read asks main for them: "not read yet" is never taken for "it can't" (src/components/composer/useComposerCaps.ts).
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { all, fx, last, mountComposer, reset, settle, store } from './support/composer-setup.ts';

beforeEach(() => reset());

const ABSENT = { state: 'absent', via: 'none' };
const NONE = { goal: ABSENT, plan: ABSENT, shell: ABSENT };
/** The window has not read them; main says `answer` when asked (null: it has none either). */
const unread = (answer: Record<string, object> | null) => {
  fx.capsLoaded = false;
  fx.chatCaps = NONE;
  fx.capsAnswer = async () => answer && { caps: { ...NONE, ...answer } };
};
/** Main's answer held back until the function returned is called. */
const heldAnswer = () => {
  let give!: (answer: object | null) => void;
  fx.capsAnswer = () => new Promise((done) => (give = done));
  return (answer: object | null) => give(answer);
};
type Mounted = Awaited<ReturnType<typeof mountComposer>>;
const write = async (m: Mounted, text: string) => {
  await m.type(text);
  await m.key('Escape');
};
const send = async (m: Mounted, text: string) => {
  await write(m, text);
  await m.key('Enter');
  await settle();
};
const goalDraft = (text: string) => store.set({ drafts: { home: { text, attachments: [], goal: true } } });
/** Runs `body` in a mounted composer. */
const within = async (threadId: string | null, body: (m: Mounted) => Promise<void>) => {
  const m = await mountComposer({ threadId });
  try {
    await settle();
    await body(m);
  } finally {
    await m.unmount();
  }
};

test('a /goal typed before they are read goes out, without a question to main', async () => {
  unread(null);
  fx.resolve = () => ({ kind: 'polyfill', command: { name: 'goal' }, args: 'watch the build' });
  await within(null, async (m) => {
    await send(m, '/goal watch the build');
    assert.deepEqual(last('goal'), ['goal', null, 'watch the build']);
    assert.equal(all('toast').length, 0);
    assert.equal(all('capsOf').length, 0);
  });
});

test('goal mode asks main once for two quick Enters, and sends what it allows', async () => {
  goalDraft('ship it');
  unread(null);
  const answer = heldAnswer();
  await within(null, async (m) => {
    await m.key('Enter');
    await m.key('Enter');
    assert.equal(all('capsOf').length, 1);
    assert.equal(all('send').length, 0);
    answer({ caps: { ...NONE, goal: { state: 'native', via: 'rpc' } } });
    await settle();
    assert.equal(all('send').length, 1);
    assert.equal(last('send')![4].goal, 'ship it');
    assert.equal(m.text, '');
  });
});

test('a goal main says no to, or has no answer for, keeps the text and says why', async () => {
  for (const answer of [{ goal: ABSENT }, null]) {
    reset();
    goalDraft('ship it');
    unread(answer);
    await within(null, async (m) => {
      await m.key('Enter');
      await settle();
      assert.equal(all('send').length, 0);
      assert.deepEqual(last('toast'), ['toast', 'Goals are unavailable in this chat', 'error']);
      assert.equal(m.text, 'ship it');
    });
  }
});

test('/plan with a request on an ACP agent waits for the answer instead of reaching the agent as words', async () => {
  store.set({ basicOf: { t1: 'kimi' }, threads: { t1: { cwd: '/proj' } } });
  unread({ plan: { state: 'native', via: 'config' } });
  // the app's /plan is offered for a plan the agent has; else an agent without a command list gets the line as it is
  fx.acpTyped = (text: string, _id: string, _commands: unknown, plan: { state: string }) =>
    text.startsWith('/plan') && plan.state !== 'absent'
      ? { kind: 'ui', command: { name: 'plan' }, args: text.slice(5).trim() }
      : { kind: 'passthrough', text };
  await within('t1', async (m) => {
    await send(m, '/plan fix the login');
    assert.deepEqual(last('session'), ['session', 't1', { plan: true }]);
    assert.equal(last('send')![2], 'fix the login');
    assert.equal(last('send')![4].plan, true);
  });
});

test('!command runs in the terminal once main says the agent has no shell of its own', async () => {
  store.set({ harnessOf: { t1: 'claude' }, threads: { t1: { cwd: '/proj' } } });
  unread({ shell: { state: 'sage', via: 'polyfill' } });
  await within('t1', async (m) => {
    await send(m, '!git status');
    assert.deepEqual(last('shell'), ['shell', 'git status', '/proj']);
  });
});

test('a message that does not turn on them waits for nothing', async () => {
  unread(null);
  await within(null, async (m) => {
    await send(m, 'Fix the build');
    assert.equal(all('capsOf').length, 0);
    assert.equal(last('send')![2], 'Fix the build');
  });
});

test('text changed while main is asked is not sent, and a box that shows another chat by then says nothing', async () => {
  store.set({ harnessOf: { t1: 'claude', t2: 'claude' }, threads: { t1: { cwd: '/proj' }, t2: { cwd: '/proj' } } });
  unread(null);
  const answer = heldAnswer();
  await within('t1', async (m) => {
    await write(m, '!ls');
    await m.key('Enter');
    await write(m, '!ls -la');
    answer(null);
    await settle();
    assert.deepEqual(last('toast'), ['toast', 'The message changed while it was sending. Send it again.']);
    assert.equal(m.text, '!ls -la');
    // the wait is over: the same box can be sent again
    await m.key('Enter');
    await m.rerender({ threadId: 't2' });
    const said = all('toast').length;
    answer(null);
    await settle();
    assert.equal(all('toast').length, said);
    assert.equal(all('send').length + all('shell').length, 0);
  });
});
