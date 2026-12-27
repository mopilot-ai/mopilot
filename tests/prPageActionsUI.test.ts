// The pull request page's actions in the window (PrActions, PrThreadActions, usePrAction): review, mark ready and merge with their one question, thread reply and resolve, progress, GitHub's reason, the refresh after each, a second click ignored and a late answer for another page dropped.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement } from 'react';
import { act } from 'react';
import { render, flush, click, byText } from './support/shell-chrome-kit.ts';
import { mockSource } from './support/stubs.ts';
import { installNativeStub } from './support/ports/native.ts';
import { check, page, thread, URL_ } from './support/prPageFixture.ts';
import { mergeQuestion, offered, doneWords } from '../src/lib/prActions.ts';

type Pending = { action?: any; url: string; done: (r: unknown) => void; fail: (e: Error) => void };
let reads: Pending[] = [];
let acts: Pending[] = [];
let optionReads: Pending[] = [];
const ask = (list: Pending[]) => (url: string, action?: unknown) =>
  new Promise((done, fail) => list.push({ url, action, done, fail } as Pending));
installNativeStub({ codePages: { pullRequest: ask(reads), act: ask(acts), mergeOptions: ask(optionReads), diff: ask([]) } });
mockSource('src/session/open.ts', { openLink: () => undefined });
// whether a chat about the pull request is still starting
let starting = false;
mockSource('src/components/pages/pullRequest/prChat.ts', { startRepoChat: async () => undefined, useChatStarting: () => starting });
mockSource('src/lib/visiblePoll.ts', { visiblePoll: () => () => undefined });
mockSource('src/components/pages/pullRequest/HostMarkdown.tsx', {
  HostMarkdown: ({ text }: { text: string }) => createElement('p', null, text),
});
mockSource('src/components/diff/DiffView.tsx', {
  parseUnifiedDiff: (text: string) => [{ path: text }],
  InlineDiff: () => createElement('pre', null, 'diff'),
});

await import('../src/lib/native/codePages.ts');
const { PrPage } = await import('../src/components/pages/pullRequest/PrPage.tsx');
const { usePrAction } = await import('../src/components/pages/pullRequest/usePrAction.ts');

beforeEach(() => {
  reads.length = 0;
  acts.length = 0;
  optionReads.length = 0;
});

const settle = async (list: Pending[], i: number, value: unknown) => {
  await act(async () => list[i].done(value));
  await flush();
};
const mount = async (p = page({ head: 'abc1234' }), url = URL_) => {
  const v = await render(createElement(PrPage, { url }));
  await settle(reads, 0, { ok: true, page: p });
  return v;
};
const options = { methods: ['squash', 'rebase'], default: 'squash', auto: true };
const textarea = async (el: Element | null, value: string) => {
  const w = (globalThis as any).window;
  await act(async () => {
    Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value);
    el!.dispatchEvent(new w.Event('input', { bubbles: true }));
  });
  await flush();
};
const submit = (form: Element | null) =>
  act(async () => void form!.dispatchEvent(new (globalThis as any).window.Event('submit', { bubbles: true, cancelable: true })));

test('the model: what each state offers, the merge question and the words after an action', () => {
  assert.deepEqual(offered(page({ state: 'open' })), { review: true, ready: false, merge: true });
  assert.deepEqual(offered(page({ state: 'draft' })), { review: true, ready: true, merge: false });
  assert.deepEqual(offered(page({ state: 'merged' })), { review: false, ready: false, merge: false });
  assert.equal(mergeQuestion(page(), 'squash', false), 'Merge fix/parser into main with a squash?');
  assert.equal(mergeQuestion(page(), 'merge', true), 'Merge fix/parser into main with a merge commit when checks pass?');
  assert.equal(mergeQuestion(page(), 'rebase', false), 'Merge fix/parser into main with a rebase?');
  assert.deepEqual(['merged', 'queued', 'sent', 'auto', 'ready', 'approve', 'changes', 'comment', 'done'].map(doneWords), [
    'Merged.',
    'Added to the merge queue.',
    'Merge sent to GitHub.',
    'It will merge when checks pass.',
    'Marked ready for review.',
    'Approved.',
    'Changes requested.',
    'Review sent.',
    'Done.',
  ]);
});

