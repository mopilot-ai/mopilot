// Code Review when it can't answer: a failed list offers Retry, a bare number is looked up where a new chat would go, and local review says why it can't start.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { fakeStore, popoverExports, render, click, byText, type, press, flush, markdownStub } from './support/pages-kit.ts';
import { installNativeStub } from './support/ports/native.ts';
import { stubStore } from './support/stubs.ts';

const { createElement: h, Fragment, act } = await import('react');
const calls: unknown[][] = [];
type Gh = { ok: boolean; stdout?: string; stderr?: string };
let gh: (args: string[]) => Gh = () => ({ ok: true, stdout: '[]' });
let gitInfo: { branches: string[] } | null = null;
let gitLog = '';
let gone = false;
let broken = '';
let gitFails = '';
const cwd = '/repo/app';
stubStore({
  useStore: fakeStore({ home: '/home/me', savedProjects: [] }).useStore,
  toast: (...a: unknown[]) => calls.push(['toast', ...a]),
  currentCwdForNewChat: () => cwd,
  navigate: () => {},
  startReview: async (...a: unknown[]) => void calls.push(['startReview', ...a]),
  projectForThread: () => null,
});
installNativeStub({
  git: {
    gh: async (dir: string, args: string[]) => (calls.push(['gh', dir, args.slice(0, 3).join(' ')]), gh(args)),
    info: async () => gitInfo,
    problem: async () => (gone ? { is: 'gone' } : broken ? { is: 'failed', why: broken } : gitInfo ? null : { is: 'plain' }),
    run: async (_dir: string, args: string[]) => {
      if (gitFails) throw new Error(gitFails);
      return { ok: true, stdout: gitLog };
    },
  },
});
mock.module('../src/session/open.ts', { namedExports: { openLink: () => {} } });
mock.module('../src/components/pages/pullRequest/HostMarkdown.tsx', { namedExports: { HostMarkdown: markdownStub } });
mock.module('../src/components/diff/DiffView.tsx', { namedExports: { parseUnifiedDiff: () => [], InlineDiff: () => null } });
mock.module('../src/components/ui/Popover.tsx', { namedExports: popoverExports });
const { useReview } = await import('../src/components/pages/review/state.ts');
const { ReviewNav, Review: ReviewPage } = await import('../src/components/pages/Review.tsx');

const ok = (v: unknown) => ({ ok: true, stdout: JSON.stringify(v) });
const pr = {
  number: 5,
  title: 'PR 5',
  url: 'https://github.com/o/app/pull/5',
  repository: { nameWithOwner: 'o/app', name: 'app' },
  updatedAt: '1970-01-01T00:00:10Z',
};

test('a failed list offers Retry in place, and a bare number is looked up in the new chat’s folder', async () => {
  gh = () => ({ ok: false, stderr: 'not signed in' });
  const v = await render(h(Fragment, null, h(ReviewNav), h(ReviewPage)));
  await flush();
  assert.match(v.host.querySelector('.sidebar-scroll [role=alert]')!.textContent!, /not signed in/);
  gh = (args) => ok(args[0] === 'search' ? [] : pr);
  await click(byText(v.host, 'Retry'));
  assert.equal(v.host.querySelector('.sidebar-scroll [role=alert]'), null);
  calls.length = 0;
  const box = v.host.querySelector('input[placeholder="Search or paste a PR link"]')!;
  await type(box, '#5');
  await press(box, 'Enter');
  await flush();
  const view = calls.find((c) => c[0] === 'gh' && String(c[2]).startsWith('pr view 5'));
  assert.equal(view?.[1], cwd);
  await type(box, '');
  await v.unmount();
});

test('a team search that fails alone says why in its section and offers Retry there, which reads the lists again', async () => {
  let teamFails = true;
  gh = (args) => (teamFails && args.includes('review-requested:@me') ? { ok: false, stderr: 'search timed out' } : ok([pr]));
  useReview.setState({ lists: { mine: null, review: null, team: null } });
  const v = await render(h(ReviewNav));
  await flush();
  const alerts = () =>
    [...v.host.querySelectorAll('.sidebar-scroll [role=alert]')].map(
      (e) => `${e.closest('.sidebar-section')?.querySelector('.side-label')?.textContent} | ${e.textContent}`,
    );
  assert.deepEqual(alerts(), ["Needs my team's review | Couldn't search: search timed out Retry"], 'the other lists are there');
  assert.equal(v.host.querySelectorAll('.review-pr-row').length, 2);
  teamFails = false;
  await click(byText(v.host, 'Retry'));
  await flush();
  assert.deepEqual(alerts(), []);
  assert.equal(v.host.querySelectorAll('.review-pr-row').length, 3);
  await v.unmount();
});

