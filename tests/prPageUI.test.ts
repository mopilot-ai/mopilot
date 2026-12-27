// The pull request page in the window (src/components/pages/pullRequest): loading, each refusal, the header and status strip, its three tabs, its "in new chat" actions, polling while a check runs, late answers dropped, and the Code Review page choosing it behind its flag.
import { test, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement } from 'react';
import { act } from 'react';
import { render, flush, click, byText } from './support/shell-chrome-kit.ts';
import { mockSource } from './support/stubs.ts';
import { installNativeStub } from './support/ports/native.ts';
import { page, check, thread, URL_ } from './support/prPageFixture.ts';

let reads: { url: string; done: (r: unknown) => void; fail: (e: Error) => void }[] = [];
let diffs: { url: string; done: (r: unknown) => void; fail: (e: Error) => void }[] = [];
let opened: string[] = [];
let chats: [string, string][] = [];
let polls: { key: string; ms: number; run: () => void }[] = [];
let flag = false;
const ask = (list: typeof reads) => (url: string) => new Promise((done, fail) => list.push({ url, done, fail }));
installNativeStub({
  codePages: { pullRequest: ask(reads), diff: ask(diffs) },
  flags: { isEnabled: (key: string) => key === 'shared.codeHost.pages' && flag, onChanged: () => () => undefined },
});
mockSource('src/session/open.ts', { openLink: (u: string) => opened.push(u) });
/** the requests whose chat is still starting */
const starting = new Set<string>();
mockSource('src/components/pages/pullRequest/prChat.ts', {
  useChatStarting: (request: string) => starting.has(request),
  startRepoChat: async (repo: string, text: string) => void chats.push([repo, text]),
});
mockSource('src/lib/visiblePoll.ts', {
  visiblePoll: (key: string, ms: number, run: () => void) => {
    const poll = { key, ms, run };
    polls.push(poll);
    return () => void polls.splice(polls.indexOf(poll), 1);
  },
});
mockSource('src/components/pages/pullRequest/HostMarkdown.tsx', {
  HostMarkdown: ({ text }: { text: string }) => createElement('p', null, text),
});
mockSource('src/components/diff/DiffView.tsx', {
  parseUnifiedDiff: (text: string) => [{ path: text }],
  InlineDiff: ({ file }: { file: { path: string } }) => createElement('pre', null, `diff of ${file.path}`),
});
mockSource('src/components/pages/review/PullRequestView.tsx', {
  PRView: () => createElement('p', null, 'old view'),
  noChecksReported: () => false,
});
mockSource('src/components/pages/review/LocalReview.tsx', { LocalReview: () => createElement('p', null, 'local changes') });

const { PrPage } = await import('../src/components/pages/pullRequest/PrPage.tsx');

// the arrays are captured by the mocks above, so they are emptied in place
beforeEach(() => {
  reads.length = 0;
  diffs.length = 0;
  opened = [];
  chats = [];
  polls.length = 0;
  flag = false;
});

const settle = async (list: typeof reads, i: number, value: unknown) => {
  await act(async () => list[i].done(value));
  await flush();
};
const answer = (i: number, p = page()) => settle(reads, i, { ok: true, page: p });
const tab = (host: HTMLElement, name: string) => byText(host, name, '[role=tab]');
const mount = async (url = URL_) => render(createElement(PrPage, { url }));

