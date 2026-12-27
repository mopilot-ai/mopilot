// The sidebar's triage rules across views: the Limited mark's clock, what a limited chat shows, snoozed families, and the machine filter when its menu is gone (src/lib/limitClock.ts, src/session/listedChats.ts, src/session/chatRowState.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act } from 'react';
import { byText, click, fx, getState, mountSidebar, reset, thread, update, flush } from './support/shell-sidebar-kit.ts';
import { rig } from './support/by-machine-rig.ts';

const { resetSideSessions } = await import('../src/lib/sideSessions.ts');
const { chatRowState } = await import('../src/session/chatRowState.ts');
const { EMPTY_SESSION } = await import('../src/store/session/sessionState.ts');
const HOUR = 3_600_000;

test('the Limited mark counts down on one clock, and goes when the limit has passed while nothing else happens', async (t) => {
  const now = Date.now();
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now });
  const stopped = { rev: 1, turn: 'crashed', crashed: 'usage limit' };
  reset({
    threadOrder: ['a', 'b'],
    threads: { a: thread('a', { updatedAt: 2 }), b: thread('b', { updatedAt: 1 }) },
    sessions: { a: stopped, b: stopped },
    chatLimited: { a: { at: now, resetsAt: now + 3 * 60_000 }, b: { at: now, resetsAt: now + 3 * 60_000 } },
  });
  const view = await mountSidebar();
  const marks = () => [...view.host.querySelectorAll('.side-row-limited')].map((e) => e.textContent);
  const failures = () => view.host.querySelectorAll('[aria-label="Chat failed"]').length;
  const minute = () => act(async () => t.mock.timers.tick(60_000));
  try {
    assert.deepEqual([...new Set(marks())], ['Limited · 3 min']);
    await minute();
    assert.deepEqual([...new Set(marks())], ['Limited · 2 min']);
    await minute();
    await minute();
    assert.deepEqual(marks(), []);
    assert.ok(failures() > 0);
  } finally {
    await view.unmount();
  }
});

test('a folded project says nothing failed for a chat stopped by its usage limit, and still says it works on', async (t) => {
  reset({
    threadOrder: ['a'],
    threads: { a: thread('a') },
    collapsedProjects: { '/work/a': true },
    runtime: { a: { error: true } },
    chatLimited: { a: { at: Date.now(), resetsAt: Date.now() + HOUR } },
  });
  const view = await mountSidebar();
  const label = () => view.host.querySelector('.project-row .project-urgency [aria-label]')?.getAttribute('aria-label') ?? null;
  try {
    await flush();
    assert.equal(label(), null);
    await update({ ...getState(), unread: { a: true } });
    await flush();
    assert.equal(label(), 'Unread');
    await update({ ...getState(), chatLimited: {} });
    await flush();
    assert.equal(label(), 'Failed');
  } finally {
    await view.unmount();
  }
});

test("a session's failed report is no failure while its usage limit applies", () => {
  const inputs = {
    thread: thread('a'),
    session: { ...EMPTY_SESSION, rev: 1 },
    requests: [],
    adapterTasks: [],
    linked: { lastReport: { how: 'failed' } },
  } as any;
  assert.equal(chatRowState(inputs), 'failed');
  assert.equal(chatRowState({ ...inputs, limited: true }), 'idle');
});

const child = (parentId: string, name: string, createdAt: number) => ({
  parentId,
  name,
  title: name,
  createdAt,
  detached: false,
});

/** Every chat row on screen by name, as often as it is drawn. */
const drawn = (root: ParentNode) =>
  [...root.querySelectorAll('.thread-row')]
    .map((r) => r.getAttribute('aria-label')!)
    .filter((name) => name.startsWith('Chat '))
    .sort();
const snoozedSection = (root: ParentNode) => root.querySelector('[data-snoozed-section]')!;

