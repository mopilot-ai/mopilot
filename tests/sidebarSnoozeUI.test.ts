// The sidebar's snooze and chat states: the Snoozed row, the chat menu's Snooze and Bring back, the custom-time dialog, Limited and Back marks, the most urgent state a collapsed project shows, and the machine filter (src/components/sidebar/SnoozedSection.tsx, SnoozeMenu.tsx, SnoozePicker.tsx, TriageMarks.tsx, useGroupUrgency.ts, SidebarSections.tsx).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement as h } from 'react';
import {
  byText,
  click,
  getState,
  mountSidebar,
  named,
  render,
  reset,
  thread,
  update,
  flush,
  ThreadMenu,
} from './support/shell-sidebar-kit.ts';
import { native } from '../src/lib/native.ts';
import { fakeNative } from './support/ports/native.ts';
import { OWN, group, rig, titles } from './support/by-machine-rig.ts';

// loaded after the kit has stubbed the store, so they use its toast
const { SnoozePicker } = await import('../src/components/sidebar/SnoozePicker.tsx');
const { pickSnoozeTime, snoozeWhen, useSnoozePicker } = await import('../src/session/snoozeActions.ts');

const HOUR = 3_600_000;

/** `native.snooze` as main answers: a call is recorded, and `answer` says what it returns. */
function snoozeNative(
  t: { after: (fn: () => void) => void },
  answer: (chatId: string, until: number) => unknown = (_id, until) => ({ ok: true, until }),
) {
  const calls: { fn: string; args: unknown[] }[] = [];
  const previous = native.snooze;
  native.snooze = fakeNative({
    snooze: {
      set: async (...args: [string, number]) => (calls.push({ fn: 'set', args }), answer(...args)),
      clear: async (...args: unknown[]) => (calls.push({ fn: 'clear', args }), true),
      opened: async (...args: unknown[]) => (calls.push({ fn: 'opened', args }), true),
    },
  }).snooze;
  t.after(() => {
    native.snooze = previous;
  });
  return calls;
}

const rowsOf = (root: ParentNode) => [...root.querySelectorAll('.thread-row .side-row-label')].map((e) => e.textContent);
const section = (view: { host: HTMLElement }) => view.host.querySelector('[data-snoozed-section]') as HTMLElement | null;

test('a snoozed chat leaves Recents, its project and Pinned for one collapsed Snoozed row at the end, soonest first', async (t) => {
  snoozeNative(t);
  const now = Date.now();
  reset({
    threadOrder: ['a', 'b', 'c', 'd'],
    threads: {
      a: thread('a', { updatedAt: 40 }),
      b: thread('b', { updatedAt: 30 }),
      c: thread('c', { updatedAt: 20 }),
      d: thread('d', { updatedAt: 10 }),
    },
    pinned: { a: true, b: true },
    chatSnooze: {
      a: { until: now + 5 * HOUR, at: now, back: null },
      c: { until: now + HOUR, at: now, back: null },
      // back from a snooze is a chat in the lists again, not a snoozed one
      d: { until: null, at: now, back: 'time' },
    },
  });
  const view = await mountSidebar();
  try {
    const recents = byText(view.host, '.side-label', 'Recents').closest('.sidebar-section')!;
    assert.deepEqual(rowsOf(recents), ['Chat b', 'Chat d']);
    const pinned = byText(view.host, '.side-label', 'Pinned').closest('.sidebar-section')!;
    assert.deepEqual(rowsOf(pinned), ['Chat b']);
    // one row, collapsed, with the count, after Recents
    const snoozed = section(view)!;
    assert.equal(snoozed.querySelector('.side-label')!.textContent!.startsWith('Snoozed'), true);
    assert.equal(snoozed.querySelector('.snoozed-count')!.textContent, '2');
    assert.equal(snoozed.querySelectorAll('.thread-row').length, 0);
    assert.equal(snoozed.querySelector('.side-label')!.getAttribute('aria-expanded'), 'false');
    const sections = [...view.host.querySelectorAll('.sidebar-section')];
    assert.ok(sections.indexOf(snoozed) > sections.indexOf(recents));
    await click(snoozed.querySelector('.side-label')!);
    assert.deepEqual(rowsOf(snoozed), ['Chat c', 'Chat a']);
    assert.equal(snoozed.querySelector('.snoozed-until')!.textContent, snoozeWhen(now + HOUR, Date.now()));
    // folding it again
    await click(snoozed.querySelector('.side-label')!);
    assert.equal(snoozed.querySelectorAll('.thread-row').length, 0);
  } finally {
    await view.unmount();
  }
});

