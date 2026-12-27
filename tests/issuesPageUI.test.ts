// The Issues page in the window (src/components/pages/Issues.tsx and pages/issues): sources and lists, each state the nav says, search, one issue read, and "Start in new chat" with the issue picked in the project that can start from it.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement, Fragment, act } from 'react';
import { render, flush, click, byText, type } from './support/shell-chrome-kit.ts';
import { mockSource, stubStore } from './support/stubs.ts';
import { installNativeStub } from './support/ports/native.ts';

type Wait = { args: unknown[]; done: (r: unknown) => void; fail: (e: Error) => void };
const lists: Wait[] = [];
const reads: Wait[] = [];
const starts: unknown[][] = [];
let startAnswer: () => unknown = () => ({ ok: false, error: 'no' });
const ask =
  (into: Wait[]) =>
  (...args: unknown[]) =>
    new Promise((done, fail) => into.push({ args, done, fail }));
const origins: Record<string, string> = { '/work/Demo': 'https://github.com/Acme/Demo.git' };
let gitRepos = new Set(['/work/Demo']);
let picked: string | null = null;
installNativeStub({
  dialog: { openFolder: async () => picked },
  codePages: { issues: ask(lists), issue: ask(reads) },
  git: {
    startSource: async (...a: unknown[]) => (starts.push(a), startAnswer()),
    run: async (path: string, args: string[]) =>
      args[0] === 'remote'
        ? {
            ok: path in origins,
            stdout: `origin\t${origins[path]} (fetch)
`,
            stderr: '',
          }
        : { ok: gitRepos.has(path), stdout: 'true', stderr: '' },
  },
});
const log: unknown[][] = [];
let state: any;
stubStore({
  useStore: { getState: () => state },
  set: (v: object) => void (log.push(['set', v]), Object.assign(state, v)),
  newChatProject: () => state.savedProjects[0] ?? null,
  createProject: async (path: string) => {
    state.savedProjects = [...state.savedProjects, { id: path, roots: [{ path }] }];
    return path;
  },
  navigate: (r: any) => void (log.push(['navigate', r]), (state.route = r)),
});
mockSource('src/store/localProjectDraft.ts', { selectLocalProject: (id: string) => void log.push(['project', id]) });
mockSource('src/session/open.ts', { openLink: (u: string) => void log.push(['open', u]) });
mockSource('src/components/pages/pullRequest/HostMarkdown.tsx', {
  HostMarkdown: ({ text }: { text: string }) => createElement('p', null, text),
});

// the bridge's types are a module of their own: loaded, so its declarations count as run
await import('../src/lib/native/codePages.ts');
const { Issues, IssuesNav } = await import('../src/components/pages/Issues.tsx');
const { useIssues } = await import('../src/components/pages/issues/state.ts');
const { startFromIssue } = await import('../src/components/pages/issues/startIssue.ts');
const { matching, scopeOn, emptyWords, dueOf, groupsOf, inGroup, groupWords, issueLinkOf, stubRow } = await import(
  '../src/lib/issuesPage.ts'
);

const row = (n: number, more: Record<string, unknown> = {}) => ({
  url: `https://github.com/acme/demo/issues/${n}`,
  ref: `acme/demo #${n}`,
  repo: 'acme/demo',
  title: `Issue ${n}`,
  state: 'open',
  labels: [{ name: 'bug', color: 'd73a4a' }],
  updatedAt: '2026-01-01T00:00:00Z',
  dueDate: null,
  blocked: false,
  group: 'acme/demo',
  closeReason: null,
  subIssues: null,
  ...more,
});
const demo = { id: 'p1', roots: [{ path: '/work/Demo' }] };

beforeEach(() => {
  lists.length = reads.length = starts.length = log.length = 0;
  state = { savedProjects: [demo], route: { name: 'issues' } };
  gitRepos = new Set(['/work/Demo']);
  localStorage.clear();
  useIssues.setState({ source: 'github', scope: 'assigned', group: {}, query: '', lists: {}, selected: null });
});

const settle = async (w: Wait, value: unknown) => {
  await act(async () => w.done(value));
  await flush();
};
const mount = () => render(createElement(Fragment, null, createElement(IssuesNav), createElement(Issues)));
const rows = (host: HTMLElement) => [...host.querySelectorAll('.review-pr-row .review-pr-title')].map((e) => e.textContent);
const refresh = (host: HTMLElement) => click(host.querySelector('[aria-label="Refresh issues"]'));

