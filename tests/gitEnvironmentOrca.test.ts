// Settings > Git > Environments: a project whose scripts come from its orca.yaml renders OrcaEnvironment, and approving
// its pending script there (src/components/pages/settings/Git.tsx's EnvironmentEditor) re-reads the environment.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadStore, resetAll, impl, native, resolvedEnvironment } from './support/store-harness.ts';
await import('./support/dom.ts');
(window as any).native = native;
const { createElement } = await import('react');
const { render, click, flush, byText } = await import('./support/shell-chrome-kit.ts');
const { store, resetState } = await loadStore();
const { GitSettings, Worktrees } = await import('../src/components/pages/settings/Git.tsx');
const { useWorktreeScripts, answerScript } = await import('../src/store/worktreeScripts.ts');

const PROJECT = { id: 'p1', name: 'app', roots: [{ path: '/local/app' }] };

beforeEach(() => {
  resetState();
  resetAll();
  store.setState({ savedProjects: [PROJECT] });
  useWorktreeScripts.setState({ runs: {}, asks: [] });
  impl['git.worktreeList'] = async () => [];
});

test('a project resolved from its orca.yaml shows OrcaEnvironment, and approving its pending script re-reads it', async () => {
  let resolves = 0;
  impl['env.resolve'] = async () => {
    resolves++;
    return resolvedEnvironment({
      source: 'orca',
      files: ['/local/app/orca.yaml'],
      pending: { setup: { script: 'npm ci', hash: 'h1', changed: false } },
    });
  };
  impl['env.approve'] = async () => true;
  const { host, unmount } = await render(createElement(Worktrees));
  await flush();
  await click(byText(host, 'Environments', 'button'));
  await click(byText(host, 'app', '[role=button]'));
  await flush();
  assert.match(host.textContent!, /Source: .*orca\.yaml/);
  assert.match(host.textContent!, /Waiting for your approval/);
  assert.equal(resolves, 1, 'the environment was read once on mount');
  await click(byText(host, 'Review'));
  const ask = useWorktreeScripts.getState().asks[0];
  assert.ok(ask, 'the Review click asked for approval');
  await flush();
  answerScript(ask.key, 'always');
  await flush();
  assert.equal(resolves, 2, "approving re-reads the environment (onChanged bumped Git.tsx's `reads`)");
  await unmount();
});

test('GitSettings stays unaffected by the Environments tab (sanity import check)', async () => {
  const { host, unmount } = await render(createElement(GitSettings));
  assert.match(host.textContent!, /Branch prefix/);
  await unmount();
});