test('without a snoozed chat there is no Snoozed row; a chat of MoMo or a bot or one this window has no record of is not counted', async (t) => {
  snoozeNative(t);
  const now = Date.now();
  reset({
    threadOrder: ['a'],
    threads: { a: thread('a'), momo: thread('momo') },
    momoChats: { momo: 'main' },
    chatSnooze: { momo: { until: now + HOUR, at: now, back: null }, nobody: { until: now + HOUR, at: now, back: null } },
  });
  const view = await mountSidebar();
  try {
    assert.equal(section(view), null);
  } finally {
    await view.unmount();
  }
});

test('opening a snoozed chat from the Snoozed row brings it back and opens it', async (t) => {
  const calls = snoozeNative(t);
  const now = Date.now();
  reset({ threadOrder: ['a'], threads: { a: thread('a') }, chatSnooze: { a: { until: now + HOUR, at: now, back: null } } });
  const view = await mountSidebar();
  try {
    await click(section(view)!.querySelector('.side-label')!);
    await click(section(view)!.querySelector('.thread-row')!);
    assert.deepEqual(calls, [{ fn: 'clear', args: ['a'] }]);
    assert.deepEqual(getState().route, { name: 'thread', id: 'a' });
  } finally {
    await view.unmount();
  }
});

/** The chat menu of one chat, open. */
async function menuOf(id: string) {
  const view = await render(
    h(ThreadMenu, {
      thread: getState().threads[id],
      anchor: null,
      open: true,
      onClose: () => {},
      onRename: () => {},
      pinned: false,
    } as any),
  );
  const items = () => [...view.host.querySelectorAll('[data-item]')] as HTMLElement[];
  const submenu = () => view.host.querySelector('[data-submenu="Snooze"]') as HTMLElement | null;
  return { view, items, submenu, labels: () => [...(submenu()?.querySelectorAll('[data-item]') ?? [])].map((e) => e.textContent) };
}

test('the chat menu offers Snooze with the times that are still ahead, and a chosen one is sent to main and said, with Undo', async (t) => {
  const calls = snoozeNative(t);
  reset({ threads: { a: thread('a') }, threadOrder: ['a'] });
  // the menu lists the soonest first, which from 17:00 on is "This evening": it is opened at ten in the morning
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2027, 0, 12, 10) });
  const m = await menuOf('a');
  try {
    const labels = m.labels();
    assert.equal(labels[0], '1 hour');
    assert.ok(labels.includes('Tomorrow morning'));
    assert.deepEqual(labels.slice(-2), ['Pick a time…', 'Mute notifications']);
    assert.equal(labels.includes('Until usage resets'), false);
    await click(byText(m.submenu()!, '[data-item]', '1 hour'));
    await flush();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].args[1], Date.now() + HOUR);
    const said = named('toast').find((c) => String(c[0]).startsWith('Snoozed until'))!;
    assert.match(String(said[0]), /^Snoozed until /);
    // Undo brings it back
    ((said[2] as any).action.run as () => void)();
    await flush();
    assert.deepEqual(calls.at(-1), { fn: 'clear', args: ['a'] });
  } finally {
    await m.view.unmount();
  }
});

test('Pick a time in the menu opens the time dialog for that chat', async (t) => {
  snoozeNative(t);
  reset({ threads: { a: thread('a') }, threadOrder: ['a'] });
  const m = await menuOf('a');
  try {
    await click(byText(m.submenu()!, '[data-item]', 'Pick a time…'));
    assert.equal(useSnoozePicker.getState().chatId, 'a');
  } finally {
    await act(async () => pickSnoozeTime(null));
    await m.view.unmount();
  }
});