test('a search keeps rows with every word; a source offers only its own lists', () => {
  const list = [row(1, { title: 'Parser crash' }), row(2, { title: 'Dark mode', labels: [], group: null })];
  assert.deepEqual(
    matching(list, 'PARSER bug').map((i) => i.title),
    ['Parser crash'],
  );
  assert.equal(matching(list, '  ').length, 2);
  assert.equal(scopeOn('linear', 'mentioned'), 'assigned');
  assert.equal(scopeOn('github', 'mentioned'), 'mentioned');
  assert.deepEqual(
    [emptyWords('assigned', ''), emptyWords('created', ''), emptyWords('mentioned', ''), emptyWords('assigned', 'x')],
    ['Nothing assigned to you', 'No open issues of yours', 'No open issues mention you', 'No matches'],
  );
});

test('the nav: loading, rows, search, empty, more, other lists and sources, each read once', async () => {
  const v = await mount();
  assert.ok(v.host.querySelector('[aria-label="Loading issues"]'));
  assert.ok(v.host.textContent!.includes('Select an issue'));
  assert.deepEqual(lists[0].args, ['github', 'assigned']);
  await settle(lists[0], { ok: true, issues: [row(1), row(2, { updatedAt: null })], more: true });
  assert.deepEqual(rows(v.host), ['Issue 1', 'Issue 2']);
  assert.ok(v.host.textContent!.includes('Showing the 2 most recently updated'));
  await type(v.host.querySelector('input'), 'nothing like it');
  assert.ok(v.host.textContent!.includes('No matches'));
  await type(v.host.querySelector('input'), '');
  await click(byText(v.host, 'Created', '[aria-pressed]'));
  await settle(lists[1], { ok: true, issues: [], more: false });
  assert.ok(v.host.textContent!.includes('No open issues of yours'));
  await click(byText(v.host, 'Assigned', '[aria-pressed]'));
  assert.deepEqual(rows(v.host), ['Issue 1', 'Issue 2'], 'a list read before shows at once');
  assert.equal(lists.length, 2, 'and, read in the last minute, is not read again');
  await click(byText(v.host, 'Linear', '[role=tab]'));
  assert.equal(v.host.textContent!.includes('Mentioned'), false);
  await settle(lists[2], { ok: false, reason: 'not_connected', error: 'Connect Linear to see your issues.' });
  await click(byText(v.host, 'Open Connectors'));
  assert.deepEqual(log.at(-1), ['navigate', { name: 'settings', section: 'connectors' }]);
  await v.unmount();
});

test('a failed refresh keeps the rows, signing out drops them, and a late answer is dropped', async () => {
  const v = await mount();
  await settle(lists[0], { ok: true, issues: [row(1)], more: false });
  await refresh(v.host);
  await settle(lists[1], { ok: false, reason: 'rate_limited', error: 'GitHub is limiting requests.' });
  assert.deepEqual(rows(v.host), ['Issue 1']);
  await click(byText(v.host, 'Retry'));
  await refresh(v.host);
  await settle(lists[3], { ok: true, issues: [row(4)], more: false });
  await settle(lists[2], { ok: true, issues: [row(3)], more: false });
  assert.deepEqual(rows(v.host), ['Issue 4']);
  await refresh(v.host);
  await act(async () => lists[4].fail(new Error('bridge broke')));
  await flush();
  assert.ok(v.host.textContent!.includes('bridge broke'));
  await refresh(v.host);
  await settle(lists[5], { ok: false, reason: 'signed_out', error: 'GitHub CLI is not signed in.' });
  assert.deepEqual(rows(v.host), []);
  assert.equal(v.host.querySelector('[aria-label="Loading issues"]'), null);
  await v.unmount();
});