test('loading, then the header, the strip and the conversation', async () => {
  const v = await mount();
  assert.ok(v.host.querySelector('[aria-label="Loading pull request"]'));
  await answer(
    0,
    page({
      reviewers: [{ login: 'bo', state: 'approved' }],
      comments: [
        { id: 'c', author: 'amy', body: 'hello', at: '2026-01-01T00:00:00Z', kind: 'comment', url: null },
        { id: 'd', author: 'bo', body: ' ', at: null, kind: 'approved', url: null },
      ],
      threads: [thread('1', 'a.ts', 2), thread('2', 'a.ts', null), thread('3', 'a.ts', 4, true)],
      threadsLimited: true,
    }),
  );
  const text = v.host.textContent!;
  for (const part of [
    'Fix the parser #7',
    'Open',
    'fix/parser → main',
    '@amy',
    '+3 −1',
    'No conflicts',
    'bo approved',
    'Parser fix.',
    'hello',
    'Review comments · 2 unresolved',
    'line 2',
    'outdated',
    'Resolved · line 4 · cy',
    'More comments are on GitHub.',
  ])
    assert.ok(text.includes(part), part);
  await click(byText(v.host, 'View'));
  await click(byText(v.host, 'Open on GitHub'));
  assert.deepEqual(opened, ['https://github.com/acme/demo/pull/7#r1', URL_]);
  await click(byText(v.host, 'Review in new chat'));
  await click(byText(v.host, 'Address in new chat'));
  assert.deepEqual(
    chats.map(([repo, said]) => [repo, said.split(' ')[0]]),
    [
      ['acme/demo', 'Review'],
      ['acme/demo', 'Address'],
    ],
  );
  await v.unmount();
});

test('empty and finished pull requests', async () => {
  const v = await mount();
  await answer(0, page({ state: 'merged', body: ' ', updatedAt: null, changedFiles: 0, files: [], threads: [thread('1', 'a', 1)] }));
  assert.ok(v.host.textContent!.includes('Merged into main'));
  assert.ok(v.host.textContent!.includes('No description'));
  assert.equal(v.host.textContent!.includes('Address in new chat'), false, 'nothing to address on a merged one');
  await click(tab(v.host, 'Checks'));
  assert.ok(v.host.textContent!.includes('No checks'));
  await click(tab(v.host, 'Files'));
  assert.ok(v.host.textContent!.includes('No changes'));
  assert.equal(polls.length, 0, 'a merged pull request is not polled');
  await v.unmount();
  const w = await mount();
  await answer(1, page({ body: '' }));
  assert.ok(w.host.textContent!.includes('No comments yet'));
  await w.unmount();
  const x = await mount();
  await answer(2, page({ threadsError: 'GitHub sent incomplete review comments.' }));
  assert.ok(x.host.textContent!.includes('Couldn’t read the review comments: GitHub sent incomplete review comments.'));
  await x.unmount();
});

test('review comments that fail on a refresh stay beside the reason; unreadable and cut lists say so', async () => {
  const v = await mount();
  await answer(0, page({ threads: [thread('1', 'a.ts', 2)] }));
  await click(v.host.querySelector('[aria-label=Refresh]'));
  await answer(1, page({ threadsError: 'GitHub is limiting requests.' }));
  assert.ok(v.host.textContent!.includes('thread 1'));
  assert.ok(v.host.textContent!.includes('Couldn’t read the review comments'));
  await click(v.host.querySelector('[aria-label=Refresh]'));
  await answer(2, page({ threadsLimited: true, changedFiles: 102 }));
  assert.ok(v.host.textContent!.includes('More comments are on GitHub.'));
  assert.equal(v.host.textContent!.includes('No comments yet'), false);
  await click(tab(v.host, 'Files'));
  assert.ok(v.host.textContent!.includes('Showing 1 of 102 files.'));
  await v.unmount();
});

test('each refusal is said, with Retry where retrying could help', async () => {
  const v = await mount();
  await settle(reads, 0, { ok: false, reason: 'signed_out', error: 'GitHub CLI is not signed in.' });
  assert.ok(v.host.querySelector('[role=alert]')!.textContent!.includes('not signed in'));
  await click(byText(v.host, 'Open in browser'));
  assert.deepEqual(opened, [URL_]);
  await click(byText(v.host, 'Retry'));
  await act(async () => reads[1].fail(new Error('the bridge broke')));
  await flush();
  assert.ok(v.host.textContent!.includes('the bridge broke'));
  await click(byText(v.host, 'Retry'));
  await settle(reads, 2, { ok: false, reason: 'unsupported', error: 'Pull request pages aren’t available for GitLab yet.' });
  assert.equal(v.host.textContent!.includes('Retry'), false);
  await v.unmount();
});

