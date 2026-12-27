// Settings → Git's worktree cleanup: the list and its evidence, the two confirms, the cleanup script and its failure, and what is refused.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement as h, act } from 'react';
import { createRoot } from 'react-dom/client';
import { installNativeStub } from './support/ports/native.ts';
import { resolvedEnvironment } from './support/environment.ts';

const calls: any[][] = [];
let rows: any[] = [];
let listFails: string | null = null;
let readAs: (path: string) => any = (path) => rows.find((r) => r.path === path) ?? null;
let removeAs: (path: string) => any = () => 'removed';
let cleanupScript: string | null = null;
let exit = 0;
let onRun: () => void = () => {};
let flagOn = true;
let resolveAs: () => any = () => resolvedEnvironment({ source: 'environment', cleanup: cleanupScript ?? '' });
let listHold: Promise<void> | null = null;
let [byRules, cleaned]: [any, () => void] = [[], () => {}];
installNativeStub({
  platform: 'darwin',
  flags: { isEnabled: () => flagOn, onChanged: () => () => {} },
  git: {
    worktreeList: async () => [{ path: '/t/aaaa/demo', branch: 'old' }],
    worktreeCleanupList: async (root: string) => {
      calls.push(['list', root]);
      if (listFails) throw new Error(listFails);
      if (listHold) await listHold;
      return rows;
    },
    worktreeRemovals: async () => ({ removals: byRules, blocked: null }),
    onWorktreesCleaned: (cb: () => void) => ((cleaned = cb), () => {}),
    worktreeCleanupRead: async (_root: string, path: string) => readAs(path),
    worktreeCleanupRemove: async (_root: string, path: string, confirmed: string[]) => {
      calls.push(['remove', path, confirmed]);
      const outcome = removeAs(path);
      if (outcome === 'removed') rows = rows.filter((r) => r.path !== path);
      return outcome;
    },
  },
  conductor: { discover: () => new Promise(() => {}) },
  shell: { openPath: async () => '' },
  env: {
    resolve: async () => resolveAs(),
    approve: async () => true,
    runScript: async (dir: string, script: string) => {
      calls.push(['script', dir, script]);
      onRun();
      return { exitCode: exit, output: 'boom' };
    },
    onScriptOutput: () => () => {},
    clearSkippedSetup: async () => true,
  },
});
const { useStore } = await import('../src/store/core.ts');
const {
  useWorktreeCleanup,
  reviewSelected,
  confirmDelete,
  deleteAnyway,
  backToConfirm,
  lossText,
  blockerText,
  deleteRows,
  selectSafe,
  loadCleanup,
} = await import('../src/store/worktreeCleanup.ts');
const { useWorktreeScripts, answerScript } = await import('../src/store/worktreeScripts.ts');
const { WorktreeCleanup, age } = await import('../src/components/pages/settings/WorktreeCleanup.tsx');
const { Worktrees } = await import('../src/components/pages/settings/Git.tsx');

const row = (id: string, over: any = {}) => ({
  path: `/t/${id}/demo`,
  repo: '/src/demo',
  branch: `mopilot/${id}`,
  createdAt: Date.now() - 12 * 86_400_000,
  bytes: 2048,
  truncated: false,
  blocker: null,
  losses: [] as any[],
  keys: (over.losses ?? []).map((l: any) => l.kind),
  stamp: `s-${id}`,
  ...over,
});
const dirty = [
  { kind: 'uncommitted', count: 4 },
  { kind: 'ignored', count: 1, names: ['.env'] },
];