test('a chat stopped by its usage limit also offers until usage resets', async (t) => {
  const calls = snoozeNative(t);
  const reset_ = Date.now() + 3 * HOUR;
  reset({ threads: { a: thread('a') }, threadOrder: ['a'], chatLimited: { a: { at: Date.now(), resetsAt: reset_ } } });
  const m = await menuOf('a');
  try {
    assert.ok(m.labels().includes('Until usage resets'));
    await click(byText(m.submenu()!, '[data-item]', 'Until usage resets'));
    await flush();
    assert.deepEqual(calls[0].args, ['a', reset_]);
  } finally {
    await m.view.unmount();
  }
});

test('a time main refuses is said in words, and a call that fails is reported', async (t) => {
  const refused: unknown[] = [
    { ok: false, reason: 'waiting' },
    { ok: false, reason: 'time' },
    { ok: false, reason: 'gone' },
  ];
  snoozeNative(t, () => refused.shift());
  reset({ threads: { a: thread('a') }, threadOrder: ['a'] });
  const m = await menuOf('a');
  try {
    for (const words of ['This chat is waiting for you', 'Pick a time that is still ahead', "This chat can't be snoozed"]) {
      await click(byText(m.submenu()!, '[data-item]', '1 hour'));
      await flush();
      assert.deepEqual(named('toast').at(-1), [words, 'error']);
    }
    native.snooze = fakeNative({
      snooze: {
        set: async () => {
          throw new Error('main is busy');
        },
      },
    }).snooze;
    await click(byText(m.submenu()!, '[data-item]', '1 hour'));
    await flush();
    assert.deepEqual(named('toast').at(-1), ["Couldn't snooze the chat: main is busy", 'error']);
  } finally {
    await m.view.unmount();
  }
});

test('a snoozed chat, or one that came back, offers Bring back instead; a failed Bring back is reported', async (t) => {
  const calls = snoozeNative(t);
  const now = Date.now();
  reset({
    threads: { a: thread('a'), b: thread('b') },
    threadOrder: ['a', 'b'],
    chatSnooze: { a: { until: now + HOUR, at: now, back: null }, b: { until: null, at: now, back: 'failed' } },
  });
  for (const id of ['a', 'b']) {
    const m = await menuOf(id);
    try {
      assert.deepEqual(m.labels(), ['Bring back', 'Mute notifications']);
      await click(byText(m.view.host, '[data-item]', 'Bring back'));
      await flush();
      assert.deepEqual(calls.at(-1), { fn: 'clear', args: [id] });
    } finally {
      await m.view.unmount();
    }
  }
  native.snooze = fakeNative({
    snooze: {
      clear: async () => {
        throw new Error('gone');
      },
    },
  }).snooze;
  const m = await menuOf('a');
  try {
    await click(byText(m.view.host, '[data-item]', 'Bring back'));
    await flush();
    assert.deepEqual(named('toast').at(-1), ["Couldn't bring the chat back: gone", 'error']);
  } finally {
    await m.view.unmount();
  }
});

test('Mark as unread becomes Mark as read for an unread chat, and toggles it', async (t) => {
  snoozeNative(t);
  reset({ threads: { a: thread('a') }, threadOrder: ['a'], unread: { a: true } });
  const m = await menuOf('a');
  try {
    await click(byText(m.view.host, '[data-item]', 'Mark as read'));
    assert.equal(getState().unread.a, false);
  } finally {
    await m.view.unmount();
  }
  const again = await menuOf('a');
  try {
    await click(byText(again.view.host, '[data-item]', 'Mark as unread'));
    assert.equal(getState().unread.a, true);
  } finally {
    await again.view.unmount();
  }
});

/** The datetime-local value React reads, as a person typing sets it. */
const typeInto = (input: HTMLInputElement, value: string) =>
  act(async () => {
    const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!;
    set.call(input, value);
    input.dispatchEvent(new (input.ownerDocument.defaultView as any).Event('input', { bubbles: true }));
  });
const local = (ms: number) => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