test('checks: failing first, a run opens its page, and Fix checks asks a new chat', async () => {
  const v = await mount();
  await answer(
    0,
    page({
      checks: [
        check('lint', 'success'),
        { ...check('unit', 'failure'), url: 'https://ci/1' },
        check('e2e', null, 'in_progress'),
        check('gate', null, 'queued'),
      ],
    }),
  );
  assert.ok(v.host.textContent!.includes('1 check failing'));
  assert.ok(tab(v.host, 'Checks').textContent!.includes('1 ✕'));
  await click(byText(v.host, 'Fix checks'));
  assert.match(chats[0][1], /^Fix the failing checks/);
  await click(tab(v.host, 'Checks'));
  const rows = [...v.host.querySelectorAll('[aria-label=Checks] li')];
  assert.deepEqual(
    rows.map((r) => r.getAttribute('data-outcome')),
    ['failed', 'pending', 'pending', 'passed'],
  );
  await click(rows[0].querySelector('button'));
  assert.equal(rows[3].querySelector('button'), null);
  assert.deepEqual(opened, ['https://ci/1']);
  await v.unmount();
  const w = await mount();
  await answer(1, page({ checks: [check('lint', 'success')] }));
  assert.ok(tab(w.host, 'Checks').textContent!.includes('1'));
  await w.unmount();
});

test('files: listed while the diff reads, then the diff; a failure can be retried; a push reads it again', async () => {
  const v = await mount();
  await answer(0);
  assert.equal(diffs.length, 0, 'not read until the tab shows');
  await click(tab(v.host, 'Files'));
  assert.ok(v.host.querySelector('[aria-label="Changed files"]')!.textContent!.includes('parser.js'));
  await settle(diffs, 0, { ok: false, reason: 'failed', error: 'This diff is too large.' });
  assert.ok(v.host.textContent!.includes('too large'));
  await click(byText(v.host, 'Retry'));
  await act(async () => diffs[1].fail(new Error('offline')));
  await flush();
  assert.ok(v.host.textContent!.includes('offline'));
  await click(byText(v.host, 'Retry'));
  await settle(diffs, 2, { ok: true, diff: 'one' });
  assert.ok(v.host.textContent!.includes('diff of one'));
  await click(tab(v.host, 'Conversation'));
  await click(tab(v.host, 'Files'));
  assert.equal(diffs.length, 3, 'the same head is not read again');
  await click(v.host.querySelector('[aria-label=Refresh]'));
  await answer(1, page({ head: 'h2' }));
  assert.equal(diffs.length, 4);
  // an answer for the head before the next push arrives late and is dropped
  await click(v.host.querySelector('[aria-label=Refresh]'));
  await answer(2, page({ head: 'h3' }));
  await settle(diffs, 3, { ok: true, diff: 'stale' });
  assert.equal(v.host.textContent!.includes('diff of stale'), false);
  await settle(diffs, 4, { ok: true, diff: 'three' });
  assert.ok(v.host.textContent!.includes('diff of three'));
  await v.unmount();
});

