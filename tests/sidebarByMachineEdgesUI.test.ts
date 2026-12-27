// By machine's small edges (#5576): the Organize menu offers it with Host and a click chooses it, a chat the machine lists with no title is Untitled, a row that cannot open offers Manage connection, and a group shown in full folds back with Show less.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { byText, calls, click, drag, fire, flush, getState, mountSidebar, named, reset } from './support/shell-sidebar-kit.ts';
import { group, offlineBox, rig, row, act } from './support/by-machine-rig.ts';

test('the Organize sidebar menu offers By machine with Host, and choosing it saves the choice', async (t) => {
  rig(t, { rows: [] });
  reset({ prefs: { sidebarOrganize: 'project' } });
  const view = await mountSidebar();
  try {
    await flush();
    await click(view.$('[aria-label="Project sidebar options"]')!);
    await click(byText(view.host, 'button[data-item]', 'By machine'));
    assert.ok(calls.some((c) => c[0] === 'setPrefs' && c[1].sidebarOrganize === 'machine'));
  } finally {
    await view.unmount();
  }
});

test('a chat the machine lists with no title is Untitled; the note of a row that cannot open offers Manage connection, which opens Settings at that machine', async (t) => {
  const r = rig(t, { rows: [{ ...row(1), title: '' }] });
  reset({ prefs: { sidebarOrganize: 'machine' } });
  const view = await mountSidebar();
  try {
    await flush();
    const chat = () => group(view, 'ssh:box').querySelector('.machine-chat-row')!;
    assert.equal(chat().querySelector('.side-row-label')?.textContent, 'Untitled chat');
    await act(async () => r.pushMachines(offlineBox));
    await flush();
    const before = calls.length;
    await click(chat());
    const told = calls.slice(before).filter((c) => c[0] === 'toast');
    told[0][3].action.run();
    assert.deepEqual(named('navigate').at(-1), [{ name: 'settings', section: 'connections', tab: 'other', machine: 'ssh:box' }]);
  } finally {
    await view.unmount();
  }
});

test('a group shown in full folds back to its first chats with Show less', async (t) => {
  rig(t, { rows: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => row(n)) });
  reset({ prefs: { sidebarOrganize: 'machine' } });
  const view = await mountSidebar();
  try {
    await flush();
    const rows = () => group(view, 'ssh:box').querySelectorAll('.machine-chat-row').length;
    assert.equal(rows(), 5);
    await click(group(view, 'ssh:box').querySelector('.show-more')!);
    assert.equal(rows(), 8);
    await click(byText(group(view, 'ssh:box'), '.show-more', 'Show less'));
    assert.equal(rows(), 5);
  } finally {
    await view.unmount();
  }
});

test('a chat filed in a section is listed there, not under its machine', async (t) => {
  rig(t, { rows: [] });
  const local = (id: string) => ({ id, name: id, cwd: '/w', updatedAt: 1, createdAt: 1 });
  reset({
    threads: { kept: local('kept'), filed: local('filed') },
    threadOrder: ['kept', 'filed'],
    chatSection: { filed: 's' },
    prefs: { sidebarOrganize: 'machine', sidebarSections: [{ id: 's', name: 'Release' }] },
  });
  const view = await mountSidebar();
  try {
    await flush();
    const ids = (selector: string) =>
      [...view.$(selector).querySelectorAll('[data-sidebar-chat]')].map((e) => e.getAttribute('data-sidebar-chat'));
    assert.deepEqual(ids('[data-sidebar-section="s"]'), ['filed']);
    assert.deepEqual(ids('[data-machine-group="this-mac"]'), ['kept']);
  } finally {
    await view.unmount();
  }
});

test('a machine row drags into a section without reordering, and a machine left with nothing says where its chats went', async (t) => {
  rig(t, { rows: [] });
  const local = (id: string) => ({ id, name: id, cwd: '/w', updatedAt: 1, createdAt: 1 });
  reset({
    threads: { one: local('one') },
    threadOrder: ['one'],
    chatSection: {},
    prefs: { sidebarOrganize: 'machine', sidebarSections: [{ id: 's', name: 'Release' }] },
  });
  const view = await mountSidebar();
  try {
    await flush();
    const machine = () => view.$('[data-machine-group="this-mac"]');
    const source = machine().querySelector('[data-sidebar-chat="one"]')!.closest('[draggable="true"]')!;
    const carried: Record<string, string> = {};
    const start = new window.Event('dragstart', { bubbles: true });
    Object.assign(start, { dataTransfer: { setData: (type: string, value: string) => (carried[type] = value) } });
    await fire(source, start as any);
    assert.deepEqual(carried, { 'text/x-codex-thread': 'one' });
    // no drop of its own
    assert.equal((await drag(source, 'dragover', { types: ['text/x-codex-thread'] })).defaultPrevented, false);
    await drag(view.$('[data-sidebar-section="s"]'), 'drop', { types: ['text/x-codex-thread'], data: carried });
    assert.deepEqual(getState().chatSection, { one: 's' });
    await flush();
    assert.match(machine().textContent!, /All chats are in sections/);
  } finally {
    await view.unmount();
  }
});