const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = () => act(async () => void (await tick(), await tick(), await tick()));
const roots: any[] = [];
const toasts = () => useStore.getState().toasts.map((t: any) => t.text ?? t.message);
beforeEach(() => {
  calls.length = 0;
  rows = [
    row('3fa1'),
    row('9c02', { losses: dirty, truncated: true }),
    row('71bd', { blocker: 'inUse' }),
    row('ref', { blocker: 'foreign', repo: null, branch: null, createdAt: Date.now() }),
  ];
  listFails = null;
  listHold = null;
  byRules = [];
  readAs = (path) => rows.find((r) => r.path === path) ?? null;
  removeAs = () => 'removed';
  cleanupScript = null;
  exit = 0;
  onRun = () => {};
  flagOn = true;
  resolveAs = () => resolvedEnvironment({ source: 'environment', cleanup: cleanupScript ?? '' });
  useWorktreeScripts.setState({ asks: [] });
  useWorktreeCleanup.setState({ rows: null, error: null, selected: [], step: null, deleting: null });
  useStore.setState({
    toasts: [],
    threads: { c: { id: 'c', name: 'UI pass', cwd: '/t/71bd/demo/sub' } } as any,
    claudeArchived: {},
  });
});
afterEach(async () => {
  await act(async () => roots.splice(0).forEach((r) => r.unmount()));
  document.body.innerHTML = '';
});
async function show(node = h(WorktreeCleanup, { root: '/t' })) {
  const el = document.createElement('div');
  document.body.append(el);
  const root = createRoot(el);
  roots.push(root);
  await act(async () => root.render(node));
  await settle();
  return el;
}
const button = (name: string) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent === name || b.title === name) as HTMLButtonElement;
const press = async (node: HTMLElement | undefined) => {
  assert.ok(node);
  await act(async () => node.click());
  await settle();
};
const boxes = () => [...document.querySelectorAll<HTMLInputElement>('.wt-pick input')];
const dialog = () => document.querySelector('[role=alertdialog]')?.textContent ?? '';
const removals = () => calls.filter((c) => c[0] === 'remove');

test('the list shows what each deletion would lose and why some cannot be deleted', async () => {
  const el = await show();
  const text = el.textContent!;
  assert.match(text, /4 worktrees · 8\.2 KB/);
  assert.match(text, /demo · mopilot\/3fa1Nothing to lose · 2 KB · 12 d · \/t\/3fa1\/demo/);
  assert.match(text, /4 uncommitted files · \.env · over 2 KB/);
  assert.match(text, /In use by “UI pass”/);
  assert.match(text, /demo · refNot created by MoPilot · 2 KB · new · \/t\/ref\/demo/);
  assert.deepEqual(
    boxes().map((b) => b.disabled),
    [false, false, true, true],
  );
  assert.equal(button('Delete…').disabled, true);
  await press(button('Select all safe'));
  assert.deepEqual(
    boxes().map((b) => b.checked),
    [true, false, false, false],
  );
  assert.ok(button('Delete 1 worktree…'));
  await press(boxes()[0]);
  assert.ok(button('Delete…'));
  await press(button('Refresh'));
  assert.equal(calls.filter((c) => c[0] === 'list').length, 2);
  await press(button('Open'));
});

test('what a cleanup rule removes leaves the list at once, also one being read; an older removal of a folder there again does not', async () => {
  const el = await show();
  await press(button('Select all safe'));
  const removed = async (id: string, at = Date.now()) => {
    byRules = id ? [{ path: `/t/${id}/demo`, at }] : null;
    cleaned();
    await settle();
  };
  await removed('3fa1');
  assert.match(el.textContent!, /3 worktrees(?!.*3fa1)/);
  assert.equal(button('Delete…').disabled, true, 'nor is it picked any more');
  await removed('');
  assert.match(el.textContent!, /3 worktrees/, 'a log that cannot be read changes nothing');
  await removed('3fa1', 1);
  await press(button('Refresh'));
  assert.match(el.textContent!, /4 worktrees/);
  let go = () => {};
  listHold = new Promise((r) => (go = r));
  await press(button('Refresh'));
  await removed('9c02');
  go();
  await settle();
  assert.match(el.textContent!, /3 worktrees(?!.*9c02)/);
});

