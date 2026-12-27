// Which folder an issue can start in (src/components/pages/issues/startIssue.ts): what is said of a picked folder, no project at all, and a
// repository that is cloned first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { act, createElement } from 'react';
import { byText, click, flush, render } from './support/shell-chrome-kit.ts';
import { mockSource, stubStore } from './support/stubs.ts';
import { installNativeStub } from './support/ports/native.ts';

const remotes: Record<string, string> = { '/code/demo': 'https://github.com/acme/demo.git' };
const starts: unknown[][] = [];
installNativeStub({
  codePages: { issue: async () => ({ ok: false, error: 'no' }) },
  git: {
    startSource: async (...a: unknown[]) => (starts.push(a), { ok: false, error: 'no' }),
    run: async (path: string, args: string[]) =>
      args[0] === 'remote'
        ? { ok: path in remotes, stdout: `origin\t${remotes[path]} (fetch)\n`, stderr: '' }
        : { ok: path in remotes, stdout: 'true', stderr: '' },
  },
});
const state: any = { savedProjects: [], route: { name: 'issues' } };
stubStore({ useStore: { getState: () => state }, set: () => {}, newChatProject: () => null, navigate: () => {} });
mockSource('src/store/localProjectDraft.ts', { selectLocalProject: () => {} });
mockSource('src/session/open.ts', { openLink: () => {} });
mockSource('src/components/pages/pullRequest/HostMarkdown.tsx', { HostMarkdown: () => null });
await import('../src/lib/native/codePages.ts');
const { useIssues } = await import('../src/components/pages/issues/state.ts');
const { folderProblem, startFromIssue } = await import('../src/components/pages/issues/startIssue.ts');
const { IssueDetail } = await import('../src/components/pages/issues/IssueDetail.tsx');
const { useCloneDialog } = await import('../src/store/cloneDialog.ts');
const row = (repo: string | null): any => ({ url: 'https://github.com/acme/demo/issues/1', title: 't', repo, labels: [] });

test('a picked folder is named with what is wrong for this issue, and a right one has no problem', async () => {
  assert.equal(await folderProblem('github', row('acme/demo'), '/code/demo'), null);
  assert.equal(await folderProblem('github', row('acme/demo'), '/code/other'), 'other isn’t a checkout of acme/demo.');
  assert.equal(await folderProblem('linear', row(null), '/code/demo'), null);
  assert.equal(await folderProblem('linear', row(null), '/notes'), 'notes isn’t a Git repository.');
});

test('with no project at all the way out is to add a folder', async () => {
  useIssues.setState({ selected: { source: 'github', row: row('acme/demo') } } as any);
  assert.deepEqual(await startFromIssue('github', row('acme/demo')), {
    why: 'Add a project with a checkout of acme/demo first.',
    needsFolder: true,
  });
});

test('a repository that is not on this Mac can be cloned there, and the start goes on once it is', async () => {
  const shown = { source: 'github', row: row('acme/demo') } as any;
  useIssues.setState({ selected: shown });
  const v = await render(createElement(IssueDetail, shown));
  await click(byText(v.host, 'Start in new chat'));
  await flush();
  await click(byText(v.host, 'Clone it'));
  const asked = useCloneDialog.getState().request!;
  assert.equal(asked.source, 'acme/demo');
  // the clone is a project now
  assert.deepEqual(starts, []);
  state.savedProjects = [{ id: 'p1', roots: [{ path: '/code/demo' }] }];
  await act(async () => asked.then!());
  await flush();
  assert.deepEqual(starts, [['/code/demo', 'https://github.com/acme/demo/issues/1']]);
  await v.unmount();
  state.savedProjects = [];
  // a tracker's issue names no repository to clone
  const tracker = { source: 'linear', row: row(null) } as any;
  useIssues.setState({ selected: tracker });
  const other = await render(createElement(IssueDetail, tracker));
  await click(byText(other.host, 'Start in new chat'));
  await flush();
  assert.ok(byText(other.host, 'Add folder'));
  assert.equal([...other.host.querySelectorAll('button')].filter((b) => b.textContent === 'Clone it').length, 0);
  await other.unmount();
});
