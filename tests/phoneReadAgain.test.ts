// What a page shows is read again in place after a gap in the connection nobody was told of: no loading words, no false "this changed", and a chat the computer may have forgotten is followed first.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush, click } from './support/phone/component-kit';
import { scripted } from './support/phone/m3';
const reviewPath = '../mobile/src/screens/Review';
const { Review } = await import(reviewPath);
const loadablePath = '../mobile/src/components/Loadable';
const { Loadable } = await import(loadablePath);
const relinkedPath = '../mobile/src/remote/relinked';
const { READ_AGAIN_MS } = await import(relinkedPath);
const followPath = '../mobile/src/presentation/follow';
const { ensureFollowed, holdFollow } = await import(followPath);
const useLoadPath = '../mobile/src/momo/useLoad';
const { useLoad } = await import(useLoadPath);

const mounted: any[] = [];
test.afterEach(async () => {
  for (const m of mounted.splice(0)) await act(async () => m.root.unmount()), m.host.remove();
  mock.timers.reset();
});
async function mount(node: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(node));
  await flush();
  return { host, root, text: () => host.textContent! };
}
/** A computer whose connection can have a gap. */
function computer(handler: (method: string, params: any) => unknown) {
  const s = scripted(handler);
  const subscribers = new Set<() => void>();
  s.runtime.subscribe = (f: () => void) => (subscribers.add(f), () => subscribers.delete(f));
  s.state.snap = { selectedPair: 'p', generation: 1, phase: 'online', relinks: 0 };
  const gap = async () => {
    s.state.snap = { ...s.state.snap, relinks: s.state.snap.relinks + 1 };
    await act(async () => subscribers.forEach((f) => f()));
    await flush();
    await flush();
  };
  return { ...s, gap, asked: (method: string) => s.calls.filter((c) => c[0] === method).length };
}
const change = (path: string, added = 1) => ({ path, status: 'modified', binary: false, added, removed: 0 });

test('the list of changes is read again under the rows on screen, after the chat is followed again', async () => {
  let files = [change('old.ts')];
  let release: null | (() => void) = null;
  const c = computer((m) => {
    if (m !== 'diff.list') return undefined;
    const answer = { files, total: files.length };
    return c.asked('diff.list') > 1 ? new Promise((r) => (release = () => r(answer))) : answer;
  });
  const { text } = await mount(createElement(Review, { runtime: c.runtime, chatId: 'c', back: () => {} }));
  assert.match(text(), /old\.ts/);
  files = [change('old.ts'), change('new.ts')];
  await c.gap();
  assert.equal(c.asked('diff.list'), 2);
  assert.equal(c.asked('chat.follow'), 2, 'a computer that started again knows of no follow');
  assert.ok(
    c.calls.findLastIndex((x) => x[0] === 'chat.follow') < c.calls.findLastIndex((x) => x[0] === 'diff.list'),
    'the follow goes first',
  );
  assert.match(text(), /old\.ts/, 'what is on screen stays until the answer');
  assert.doesNotMatch(text(), /Loading/);
  await act(async () => release!());
  await flush();
  assert.match(text(), /new\.ts/);
});

test('an open diff says that it changed only when it did', async () => {
  let words = 'const a = 1';
  const c = computer((m) => {
    if (m === 'diff.list') return { files: [change('a.ts')], total: 1 };
    if (m === 'diff.read') return { rows: [{ k: 'add', t: words }], next: null, total: 1 };
    return undefined;
  });
  const { host, text } = await mount(createElement(Review, { runtime: c.runtime, chatId: 'c', back: () => {} }));
  await act(async () => (host.querySelector('[aria-label^="View diff a.ts"]') as HTMLElement).click());
  await flush();
  assert.match(text(), /const a = 1/);
  await c.gap();
  assert.equal(c.asked('diff.read'), 2);
  assert.doesNotMatch(text(), /changed on your computer/);
  words = 'const a = 2';
  await c.gap();
  assert.match(text(), /changed on your computer/);
  await click('Reload');
  await flush();
  assert.match(text(), /const a = 2/);
  assert.doesNotMatch(text(), /changed on your computer/);
});

