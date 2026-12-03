// By machine's connection per group (#5576, gap row 21): an offline machine says so on its heading's group and on the rows of its chats, with a way to its settings; its menu picks the connection's colour. This Mac's chats are drawn as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { byText, click, flush, mountSidebar, named, prefsCalls, reset, thread } from './support/shell-sidebar-kit.ts';
import { OWN, act, group, offlineBox, rig, row } from './support/by-machine-rig.ts';

const seeded = () =>
  reset({
    prefs: { sidebarOrganize: 'machine' },
    threadOrder: ['mac1', OWN],
    threads: { mac1: thread('mac1'), [OWN]: thread(OWN) },
  });

test("an offline machine's group says so, its Manage opens Settings at it, and its chats look offline; This Mac's do not", async (t) => {
  const r = rig(t, { rows: [row(1)] });
  seeded();
  const view = await mountSidebar();
  try {
    await flush();
    const own = () => group(view, 'ssh:box').querySelector(`[data-sidebar-chat="${OWN}"]`)!;
    assert.equal(group(view, 'ssh:box').querySelector('.machine-note'), null);
    assert.ok(!own().classList.contains('machine-away'));
    await act(async () => r.pushMachines(offlineBox));
    await flush();
    const note = group(view, 'ssh:box').querySelector('.machine-note')!;
    assert.match(note.textContent!, /^Offline · showing its last chats/);
    assert.ok(own().classList.contains('machine-away'));
    const describedBy = own().getAttribute('aria-describedby')!;
    assert.match(view.host.querySelector(`[id="${describedBy}"]`)!.textContent!, /Build box\. Offline$/);
    assert.ok(!group(view, 'this-mac').querySelector('.thread-row')!.classList.contains('machine-away'));
    await click(byText(note, 'button', 'Manage'));
    assert.deepEqual(named('navigate').at(-1), [{ name: 'settings', section: 'connections', tab: 'other', machine: 'ssh:box' }]);
  } finally {
    await view.unmount();
  }
});

test("by project, the heading of a folder on one machine takes its connection's colour; This Mac's folders have no mark", async (t) => {
  rig(t, { rows: [] });
  reset({
    prefs: { connectionColors: { 'ssh:box': 'green' } },
    threadOrder: ['mac1', OWN],
    threads: { mac1: thread('mac1', { cwd: '/home/local' }), [OWN]: thread(OWN, { cwd: '/srv/app' }) },
  });
  const view = await mountSidebar();
  try {
    await flush();
    assert.deepEqual(
      view.$$('.project-row-name .host-mark').map((m) => m.getAttribute('class')),
      ['host-mark conn-color-green'],
    );
  } finally {
    await view.unmount();
  }
});

test("the machine's menu gives its connection a colour, ticks it, and None takes it away without touching another's", async (t) => {
  rig(t, { rows: [] });
  reset({ prefs: { sidebarOrganize: 'machine', connectionColors: { 'ssh:box': 'red', 'ssh:other': 'blue' } } });
  const view = await mountSidebar();
  try {
    await flush();
    const box = () => group(view, 'ssh:box');
    assert.ok(box().querySelector('.project-row .host-mark')!.classList.contains('conn-color-red'));
    const pick = async (name: string) => {
      await click(box().querySelector('[aria-label="Actions for Build box"]')!);
      await click(byText(box(), 'button[data-item]', name));
    };
    await pick('Pink');
    assert.deepEqual(prefsCalls().at(-1), { connectionColors: { 'ssh:box': 'pink', 'ssh:other': 'blue' } });
    await pick('None');
    assert.deepEqual(prefsCalls().at(-1), { connectionColors: { 'ssh:other': 'blue' } });
  } finally {
    await view.unmount();
  }
});
