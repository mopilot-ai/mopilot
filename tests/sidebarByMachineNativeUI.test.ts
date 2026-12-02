// Sessions started outside MoPilot in the "By machine" sidebar (#5576 Phase 4, flag `hosts.nativeSessions`): a machine's native rows sit among its chats by last activity and look like them (no unread or running mark), its Host's notes show once, a failed list says so with Try again, an offline machine's rows are greyed and opening one says so; main is told which groups are shown (folded or hidden: none), and with the flag off nothing is asked or drawn.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { byText, click, flush, mountSidebar, named, reset } from './support/shell-sidebar-kit.ts';
import { window } from './support/dom.ts';
import { act, group, offlineBox, rig, row, titles } from './support/by-machine-rig.ts';
import { native } from '../src/lib/native.ts';

const nrow = (n: number, o: object = {}) => ({ ...row(n), chatId: `native:claude:s${n}`, title: `Native ${n}`, state: 'idle', ...o });

function nativeRig(t: { after: (fn: () => void) => void }, o: { flag?: boolean; index?: any[] } = {}) {
  const out = { shown: [] as string[][], retried: [] as string[], listed: 0, push: (_: unknown) => {} };
  const before = [native.flags, (native as any).hostNative];
  (native as any).flags = { isEnabled: (k: string) => (o.flag ?? true) && k === 'hosts.nativeSessions', onChanged: () => () => undefined };
  (native as any).hostNative = {
    shown: async (ids: string[]) => void out.shown.push(ids),
    list: async () => (out.listed++, o.index ?? []),
    onChanged: (cb: (v: unknown) => void) => ((out.push = cb), () => undefined),
    retry: async (id: string) => void out.retried.push(id),
    read: async () => ({ turns: [], more: false, older: false }),
  };
  t.after(() => {
    (native as any).flags = before[0];
    (native as any).hostNative = before[1];
  });
  return out;
}
const index = (rows: any[], o: object = {}) => [{ machineId: 'ssh:box', state: 'ready', truncated: false, rows, ...o }];

test("native rows sit among the machine's chats by last activity, look like them, and open read-only", async (t) => {
  rig(t, { rows: [row(1), row(3)] });
  const n = nativeRig(t, {
    index: index([nrow(2, { state: 'running' }), { ...nrow(4), chatId: 'claude:not-native' }, nrow(0, { title: '', updatedAt: 1 })], {
      notes: [
        {
          family: 'codex',
          reason: 'not_started',
          words: "Codex isn't running on Build box. Start a Codex chat there to list its sessions.",
        },
        {
          family: 'codex',
          reason: 'not_started',
          words: "Codex isn't running on Build box. Start a Codex chat there to list its sessions.",
        },
      ],
    }),
  });
  reset({ prefs: { sidebarOrganize: 'machine', showChatHarness: true } });
  const view = await mountSidebar();
  try {
    await flush();
    const box = () => group(view, 'ssh:box');
    assert.deepEqual(
      titles(box()),
      ['Machine chat 3', 'Native 2', 'Machine chat 1', 'Untitled session'],
      'by last activity; only native ids',
    );
    const native2 = box().querySelector('[data-native-session="native:claude:s2"]')!;
    assert.equal(native2.querySelector('[data-harness-icon]')?.getAttribute('data-harness-icon'), 'claude');
    assert.equal(native2.querySelector('.row-dot'), null, 'no running or unread mark');
    assert.deepEqual(
      [...box().querySelectorAll('.native-note')].map((e) => e.textContent),
      ["Codex isn't running on Build box. Start a Codex chat there to list its sessions."],
      'the note shows once',
    );
    assert.deepEqual(n.shown.at(-1), ['ssh:box'], 'main is told the group is shown');
    await click(native2);
    assert.deepEqual(named('navigate').at(-1), [{ name: 'native', machineId: 'ssh:box', chatId: 'native:claude:s2', title: 'Native 2' }]);
    // folding the group tells main none is shown
    await click(byText(box(), '.project-row .side-row-label', 'Build box').closest('.project-row')!);
    assert.deepEqual(n.shown.at(-1), []);
  } finally {
    await view.unmount();
  }
});

test('a failed list says so with Try again; an offline machine greys its last rows and opening one says it is offline', async (t) => {
  const r = rig(t, { rows: [] });
  const n = nativeRig(t, { index: index([nrow(2)], { state: 'failed' }) });
  reset({ prefs: { sidebarOrganize: 'machine' } });
  const view = await mountSidebar();
  try {
    await flush();
    const box = () => group(view, 'ssh:box');
    assert.equal(box().querySelector('.native-failed')?.textContent, "Couldn't read sessions on Build box. Try again");
    await click(byText(box(), '.native-failed button', 'Try again'));
    assert.deepEqual(n.retried, ['ssh:box']);
    await act(async () => n.push(index([nrow(2)], { state: 'stale' })));
    await act(async () => r.pushMachines(offlineBox));
    await flush();
    const greyed = box().querySelector('[data-native-session="native:claude:s2"]')!;
    assert.ok(greyed.classList.contains('not-live'));
    assert.equal(greyed.getAttribute('aria-label'), 'Native 2, Build box is offline');
    await click(greyed);
    assert.deepEqual(named('toast').at(-1), ['Build box is offline.', 'info']);
    assert.equal(named('navigate').length, 0);
    await act(async () => n.push('not an index'));
    assert.ok(box().querySelector('[data-native-session]'), 'an answer that is no index changes nothing');
  } finally {
    await view.unmount();
  }
  assert.deepEqual(n.shown.at(-1), [], 'the view gone: none shown');
});

test('a hidden window shows no group; with the flag off nothing is asked or drawn', async (t) => {
  rig(t, { rows: [row(1)] });
  const n = nativeRig(t, { index: index([nrow(2)]) });
  reset({ prefs: { sidebarOrganize: 'machine' } });
  const view = await mountSidebar();
  try {
    await flush();
    assert.deepEqual(n.shown.at(-1), ['ssh:box']);
    Object.defineProperty(window.document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    await act(async () => void window.document.dispatchEvent(new window.Event('visibilitychange') as any));
    assert.deepEqual(n.shown.at(-1), []);
  } finally {
    Object.defineProperty(window.document, 'visibilityState', { configurable: true, get: () => 'visible' });
    await view.unmount();
  }

  // a sidebar that is closed shows no group either
  reset({ prefs: { sidebarOrganize: 'machine' }, sidebarOpen: false, shellFit: { sidebar: true, summary: true }, shellForced: {} });
  const closed = await mountSidebar();
  try {
    await flush();
    assert.deepEqual(n.shown.at(-1), []);
  } finally {
    await closed.unmount();
  }

  const off = nativeRig(t, { flag: false, index: index([nrow(2)]) });
  reset({ prefs: { sidebarOrganize: 'machine' } });
  const plain = await mountSidebar();
  try {
    await flush();
    assert.equal(group(plain, 'ssh:box').querySelector('[data-native-session]'), null);
    assert.deepEqual(off.shown, []);
    assert.equal(off.listed, 0);
  } finally {
    await plain.unmount();
  }
});