test('an open file is compared the same way, and a comparison that fails says nothing', async () => {
  let words = 'first';
  let broken = false;
  const c = computer((m) => {
    if (m === 'diff.list') return { files: [change('a.ts')], total: 1 };
    if (m === 'diff.read') return { rows: [{ k: 'add', t: 'x' }], next: null, total: 1 };
    if (m !== 'file.read') return undefined;
    if (broken) throw new Error('Request timed out');
    return { text: words };
  });
  const { host, text } = await mount(createElement(Review, { runtime: c.runtime, chatId: 'c', back: () => {} }));
  await act(async () => (host.querySelector('[aria-label^="View diff a.ts"]') as HTMLElement).click());
  await flush();
  await click('Open file');
  await flush();
  assert.match(text(), /first/);
  broken = true;
  words = 'second';
  await c.gap();
  assert.doesNotMatch(text(), /changed on your computer|timed out/);
  broken = false;
  await c.gap();
  assert.match(text(), /changed on your computer/);
});

test('a diff that is still loading when the gap comes is not compared with nothing', async () => {
  const waiting: Array<(v: unknown) => void> = [];
  const page = { rows: [{ k: 'add', t: 'x' }], next: null, total: 1 };
  const c = computer((m) => {
    if (m === 'diff.list') return { files: [change('a.ts')], total: 1 };
    if (m === 'diff.read') return new Promise((r) => waiting.push(r));
    return undefined;
  });
  const { host, text } = await mount(createElement(Review, { runtime: c.runtime, chatId: 'c', back: () => {} }));
  await act(async () => (host.querySelector('[aria-label^="View diff a.ts"]') as HTMLElement).click());
  await c.gap();
  await act(async () => waiting.forEach((give) => give(page)));
  await flush();
  assert.doesNotMatch(text(), /changed on your computer/);
});

test('a read again that fails leaves what is shown and tries a few times more', async () => {
  let fail = false;
  let reads = 0;
  const load = async () => {
    reads++;
    if (fail) throw new Error('no');
    return `value ${reads}`;
  };
  const page = (again: number) => createElement(Loadable, { load, what: 'x', again, children: (v: any) => v } as any);
  const { root, text } = await mount(page(0));
  assert.equal(text(), 'value 1');
  mock.timers.enable({ apis: ['setTimeout'] });
  fail = true;
  await act(async () => root.render(page(1)));
  await flush();
  for (const wait of READ_AGAIN_MS) {
    assert.equal(text(), 'value 1');
    await act(async () => mock.timers.tick(wait));
    await flush();
  }
  assert.equal(reads, 2 + READ_AGAIN_MS.length);
  await act(async () => mock.timers.tick(60_000));
  assert.equal(reads, 2 + READ_AGAIN_MS.length, 'then it waits for the next reason');
  fail = false;
  await act(async () => root.render(page(2)));
  await flush();
  assert.equal(text(), `value ${reads}`);
});

test('a first read that fails says so, and a later change of the reason reads again', async () => {
  let fail = true;
  const load = async () => {
    if (fail) throw new Error('It broke');
    return 'here';
  };
  const page = (again: number) => createElement(Loadable, { load, what: 'x', again, children: (v: any) => v } as any);
  const { root, text } = await mount(page(0));
  assert.match(text(), /It broke/);
  fail = false;
  await act(async () => root.render(page(1)));
  await flush();
  assert.equal(text(), 'here');
});

test('a page of MoMo reads again quietly: its data stays, a failure is not shown, and only the first failure is', async () => {
  let fail = false;
  let reads = 0;
  const c = computer(() => undefined);
  const seen: any[] = [];
  function Page({ version }: { version: number }) {
    const loaded = useLoad(c.runtime, async () => {
      reads++;
      if (fail) throw new Error('It broke');
      return reads;
    }, [version]);
    seen.push(loaded);
    return null;
  }
  const { root } = await mount(createElement(Page, { version: 0 }));
  assert.deepEqual([seen.at(-1).data, seen.at(-1).loading], [1, false]);
  seen.length = 0;
  await c.gap();
  assert.equal(seen.at(-1).data, 2);
  assert.ok(
    seen.every((s) => !s.loading),
    'nobody asked for this reading, so nothing says it is loading',
  );
  fail = true;
  await c.gap();
  assert.deepEqual([seen.at(-1).data, seen.at(-1).error, seen.at(-1).loading], [2, null, false]);
  await act(async () => root.render(createElement(Page, { version: 1 })));
  await flush();
  assert.equal(seen.at(-1).error, 'It broke', 'a reading the page asked for says its failure');
});

