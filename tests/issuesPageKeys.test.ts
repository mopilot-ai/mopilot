// The Issues page's keyboard, caching and pull request ways (src/components/pages/Issues.tsx, issues/state.ts, issues/IssueDetail.tsx): Enter and the arrow keys in the search box, a list read in the last minute not read again, a pasted number that is a pull request opening its page, and what a stranger's text, comments and sub-issues look like.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement, Fragment, act } from 'react';
import { render, flush, click, byText, type, press } from './support/shell-chrome-kit.ts';
import { mockSource, stubStore } from './support/stubs.ts';
import { installNativeStub } from './support/ports/native.ts';

type Wait = { args: unknown[]; done: (r: unknown) => void };
const lists: Wait[] = [];
const reads: Wait[] = [];
const ask =
  (into: Wait[]) =>
  (...args: unknown[]) =>
    new Promise((done) => into.push({ args, done }));
installNativeStub({ codePages: { issues: ask(lists), issue: ask(reads) } });
const log: unknown[][] = [];
let state: any;
stubStore({
  useStore: { getState: () => state },
  set: (v: object) => void Object.assign(state, v),
  newChatProject: () => null,
  navigate: (r: any) => void (log.push(['navigate', r]), (state.route = r)),
});
mockSource('src/store/localProjectDraft.ts', {
  selectLocalProject: () => undefined,
});
mockSource('src/session/open.ts', { openLink: () => undefined });
mockSource('src/components/pages/pullRequest/HostMarkdown.tsx', {
  HostMarkdown: ({ text }: { text: string }) => createElement('p', null, text),
});
mockSource('src/components/pages/pullRequest/openPage.ts', {
  openPullRequestPage: (u: string) => void log.push(['pull', u]),
});

const { Issues, IssuesNav } = await import('../src/components/pages/Issues.tsx');
const { useIssues, loadIssues, FRESH_MS } = await import('../src/components/pages/issues/state.ts');
const { cutTitle } = await import('../src/lib/issuesPage.ts');

const row = (n: number, more: Record<string, unknown> = {}) => ({
  url: `https://github.com/acme/demo/issues/${n}`,
  ref: `acme/demo #${n}`,
  repo: 'acme/demo',
  title: `Issue ${n}`,
  state: 'open',
  labels: [],
  updatedAt: null,
  dueDate: null,
  blocked: false,
  group: 'acme/demo',
  closeReason: null,
  subIssues: null,
  ...more,
});
beforeEach(() => {
  lists.length = reads.length = log.length = 0;
  state = { savedProjects: [], route: { name: 'issues' } };
  localStorage.clear();
  useIssues.setState({
    source: 'github',
    scope: 'assigned',
    group: {},
    query: '',
    lists: {},
    selected: null,
  });
});

const settle = async (w: Wait, value: unknown) => {
  await act(async () => w.done(value));
  await flush();
};
const mount = () => render(createElement(Fragment, null, createElement(IssuesNav), createElement(Issues)));
const box = (host: HTMLElement) => host.querySelector('input')!;
const active = (host: HTMLElement) => host.querySelector('.review-pr-row[aria-selected="true"] .review-pr-title')?.textContent;

test('a list read in the last minute, or being read, is not read again; Refresh and an old list are', async () => {
  const real = Date.now;
  let now = 1_000_000;
  Date.now = () => now;
  try {
    loadIssues('github', 'assigned');
    loadIssues('github', 'assigned');
    assert.equal(lists.length, 1, 'one still being read');
    await settle(lists[0], { ok: true, issues: [row(1)], more: false });
    now += FRESH_MS - 1;
    loadIssues('github', 'assigned');
    assert.equal(lists.length, 1, 'read a moment ago');
    loadIssues('github', 'assigned', true);
    assert.equal(lists.length, 2, 'Refresh always reads');
    await settle(lists[1], { ok: true, issues: [row(1)], more: false });
    now += FRESH_MS;
    loadIssues('github', 'assigned');
    assert.equal(lists.length, 3, 'a minute old');
    await settle(lists[2], {
      ok: false,
      reason: 'rate_limited',
      error: 'Slow down.',
    });
    loadIssues('github', 'assigned');
    assert.equal(lists.length, 4, 'a list that failed is tried again');
  } finally {
    Date.now = real;
  }
});