test('a draft offers Review and Ready, and marking ready shows progress, says so and refreshes', async () => {
  const v = await mount(page({ state: 'draft' }));
  assert.equal(v.host.textContent!.includes('Merge…'), false);
  await click(byText(v.host, 'Ready for review'));
  assert.deepEqual(acts[0].action, { type: 'ready' });
  assert.equal(acts[0].url, URL_);
  assert.ok(v.host.querySelector('button[disabled]'), 'busy while GitHub answers');
  await settle(acts, 0, { ok: true, done: 'ready' });
  assert.equal(reads.length, 2, 'the page is read again');
  assert.equal(v.host.querySelector('[role=status][data-ok=true]')?.textContent!.startsWith('Marked ready for review.'), true);
  await click(byText(v.host, 'Dismiss'));
  assert.equal(v.host.querySelector('[data-ok]'), null);
  await v.unmount();
});

test('merged and closed pull requests offer no review or merge', async () => {
  const v = await mount(page({ state: 'merged' }));
  assert.equal(v.host.querySelector('button[aria-expanded]'), null);
  await v.unmount();
});

test('a review: a verdict that needs words waits for them, then goes with the text and closes', async () => {
  const v = await mount();
  await click(byText(v.host, 'Review', 'button[aria-expanded]'));
  const form = v.host.querySelector('form[aria-label=Review]');
  await click(byText(v.host, 'Request changes', '[role=radio]'));
  assert.equal((byText(v.host, 'Submit review') as HTMLButtonElement).disabled, true);
  await submit(form);
  assert.equal(acts.length, 0, 'no text, nothing sent');
  await textarea(v.host.querySelector('textarea'), 'please fix');
  await click(byText(v.host, 'Submit review'));
  assert.deepEqual(acts[0].action, { type: 'review', verdict: 'changes', body: 'please fix', head: 'abc1234' });
  await settle(acts, 0, { ok: true, done: 'changes' });
  assert.equal(v.host.querySelector('form[aria-label=Review]'), null, 'the panel closes after it is sent');
  assert.ok(v.host.textContent!.includes('Changes requested.'));
  await v.unmount();
});

test('an approval needs no text; Cancel closes the panel; Review toggles it', async () => {
  const v = await mount();
  await click(byText(v.host, 'Review', 'button[aria-expanded]'));
  await click(byText(v.host, 'Cancel'));
  assert.equal(v.host.querySelector('form[aria-label=Review]'), null);
  await click(byText(v.host, 'Review', 'button[aria-expanded]'));
  await click(byText(v.host, 'Review', 'button[aria-expanded]'));
  assert.equal(v.host.querySelector('form[aria-label=Review]'), null);
  await click(byText(v.host, 'Review', 'button[aria-expanded]'));
  await click(byText(v.host, 'Submit review'));
  assert.deepEqual(acts[0].action, { type: 'review', verdict: 'approve', body: '', head: 'abc1234' });
  await settle(acts, 0, { ok: false, reason: 'failed', error: 'GitHub said: Can not approve your own pull request' });
  assert.equal(v.host.querySelector('[role=alert][data-ok=false]')?.textContent!.startsWith('GitHub said: Can not approve'), true);
  assert.ok(v.host.querySelector('form[aria-label=Review]'), 'a refused review keeps its text for another try');
  assert.equal(reads.length, 2);
  await v.unmount();
});