test('a follow counts until the next gap: one screen’s answer serves the others, and one on its way is waited for', async () => {
  let answers: Array<{ ok(): void; no(): void }> = [];
  const c = computer((m) =>
    m === 'chat.follow' ? new Promise((ok, no) => answers.push({ ok: () => ok({}), no: () => no(new Error('no')) })) : {},
  );
  const letGo = holdFollow(c.runtime, 'c');
  const first = ensureFollowed(c.runtime, 'c');
  const second = ensureFollowed(c.runtime, 'c');
  assert.equal(c.asked('chat.follow'), 1, 'the one on its way is waited for');
  answers.shift()!.ok();
  await Promise.all([first, second]);
  await ensureFollowed(c.runtime, 'c');
  assert.equal(c.asked('chat.follow'), 1);
  await c.gap();
  const again = ensureFollowed(c.runtime, 'c');
  assert.equal(c.asked('chat.follow'), 2, 'the gap may have cost it');
  answers.shift()!.no();
  await assert.rejects(again);
  const third = ensureFollowed(c.runtime, 'c');
  assert.equal(c.asked('chat.follow'), 3, 'one that failed is not waited for');
  answers.shift()!.ok();
  await third;
  letGo();
  answers = [];
});

test('a follow that fails after the gap is tried again before the page reads, and not after the page has gone', async () => {
  let refuse = 0;
  const c = computer((m) => {
    if (m === 'chat.follow' && refuse-- > 0) throw new Error('starting');
    if (m === 'diff.list') return { files: [change('a.ts')], total: 1 };
    return undefined;
  });
  await mount(createElement(Review, { runtime: c.runtime, chatId: 'c', back: () => {} }));
  assert.equal(c.asked('diff.list'), 1);
  mock.timers.enable({ apis: ['setTimeout'] });
  refuse = 1;
  await c.gap();
  assert.equal(c.asked('diff.list'), 1);
  await act(async () => mock.timers.tick(READ_AGAIN_MS[0]!));
  await flush();
  assert.equal(c.asked('diff.list'), 2);
  refuse = 99;
  await c.gap();
  const follows = c.asked('chat.follow');
  for (const m of mounted.splice(0)) await act(async () => m.root.unmount()), m.host.remove();
  mock.timers.tick(60_000);
  await flush();
  assert.equal(c.asked('chat.follow'), follows);
  assert.equal(c.asked('diff.list'), 2);
});

test('a chat that cannot be followed again is asked for a few times and then left', async () => {
  let refuse = false;
  const c = computer((m) => {
    if (m === 'chat.follow' && refuse) throw new Error('gone');
    if (m === 'diff.list') return { files: [change('a.ts')], total: 1 };
    return undefined;
  });
  const { text } = await mount(createElement(Review, { runtime: c.runtime, chatId: 'c', back: () => {} }));
  mock.timers.enable({ apis: ['setTimeout'] });
  refuse = true;
  const before = c.asked('chat.follow');
  await c.gap();
  for (const wait of READ_AGAIN_MS) {
    await act(async () => mock.timers.tick(wait));
    await flush();
  }
  await act(async () => mock.timers.tick(60_000));
  assert.equal(c.asked('chat.follow'), before + 1 + READ_AGAIN_MS.length);
  assert.match(text(), /a\.ts/, 'the page keeps what it has');
});

test('an answer or a failure that comes after the page has gone changes nothing and starts no new read', async () => {
  let release!: (ok: boolean) => void;
  let reads = 0;
  const load = () => {
    reads++;
    return new Promise<string>((resolve, reject) => (release = (ok) => (ok ? resolve('late') : reject(new Error('late failure')))));
  };
  for (const ok of [true, false]) {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(createElement(Loadable, { load, what: 'x', children: (v: any) => v } as any)));
    await act(async () => root.unmount());
    release(ok);
    await flush();
    host.remove();
  }
  assert.equal(reads, 2);
});