test('Enter in the search box opens the pasted link, the arrow keys move through the rows and Enter opens the one on', async () => {
  const v = await mount();
  await settle(lists[0], {
    ok: true,
    issues: [row(1), row(2), row(3)],
    more: false,
  });
  const input = box(v.host);
  await act(async () => input.focus());
  await flush();
  assert.equal(active(v.host), 'Issue 1');
  await press(input, 'ArrowDown');
  await press(input, 'ArrowDown');
  assert.equal(active(v.host), 'Issue 3');
  await press(input, 'ArrowDown');
  assert.equal(active(v.host), 'Issue 3', 'stops at the end');
  await press(input, 'ArrowUp');
  await press(input, 'Enter');
  assert.equal(useIssues.getState().selected?.row.url, row(2).url);
  assert.ok(v.host.querySelector('[class*=active]'), 'the row the keys are on shows while typing');
  await type(input, 'https://github.com/acme/demo/issues/77');
  assert.equal(active(v.host)?.trim(), 'Open acme/demo #77');
  await press(input, 'Enter');
  assert.equal(useIssues.getState().selected?.row.url, 'https://github.com/acme/demo/issues/77');
  assert.equal(useIssues.getState().query, '');
  await act(async () => input.blur());
  await flush();
  assert.equal(v.host.querySelector('[class*=active]'), null, 'and shows nothing once the box is left');
  await v.unmount();
});

test('a pasted number that is a pull request opens the pull request page, and the issue page is not left on it', async () => {
  useIssues.setState({ selected: { source: 'github', row: row(9) } });
  const v = await mount();
  await settle(reads[0], {
    ok: true,
    pullRequest: 'https://github.com/acme/demo/pull/9',
  });
  assert.deepEqual(log, [['pull', 'https://github.com/acme/demo/pull/9']]);
  assert.equal(useIssues.getState().selected, null);
  await v.unmount();
});

test('a very long title is cut in the list and whole on its page; a stranger’s text lays out by its own direction', async () => {
  const long = `${'ab '.repeat(80)}end`;
  assert.equal(cutTitle('short'), 'short');
  assert.equal(cutTitle(long).length, 120);
  assert.ok(cutTitle(long).endsWith('…'));
  const v = await mount();
  await settle(lists[0], {
    ok: true,
    issues: [row(1, { title: long, subIssues: { done: 1, total: 3 } })],
    more: false,
  });
  assert.equal(v.host.querySelector('.review-pr-title')!.textContent, cutTitle(long));
  assert.equal(v.host.querySelector('.review-pr-title')!.getAttribute('dir'), 'auto');
  assert.ok(v.host.textContent!.includes('1/3 sub-issues'));
  await click(byText(v.host, '…', '.review-pr-row'));
  await settle(reads[0], {
    ok: true,
    issue: {
      ...row(1, { title: long, subIssues: { done: 1, total: 3 } }),
      author: 'amy',
      body: 'مرحبا',
      comments: [{ id: 'c', author: 'ليلى', body: 'نعم', at: null, url: null }],
      moreComments: true,
      commentsNote: null,
    },
  });
  assert.equal(v.host.querySelector('h1')!.textContent, long, 'whole on the page');
  assert.equal(v.host.querySelector('h1')!.getAttribute('dir'), 'auto');
  assert.ok(v.host.querySelector('strong[dir=auto]') && v.host.querySelectorAll('[dir=auto] p').length >= 2);
  assert.ok(v.host.textContent!.includes('Older comments aren’t shown') && v.host.textContent!.includes('1/3 sub-issues'));
  await click(v.host.querySelector('[aria-label="Refresh"]'));
  await settle(reads[1], {
    ok: true,
    issue: {
      ...row(1),
      author: null,
      body: 'b',
      comments: [],
      moreComments: false,
      commentsNote: 'Comments can’t be read with this connection.',
    },
  });
  assert.ok(v.host.textContent!.includes('Comments can’t be read with this connection.'));
  assert.equal(v.host.textContent!.includes('Older comments'), false);
  await v.unmount();
});
