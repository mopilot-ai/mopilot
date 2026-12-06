// src/components/sidebar/ProjectGroup.tsx and ThreadMachineLine.tsx: a project whose chats all run on one offline Host says Offline once, on its heading.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mockSource } from './support/stubs.ts';

const A = 'acp:host-claude:11111111-1111-4111-8111-111111111111';
const C = 'acp:host-codex:44444444-4444-4444-8444-444444444444';
const STUDIO = { id: 'm1', name: 'Studio', status: 'offline' };
const realChats = await import('../src/lib/hostChats.ts');
const chats = { owners: new Map([A, C].map((id) => [id, STUDIO.id])), status: 'ready', answered: true };
mockSource('src/lib/hostChats.ts', {
  ...realChats,
  useHostChats: () => chats,
  machineOfChat: (_: unknown, id: string | null) => (id ? (chats.owners.get(id) ?? '') : ''),
});
const realMachines = await import('../src/lib/hostMachines.ts');
mockSource('src/lib/hostMachines.ts', { ...realMachines, useHostMachines: () => ({ machines: [STUDIO], resolved: true }) });
const { reset, mountSidebar, thread } = await import('./support/shell-sidebar-kit.ts');
const { native } = await import('../src/lib/native.ts');

const heading = (host: HTMLElement) => host.querySelector('[aria-label="box-app"]') as HTMLElement;

test("an offline machine's project says Offline once on its heading, not on each of its chats", async () => {
  reset({
    home: '/home',
    savedProjects: [],
    threadOrder: [A, C],
    threads: { [A]: thread(A, { cwd: '/srv/box-app', updatedAt: 40 }), [C]: thread(C, { cwd: '/srv/box-app', updatedAt: 30 }) },
    prefs: { sidebarFolders: [], sidebarProjectOrder: [] },
  });
  // with host.unattended off nothing says Offline: the rows only dim, as before
  const off = await mountSidebar();
  assert.equal(off.host.querySelector('.project-row-state'), null);
  assert.equal(heading(off.host).getAttribute('aria-description'), 'On Studio');
  await off.unmount();
  const { isEnabled } = native.flags;
  const host = native.host;
  native.flags.isEnabled = (key: string) => key === 'host.unattended';
  // the flag wakes the Host's readers (each chat's attention, access): none has news here
  const quiet = (k: string) => (k === 'attentions' ? async () => ({}) : k.startsWith('on') ? () => () => {} : async () => null);
  native.host = new Proxy(host ?? {}, { get: (t: any, k: string) => t[k] ?? quiet(k) });
  try {
    const view = await mountSidebar();
    const row = heading(view.host);
    assert.equal(row.querySelector('.project-row-state')?.textContent, 'Offline');
    assert.equal(row.getAttribute('aria-description'), 'On Studio. Offline');
    const rows = [...row.closest('.project-group')!.querySelectorAll('.thread-row')];
    assert.equal(rows.length, 2);
    for (const chat of rows) {
      assert.equal(chat.querySelector('.side-row-sub'), null, 'no second Offline line under the heading');
      assert.ok(chat.classList.contains('machine-away'), 'the row still looks unavailable');
    }
    assert.equal(view.host.querySelectorAll('.project-row-state').length, 1);
    // a list with no heading for the Host (Recents) still says it on the row
    const elsewhere = [...view.host.querySelectorAll('.thread-row')].filter((chat) => !rows.includes(chat));
    assert.ok(elsewhere.some((chat) => chat.querySelector('.side-row-sub')?.textContent === 'Offline'));
    await view.unmount();
    STUDIO.status = 'online';
    const back = await mountSidebar();
    assert.equal(heading(back.host).querySelector('.project-row-state'), null);
    assert.equal(heading(back.host).getAttribute('aria-description'), 'On Studio');
    await back.unmount();
  } finally {
    native.flags.isEnabled = isEnabled;
    native.host = host;
  }
});