test('a running check is polled; a poll never stacks, a failed refresh keeps the page, and late answers are dropped', async () => {
  const v = await mount();
  const running = page({ checks: [check('e2e', null, 'in_progress')] });
  await answer(0, running);
  assert.deepEqual(
    polls.map((p) => [p.key, p.ms]),
    [[`pr-page:${URL_}`, 20_000]],
  );
  await act(async () => polls[0].run());
  await act(async () => polls[0].run());
  assert.equal(reads.length, 2, 'a poll waits for the read in flight');
  await settle(reads, 1, { ok: false, reason: 'rate_limited', error: 'GitHub is limiting requests.' });
  assert.ok(v.host.textContent!.includes('Couldn’t refresh: GitHub is limiting requests.'));
  assert.ok(v.host.textContent!.includes('Fix the parser'));
  await click(byText(v.host, 'Retry'));
  await click(v.host.querySelector('[aria-label=Refresh]'));
  await answer(3, page({ title: 'Newest' }));
  await answer(2, page({ title: 'Older' }));
  assert.ok(v.host.textContent!.includes('Newest'));
  assert.equal(v.host.textContent!.includes('Couldn’t refresh'), false);
  // another link: the old one's read in flight no longer reaches the page
  await click(v.host.querySelector('[aria-label=Refresh]'));
  const other = 'https://github.com/acme/demo/pull/8';
  await v.rerender(createElement(PrPage, { url: other }));
  await answer(4, page({ title: 'Previous link' }));
  assert.equal(v.host.textContent!.includes('Previous link'), false);
  await answer(5, page({ title: 'Eighth', url: other }));
  assert.ok(v.host.textContent!.includes('Eighth'));
  await v.unmount();
  assert.equal(polls.length, 0);
});

test('Code Review shows the page behind its flag, for a github.com link, and the older view otherwise', async () => {
  const { Review } = await import('../src/components/pages/Review.tsx');
  const { useReview } = await import('../src/components/pages/review/state.ts');
  const pr = {
    number: 7,
    title: 't',
    url: 'https://github.com/Acme/Demo/pull/7',
    repository: { name: 'demo', nameWithOwner: 'acme/demo' },
    updatedAt: '',
  };
  useReview.setState({ selected: null });
  const v = await render(createElement(Review));
  assert.ok(v.host.textContent!.includes('local changes'));
  await act(async () => useReview.setState({ selected: pr }));
  assert.ok(v.host.textContent!.includes('old view'));
  flag = true;
  await act(async () => useReview.setState({ selected: { ...pr } }));
  assert.equal(reads.at(-1)!.url, URL_);
  const asked = reads.length;
  await act(async () => useReview.setState({ selected: { ...pr, url: 'https://github.corp.test/acme/demo/pull/7' } }));
  assert.ok(v.host.textContent!.includes('old view'), 'a GitHub Enterprise link keeps the view that can read it');
  assert.equal(reads.length, asked);
  await v.unmount();
  mock.reset();
});

test('the list marks the pull request picked, whatever the casing of its link', async () => {
  const { ReviewNav } = await import('../src/components/pages/Review.tsx');
  const { useReview } = await import('../src/components/pages/review/state.ts');
  const row = (url: string) => ({ number: 7, title: url, url, repository: { name: 'demo', nameWithOwner: 'acme/demo' }, updatedAt: '' });
  const listed = [row('https://github.com/Acme/Demo/pull/7'), row('https://github.corp.test/a/b/pull/1')];
  useReview.setState({ lists: { mine: listed, review: [], team: [] }, selected: null, query: '' });
  const v = await render(createElement(ReviewNav));
  const marked = () => [...v.host.querySelectorAll('.review-pr-row.selected .review-pr-title')].map((e) => e.textContent);
  assert.deepEqual(marked(), []);
  await act(async () => useReview.setState({ selected: row(URL_) }));
  assert.deepEqual(marked(), [listed[0].url]);
  await act(async () => useReview.setState({ selected: listed[1] }));
  assert.deepEqual(marked(), [listed[1].url]);
  await v.unmount();
});

test('a button whose chat is still starting says so and takes no press', async () => {
  starting.has = () => true;
  const v = await mount();
  await answer(0, page());
  const busy = [...v.host.querySelectorAll('button')].filter((b) => b.textContent!.trim() === 'Starting…');
  assert.ok(busy.length >= 1 && busy.every((b) => (b as HTMLButtonElement).disabled && b.getAttribute('aria-busy') === 'true'));
  starting.has = Set.prototype.has;
  await v.unmount();
});
