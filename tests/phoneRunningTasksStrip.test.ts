// The phone's line above the composer for what still runs (#6151 G6): only for a computer that says it lists the tasks; "2 running", the sheet with each task, its time and its stop, a task's page with its steps and output.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { useState } from 'react';
import { act, click, createElement, createRoot, flush } from './support/phone/component-kit';
import { withOutbox } from './support/phone/outbox-kit';
import { waitFor } from './support/waitFor';
import { fakeDraft } from './support/phone/drafts';

const stripPath = '../mobile/src/components/RunningTasks';
const hookPath = '../mobile/src/remote/useRunningTasks';
const threadPath = '../mobile/src/screens/Thread';
const { RunningTasks, elapsed } = await import(stripPath);
const { readTasks, tasksPoll } = await import(hookPath);
const { Thread } = await import(threadPath);
const g = globalThis as any;
const POLL = { ...tasksPoll };

const mounted: any[] = [];
async function unmountAll() {
  for (const old of mounted.splice(0)) await act(async () => old.unmount());
  document.body.replaceChildren();
}
afterEach(async () => {
  await unmountAll();
  Object.assign(tasksPoll, POLL);
  g.__phoneAppState = undefined;
});
const wait = async (ms = 15) => {
  await act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
  await flush();
};

/** Waits until `done` holds, letting the screen settle between looks: what a poll does is awaited, not guessed at. */
const until = (done: () => boolean, what: string) => waitFor(done, what, { step: () => wait(5) });

const NOW = 1_000_000;
const agent = { id: 'claude:a', kind: 'agent', title: 'Review', startedAt: NOW - 72_000, toolUses: 4, latestTool: 'Read', stoppable: true };
const command = { id: 'claude:b', kind: 'command', title: 'npm test', stoppable: false };

function computer(o: { runningTasks?: boolean; tasks?: any[]; stopped?: boolean | Error } = {}) {
  const state = { tasks: o.tasks ?? [agent, command], fail: false };
  const calls: any[] = [];
  const request: any = async (method: string, params: any) => {
    if (method === 'machine.hello') return { capabilities: { ...(o.runningTasks === false ? {} : { runningTasks: true }) } };
    calls.push([method, params]);
    if (state.fail) throw new Error('Request timed out');
    if (method === 'chat.tasks')
      return { now: NOW, tasks: state.tasks.map((t) => (t.id === params.taskId && t.kind === 'command' ? { ...t, output: 'ok 12' } : t)) };
    if (o.stopped instanceof Error) throw o.stopped;
    return { stopped: o.stopped ?? true };
  };
  return { request, calls, state, reads: () => calls.filter(([m]) => m === 'chat.tasks').length };
}
/** The strip in its chat, which keeps what the computer last said (`remote/useKnownChat.ts`). */
function InChat(props: any) {
  const [last, learned] = useState<any>(null);
  return createElement(RunningTasks, { ...props, last, learned });
}
async function strip(request: any, on = true, chatId = 'c') {
  await unmountAll();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push(root);
  await act(async () => root.render(createElement(InChat, { request, chatId, on })));
  await wait();
  return {
    text: () => document.body.textContent!,
    render: async (next: boolean, chat = chatId) => {
      await act(async () => root.render(createElement(InChat, { request, chatId: chat, on: next })));
      await wait();
    },
  };
}
const stripButton = () => [...document.querySelectorAll('button')].find((b) => /^\d+ running$/.test(b.getAttribute('aria-label') ?? ''));
const openStrip = async () => {
  await act(async () => stripButton()!.click());
  await wait();
};

test('time reads as a clock', () => {
  assert.deepEqual([-5, 7000, 72_000, 3_729_000].map(elapsed), ['0:00', '0:07', '1:12', '1:02:09']);
});

test('a reply is checked, and a task it cannot read is left out', () => {
  for (const reply of [null, {}, { now: 'x', tasks: [] }, { now: 1, tasks: 'no' }])
    assert.throws(() => readTasks(reply, 0), /running tasks/);
  const read = readTasks(
    { now: 500, tasks: [null, { id: 'x' }, { id: 'x', title: 't', kind: 'other' }, { ...command, output: 'o' }, agent] },
    400,
  );
  assert.equal(read.ahead, 100);
  assert.deepEqual(read.tasks, [{ ...command, output: 'o' }, agent]);
});

