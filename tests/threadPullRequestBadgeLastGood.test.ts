// A sidebar PR badge whose read GitHub refuses (a rate limit, no connection) keeps the last full answer the window got
// for each of its PRs, its colour and CI dot with it, as the summary's Pull requests list does (src/lib/prLastAnswer.ts).
// The badge's other behavior is tests/threadPullRequestBadge.test.ts; there the unknown state renders first, before the
// window has an answer to keep.
import { test, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { window } from './support/dom.ts';
import { installNativeStub } from './support/ports/native.ts';
import { stubStore } from './support/stubs.ts';

let answer: unknown = null;
let known: unknown;
installNativeStub({ peer: { referenceHistory: async () => ({}) } });
mock.module('../src/session/open.ts', { namedExports: { openFile: () => {}, openMessagePath: () => {}, openLink: () => {} } });
// the real helpers, loaded under their own URL before the reader is mocked
const realModule = '../src/lib/threadPullRequest.ts?real';
const real = await import(realModule);
mock.module('../src/lib/threadPullRequest.ts', {
  namedExports: {
    createPullRequestReader: () => Object.assign(async () => answer, { known: () => known }),
    savedReplies: real.savedReplies,
    historyVersion: real.historyVersion,
    anyChatLoading: real.anyChatLoading,
  },
});
mock.module('../src/harness/adapters/codexApi.ts', { namedExports: { codexApi: { threadAttachments: async () => ({ data: [] }) } } });
stubStore({
  nativeOf: () => 'native',
  useStore: Object.assign((fn: any) => fn({ conn: 'ready', runtime: {} }), { getState: () => ({ home: '/h', runtime: {} }) }),
});
const { createElement, act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { ThreadPullRequestBadge } = await import('../src/components/sidebar/ThreadPullRequestBadge.tsx');
const { lastAnswers } = await import('../src/lib/prLastAnswer.ts');

const prUrl = 'https://github.com/org/repo/pull/42';
const second = 'https://github.com/org/repo/pull/41';
const failing = { checks: 'failing', mergeable: 'MERGEABLE', mergeState: 'BLOCKED' };
const good = [
  { url: prUrl, number: 42, state: 'open', title: 'Latest', details: failing },
  { url: second, number: 41, state: 'merged', title: 'Earlier' },
];
const unknown = good.map(({ url, number }) => ({ url, number, state: 'unknown' }));

beforeEach(() => {
  lastAnswers.clear();
  known = undefined;
});

async function mount() {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host as any);
  await act(async () => root.render(createElement(ThreadPullRequestBadge, { threadId: 'chat', updatedAt: 1 })));
  return {
    badge: () => host.querySelector('button')!,
    unmount: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

test("a refused read keeps the badge's last colour, CI dot and every PR; the next answer replaces them", async () => {
  answer = { ...good[0], entries: good };
  const v = await mount();
  try {
    assert.equal(v.badge().className, 'thread-pr-badge open');
    assert.ok(v.badge().querySelector('.thread-pr-dot.failing'));
    // the minute's read is refused: the badge keeps what it last knew instead of a grey glyph with no dot
    answer = { ...unknown[0], entries: unknown };
    await act(async () => window.dispatchEvent(new window.Event('focus')));
    assert.equal(v.badge().className, 'thread-pr-badge open');
    assert.ok(v.badge().querySelector('.thread-pr-dot.failing'));
    assert.equal(v.badge().getAttribute('aria-label'), '2 pull requests · latest PR #42 · open · checks failing · Latest');
    // the window keeps single PRs: a chat's entries never go into its answers
    assert.equal(lastAnswers.get(prUrl)!.entries, undefined);
    assert.equal(lastAnswers.get(second)!.state, 'merged');
    answer = { url: prUrl, number: 42, state: 'merged', title: 'Latest' };
    await act(async () => window.dispatchEvent(new window.Event('focus')));
    assert.equal(v.badge().className, 'thread-pr-badge merged');
    assert.equal(v.badge().querySelector('.thread-pr-dot'), null);
  } finally {
    await v.unmount();
  }
});

test('a PR the window never read shows as unavailable when its read is refused', async () => {
  answer = unknown[0];
  const v = await mount();
  try {
    assert.equal(v.badge().className, 'thread-pr-badge unknown');
    assert.equal(v.badge().getAttribute('aria-label'), 'PR #42 · status unavailable');
  } finally {
    await v.unmount();
  }
});

test("a remounted row fills an earlier window's remembered PR from the window's answers without making it the window's own", async () => {
  lastAnswers.set(second, good[1] as any);
  answer = new Promise(() => {});
  const remembered = [{ url: prUrl, number: 42, state: 'closed' }, unknown[1]];
  known = { ...remembered[0], entries: remembered };
  const v = await mount();
  try {
    assert.equal(v.badge().className, 'thread-pr-badge closed');
    assert.equal(v.badge().getAttribute('aria-label'), '2 pull requests · latest PR #42 · closed');
    assert.equal(lastAnswers.get(prUrl), undefined);
    assert.deepEqual([...lastAnswers.keys()], [second]);
  } finally {
    await v.unmount();
  }
});