test('local review says why it cannot start in a folder that is no repository, has no commits or no branches', async () => {
  gitInfo = null;
  gitLog = '';
  useReview.setState({ selected: null });
  const v = await render(h(ReviewPage));
  await flush();
  const start = () => byText(v.host, 'Start review').closest('button') as HTMLButtonElement;
  assert.match(v.host.querySelector('[role=alert]')!.textContent!, /app isn’t a Git repository/);
  assert.equal(start().disabled, true);
  await click(byText(v.host, 'Custom instructions'));
  assert.equal(v.host.querySelector('[role=alert]'), null);
  await v.unmount();
  gitInfo = { branches: [] };
  const w = await render(h(ReviewPage));
  await flush();
  const pressed = () => byText(w.host, 'Start review').closest('button') as HTMLButtonElement;
  await click(byText(w.host, 'A commit'));
  assert.match(w.host.textContent!, /This folder has no commits yet\./);
  assert.equal(pressed().disabled, true);
  await click(byText(w.host, 'Against a base branch'));
  assert.match(w.host.textContent!, /This folder has no branches yet\./);
  await click(byText(w.host, 'Uncommitted changes'));
  assert.equal(pressed().disabled, false);
  await w.unmount();
});

test('local review says nothing while git has not answered, and a new folder keeps no commit of the last one', async () => {
  let answer!: (v: { branches: string[] }) => void;
  gitInfo = new Promise((r) => (answer = r)) as never;
  useReview.setState({ selected: null });
  const v = await render(h(ReviewPage));
  const pressed = () => byText(v.host, 'Start review').closest('button') as HTMLButtonElement;
  await click(byText(v.host, 'Against a base branch'));
  assert.equal(v.host.querySelector('[role=alert]'), null);
  assert.equal(pressed().disabled, true);
  await act(async () => answer({ branches: ['main'] }));
  await flush();
  assert.equal(pressed().disabled, false);
  await v.unmount();
});

const mountLocal = async () => {
  useReview.setState({ selected: null });
  const v = await render(h(Fragment, null, h(ReviewNav), h(ReviewPage)));
  await flush();
  return v;
};
const startButton = (v: { host: Element }) => byText(v.host, 'Start review').closest('button') as HTMLButtonElement;
const alertText = (v: { host: Element }) => v.host.querySelector('.local-review [role=alert]')?.textContent ?? '';

test('a base branch review is against a branch the list shows', async () => {
  gitInfo = { branches: ['trunk', 'feature'] };
  const v = await mountLocal();
  await click(byText(v.host, 'Against a base branch'));
  calls.length = 0;
  await click(startButton(v));
  assert.deepEqual(calls, [['startReview', null, { type: 'baseBranch', branch: 'trunk' }]]);
  await v.unmount();
});

test('a folder that is gone is said to be gone, for the local review and for a typed number', async () => {
  gitInfo = null;
  gone = true;
  const v = await mountLocal();
  assert.match(alertText(v), /app isn’t there any more\./);
  assert.equal(startButton(v).disabled, true);
  calls.length = 0;
  const box = v.host.querySelector('input[placeholder="Search or paste a PR link"]')!;
  await type(box, '#5');
  await press(box, 'Enter');
  await flush();
  assert.deepEqual(calls, [['toast', 'app isn’t there any more.', 'error']]);
  await type(box, '');
  await v.unmount();
  gone = false;
});

test('git failing is said instead of a page that stays grey', async () => {
  gitInfo = { branches: ['main'] };
  gitFails = 'spawn git EACCES';
  const v = await mountLocal();
  await click(byText(v.host, 'A commit'));
  assert.match(alertText(v), /Couldn’t read app: spawn git EACCES/);
  assert.equal(startButton(v).disabled, true);
  await v.unmount();
  gitFails = '';
});

test('a typed number of another host opens nothing and says which links open', async () => {
  gh = (args) => ok(args[0] === 'search' ? [] : { ...pr, url: 'https://ghe.example/o/app/pull/5' });
  const v = await mountLocal();
  calls.length = 0;
  const box = v.host.querySelector('input[placeholder="Search or paste a PR link"]')!;
  await type(box, '#5');
  await press(box, 'Enter');
  await flush();
  assert.equal(useReview.getState().selected, null);
  assert.deepEqual(
    calls.filter((c) => c[0] === 'toast'),
    [['toast', 'Only github.com pull requests can open here.', 'error']],
  );
  await type(box, '');
  await v.unmount();
});

test('a check with no page is not a button to press', async () => {
  gh = (args) =>
    ok(
      args[1] === 'checks'
        ? [
            { name: 'unit', state: 'SUCCESS', link: 'https://ci/1' },
            { name: 'lint', state: 'FAILURE', link: '' },
          ]
        : [],
    );
  useReview.setState({ selected: pr });
  const v = await render(h(ReviewPage));
  await flush();
  await click(byText(v.host, 'Checks'));
  await flush();
  const rows = [...v.host.querySelectorAll<HTMLButtonElement>('.settings-card .settings-row')];
  assert.deepEqual(
    rows.map((r) => [r.disabled, r.classList.contains('clickable')]),
    [
      [false, true],
      [true, false],
    ],
  );
  await v.unmount();
});

test('when git fails, local review and a bare number say that and what git said', async () => {
  gitInfo = null;
  gitLog = '';
  gone = false;
  broken = 'You have not agreed to the Xcode license agreements.';
  const v = await mountLocal();
  assert.equal(alertText(v), `Git failed in app: ${broken}`);
  assert.equal(startButton(v).disabled, true);
  calls.length = 0;
  const box = v.host.querySelector('input[placeholder="Search or paste a PR link"]')!;
  await type(box, '#5');
  await press(box, 'Enter');
  await flush();
  assert.deepEqual(calls, [['toast', `Git failed in app: ${broken}`, 'error']]);
  await type(box, '');
  await v.unmount();
  broken = '';
});
