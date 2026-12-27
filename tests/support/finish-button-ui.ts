// The finish button's test stage: a folder's standing, the chat's pull request and its writer as knobs, and the pane mounted over them (tests/finishButtonUI.test.ts, tests/finishStandingUI.test.ts).
import { beforeEach, mock } from 'node:test';
import './dom.ts';
import { createElement, useSyncExternalStore } from 'react';
import { render, click, flush, popoverExports } from './shell-chrome-kit.ts';
import { installNativeStub } from './ports/native.ts';
import { stubStore } from './stubs.ts';

export const toasts: unknown[][] = [];
export const sent: unknown[][] = [];
export const world = {
  repo: null as any,
  /** answers the next reads of the standing in place of `repo`, one each */
  standing: [] as (() => Promise<any>)[],
  pr: null as any,
  log: [] as string[],
  write: (async () => 'Add the finish button') as (kind: string) => Promise<any>,
  step: (async () => ({ ok: true })) as (step: string, arg?: string) => Promise<any>,
  commit: (async () => ({ ok: true, stdout: '', stderr: '' })) as (m: string, files: any) => Promise<any>,
  send: true as boolean,
  opened: [] as string[],
  openFails: false,
  draft: null as any,
  runtime: {} as Record<string, { turns: unknown[]; activeTurnId: string | null }>,
  heard: new Set<() => void>(),
};
stubStore({
  useStore: (pick: (s: object) => unknown) =>
    useSyncExternalStore(
      (cb) => (world.heard.add(cb), () => world.heard.delete(cb)),
      () => pick({ runtime: world.runtime }),
    ),
  toast: (...a: unknown[]) => toasts.push(a),
  sendMessage: async (...a: unknown[]) => (sent.push(a), world.send),
});
mock.module('../../src/components/ui/Popover.tsx', { namedExports: popoverExports });
installNativeStub({
  prMonitor: {
    snapshot: async () => world.pr,
    onChanged: () => () => {},
    finishState: async () => world.standing.shift()?.() ?? (world.repo instanceof Error ? Promise.reject(world.repo) : world.repo),
    finishStep: async (_c: string, _d: string, step: string, arg?: string) => (
      world.log.push(`${step}${arg ? `:${arg}` : ''}`), world.step(step, arg)
    ),
    finishWrite: async (_c: string, _d: string, kind: string, material?: string) => (
      world.log.push(`write:${kind}${material ? `:${material.length > 0}` : ''}`), world.write(kind)
    ),
    createDraft: async () => world.draft,
  },
  shell: { openExternal: async (u: string) => (world.openFails ? Promise.reject(new Error('no')) : void world.opened.push(u)) },
});
const { markWindowReady } = await import('../../src/lib/windowReady.ts');
export const { resetNewBranchChoices } = await import('../../src/lib/newBranchChoice.ts');
markWindowReady();
export const { CommitBox, CommitPick } = await import('../../src/components/panels/ChangesCommit.tsx');
export const { useCommitDraft, resetCommitDrafts } = await import('../../src/components/panels/commitDrafts.ts');
beforeEach(resetCommitDrafts);

export const file = (path: string, over: object = {}): any => ({
  path,
  lines: [{ kind: 'add', text: `line of ${path}` }],
  added: 1,
  removed: 0,
  ...over,
});
export const repo = (over: object = {}) => ({
  branch: 'feat',
  defaultBranch: 'main',
  upstream: null,
  ahead: 0,
  behind: 0,
  hasRemote: true,
  ...over,
});
export const PR = { url: 'https://github.com/o/r/pull/7', pr: { state: 'OPEN', headRefName: 'feat' } };

export function Pane({ files }: { files: any[] }) {
  const draft = useCommitDraft('/repo');
  return createElement(
    'div',
    null,
    files.map((f) => createElement(CommitPick, { key: f.path, draft, path: f.path })),
    createElement(CommitBox, {
      commit: async (m: string, f: any) => (world.log.push(`commit:${m}`), world.commit(m, f)),
      files,
      draft,
      live: () => true,
      done: () => {},
      finish: { chatId: 'c1', cwd: '/repo' },
    }),
  );
}

export async function mount(state: object | null, over: { pr?: any; files?: any[]; raw?: unknown; keep?: boolean } = {}) {
  world.repo = 'raw' in over ? over.raw : state === null ? null : repo(state);
  world.pr = over.pr ?? null;
  world.log.length = 0;
  toasts.length = 0;
  sent.length = 0;
  world.opened.length = 0;
  world.write = async () => 'Add the finish button';
  world.step = async () => ({ ok: true });
  world.commit = async () => ({ ok: true, stdout: '', stderr: '' });
  world.send = true;
  world.openFails = false;
  world.runtime = {};
  world.standing.length = 0;
  if (!over.keep) {
    localStorage.clear();
    resetNewBranchChoices();
    resetCommitDrafts();
  }
  const v = await render(createElement(Pane, { files: over.files ?? [file('src/a.ts'), file('src/b.ts')] }));
  await flush();
  const main = () => v.host.querySelector('.cp-commit button') as HTMLButtonElement;
  const input = () => v.host.querySelector('.cp-commit input') as HTMLInputElement;
  const more = () => v.host.querySelector('[aria-label="More ways to finish"]') as HTMLButtonElement | null;
  const menu = async () => {
    await click(more());
    return [...v.host.querySelectorAll('[role=menuitem]')].map((e) => e.textContent?.trim());
  };
  return { ...v, main, input, more, menu, label: () => main().textContent?.trim() };
}