test('merge asks once, naming the branch and the method, and sends the head the page showed', async () => {
  const v = await mount();
  await click(byText(v.host, 'Merge…'));
  assert.deepEqual(optionReads[0].url, URL_);
  await settle(optionReads, 0, { ok: true, options });
  assert.ok(v.host.textContent!.includes('Merge fix/parser into main with a squash?'));
  await click(byText(v.host, 'Rebase and merge', '[role=radio]'));
  assert.ok(v.host.textContent!.includes('with a rebase?'));
  await click(v.host.querySelector('input[type=checkbox]'));
  assert.ok(v.host.textContent!.includes('with a rebase when checks pass?'));
  await click(byText(v.host, 'Merge when ready'));
  assert.deepEqual(acts[0].action, { type: 'merge', method: 'rebase', head: 'abc1234', auto: true });
  await settle(acts, 0, { ok: true, done: 'auto' });
  assert.ok(v.host.textContent!.includes('It will merge when checks pass.'));
  assert.equal(v.host.querySelector('[role=group][aria-label=Merge]'), null);
  await v.unmount();
});

test('a head that moved is refused in words and the page refreshes to show it', async () => {
  const v = await mount();
  await click(byText(v.host, 'Merge…'));
  await settle(optionReads, 0, { ok: true, options: { ...options, auto: false } });
  assert.equal(v.host.querySelector('input[type=checkbox]'), null, 'no merge-when-ready where the repository has none');
  await click(byText(v.host, 'Merge', '[aria-label=Merge] button.primary'));
  await settle(acts, 0, { ok: false, reason: 'failed', error: 'The pull request has new commits since you opened this page.' });
  assert.ok(v.host.textContent!.includes('new commits since you opened this page'));
  assert.equal(reads.length, 2);
  assert.ok(v.host.querySelector('[role=group][aria-label=Merge]'), 'the question stays for another try after a look');
  await v.unmount();
});

test('merge options that cannot be read, or that allow nothing, say so and offer no Merge', async () => {
  const v = await mount();
  await click(byText(v.host, 'Merge…'));
  await settle(optionReads, 0, { ok: false, reason: 'failed', error: 'GitHub CLI did not answer.' });
  assert.ok(v.host.textContent!.includes('GitHub CLI did not answer.'));
  assert.equal(maybe(v.host, '[aria-label=Merge] button.primary'), null);
  await click(byText(v.host, 'Cancel'));
  await click(byText(v.host, 'Merge…'));
  await settle(optionReads, 1, { ok: true, options: { methods: [], default: null, auto: false } });
  assert.ok(v.host.textContent!.includes('allows no merge method'));
  await click(byText(v.host, 'Cancel'));
  await click(byText(v.host, 'Merge…'));
  await act(async () => optionReads[2].fail(new Error('offline')));
  await flush();
  assert.ok(v.host.textContent!.includes('offline'));
  await v.unmount();
});
const maybe = (root: ParentNode, sel: string) => root.querySelector(sel);

test('closing the merge panel before the options arrive drops them', async () => {
  const v = await mount();
  await click(byText(v.host, 'Merge…'));
  await click(byText(v.host, 'Cancel'));
  await settle(optionReads, 0, { ok: true, options });
  assert.equal(v.host.querySelector('[aria-label=Merge]'), null);
  await v.unmount();
});

test('a thrown call is a reason too, and a second click while one is in flight sends nothing', async () => {
  const v = await mount(page({ state: 'draft' }));
  await click(byText(v.host, 'Ready for review'));
  await act(async () => acts[0].fail(new Error('network down')));
  await flush();
  assert.ok(v.host.textContent!.includes('network down'));
  await v.unmount();
  let twice: boolean[] = [];
  function Twice() {
    const api = usePrAction(URL_, () => undefined);
    return createElement(
      'button',
      { onClick: () => void Promise.all([api.run('a', { type: 'ready' }), api.run('b', { type: 'ready' })]).then((r) => (twice = r)) },
      'go',
    );
  }
  const w = await render(createElement(Twice));
  const before = acts.length;
  await click(w.host.querySelector('button'));
  assert.equal(acts.length, before + 1);
  await settle(acts, before, { ok: true, done: 'ready' });
  assert.deepEqual(twice, [true, false], 'the second was turned away');
  await w.unmount();
});