test('signing out drops everything read from that source, and a list of it still out cannot bring it back', async () => {
  const v = await mount();
  await settle(lists[0], { ok: true, issues: [row(1)], more: false });
  useIssues.setState({ selected: { source: 'github', row: row(1) } });
  await click(byText(v.host, 'Created', '[aria-pressed]'));
  await click(byText(v.host, 'Assigned', '[aria-pressed]'));
  await refresh(v.host);
  await settle(lists[2], { ok: false, reason: 'signed_out', error: 'GitHub CLI is not signed in.' });
  await settle(lists[1], { ok: true, issues: [row(9)], more: false });
  assert.equal(useIssues.getState().selected, null);
  assert.deepEqual(Object.keys(useIssues.getState().lists), ['github:assigned']);
  useIssues.setState({ lists: { ...useIssues.getState().lists }, selected: { source: 'linear', row: row(2) } });
  await refresh(v.host);
  await settle(reads.length ? lists.at(-1)! : lists.at(-1)!, { ok: false, reason: 'signed_out', error: 'Out.' });
  assert.equal(useIssues.getState().selected?.source, 'linear', 'another source’s issue stays open');
  await v.unmount();
});

test('an opened issue: loading, text and comments, a failed read with Retry, and a late answer for another dropped', async () => {
  const v = await mount();
  await settle(lists[0], { ok: true, issues: [row(1), row(2)], more: false });
  await click(byText(v.host, 'Issue 1', '.review-pr-row'));
  assert.ok(v.host.querySelector('[aria-label="Loading issue"]'));
  await click(byText(v.host, 'Issue 2', '.review-pr-row'));
  await settle(reads[0], { ok: true, issue: { ...row(1), author: 'amy', body: 'first body', comments: [] } });
  assert.equal(v.host.textContent!.includes('first body'), false);
  await settle(reads[1], { ok: false, reason: 'failed', error: 'GitHub CLI couldn’t read this.' });
  await click(byText(v.host, 'Retry'));
  const issue = {
    ...row(2),
    author: 'amy',
    body: 'the body',
    comments: [
      { id: 'c', author: 'bo', body: 'me too', at: '2026-01-01T00:00:00Z', url: null },
      { id: 'd', author: 'cy', body: 'x', at: null, url: null },
    ],
  };
  await settle(reads[2], { ok: true, issue });
  for (const part of ['the body', 'me too', '@amy', 'bug', 'open']) assert.ok(v.host.textContent!.includes(part), part);
  await click(v.host.querySelector('[aria-label="Refresh"]'));
  await act(async () => reads[3].fail(new Error('offline')));
  await flush();
  assert.ok(v.host.textContent!.includes('offline') && v.host.textContent!.includes('the body'));
  await click(v.host.querySelector('[aria-label="Refresh"]'));
  await settle(reads[4], {
    ok: true,
    issue: { ...issue, body: ' ', author: null, state: '', labels: [], updatedAt: null, closeReason: null },
  });
  assert.ok(v.host.textContent!.includes('No description'));
  await click(byText(v.host, 'Open', '.btn-pill'));
  assert.deepEqual(log.at(-1), ['open', row(2).url]);
  startAnswer = () => ({ ok: false, error: 'This folder’s origin is not a GitHub repository.' });
  await click(byText(v.host, 'Start in new chat'));
  assert.ok(v.host.textContent!.includes('origin is not a GitHub repository'));
  await v.unmount();
});