test('Pick a time asks for a date and time ahead, snoozes the chat until it, and closes; Cancel and Escape close it too', async (t) => {
  const calls = snoozeNative(t);
  reset({ threads: { a: thread('a') }, threadOrder: ['a'] });
  const view = await render(h(SnoozePicker));
  try {
    assert.equal(view.$('.dialog'), null);
    await act(async () => pickSnoozeTime('a'));
    const input = view.$('input[type="datetime-local"]') as HTMLInputElement;
    assert.ok(input.value, 'a time an hour or so ahead is offered');
    const snooze = byText(view.host, 'button', 'Snooze');
    // a time that has passed cannot be sent
    await typeInto(input, local(Date.now() - 2 * HOUR));
    assert.equal((byText(view.host, 'button', 'Snooze') as HTMLButtonElement).disabled, true);
    await typeInto(input, '');
    assert.equal((byText(view.host, 'button', 'Snooze') as HTMLButtonElement).disabled, true);
    const later = new Date(Date.now() + 2 * HOUR);
    later.setSeconds(0, 0);
    await typeInto(input, local(later.getTime()));
    assert.equal((snooze as HTMLButtonElement).disabled, false);
    await click(snooze);
    await flush();
    assert.deepEqual(calls, [{ fn: 'set', args: ['a', later.getTime()] }]);
    assert.equal(view.$('.dialog'), null);
    // other keys and Enter without a time ahead send nothing
    await act(async () => pickSnoozeTime('a'));
    const field = () => view.$('input[type="datetime-local"]');
    const press = (k: string) =>
      act(async () => {
        field().dispatchEvent(new (field().ownerDocument.defaultView as any).KeyboardEvent('keydown', { key: k, bubbles: true }));
      });
    await typeInto(field() as HTMLInputElement, '');
    await press('Enter');
    await typeInto(field() as HTMLInputElement, local(later.getTime()));
    await press('a');
    assert.equal(calls.length, 1);
    // Enter with a time ahead sends it and closes
    await press('Enter');
    await flush();
    assert.equal(calls.length, 2);
    assert.equal(view.$('.dialog'), null);
    await act(async () => pickSnoozeTime('a'));
    // Cancel
    await act(async () => pickSnoozeTime('a'));
    await click(byText(view.host, 'button', 'Cancel'));
    assert.equal(view.$('.dialog'), null);
    // Enter in the field sends it; a refused time keeps the dialog open
    native.snooze = fakeNative({ snooze: { set: async () => ({ ok: false, reason: 'gone' }) } }).snooze;
    await act(async () => pickSnoozeTime('a'));
    await act(async () => {
      const field = view.$('input[type="datetime-local"]');
      field.dispatchEvent(new (field.ownerDocument.defaultView as any).KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    await flush();
    assert.ok(view.$('.dialog'));
    await act(async () => {
      window.dispatchEvent(new (window as any).KeyboardEvent('keydown', { key: 'Escape' }));
    });
    assert.equal(view.$('.dialog'), null);
  } finally {
    await act(async () => pickSnoozeTime(null));
    await view.unmount();
  }
});

test('a snooze time reads as a time today, tomorrow, or a date', () => {
  const now = new Date(2026, 11, 23, 10, 0).getTime();
  assert.equal(
    snoozeWhen(new Date(2026, 11, 23, 18, 0).getTime(), now),
    new Date(2026, 11, 23, 18, 0).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
  );
  assert.match(snoozeWhen(new Date(2026, 11, 24, 9, 0).getTime(), now), /^tomorrow /);
  assert.doesNotMatch(snoozeWhen(new Date(2026, 11, 29, 9, 0).getTime(), now), /^tomorrow/);
  assert.match(snoozeWhen(new Date(2026, 11, 29, 9, 0).getTime(), now), /\d/);
});

test('a limited chat says Limited with the time left instead of an error; once the limit has lifted the error shows again', async (t) => {
  snoozeNative(t);
  const now = Date.now();
  reset({
    threadOrder: ['a'],
    threads: { a: thread('a') },
    sessions: { a: { rev: 1, turn: 'crashed', crashed: 'You have hit your usage limit' } },
    chatLimited: { a: { at: now, resetsAt: now + 3 * HOUR } },
  });
  const view = await mountSidebar();
  try {
    const row = view.$('.thread-row');
    assert.equal(row.querySelector('.side-row-limited')!.textContent, 'Limited · 3 h');
    assert.match(row.querySelector('[data-tooltip^="Usage limit"]')!.getAttribute('data-tooltip')!, /^Usage limit · back in 3 h$/);
    assert.equal(row.querySelector('.row-status.error'), null);
    assert.equal(row.querySelector('[aria-label="Chat failed"]'), null);
    // the limit lifted: the chat's failure is an error again, and nothing says Limited
    await update({ ...getState(), chatLimited: { a: { at: now - 5 * HOUR, resetsAt: now - HOUR } } });
    assert.equal(row.querySelector('.side-row-limited'), null);
    assert.ok(row.querySelector('.row-status.error [aria-label="Chat failed"]'));
    // a limit with no known time says Limited alone
    await update({ ...getState(), chatLimited: { a: { at: now, resetsAt: null } } });
    assert.equal(row.querySelector('.side-row-limited')!.textContent, 'Limited');
    assert.equal(row.querySelector('[data-tooltip="Usage limit reached"]') !== null, true);
  } finally {
    await view.unmount();
  }
});

test('a chat that came back from a snooze says Back, and why, until it is opened', async (t) => {
  snoozeNative(t);
  const now = Date.now();
  reset({
    threadOrder: ['a', 'b', 'c', 'd'],
    threads: {
      a: thread('a', { updatedAt: 4 }),
      b: thread('b', { updatedAt: 3 }),
      c: thread('c', { updatedAt: 2 }),
      d: thread('d', { updatedAt: 1 }),
    },
    chatSnooze: {
      a: { until: null, at: now, back: 'time' },
      b: { until: null, at: now, back: 'approval' },
      c: { until: null, at: now, back: 'question' },
      d: { until: null, at: now, back: 'failed' },
    },
  });
  const view = await mountSidebar();
  try {
    const marks = [...view.host.querySelectorAll('.side-row-back')].map((e) => e.getAttribute('aria-label'));
    assert.deepEqual([...new Set(marks)], ['Back: snooze ended', 'Back: needs approval', 'Back: asked a question', 'Back: failed']);
    assert.ok([...view.host.querySelectorAll('.side-row-back')].every((e) => e.textContent === 'Back'));
    await update({ ...getState(), chatSnooze: {} });
    assert.equal(view.host.querySelector('.side-row-back'), null);
  } finally {
    await view.unmount();
  }
});

/** A project with two chats, folded: the heading's mark is the most urgent state of what it hides. */
test('a folded project shows the most urgent state of its chats, and an open one shows none', async (t) => {
  snoozeNative(t);
  const mark = (view: { host: HTMLElement }) => view.host.querySelector('.project-row .project-urgency');
  reset({
    threadOrder: ['a', 'b'],
    threads: { a: thread('a', { updatedAt: 2 }), b: thread('b', { updatedAt: 1 }) },
    collapsedProjects: { '/work/a': true },
  });
  const view = await mountSidebar();
  try {
    const states: [string, Record<string, any>, string | null][] = [
      ['nothing hidden to show', {}, null],
      ['a chat main reports working', { sessions: { a: { rev: 1, turn: 'running' } } }, 'Working'],
      ['a chat waiting for the person to sign in', { agentTabs: { b: [{ tabKey: null, signin: true }] } }, 'Needs you'],
      ['unread', { unread: { b: true } }, 'Unread'],
      ['working beats unread', { unread: { b: true }, runtime: { a: { activeTurnId: 't' } } }, 'Working'],
      ['a failure beats working', { unread: { b: true }, runtime: { a: { activeTurnId: 't' }, b: { error: true } } }, 'Failed'],
      [
        'needs you beats everything',
        { runtime: { a: { error: true } }, pending: [{ threadId: 'b', method: 'item/commandExecution/requestApproval' }] },
        'Needs you',
      ],
    ];
    for (const [why, patch, label] of states) {
      await update({ ...getState(), unread: {}, runtime: {}, pending: [], agentTabs: {}, sessions: {}, ...patch });
      await flush();
      assert.equal(mark(view)?.querySelector('[aria-label]')?.getAttribute('aria-label') ?? null, label, why);
    }
    // a failed mark is red
    await update({ ...getState(), unread: {}, pending: [], runtime: { a: { error: true } } });
    await flush();
    assert.ok(view.host.querySelector('.project-urgency.error'));
    // unfolded: the chats show their own state and the heading none
    await update({ ...getState(), collapsedProjects: { '/work/a': false } });
    await flush();
    assert.equal(mark(view), null);
  } finally {
    await view.unmount();
  }
});

test('By machine: a snoozed chat leaves its machine group for the Snoozed row', async (t) => {
  snoozeNative(t);
  rig(t);
  const now = Date.now();
  reset({
    prefs: { sidebarOrganize: 'machine' },
    threadOrder: ['mac1', OWN],
    threads: { mac1: thread('mac1', { updatedAt: 50 }), [OWN]: thread(OWN, { updatedAt: 999_999 }) },
    chatSnooze: { mac1: { until: now + HOUR, at: now, back: null } },
  });
  const view = await mountSidebar();
  try {
    await flush();
    assert.deepEqual(titles(group(view, 'this-mac')), []);
    assert.equal(section(view)!.querySelector('.snoozed-count')!.textContent, '1');
  } finally {
    await view.unmount();
  }
});

test('By machine: a machine the filter hides has no group, and its chats leave the project lists', async (t) => {
  snoozeNative(t);
  rig(t);
  reset({
    prefs: { sidebarOrganize: 'machine', hiddenMachines: ['ssh:box'] },
    threadOrder: ['mac1', OWN],
    threads: { mac1: thread('mac1', { updatedAt: 50 }), [OWN]: thread(OWN, { updatedAt: 999_999 }) },
  });
  const view = await mountSidebar();
  try {
    await flush();
    assert.deepEqual(
      view.$$('.machine-group').map((g) => g.dataset.machineGroup),
      ['this-mac'],
    );
    assert.deepEqual(titles(group(view, 'this-mac')), ['Chat mac1']);
    // the project view hides the machine's chat too, and shows it again once the machine is shown
    await update({ ...getState(), prefs: { ...getState().prefs, sidebarOrganize: 'project' } });
    await flush();
    const recents = () => rowsOf(byText(view.host, '.side-label', 'Recents').closest('.sidebar-section')!);
    assert.deepEqual(recents(), ['Chat mac1']);
    await update({ ...getState(), prefs: { ...getState().prefs, hiddenMachines: [] } });
    await flush();
    assert.ok(recents().includes(`Chat ${OWN}`));
    // this Mac can be hidden too
    await update({ ...getState(), prefs: { ...getState().prefs, hiddenMachines: ['this-mac'] } });
    await flush();
    assert.deepEqual(recents(), [`Chat ${OWN}`]);
  } finally {
    await view.unmount();
  }
});

test('the Projects options menu lists this Mac and each machine as checked, turns one off and on, and can show all', async (t) => {
  snoozeNative(t);
  rig(t);
  reset({ prefs: { sidebarOrganize: 'project' }, threadOrder: ['mac1'], threads: { mac1: thread('mac1') } });
  const view = await mountSidebar();
  try {
    await flush();
    await click(view.$('[aria-label="Project sidebar options"]'));
    const machines = () => view.$('[data-submenu="Show machines"]');
    assert.deepEqual(
      [...machines().querySelectorAll('[data-item]')].map((e) => [e.textContent, e.getAttribute('data-checked')]),
      [
        ['This Mac', 'true'],
        ['Build box', 'true'],
      ],
    );
    await click(byText(machines(), '[data-item]', 'Build box'));
    assert.deepEqual(getState().prefs.hiddenMachines, ['ssh:box']);
    await click(view.$('[aria-label="Project sidebar options"]'));
    assert.deepEqual(
      [...machines().querySelectorAll('[data-item]')].map((e) => [e.textContent, e.getAttribute('data-checked')]),
      [
        ['This Mac', 'true'],
        ['Build box', 'false'],
        ['Show all machines', null],
      ],
    );
    await click(byText(machines(), '[data-item]', 'Show all machines'));
    assert.deepEqual(getState().prefs.hiddenMachines, []);
    await click(view.$('[aria-label="Project sidebar options"]'));
    await click(byText(machines(), '[data-item]', 'This Mac'));
    assert.deepEqual(getState().prefs.hiddenMachines, ['this-mac']);
  } finally {
    await view.unmount();
  }
});
