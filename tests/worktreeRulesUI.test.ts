// Settings → Git's "Clean up worktrees by itself" and the composer's note on a cleaned worktree: the question a rule asks, the list of removals, and Restore.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement as h, act } from 'react';
import { createRoot } from 'react-dom/client';
import { installNativeStub } from './support/ports/native.ts';

const calls: any[][] = [];
let items: any[] = [];
let removals: any[] = [];
let blocked: string | null = null;
let listed = 0;
let restoreGate: Promise<unknown> | null = null;
let cleaned: any = null;
let previewFails = false;
let previewGate: Promise<unknown> | null = null;
let runFails = false;
let readFails = false;
let heard: (() => void)[] = [];
installNativeStub({
  platform: 'darwin',
  conductor: { discover: async () => null },
  flags: { isEnabled: (key: string) => key !== 'shared.worktrees.flow', onChanged: () => () => {} },
  git: {
    worktreeRulesPreview: async (rules: any) => {
      calls.push(['preview', rules]);
      await previewGate;
      if (previewFails) throw new Error('no git');
      return items;
    },
    worktreeRulesRun: async (rules: any, paths: string[]) => {
      calls.push(['run', rules, paths]);
      if (runFails) throw new Error('busy disk');
      return [];
    },
    worktreeRemovals: async () => {
      if (readFails) throw new Error('unreadable');
      return removals && { removals, blocked };
    },
    worktreeList: async () => {
      listed++;
      return [];
    },
    worktreeCleaned: async () => {
      if (readFails) throw new Error('unreadable');
      return cleaned;
    },
    onWorktreesCleaned: (cb: () => void) => {
      heard.push(cb);
      return () => (heard = heard.filter((x) => x !== cb));
    },
    worktreeRestore: async (cwd: string) => {
      calls.push(['restore', cwd]);
      await restoreGate;
      cleaned = null;
      return { ok: true, restored: false };
    },
  },
});
const { NO_RULES } = await import('../shared/worktreeRules.mjs');
const { useStore } = await import('../src/store/core.ts');
const { WorktreeRules } = await import('../src/components/pages/settings/WorktreeRules.tsx');
const { WorktreeCleanedStrip } = await import('../src/components/composer/WorktreeCleanedStrip.tsx');

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
const show = async (node: any) => {
  await act(async () => root.render(node));
  await settle();
};
const click = async (label: string) => {
  const button = [...document.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === label || b.getAttribute('aria-label') === label,
  );
  assert.ok(button, label);
  await act(async () => button!.click());
  await settle();
};
const days = () => host.querySelector<HTMLButtonElement>('[aria-label="Not used for"]')!;
const pick = async (label: string) => {
  days().focus();
  await act(async () => days().click());
  const item = [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((i) => i.textContent?.trim() === label);
  assert.ok(item, label);
  await act(async () => item!.click());
  await settle();
};
const saved = () => useStore.getState().prefs.worktreeRules;

beforeEach(() => {
  calls.length = 0;
  items = [];
  removals = [];
  blocked = null;
  listed = 0;
  restoreGate = null;
  previewGate = null;
  cleaned = null;
  previewFails = runFails = readFails = false;
  useStore.setState((s) => ({ prefs: { ...s.prefs, worktreeRules: undefined }, toasts: [] }));
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  assert.deepEqual(heard, []);
});

test('turning a rule on shows what it would remove with reasons and asks once; off is at once', async () => {
  items = [{ path: '/t/ab12/demo', repo: '/demo', branch: 'mopilot/ab12', reason: 'Branch merged' }];
  await show(h(WorktreeRules));
  await click('Branch merged');
  assert.match(document.body.textContent!, /Turn on and remove 1 worktree now\?.*demo · mopilot\/ab12: Branch merged.*Branches are kept\./);
  assert.ok(document.querySelector('.btn.danger'));
  assert.equal(saved(), undefined);
  await click('Cancel');
  assert.equal(saved(), undefined);
  await click('Branch merged');
  await click('Turn on');
  assert.equal(saved()!.merged, true);
  assert.deepEqual(calls.at(-1), ['run', saved(), ['/t/ab12/demo']]);
  calls.length = 0;
  await click('Branch merged');
  assert.equal(saved()!.merged, false);
  assert.deepEqual(calls, []);
});

test('nothing to remove still asks, the days can be picked and cleared, and failures are said', async () => {
  await show(h(WorktreeRules));
  await pick('14 days');
  assert.match(document.body.textContent!, /Turn on this rule\?.*Nothing to remove now\./);
  assert.equal(document.querySelector('.btn.danger'), null);
  runFails = true;
  await click('Turn on');
  assert.equal(saved()!.unusedDays, 14);
  assert.equal(document.activeElement, days(), 'the keyboard is back on the choice');
  await pick('Off');
  assert.equal(saved()!.unusedDays, null);
  previewFails = true;
  await click('Chat deleted');
  assert.equal(saved()!.deletedChat, false);
  const said = useStore.getState().toasts.map((x: any) => x.text);
  assert.ok(said.some((x) => x.includes('busy disk')) && said.some((x) => x.includes('no git')), said.join());
});

test('the removals are listed and read again after a run', async () => {
  await show(h(WorktreeRules));
  assert.doesNotMatch(host.textContent!, /Cleaned up/);
  removals = [{ at: Date.now(), path: '/t/cd34/demo', repo: '/demo', branch: 'mopilot/cd34', reason: 'Chat deleted' }];
  await act(async () => heard.forEach((cb) => cb()));
  await settle();
  assert.match(host.textContent!, /Cleaned up.*demo · mopilot\/cd34.*Chat deleted/);
  readFails = true;
  await act(async () => heard.forEach((cb) => cb()));
  await settle();
  assert.match(host.textContent!, /mopilot\/cd34/);
});

test('a chat whose worktree was cleaned up says so and restores it', async () => {
  useStore.setState((s) => ({ threads: { ...s.threads, c1: { id: 'c1', cwd: '/t/ab12/demo' } as any } }));
  await show(h(WorktreeCleanedStrip, { threadId: 'c1' }));
  assert.equal(host.textContent, '');
  cleaned = { path: '/t/ab12/demo', branch: 'mopilot/ab12' };
  await act(async () => heard.forEach((cb) => cb()));
  await settle();
  assert.match(host.textContent!, /Worktree cleaned up.*mopilot\/ab12 is kept/);
  await click('Restore');
  assert.deepEqual(calls.at(-1), ['restore', '/t/ab12/demo']);
  assert.equal(host.textContent, '');
  readFails = true;
  await act(async () => heard.forEach((cb) => cb()));
  await settle();
  assert.equal(host.textContent, '');
});

test('where main cannot be asked, or answers nothing, the page and the chat stand without it', async () => {
  const { native } = await import('../src/lib/native.ts');
  const git = native.git as any;
  const follow = git.onWorktreesCleaned;
  git.onWorktreesCleaned = undefined;
  removals = undefined as any;
  try {
    await show(h('div', null, h(WorktreeRules), h(WorktreeCleanedStrip, { threadId: 'none' })));
    assert.match(host.textContent!, /Automatic cleanup/);
    assert.doesNotMatch(host.textContent!, /Cleaned up|Worktree cleaned up/);
  } finally {
    git.onWorktreesCleaned = follow;
  }
});

test('why the rules could not act is shown while one is on', async () => {
  blocked = 'Chats are not there.';
  await show(h(WorktreeRules));
  assert.doesNotMatch(host.textContent!, /Chats are not there/);
  await act(async () => useStore.setState((s) => ({ prefs: { ...s.prefs, worktreeRules: { ...NO_RULES, merged: true } } })));
  assert.match(host.querySelector('[role="alert"]')!.textContent!, /Chats are not there/);
});

test('the keyboard keeps its place: the control stays enabled and gets the focus back from the question', async () => {
  await show(h(WorktreeRules));
  const toggle = host.querySelector<HTMLButtonElement>('[role="switch"]')!;
  for (const answer of ['Cancel', 'Turn on']) {
    toggle.focus();
    await click('Branch merged');
    assert.equal(toggle.disabled, false);
    assert.notEqual(document.activeElement, toggle);
    await click(answer);
    assert.equal(document.activeElement, toggle, answer);
  }
});

test('one question at a time', async () => {
  await show(h(WorktreeRules));
  const [first, second] = host.querySelectorAll<HTMLButtonElement>('[role="switch"]');
  await act(async () => {
    first.click();
    second.click();
  });
  await settle();
  assert.equal(calls.filter((c) => c[0] === 'preview').length, 1);
});

test('where the running programs can never be seen the rules are off and say so', async () => {
  const { native } = await import('../src/lib/native.ts');
  const app = native as any;
  const platform = app.platform;
  app.platform = 'win32';
  try {
    await show(h(WorktreeRules));
    assert.match(host.textContent!, /Not on Windows yet/);
    assert.ok([...host.querySelectorAll<HTMLButtonElement>('[role="switch"], [aria-label="Not used for"]')].every((c) => c.disabled));
  } finally {
    app.platform = platform;
  }
});

test('a second press on Restore does nothing while the first is under way', async () => {
  useStore.setState((s) => ({ threads: { ...s.threads, c2: { id: 'c2', cwd: '/t/ef56/demo' } as any } }));
  cleaned = { path: '/t/ef56/demo', branch: 'mopilot/ef56' };
  await show(h(WorktreeCleanedStrip, { threadId: 'c2' }));
  let open!: () => void;
  restoreGate = new Promise<void>((r) => (open = r));
  await click('Restore');
  await click('Restoring\u2026');
  assert.equal(calls.filter((c) => c[0] === 'restore').length, 1);
  await act(async () => open());
  await settle();
  assert.equal(host.textContent, '');
});

test('the older worktree list reads again after a rule removes one', async () => {
  const { Worktrees } = await import('../src/components/pages/settings/Git.tsx');
  await show(h(Worktrees));
  const before = listed;
  await act(async () => heard.forEach((cb) => cb()));
  await settle();
  assert.equal(listed, before + 1);
});

test('while the worktrees are checked the page says so, and the switch pressed keeps the keyboard and takes no second press', async () => {
  let open!: () => void;
  previewGate = new Promise<void>((r) => (open = r));
  await show(h(WorktreeRules));
  const toggle = host.querySelector<HTMLButtonElement>('[role="switch"]')!;
  toggle.focus();
  await act(async () => toggle.click());
  await settle();
  assert.match(host.textContent!, /Checking worktrees\u2026/);
  assert.equal(toggle.getAttribute('aria-disabled'), 'true');
  assert.equal(document.activeElement, toggle);
  await act(async () => toggle.click());
  await act(async () => open());
  await settle();
  assert.equal(calls.filter((c) => c[0] === 'preview').length, 1);
  assert.doesNotMatch(host.textContent!, /Checking worktrees/);
});

test('a rule turned off while another is being checked is off at once, and stays off after the yes', async () => {
  let open!: () => void;
  previewGate = new Promise<void>((r) => (open = r));
  useStore.setState((s) => ({ prefs: { ...s.prefs, worktreeRules: { ...NO_RULES, merged: true, unusedDays: 30 } } }));
  await show(h(WorktreeRules));
  const [merged, empty] = host.querySelectorAll<HTMLButtonElement>('[role="switch"]');
  await act(async () => empty.click());
  await settle();
  await act(async () => merged.click());
  await settle();
  await pick('Off');
  assert.deepEqual(saved(), NO_RULES);
  await act(async () => open());
  await settle();
  await click('Turn on');
  assert.deepEqual(saved(), { ...NO_RULES, empty: true });
  assert.deepEqual(calls.at(-1), ['run', { ...NO_RULES, empty: true }, []]);
});

test('the question names eight and counts the rest; the list shows five and then all', async () => {
  const made = (n: number) => ({ at: n, path: `/t/${n}/demo`, repo: '/demo', branch: `mopilot/n${n}`, reason: 'Branch merged' });
  items = Array.from({ length: 20 }, (_, n) => made(n));
  removals = Array.from({ length: 7 }, (_, n) => made(n));
  await show(h(WorktreeRules));
  const rows = () => host.querySelectorAll('.settings-row-title').length;
  const before = rows();
  assert.doesNotMatch(host.textContent!, /mopilot\/n5/);
  await click('Show all');
  assert.equal(rows(), before + 2);
  await click('Show fewer');
  assert.equal(rows(), before);
  await click('Branch merged');
  const asked = document.querySelector('[role="alertdialog"]')!.textContent!;
  assert.match(asked, /Turn on and remove 20 worktrees now\?.*mopilot\/n7: Branch mergedand 12 moreBranches are kept\./);
  assert.doesNotMatch(asked, /mopilot\/n8/);
  await click('Cancel');
  removals = removals.slice(0, 5);
  await act(async () => heard.forEach((cb) => cb()));
  await settle();
  assert.doesNotMatch(host.textContent!, /Show all/);
});

test("the bridge's git types load on their own", async () => {
  await import('../src/lib/native/git.ts');
});