test('reading, an empty root and a list that cannot be read each say so', async () => {
  rows = [];
  const el = await show();
  assert.match(el.textContent!, /No worktrees yet/);
  listFails = 'no disk';
  await press(button('Refresh'));
  assert.match(el.textContent!, /Couldn't list the worktrees: no disk/);
  listFails = null;
  rows = [row('3fa1')];
  await press(button('Retry'));
  assert.match(el.textContent!, /1 worktree ·/);
  await act(async () => useWorktreeCleanup.setState({ rows: null }));
  assert.match(el.textContent!, /Checking worktrees…/);
});

test('a clean worktree is deleted after one confirm; local work takes a second, explicit one', async () => {
  await show();
  await press(boxes()[0]);
  await press(button('Delete 1 worktree…'));
  assert.match(dialog(), /Delete 1 worktree\?demo · mopilot\/3fa1Branches are kept\./);
  await press(button('Cancel'));
  assert.equal(dialog(), '');
  await press(button('Delete 1 worktree…'));
  await press(button('Delete'));
  assert.deepEqual(removals(), [['remove', '/t/3fa1/demo', []]]);
  assert.deepEqual(toasts(), ['Deleted 1 worktree']);

  calls.length = 0;
  await press(boxes()[0]);
  await press(button('Delete 1 worktree…'));
  assert.match(dialog(), /mopilot\/9c02: 4 uncommitted files · \.env/);
  await press(button('Delete'));
  assert.match(dialog(), /Local work will be lost/);
  assert.deepEqual(removals(), []);
  await press(button('Back'));
  assert.match(dialog(), /Delete 1 worktree\?/);
  await press(button('Delete'));
  await press(button('Delete anyway'));
  assert.deepEqual(removals(), [['remove', '/t/9c02/demo', ['uncommitted', 'ignored']]]);
});

test('the cleanup script runs first; when it fails nothing is deleted until Delete anyway, on what is there then', async () => {
  cleanupScript = 'make clean';
  exit = 2;
  rows = [row('3fa1')];
  // the script leaves a file behind before failing
  onRun = () => (rows = [row('3fa1', { losses: [{ kind: 'uncommitted', count: 1 }], stamp: 'after' })]);
  await show();
  await press(boxes()[0]);
  await press(button('Delete 1 worktree…'));
  await press(button('Delete'));
  assert.deepEqual(
    calls.filter((c) => c[0] === 'script'),
    [['script', '/t/3fa1/demo', 'make clean']],
  );
  assert.deepEqual(removals(), []);
  assert.match(dialog(), /Cleanup script faileddemo · mopilot\/3fa1 wasn't deleted \(exit 2\)\. Would lose: 1 uncommitted file/);
  // the dialog is the report: no toast says it again
  assert.deepEqual(toasts(), []);
  await press(button('Delete anyway'));
  assert.equal(calls.filter((c) => c[0] === 'script').length, 1);
  assert.deepEqual(removals(), [['remove', '/t/3fa1/demo', ['uncommitted']]]);
});

test('after a failed script, a worktree that changed again is not deleted; a script that passes leaves main to check', async () => {
  cleanupScript = 'make clean';
  exit = 1;
  rows = [row('3fa1')];
  const gone = row('3fa1');
  let reads = 0;
  // read while reviewing, then before and after any question about the script, and gone right after it ran
  readAs = () => (++reads < 4 ? gone : null);
  await show();
  await press(boxes()[0]);
  await press(button('Delete 1 worktree…'));
  await press(button('Delete'));
  assert.match(dialog(), /wasn't deleted \(exit 1\)\.Cancel/);
  readAs = () => row('3fa1', { stamp: 'newer' });
  await press(button('Delete anyway'));
  assert.deepEqual(removals(), []);
  assert.deepEqual(toasts(), ['mopilot/3fa1 changed. Review it again.']);

  useStore.setState({ toasts: [] });
  exit = 0;
  readAs = (path) => rows.find((r) => r.path === path) ?? null;
  removeAs = () => 'changed';
  await press(boxes()[0]);
  await press(button('Delete 1 worktree…'));
  await press(button('Delete'));
  assert.deepEqual(removals(), [['remove', '/t/3fa1/demo', []]]);
  assert.deepEqual(toasts(), ['mopilot/3fa1 changed. Review it again.']);
});

test('each refusal is said, a failing call counts as not deleted, and one already gone counts as deleted', async () => {
  const picked = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => row(id));
  const outcomes: Record<string, any> = {
    a: 'failed',
    b: 'inUse',
    c: 'foreign',
    d: 'locked',
    e: 'unknownChats',
    f: 'gone',
    g: new Error('ipc'),
  };
  rows = picked;
  removeAs = (path) => {
    const o = outcomes[path.split('/')[2]];
    if (o instanceof Error) throw o;
    return o;
  };
  useWorktreeCleanup.setState({ root: '/t' });
  await act(async () => deleteRows(picked));
  assert.deepEqual(toasts(), [
    "Couldn't delete mopilot/a.",
    'mopilot/b is in use by a chat now.',
    "mopilot/c wasn't created by MoPilot.",
    'mopilot/d is locked in git.',
    "Couldn't check which chats use mopilot/e.",
    "Couldn't delete mopilot/g.",
    'Deleted 1 worktree',
  ]);
  useStore.setState({ toasts: [] });
  calls.length = 0;
  // gone, blocked or changed since the confirm: main is never asked
  readAs = (path) => (path.includes('/a/') ? null : path.includes('/b/') ? row('b', { blocker: 'inUse' }) : row('c', { stamp: 'x' }));
  await act(async () => deleteRows(picked.slice(0, 3)));
  assert.deepEqual(removals(), []);
  assert.deepEqual(toasts(), ['mopilot/b is in use by a chat now.', 'mopilot/c changed. Review it again.', 'Deleted 1 worktree']);
});

test('a worktree without its project runs no script; a run under way shows its progress and takes no second one', async () => {
  cleanupScript = 'make clean';
  rows = [row('0e4a', { losses: [{ kind: 'repoMissing' }] })];
  let release!: (v: string) => void;
  removeAs = () => new Promise((r) => (release = r));
  const el = await show();
  await press(boxes()[0]);
  await press(button('Delete 1 worktree…'));
  await press(button('Delete'));
  await press(button('Delete anyway'));
  assert.deepEqual(
    calls.filter((c) => c[0] === 'script'),
    [],
  );
  assert.match(el.textContent!, /Deleting 1 of 1…/);
  assert.equal(boxes()[0].disabled, true);
  const before = calls.length;
  await act(async () => deleteRows(rows));
  await act(async () => reviewSelected());
  assert.equal(calls.length, before);
  // leaving and coming back doesn't read over the run
  await show();
  assert.equal(calls.length, before);
  rows = [];
  await act(async () => release('removed'));
  await settle();
  assert.match(el.textContent!, /No worktrees yet/);
});

test('review drops back to the list when a pick changed, and says why it could not check', async () => {
  rows = [row('3fa1')];
  await show();
  await act(async () => reviewSelected());
  assert.equal(dialog(), '');
  await press(boxes()[0]);
  readAs = () => row('3fa1', { blocker: 'inUse' });
  await press(button('Delete 1 worktree…'));
  assert.equal(dialog(), '');
  assert.deepEqual(toasts(), ['Some worktrees changed. Review the list again.']);
  useStore.setState({ toasts: [] });
  readAs = () => {
    throw new Error('no git');
  };
  await press(button('Delete 1 worktree…'));
  assert.deepEqual(toasts(), ["Couldn't check the worktrees: no git"]);
  // answers with no question open do nothing
  await act(async () => (confirmDelete(), deleteAnyway(), backToConfirm()));
  assert.equal(dialog(), '');
});

test('a cleanup config that cannot be read deletes nothing until Delete anyway', async () => {
  rows = [row('3fa1')];
  resolveAs = () => {
    throw new Error('bad toml');
  };
  await show();
  await press(boxes()[0]);
  await press(button('Delete 1 worktree…'));
  await press(button('Delete'));
  assert.deepEqual(removals(), []);
  assert.match(dialog(), /wasn't deleted \(its cleanup script couldn’t be read\)\./);
  await press(button('Delete anyway'));
  assert.deepEqual(removals(), [['remove', '/t/3fa1/demo', []]]);
  // config main could only partly read, with no cleanup script left in it, counts the same
  rows = [row('3fa1')];
  calls.length = 0;
  resolveAs = () => resolvedEnvironment({ notice: 'half read' });
  await press(button('Refresh'));
  await press(boxes()[0]);
  await press(button('Delete 1 worktree…'));
  await press(button('Delete'));
  assert.deepEqual(removals(), []);
  assert.match(dialog(), /couldn’t be read/);
});

test('a change while the script waits to be approved stops the deletion before the script runs', async () => {
  rows = [row('3fa1')];
  resolveAs = () => resolvedEnvironment({ source: 'orca', pending: { cleanup: { script: 'make clean', hash: 'h', changed: false } } });
  await show();
  await press(boxes()[0]);
  await press(button('Delete 1 worktree…'));
  await press(button('Delete'));
  const [ask] = useWorktreeScripts.getState().asks;
  assert.ok(ask);
  rows = [row('3fa1', { stamp: 'written meanwhile' })];
  await act(async () => answerScript(ask.key, 'once'));
  await settle();
  assert.deepEqual(
    calls.filter((c) => c[0] === 'script'),
    [],
  );
  assert.deepEqual(removals(), []);
  assert.deepEqual(toasts(), ['mopilot/3fa1 changed. Review it again.']);
});

test('another folder picked during a run is the one read when it ends, with nothing asked about the old one', async () => {
  cleanupScript = 'make clean';
  exit = 1;
  rows = [row('3fa1')];
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  const first = readAs;
  let reads = 0;
  readAs = (path) => (++reads === 3 ? held.then(() => first(path)) : first(path));
  await show();
  await press(boxes()[0]);
  await press(button('Delete 1 worktree…'));
  await press(button('Delete'));
  await show(h(WorktreeCleanup, { root: '/other' }));
  calls.length = 0;
  await act(async () => release());
  await settle();
  assert.deepEqual(
    calls.filter((c) => c[0] === 'list'),
    [['list', '/other']],
  );
  assert.equal(useWorktreeCleanup.getState().step, null);
});

test('losses, blockers and ages read in plain words', () => {
  assert.equal(lossText({ kind: 'uncommitted', count: 1 }), '1 uncommitted file');
  assert.equal(lossText({ kind: 'ignored', count: 4, names: ['.env', 'data', 'x', 'y'] }), '.env, data +2 ignored');
  assert.equal(lossText({ kind: 'detached', count: 2 }), '2 commits on no branch');
  assert.equal(lossText({ kind: 'operation' }), 'Git operation in progress');
  assert.equal(lossText({ kind: 'submodules' }), 'Has submodules');
  assert.equal(lossText({ kind: 'unreadable' }), 'Git status unreadable');
  assert.equal(lossText({ kind: 'repoMissing' }), 'Repository missing');
  assert.equal(blockerText(row('x', { blocker: 'locked' })), 'Locked in git');
  assert.equal(blockerText(row('x', { blocker: 'unknownChats' })), 'Couldn’t check which chats use it');
  assert.equal(blockerText(row('x', { blocker: 'inUse' })), 'In use by a chat');
  useStore.setState({ claudeArchived: { c: 1 } as any });
  assert.equal(blockerText(row('71bd', { blocker: 'inUse' })), 'In use by a chat');
  assert.equal(blockerText(row('x')), null);
  assert.equal(age(0, 5 * 3_600_000), '5 h');
  assert.equal(age(10, 0), 'new');
});

test('selectSafe before any rows are read selects nothing', () => {
  useWorktreeCleanup.setState({ rows: null, selected: ['/t/x/demo'] });
  selectSafe();
  assert.deepEqual(useWorktreeCleanup.getState().selected, []);
});

test('an older read that ends after a newer one is dropped', async () => {
  rows = [row('aaaa')];
  let release!: () => void;
  listHold = new Promise<void>((r) => (release = r));
  const stale = loadCleanup('/t');
  listHold = null;
  rows = [row('bbbb')];
  await loadCleanup('/t');
  assert.deepEqual(
    useWorktreeCleanup.getState().rows?.map((r) => r.path),
    [row('bbbb').path],
  );
  release();
  await stale;
  // the call that finished last but started first changes nothing
  assert.deepEqual(
    useWorktreeCleanup.getState().rows?.map((r) => r.path),
    [row('bbbb').path],
  );
});

test('Settings → Git cleans up only with the flow on', async () => {
  const on = await show(h(Worktrees));
  assert.ok(on.querySelector('.wt-pick'));
  await act(async () => roots.splice(0).forEach((r) => r.unmount()));
  document.body.innerHTML = '';
  flagOn = false;
  const off = await show(h(Worktrees));
  assert.equal(off.querySelector('.wt-pick'), null);
  assert.match(off.textContent!, /1 worktrees/);
});