test('nothing is asked of a computer that does not list tasks, or while the chat is not followed', async () => {
  const older = computer({ runningTasks: false });
  const one = await strip(older.request);
  assert.equal(older.reads(), 0);
  assert.equal(one.text(), '');
  const away = computer();
  await strip(away.request, false);
  assert.equal(away.reads(), 0);
  const unreachable = await strip(async () => {
    throw new Error('Computer is offline');
  });
  assert.equal(unreachable.text(), '');
});

test('the line counts, its sheet lists each task with its time and its stop, and a task has a page', async () => {
  const mac = computer();
  const v = await strip(mac.request);
  assert.match(v.text(), /^2 running›?$/);
  await openStrip();
  assert.match(v.text(), /Sub-agent · 1:1[123] · 4 steps/);
  assert.match(v.text(), /Stop ends only that task\. The chat keeps going\./);
  assert.equal(
    [...document.querySelectorAll('button')].filter((b) => /^Stop /.test(b.getAttribute('aria-label') ?? '')).length,
    1,
    'only what can be stopped',
  );
  await click('Review');
  assert.match(v.text(), /Latest: Read/);
  await click('Stop Review');
  await wait();
  assert.deepEqual(mac.calls.find(([m]) => m === 'chat.taskStop')?.[1], { chatId: 'c', taskId: 'claude:a' });
  // the task ends: its page says so and keeps its name, with no Stop
  mac.state.tasks = [command];
  await click('Stop Review');
  await wait();
  assert.match(v.text(), /Sub-agent · Ended/);
  assert.equal(
    [...document.querySelectorAll('button')].some((b) => /^Stop /.test(b.getAttribute('aria-label') ?? '')),
    false,
  );
});

test('a command’s page asks for its output, and one that cannot be stopped says where to stop it', async () => {
  const mac = computer({
    tasks: [
      { ...command, startedAt: NOW - 1000 },
      { ...agent, toolUses: 1 },
    ],
  });
  const v = await strip(mac.request);
  await openStrip();
  await click('npm test');
  await wait();
  assert.match(v.text(), /ok 12/);
  assert.match(v.text(), /Stop it on your computer\./);
  await click('Back');
  await click('Review');
  assert.match(v.text(), /1 stepLatest: Read/);
});

test('a task that ends while its page is open says so there; closed, with nothing left, the line goes', async () => {
  tasksPoll.busy = 5;
  const mac = computer({ tasks: [agent] });
  const v = await strip(mac.request);
  await openStrip();
  await click('Review');
  mac.state.tasks = [];
  await until(() => /Sub-agent · Ended/.test(v.text()), 'the page says the task ended');
  await click('Close');
  await wait();
  assert.equal(stripButton(), undefined);
});

test('a task’s page outlives a read that failed: it still runs there, and its time goes on', async () => {
  tasksPoll.busy = 5;
  tasksPoll.idle = 5;
  const mac = computer({ tasks: [agent] });
  const v = await strip(mac.request);
  await openStrip();
  await click('Review');
  mac.state.fail = true;
  const before = mac.reads();
  await until(() => mac.reads() > before + 2, 'it is asked again');
  assert.doesNotMatch(v.text(), /Ended/);
  await click('Back');
  assert.doesNotMatch(v.text(), /Nothing is running now/, 'nor is the list empty');
  await click('Review');
  mac.state.fail = false;
  mac.state.tasks = [];
  await until(() => /Sub-agent · Ended/.test(v.text()), 'the computer says that it ended');
});

test('the open sheet keeps what it said while the computer is away and until it is read again; closed meanwhile, its tasks go', async () => {
  const mac = computer({ tasks: [agent] });
  const v = await strip(mac.request);
  const stop = () => [...document.querySelectorAll('button')].find((b) => /^Stop /.test(b.getAttribute('aria-label') ?? ''));
  const off = () => stop()?.getAttribute('aria-disabled');
  await openStrip();
  assert.equal(off(), 'false');
  await click('Review');
  assert.equal(off(), 'false');
  await v.render(false);
  assert.doesNotMatch(v.text(), /Ended/);
  assert.equal(off(), 'true', 'nobody is there to be told');
  await click('Back');
  assert.doesNotMatch(v.text(), /Nothing is running now/);
  assert.equal(off(), 'true');
  mac.state.tasks = [];
  const away = mac.reads();
  await v.render(true);
  await until(() => mac.reads() > away && /Nothing is running now\./.test(v.text()), 'the computer says that nothing runs any more');
  // closed while nobody confirms the count
  mac.state.tasks = [agent];
  const again = await strip(mac.request);
  await openStrip();
  await again.render(false);
  assert.ok(stop());
  await click('Close');
  await wait();
  await openStrip();
  assert.equal(stop(), undefined, 'the line is the one the chat remembers: it opens nothing');
  // while the computer is there and a read of them fails, the line goes too
  tasksPoll.busy = 5;
  await strip(mac.request);
  await openStrip();
  tasksPoll.idle = 60_000;
  mac.state.fail = true;
  const before = mac.reads();
  await until(() => mac.reads() > before, 'it is asked again');
  await wait();
  assert.ok(stop());
  await click('Close');
  assert.equal(stripButton(), undefined);
});