test('Start in new chat picks the issue in the project that can start from it', async () => {
  const open = (r: ReturnType<typeof row>) => useIssues.setState({ selected: { source: 'github', row: r } });
  open(row(1));
  startAnswer = () => ({ ok: true, kind: 'issue', number: 1, title: 'Issue 1' });
  assert.equal(await startFromIssue('github', row(1)), null);
  assert.deepEqual(starts[0], ['/work/Demo', row(1).url]);
  assert.deepEqual(log, [
    ['project', 'p1'],
    [
      'set',
      {
        newChatHost: null,
        newChatCloudEnv: null,
        newChatWorkspace: null,
        newChatWorktree: null,
        newChatBranch: { path: '/work/Demo', branch: null, issue: { number: 1, title: 'Issue 1' } },
      },
    ],
    ['navigate', { name: 'home' }],
  ]);
  const picked = async (source: 'linear' | 'jira', answer: object) => {
    state.route = { name: 'issues' };
    log.length = 0;
    startAnswer = () => answer;
    assert.equal(await startFromIssue(source, row(1, { repo: null })), null);
    return (log[1][1] as any).newChatBranch;
  };
  assert.deepEqual((await picked('linear', { ok: true, kind: 'linear', key: 'ENG-1', title: 't', branch: 'b' })).linear, {
    key: 'ENG-1',
    title: 't',
    branch: 'b',
  });
  assert.deepEqual((await picked('jira', { ok: true, kind: 'jira', key: 'OPS-1', title: 't', url: 'u' })).jira, {
    url: 'u',
    key: 'OPS-1',
    title: 't',
  });
  state.route = { name: 'issues' };
  startAnswer = () => ({ ok: true, number: 1, title: 'a pull request', head: 'h' });
  assert.match((await startFromIssue('github', row(1)))!.why, /pull request now/);
  startAnswer = () => {
    throw new Error('spawn failed');
  };
  assert.deepEqual(await startFromIssue('github', row(1)), { why: 'spawn failed' });
  log.length = 0;
  startAnswer = () => ((state.route = { name: 'home' }), { ok: true, kind: 'issue', number: 1, title: 't' });
  state.route = { name: 'issues' };
  assert.equal(await startFromIssue('github', row(1)), null);
  assert.deepEqual(log, [], 'a page left meanwhile is not taken over');
  state.route = { name: 'issues' };
  startAnswer = () => (open(row(2)), { ok: true, kind: 'issue', number: 1, title: 't' });
  assert.equal(await startFromIssue('github', row(1)), null);
  assert.deepEqual(log, [], 'another issue opened meanwhile keeps the page');
  assert.equal(await startFromIssue('github', row(1)), null);
  assert.equal(starts.length > 0, true);
  const refused = async (source: 'github' | 'linear', r: ReturnType<typeof row>) => (open(r), startFromIssue(source, r));
  assert.match((await refused('github', row(1, { repo: 'acme/other' })))!.why, /checkout of acme\/other/);
  assert.match((await refused('github', row(1, { repo: null })))!.why, /checkout of/);
  // a checkout under any folder name, and not the first project, is found by its origin
  origins['/code/web-main'] = 'git@github.com:acme/web.git';
  state.savedProjects = [demo, { id: 'p0', roots: [] }, { id: 'p2', roots: [{ path: '/code/web-main' }] }];
  startAnswer = () => ({ ok: true, kind: 'issue', number: 1, title: 't' });
  log.length = 0;
  assert.equal(await refused('github', row(1, { repo: 'acme/web' })), null);
  assert.deepEqual(log[0], ['project', 'p2']);
  // a tracker issue skips a folder that is no git repository, whose pick would not show
  state.route = { name: 'issues' };
  state.savedProjects = [{ id: 'notes', roots: [{ path: '/notes' }] }, demo];
  startAnswer = () => ({ ok: true, kind: 'linear', key: 'ENG-1', title: 't', branch: null });
  log.length = 0;
  assert.equal(await refused('linear', row(1, { repo: null })), null);
  assert.deepEqual(log[0], ['project', 'p1']);
  state.route = { name: 'issues' };
  gitRepos = new Set();
  assert.deepEqual(await refused('linear', row(1)), { why: 'Add a project that is a git repository first.', needsFolder: true });
  state.route = { name: 'issues' };
  open(row(1));
  const pending = startFromIssue('linear', row(1));
  open(row(2));
  assert.equal(await pending, null, 'dropped before main is asked');
});

test('Start in new worktree turns the new chat’s Worktree switch on for that draft only', async () => {
  useIssues.setState({ selected: { source: 'github', row: row(1) } });
  startAnswer = () => ({ ok: true, kind: 'issue', number: 1, title: 'Issue 1' });
  assert.equal(await startFromIssue('github', row(1), true), null);
  assert.equal((log[1][1] as any).newChatWorktree, true);
  assert.equal((log[1][1] as any).newChatBranch.issue.number, 1);
});

test('a due date says when, and only a day gone by is overdue', () => {
  const now = new Date(2026, 5, 15, 12);
  assert.deepEqual(dueOf('2026-06-15', now), { text: 'Due Jun 15', overdue: false });
  assert.deepEqual(dueOf('2026-06-14', now), { text: 'Due Jun 14', overdue: true });
  assert.deepEqual(dueOf('2027-01-02', now), { text: 'Due Jan 2, 2027', overdue: false });
  assert.equal(dueOf(null), null);
  assert.equal(dueOf('2020-01-01')!.overdue, true);
});