test('an answer that arrives after the page changed is dropped', async () => {
  let rerun = () => undefined as unknown;
  function Probe({ url }: { url: string }) {
    const api = usePrAction(url, () => undefined);
    rerun = () => api.run('x', { type: 'ready' });
    return createElement('p', null, api.said?.text ?? 'none');
  }
  const v = await render(createElement(Probe, { url: URL_ }));
  const before = acts.length;
  await act(async () => void rerun());
  await v.rerender(createElement(Probe, { url: `${URL_}0` }));
  await settle(acts, before, { ok: true, done: 'ready' });
  assert.equal(v.host.textContent, 'none');
  await v.unmount();
});

test('a review thread: reply with text, cancel, resolve and reopen', async () => {
  const v = await mount(page({ threads: [thread('1', 'a.ts', 2), thread('3', 'a.ts', 4, true)] }));
  const replies = [...v.host.querySelectorAll('button')].filter((b) => b.textContent === 'Reply');
  await click(replies[0]);
  await submit(v.host.querySelector('textarea[aria-label=Reply]')!.closest('form'));
  assert.equal(acts.length, 0, 'an empty reply sends nothing');
  await click(byText(v.host, 'Cancel'));
  await click(byText(v.host, 'Reply', 'button'));
  await textarea(v.host.querySelector('textarea[aria-label=Reply]'), 'thanks');
  await click(byText(v.host, 'Reply', 'button[type=submit]'));
  assert.deepEqual(acts[0].action, { type: 'reply', thread: '1', body: 'thanks' });
  await settle(acts, 0, { ok: true, done: 'done' });
  assert.equal(v.host.querySelector('textarea[aria-label=Reply]'), null);
  await click(byText(v.host, 'Resolve'));
  assert.deepEqual(acts[1].action, { type: 'resolve', thread: '1', resolved: true });
  await settle(acts, 1, { ok: true, done: 'done' });
  await click(byText(v.host, 'Reopen'));
  assert.deepEqual(acts[2].action, { type: 'resolve', thread: '3', resolved: false });
  await v.unmount();
});

test('a reply GitHub refuses keeps its text', async () => {
  const v = await mount(page({ threads: [thread('1', 'a.ts', 2)] }));
  await click(byText(v.host, 'Reply', 'button'));
  await textarea(v.host.querySelector('textarea[aria-label=Reply]'), 'oops');
  await click(byText(v.host, 'Reply', 'button[type=submit]'));
  await settle(acts, 0, { ok: false, reason: 'failed', error: 'GitHub said: Resource not accessible' });
  assert.equal((v.host.querySelector('textarea[aria-label=Reply]') as HTMLTextAreaElement).value, 'oops');
  assert.ok(v.host.textContent!.includes('Resource not accessible'));
  await v.unmount();
});

const pushed = async (v: Awaited<ReturnType<typeof mount>>, more: Record<string, unknown> = {}) => {
  await click(v.host.querySelector('button[aria-label=Refresh]'));
  await settle(reads, reads.length - 1, { ok: true, page: page({ head: 'def5678', ...more }) });
};

test('a merge question opened before a push does not merge the new commits', async () => {
  const v = await mount();
  await click(byText(v.host, 'Merge…'));
  await settle(optionReads, 0, { ok: true, options });
  await pushed(v);
  assert.ok(v.host.textContent!.includes('New commits were pushed. Look at them before you merge.'));
  const merge = () => byText(v.host, 'Merge', '[aria-label=Merge] button.primary') as HTMLButtonElement;
  assert.equal(merge().disabled, true);
  await click(merge());
  assert.equal(acts.length, 0);
  await click(byText(v.host, 'Cancel'));
  await click(byText(v.host, 'Merge…'));
  await settle(optionReads, 1, { ok: true, options });
  await click(merge());
  assert.equal(acts[0].action.head, 'def5678');
  await v.unmount();
});