test('the open sheet does not keep the tasks of another chat', async () => {
  const v = await strip(computer({ tasks: [agent] }).request);
  await openStrip();
  await v.render(false, 'another');
  assert.match(v.text(), /Nothing is running now\./);
});

test('a list that empties while open says so', async () => {
  tasksPoll.busy = 5;
  const mac = computer();
  const v = await strip(mac.request);
  await openStrip();
  mac.state.tasks = [];
  await until(() => /Nothing is running now\./.test(v.text()), 'the list says nothing runs');
});

test('a refused or failed Stop says why', async () => {
  for (const [stopped, words] of [
    [false, /could not be stopped/],
    [new Error('Your computer is offline or asleep.'), /offline or asleep/],
  ] as const) {
    const mac = computer({ tasks: [agent], stopped: stopped as any });
    const v = await strip(mac.request);
    await openStrip();
    await click('Stop Review');
    await wait();
    assert.match(v.text(), words);
  }
});

test('reads repeat while tasks run, wait in the background, and a failed read shows nothing', async () => {
  Object.assign(tasksPoll, { busy: 5, idle: 5 });
  const mac = computer();
  const v = await strip(mac.request);
  await until(() => mac.reads() > 2, 'it reads again and again');
  g.__phoneAppState = 'background';
  await wait(10);
  const held = mac.reads();
  await wait(30);
  assert.equal(mac.reads(), held);
  g.__phoneAppState = 'active';
  mac.state.fail = true;
  await until(() => !stripButton(), 'a failed read takes the strip away');
  await v.render(false);
  const after = mac.reads();
  await wait(30);
  assert.equal(mac.reads(), after);
});

test('a read asked for while one is out goes right after it, and an answer after leaving is dropped', async () => {
  let release: () => void = () => {};
  let reads = 0;
  const base = computer({ tasks: [agent, command] });
  const request: any = async (method: string, params: any) => {
    if (method === 'chat.tasks' && ++reads === 2) await new Promise<void>((resolve) => (release = resolve));
    return base.request(method, params);
  };
  tasksPoll.busy = 5;
  await strip(request);
  await until(() => reads === 2, 'the second read is out');
  tasksPoll.busy = 60_000;
  await openStrip();
  await click('npm test');
  await act(async () => release());
  await until(() => reads === 3 && /ok 12/.test(document.body.textContent!), 'the read asked for meanwhile goes right after');
  reads = 1;
  await click('Back');
  await click('Review');
  await unmountAll();
  await act(async () => release());
  await wait();
});

test('the chat screen shows the strip above its composer', async () => {
  const mac = computer({ tasks: [agent] });
  const runtime: any = {
    snapshot: () => ({ selectedPair: 'p', generation: 1 }),
    onEvent: () => () => {},
    request: async (method: string, params: any) =>
      method === 'chat.follow'
        ? { rev: 1, feedSeq: 0, session: { turn: 'idle', cards: [] }, itemsShape: 'rows', items: [] }
        : mac.request(method, params),
  };
  withOutbox(runtime);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push(root);
  await act(async () => root.render(createElement(Thread, { runtime, chatId: 'c', back: () => {}, drafts: fakeDraft('') })));
  await wait(30);
  assert.match(host.textContent!, /1 running/);
});

test('a read that was out when the chat was left changes nothing and asks for no more', async () => {
  let release: () => void = () => {};
  let reads = 0;
  const base = computer();
  const request: any = async (method: string, params: any) => {
    if (method === 'chat.tasks') {
      reads++;
      await new Promise<void>((resolve) => (release = resolve));
    }
    return base.request(method, params);
  };
  await strip(request);
  await until(() => reads === 1, 'the first read is out');
  await unmountAll();
  await act(async () => release());
  await wait(30);
  assert.equal(reads, 1);
});
