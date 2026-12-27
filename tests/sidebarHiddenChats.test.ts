// What the machine filter leaves out of the sidebar's lists (src/session/listedChats.ts, src/components/sidebar/HiddenMachines.tsx), and that neither it nor a project's mark reads more than it has to.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement as h } from 'react';
import { flush, getState, mountSidebar, project, render, reset, thread, update } from './support/shell-sidebar-kit.ts';
import { offlineBox, rig } from './support/by-machine-rig.ts';

test('only a chat a list would hold makes an empty list say chats are hidden', async (t) => {
  const host = rig(t);
  reset({
    threadOrder: ['sub'],
    threads: {
      sub: thread('sub', { cwd: '/work/p', parentThreadId: 'gone' }),
      archived: thread('archived', { projectId: 'p', cwd: '/work/p' }),
    },
    savedProjects: [project('p', '/work/p')],
    prefs: { sidebarFolders: [], hiddenMachines: ['this-mac'] },
  });
  const view = await mountSidebar();
  const notes = () => view.host.querySelectorAll('.hidden-machines-note').length;
  const set = (more: object) => update({ ...getState(), ...more });
  try {
    await flush();
    await act(async () => host.pushMachines(offlineBox));
    await flush();
    assert.equal(notes(), 0, 'an archived chat and a sub-agent are not listed anyway');
    // a chat in a worktree of the project, and one in a remembered folder
    await set({
      threadOrder: ['wt'],
      threads: { wt: thread('wt', { cwd: '/trees/x' }) },
      worktreeOf: { wt: '/work/p' },
    });
    await flush();
    assert.equal(notes(), 2);
    await set({
      threadOrder: ['loose'],
      threads: { loose: thread('loose', { cwd: '/loose' }) },
      worktreeOf: {},
      savedProjects: [],
      prefs: { ...getState().prefs, sidebarFolders: ['/loose'], pinnedProjects: ['/loose'] },
    });
    await flush();
    assert.equal(notes(), 2);
    // a machine's hidden chat says nothing in a project of this Mac on the same path
    const remote = 'acp:host-claude:own';
    await set({
      threadOrder: [remote],
      threads: { [remote]: thread(remote, { cwd: '/work/p' }) },
      savedProjects: [project('p', '/work/p')],
      prefs: { ...getState().prefs, sidebarFolders: [], pinnedProjects: ['p'], hiddenMachines: ['ssh:box'] },
    });
    await flush();
    assert.equal(notes(), 1, 'Recents alone');
    await act(async () => host.pushMachines({ machines: [], resolved: true }));
  } finally {
    await view.unmount();
  }
});

test('a group of a machine counts only that machine\u2019s hidden chats, in the folders it stands for', async (t) => {
  const host = rig(t);
  const remote = 'acp:host-claude:own';
  reset({
    threadOrder: [remote, 'mac1'],
    threads: { [remote]: thread(remote, { cwd: '/srv/a' }), mac1: thread('mac1', { cwd: '/srv/a' }) },
    prefs: { hiddenMachines: ['ssh:box'] },
  });
  const { useHiddenHere } = await import('../src/components/sidebar/HiddenMachines.tsx');
  const onBox = { id: null, path: '/srv/a', machine: { id: 'ssh:box' }, machineFolders: new Set(['/srv/a']) };
  const elsewhere = { ...onBox, machine: { id: 'ssh:other' } };
  let seen: boolean[] = [];
  function Probe() {
    seen = [useHiddenHere(onBox as any, true), useHiddenHere(elsewhere as any, true), useHiddenHere(onBox as any, false)];
    return null;
  }
  const view = await render(h(Probe));
  try {
    await flush();
    await act(async () => host.pushMachines(offlineBox));
    await flush();
    assert.deepEqual(seen, [true, false, false]);
    await update({ ...getState(), prefs: { ...getState().prefs, hiddenMachines: ['this-mac'] } });
    await flush();
    assert.deepEqual(seen, [false, false, false], 'a chat of this Mac is never in a machine\u2019s group');
    await act(async () => host.pushMachines({ machines: [], resolved: true }));
  } finally {
    await view.unmount();
  }
});

/** An array that counts how often `caller` filters it. */
function counted<T>(items: T[], caller: RegExp) {
  const seen = { reads: 0 };
  const filter = items.filter;
  Object.defineProperty(items, 'filter', {
    value: (...args: Parameters<typeof filter>) => {
      if (caller.test(new Error().stack ?? '')) seen.reads++;
      return filter.apply(items, args);
    },
  });
  return { items, seen };
}

test('lists that have rows never look through the chats, and the empty ones share one look', async (t) => {
  const host = rig(t);
  const remote = 'acp:host-claude:own';
  const order = counted([remote, 'mac1'], /listedChats/);
  reset({
    threadOrder: order.items,
    threads: { [remote]: thread(remote, { cwd: '/srv/a' }), mac1: thread('mac1', { cwd: '/srv/a' }) },
    prefs: { hiddenMachines: ['ssh:box'], sidebarFolders: [] },
  });
  const sidebar = await mountSidebar();
  try {
    await flush();
    await act(async () => host.pushMachines(offlineBox));
    await flush();
    assert.equal(order.seen.reads, 0, 'Recents has a chat of this Mac to show');
  } finally {
    await sidebar.unmount();
  }
  const { useLeftOutListed } = await import('../src/session/listedChats.ts');
  const { useFamilyLineage } = await import('../src/session/harness/claude/desktopLineage.ts');
  const seen: ReadonlySet<string>[] = [];
  function Caller({ at, ask }: { at: number; ask: boolean }) {
    seen[at] = useLeftOutListed(useFamilyLineage(), ask);
    return null;
  }
  const view = await render(
    h('div', null, h(Caller, { at: 0, ask: true }), h(Caller, { at: 1, ask: true }), h(Caller, { at: 2, ask: false })),
  );
  try {
    await flush();
    assert.deepEqual([...seen[0]!], [remote]);
    assert.equal(seen[0], seen[1], 'one answer for every list');
    assert.equal(seen[2]!.size, 0, 'not asked');
    assert.equal(order.seen.reads, 1);
    await update({ ...getState(), activeThread: 'mac1' });
    await flush();
    assert.equal(order.seen.reads, 1, 'a write that changes none of the inputs reads nothing again');
    await act(async () => host.pushMachines({ machines: [], resolved: true }));
  } finally {
    await view.unmount();
  }
});

test('with no mark saved, a place that draws one shows its fallback without looking through the projects', async () => {
  const saved = counted([project('p', '/work/p')], /sharedFolderIds/);
  reset({ savedProjects: saved.items });
  const { ProjectMark } = await import('../src/components/sidebar/ProjectMark.tsx');
  const view = await render(h(ProjectMark, { ids: ['p'], name: 'p', fallback: h('b', null, 'folder') }));
  const marks = (projectMarks: unknown) => update({ ...getState(), prefs: { ...getState().prefs, projectMarks } as any });
  try {
    assert.equal(view.host.textContent, 'folder');
    await marks({});
    assert.equal(view.host.textContent, 'folder');
    assert.equal(saved.seen.reads, 0);
    await marks({ p: { emoji: '\u{1F680}' } });
    assert.equal(view.host.textContent, '\u{1F680}');
    assert.ok(saved.seen.reads > 0);
  } finally {
    await view.unmount();
  }
});