test('an approval opened before a push waits for a new look, and keeps the words typed', async () => {
  const v = await mount();
  const toggle = () => click(byText(v.host, 'Review', 'button[aria-expanded]'));
  await toggle();
  await textarea(v.host.querySelector('textarea'), 'nice');
  await pushed(v);
  assert.ok(v.host.textContent!.includes('New commits were pushed. Look at them before you approve.'));
  await submit(v.host.querySelector('form[aria-label=Review]'));
  assert.equal(acts.length, 0);
  await toggle();
  await toggle();
  assert.equal(v.host.querySelector('textarea')!.value, 'nice');
  await click(byText(v.host, 'Submit review'));
  assert.deepEqual(acts[0].action, { type: 'review', verdict: 'approve', body: 'nice', head: 'def5678' });
  await settle(acts, 0, { ok: true, done: 'approve' });
  await toggle();
  assert.equal(v.host.querySelector('textarea')!.value, '', 'sent words are dropped');
  await textarea(v.host.querySelector('textarea'), 'never mind');
  await click(byText(v.host, 'Cancel'));
  await toggle();
  assert.equal(v.host.querySelector('textarea')!.value, '', 'Cancel drops them');
  await v.unmount();
});

test('on a merged pull request a refused thread action says why, and open panels are gone', async () => {
  const threads = [thread('1', 'a.ts', 2)];
  const v = await mount(page({ head: 'abc1234', threads }));
  await click(byText(v.host, 'Merge…'));
  await pushed(v, { state: 'merged', threads });
  assert.equal(v.host.querySelector('[aria-label=Merge]'), null);
  await click(byText(v.host, 'Resolve'));
  await settle(acts, 0, { ok: false, reason: 'failed', error: 'GitHub said: Resource not accessible' });
  assert.ok(v.host.querySelector('[role=alert][data-ok=false]')!.textContent!.includes('Resource not accessible'));
  assert.equal(v.host.querySelector('button[aria-expanded]'), null);
  await v.unmount();
});

test('a reply being typed is still there after a look at another tab, and goes once sent', async () => {
  const v = await mount(page({ threads: [thread('1', 'a.ts', 2), thread('3', 'a.ts', 4, true)] }));
  const box = () => [...v.host.querySelectorAll<HTMLTextAreaElement>('textarea[aria-label=Reply]')];
  const replies = () => [...v.host.querySelectorAll('button')].filter((b) => b.textContent === 'Reply');
  const away = async () => {
    await click(byText(v.host, 'Checks', '[role=tab]'));
    await click(byText(v.host, 'Conversation', '[role=tab]'));
  };
  await click(replies()[1]);
  await click(replies()[0]);
  await textarea(box()[0], 'first');
  await textarea(box()[1], 'second');
  await away();
  assert.deepEqual(
    box().map((b) => b.value),
    ['first', 'second'],
  );
  assert.equal(v.host.querySelector('details')!.open, true, 'the folded thread with a draft comes back unfolded');
  await submit(box()[0].closest('form'));
  await away();
  await settle(acts, 0, { ok: true, done: 'done' });
  assert.deepEqual(
    box().map((b) => b.value),
    ['second'],
  );
  // more typed while the answer is on its way was not sent, so it stays
  await submit(box()[0].closest('form'));
  await textarea(box()[0], 'second, and more');
  await settle(acts, 1, { ok: true, done: 'done' });
  assert.equal(box()[0].value, 'second, and more');
  await v.unmount();
});

test('while a chat about the pull request starts, its buttons say so and take no second press', async () => {
  const p = page({ checks: [check('unit', 'failure')], threads: [thread('1', 'parser.js', 3)] });
  const names = ['Fix checks', 'Review in new chat', 'Address in new chat'];
  const idle = await mount(p);
  for (const name of names) assert.equal((byText(idle.host, name) as HTMLButtonElement).disabled, false, name);
  await idle.unmount();
  reads.length = 0;
  starting = true;
  try {
    const v = await mount(p);
    const busy = [...v.host.querySelectorAll('button')].filter((b) => b.textContent!.trim() === 'Starting…');
    assert.deepEqual(
      busy.map((b) => [b.disabled, b.getAttribute('aria-busy')]),
      names.map(() => [true, 'true']),
    );
    await v.unmount();
  } finally {
    starting = false;
  }
});