test('places to narrow to come from the rows, and a place the list has lost narrows nothing', () => {
  const list = [row(1), row(2, { group: 'acme/web' }), row(3, { group: null }), row(4, { group: 'acme/web' })];
  assert.deepEqual(groupsOf(list), ['acme/demo', 'acme/web']);
  assert.deepEqual(
    inGroup(list, 'acme/web').map((i) => i.title),
    ['Issue 2', 'Issue 4'],
  );
  assert.equal(inGroup(list, 'gone').length, 4);
  assert.equal(inGroup(list, null).length, 4);
  assert.deepEqual(
    [groupWords('github').all, groupWords('linear').noun, groupWords('jira').all],
    ['All repositories', 'team', 'All projects'],
  );
});

test('a pasted link names its source and issue; a key, a pull request or any other text names none', () => {
  assert.deepEqual(issueLinkOf(' https://github.com/Acme/Demo/issues/31#issuecomment-1 '), {
    source: 'github',
    ref: 'acme/demo #31',
    url: 'https://github.com/acme/demo/issues/31',
  });
  assert.deepEqual(issueLinkOf('https://linear.app/acme/issue/ENG-12/dark-mode'), {
    source: 'linear',
    ref: 'ENG-12',
    url: 'https://linear.app/acme/issue/ENG-12/dark-mode',
  });
  assert.deepEqual(issueLinkOf('https://acme.atlassian.net/browse/OPS-3?x=1'), {
    source: 'jira',
    ref: 'OPS-3',
    url: 'https://acme.atlassian.net/browse/OPS-3',
  });
  for (const none of ['ENG-12', 'parser', 'https://github.com/acme/demo/pull/3', 'https://example.com/'])
    assert.equal(issueLinkOf(none), null, none);
  assert.deepEqual(
    [stubRow(issueLinkOf('https://github.com/acme/demo/issues/31')!).group, stubRow(issueLinkOf('https://linear.app/a/issue/ENG-1')!).repo],
    ['acme/demo', null],
  );
});

test('the nav: a place to narrow to is kept for next time; a pasted link opens its issue; due and blocked show', async () => {
  const v = await mount();
  const late = row(1, { dueDate: '2000-01-01', blocked: true });
  await settle(lists[0], { ok: true, issues: [late, row(2, { group: 'acme/web', dueDate: '2999-01-01' })], more: false });
  assert.ok(v.host.textContent!.includes('Blocked') && v.host.textContent!.includes('Due Jan 1, 2000'));
  assert.ok(v.host.querySelector('.review-pr-meta [class*=overdue]'));
  await click(v.host.querySelector('[aria-label="Filter by repository"]'));
  await click(byText(document.body, 'acme/web', '[role=menuitem], .menu-item'));
  assert.deepEqual(rows(v.host), ['Issue 2']);
  assert.equal(JSON.parse(localStorage.getItem('issues.choice')!).group.github, 'acme/web');
  await click(v.host.querySelector('[aria-label="Filter by repository"]'));
  await click(byText(document.body, 'All repositories', '[role=menuitem], .menu-item'));
  assert.deepEqual(rows(v.host), ['Issue 1', 'Issue 2']);
  await type(v.host.querySelector('input'), 'https://github.com/acme/demo/issues/77');
  assert.deepEqual(
    rows(v.host)
      .filter((t) => t?.includes('Open'))
      .map((t) => t!.trim()),
    ['Open acme/demo #77'],
  );
  await click(byText(v.host, 'Open acme/demo #77', '.review-pr-row'));
  assert.equal(useIssues.getState().query, '');
  assert.equal(useIssues.getState().selected?.row.url, 'https://github.com/acme/demo/issues/77');
  assert.equal(reads.at(-1)!.args[1], 'https://github.com/acme/demo/issues/77');
  await v.unmount();
});