test('a snoozed chat takes the sessions it started with it, a snoozed session leaves alone, and each chat is listed once', async (t) => {
  rig(t);
  resetSideSessions();
  const now = Date.now();
  const ids = ['top', 'kid', 'grand', 'other', 'solo'];
  const threads = Object.fromEntries(ids.map((id, i) => [id, thread(id, { cwd: '/home', updatedAt: 20 - i })]));
  const snoozed = (at: number) => ({ until: now + at, at: now, back: null });
  reset({
    threadOrder: ids,
    threads,
    pinned: { kid: true },
    prefs: { sidebarFolders: [], sidebarProjectOrder: [] },
    chatSnooze: { top: snoozed(HOUR) },
  });
  const links = { kid: child('top', 'kid', 1), grand: child('kid', 'grand', 2), solo: child('other', 'solo', 3) };
  const view = await mountSidebar();
  const section = () => snoozedSection(view.host);
  // a project's chat shows under its project and in Recents, so names are compared, not rows
  const outside = () => [...new Set(drawn(view.host).filter((name) => !drawn(section()).includes(name)))];
  try {
    await flush();
    await act(async () => fx.orchestrationChanged({ children: links, deliveries: {}, proposals: {}, queue: [] }));
    await flush();
    await click(section().querySelector('.side-label')!);
    for (const sidebarOrganize of ['project', 'list', 'machine']) {
      await update({ ...getState(), prefs: { ...getState().prefs, sidebarOrganize } });
      await flush();
      assert.deepEqual(outside(), ['Chat other', 'Chat solo'], sidebarOrganize);
      assert.deepEqual(
        [...section().querySelectorAll('.thread-row')].map((r) => r.getAttribute('aria-label')),
        ['Chat top', 'Chat kid', 'Chat grand'],
        sidebarOrganize,
      );
      assert.equal(section().querySelector('.snoozed-count')!.textContent, '3');
    }
    // a session snoozed by itself leaves its parent and the other sessions where they are
    await update({
      ...getState(),
      prefs: { ...getState().prefs, sidebarOrganize: 'project' },
      chatSnooze: { kid: snoozed(HOUR) },
      pinned: {},
    });
    await flush();
    assert.deepEqual(drawn(section()), ['Chat grand', 'Chat kid']);
    assert.deepEqual(outside(), ['Chat other', 'Chat solo', 'Chat top']);
    assert.equal(byText(section(), '.side-label', 'Snoozed2').getAttribute('aria-expanded'), 'true');
  } finally {
    await view.unmount();
  }
});

test('a hidden machine stops counting once the menu that brings it back is gone', async (t) => {
  const host = rig(t);
  reset({ threadOrder: ['mac1'], threads: { mac1: thread('mac1') }, prefs: { hiddenMachines: ['this-mac'] } });
  const view = await mountSidebar();
  const listed = () => [...new Set(drawn(view.host))];
  try {
    await flush();
    assert.deepEqual(listed(), []);
    await act(async () => host.pushMachines({ machines: [], resolved: true }));
    await flush();
    assert.deepEqual(listed(), ['Chat mac1']);
    assert.equal(view.host.querySelector('[data-submenu="Show machines"]'), null);
  } finally {
    await view.unmount();
  }
});

test('a folded project says a chat that asks a wrap-up question needs you', async (t) => {
  rig(t);
  resetSideSessions();
  reset({
    threadOrder: ['a'],
    threads: { a: thread('a', { updatedAt: 2 }) },
    collapsedProjects: { '/work/a': true },
  });
  const view = await mountSidebar();
  const mark = () => view.host.querySelector('.project-row .project-urgency [aria-label]')?.getAttribute('aria-label');
  try {
    await flush();
    assert.notEqual(mark(), 'Needs you');
    const wrapUps = { a: { ask: { question: 'Which one?' } } };
    await act(async () => fx.orchestrationChanged({ children: {}, deliveries: {}, proposals: {}, queue: [], plans: {}, wrapUps }));
    await flush();
    assert.equal(mark(), 'Needs you');
  } finally {
    await view.unmount();
  }
});