test('an issue shows why it closed, a blocked mark, a due date and tinted labels; start in a worktree goes through', async () => {
  useIssues.setState({ selected: { source: 'github', row: row(5) } });
  const v = await mount();
  await settle(reads[0], {
    ok: true,
    issue: {
      ...row(5, {
        state: 'closed',
        closeReason: 'Not planned',
        blocked: true,
        dueDate: '2000-01-01',
        labels: [
          { name: 'bug', color: 'd73a4a' },
          { name: 'plain', color: null },
        ],
      }),
      author: 'amy',
      body: 'b',
      comments: [],
    },
  });
  await click(v.host.querySelector('[aria-label="Refresh"]'));
  await settle(reads[1], { ok: true, issue: { ...row(5, { dueDate: '2999-01-01' }), author: null, body: 'b', comments: [] } });
  assert.equal(v.host.querySelector('[class*=overdue]'), null, 'a due date ahead is not marked');
  await click(v.host.querySelector('[aria-label="Refresh"]'));
  await settle(reads[2], {
    ok: true,
    issue: {
      ...row(5, {
        state: 'closed',
        closeReason: 'Not planned',
        blocked: true,
        dueDate: '2000-01-01',
        labels: [
          { name: 'bug', color: 'd73a4a' },
          { name: 'plain', color: null },
        ],
      }),
      author: 'amy',
      body: 'b',
      comments: [],
    },
  });
  for (const part of ['Not planned', 'Blocked', 'Due Jan 1, 2000', 'bug', 'plain']) assert.ok(v.host.textContent!.includes(part), part);
  const bug = byText(v.host, 'bug', '[class*=chip]') as HTMLElement;
  assert.equal(bug.style.getPropertyValue('--label'), '#d73a4a');
  assert.equal((byText(v.host, 'plain', '[class*=chip]') as HTMLElement).style.getPropertyValue('--label'), '');
  startAnswer = () => ({ ok: true, kind: 'issue', number: 5, title: 'Issue 5' });
  await click(byText(v.host, 'Start in new worktree'));
  assert.equal((log.find((e) => e[0] === 'set')![1] as any).newChatWorktree, true);
  await v.unmount();
});

test('the last source, list and place picked come back, and a damaged note is ignored', async () => {
  const state = await import('../src/components/pages/issues/state.ts');
  useIssues.setState({ source: 'linear', scope: 'created', group: { linear: 'Web' } });
  state.rememberChoice();
  const fresh = (await import(
    '../src/components/pages/issues/state.ts?again' as string
  )) as typeof import('../src/components/pages/issues/state.ts');
  assert.deepEqual(
    [fresh.useIssues.getState().source, fresh.useIssues.getState().scope, fresh.useIssues.getState().group],
    ['linear', 'created', { linear: 'Web' }],
  );
  localStorage.setItem('issues.choice', '{"source":"nope","scope":3,"group":{"github":4}}');
  const odd = (await import(
    '../src/components/pages/issues/state.ts?odd' as string
  )) as typeof import('../src/components/pages/issues/state.ts');
  assert.deepEqual(
    [odd.useIssues.getState().source, odd.useIssues.getState().scope, odd.useIssues.getState().group],
    ['github', 'assigned', {}],
  );
  localStorage.setItem('issues.choice', 'not json');
  const broken = (await import(
    '../src/components/pages/issues/state.ts?broken' as string
  )) as typeof import('../src/components/pages/issues/state.ts');
  assert.equal(broken.useIssues.getState().source, 'github');
  const real = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')!;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      setItem: () => {
        throw new Error('full');
      },
    },
  });
  try {
    state.rememberChoice();
  } finally {
    Object.defineProperty(globalThis, 'localStorage', real);
  }
});

test('a repository with no checkout offers Add folder, and the start goes on once it is added', async () => {
  const issue = row(7, { repo: 'acme/new' });
  useIssues.setState({ selected: { source: 'github', row: issue as never }, query: '' });
  const v = await mount();
  await flush();
  startAnswer = () => ({ ok: true, kind: 'issue', number: 7, title: 't' });
  await click(byText(v.host, 'Start in new chat'));
  await flush();
  assert.match(v.host.textContent!, /checkout of acme\/new/);
  // a dialog closed without a folder changes nothing
  picked = null;
  await click(byText(v.host, 'Add folder'));
  assert.match(v.host.textContent!, /checkout of acme\/new/);
  // the wrong folder is named and added nowhere
  picked = '/code/wrong';
  log.length = 0;
  await click(byText(v.host, 'Add folder'));
  assert.match(v.host.textContent!, /wrong isn’t a checkout of acme\/new\./);
  assert.deepEqual(log, []);
  origins['/code/new'] = 'https://github.com/acme/new.git';
  picked = '/code/new'; // then the checkout itself
  await click(byText(v.host, 'Add folder'));
  await flush();
  assert.deepEqual(log[0], ['project', '/code/new']);
  await v.unmount();
});
