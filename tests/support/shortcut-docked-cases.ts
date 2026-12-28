// Panels nobody sees, in the real App: the docked computer-use panel (the chat alone, what is beside it going on) or a page without a side pane, and no command that acts on them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act } from 'react';
import { window as domWindow } from './dom.ts';

export function registerDockedCases({ reset, mount, cmd, props, calls, unmount, getState }: any) {
  test('docked as the computer-use panel: the chat alone until main undocks it; the terminal is hidden with its shells running', async () => {
    reset({ route: { name: 'thread', id: 'a' }, diffPanel: { open: true }, bottomPanelOpen: true, sidebarOpen: true });
    await mount();
    const parts = () => [...document.querySelectorAll('[data-c]')].map((e) => (e as HTMLElement).dataset.c);
    assert.ok(parts().includes('SidePane') && parts().includes('TerminalPanel'));
    await cmd('docked', true);
    await act(() => new Promise((r) => setTimeout(r, 260))); // the sidebar's leaving transition
    const beside = parts().filter((c) => ['Sidebar', 'SidebarResize', 'SidePane', 'TerminalPanel', 'SummaryPanel'].includes(c!));
    assert.deepEqual(beside, ['SidePane', 'TerminalPanel']);
    assert.deepEqual([props('SidePane').hidden, props('TerminalPanel').hidden], [true, true]);
    assert.ok(parts().includes('ThreadView'), 'the chat stays');
    await cmd('docked', true); // again: nothing changes
    await cmd('docked', false);
    assert.deepEqual([props('SidePane').hidden, props('TerminalPanel').hidden], [false, false]);
    assert.equal(document.documentElement.classList.contains('docked'), false);
    await cmd('docked', 'yes'); // only true docks
    assert.equal(document.documentElement.classList.contains('docked'), false);
    await unmount();
  });

  test('a key changes nothing behind a page that has no place for what it opens', async () => {
    const pages: [string, string[]][] = [
      [
        'scheduled',
        [
          'open-browser-tab',
          'open-changes',
          'toggle-changes',
          'toggle-files',
          'toggle-workspace',
          'cycle-layout',
          'full-view',
          'reopen-tab',
        ],
      ],
      ['settings', ['toggle-sidebar', 'toggle-files']],
    ];
    for (const [name, ids] of pages) {
      reset({ route: { name }, paneTabs: [{ id: 'files', kind: 'files' }], diffPanel: { open: false }, sidebarOpen: true });
      await mount();
      const behind = () => {
        const { paneTabs, diffPanel, paneFull, sidebarOpen } = getState();
        return { paneTabs, diffPanel, paneFull, sidebarOpen };
      };
      const before = behind();
      calls.length = 0;
      for (const id of ids) {
        await cmd('shortcut', { id, combo: '⌘T' });
        await cmd('shortcut', id);
        assert.deepEqual(behind(), before, `${id} on ${name}`);
      }
      assert.deepEqual(calls, [], 'a key stays quiet');
      await unmount();
    }
  });

  test('docked, no command hides, resizes or closes a panel nobody sees; one that opens a panel has it there afterwards', async () => {
    const paneTabs = ['one', 'two'].map((id) => ({ id, kind: 'files', ownerChat: 'a' }));
    reset({ route: { name: 'thread', id: 'a' }, diffPanel: { open: true }, bottomPanelOpen: true, paneTabs, paneActive: 'one' });
    await mount();
    const panels = () => {
      const { sidebarOpen, summaryOpen, activityView, bottomPanelOpen, diffPanel, paneFull, paneActive } = getState();
      return { sidebarOpen, summaryOpen, activityView, bottomPanelOpen, open: diffPanel.open, paneFull, paneActive };
    };
    await cmd('shortcut', 'full-view');
    const before = panels();
    assert.deepEqual([before.bottomPanelOpen, before.open, before.paneFull], [true, true, true]);
    const close = domWindow.close;
    let closed = 0;
    domWindow.close = () => void closed++;
    try {
      await cmd('docked', true);
      const menu = ['toggle-sidebar', 'toggle-activity', 'toggle-summary', 'toggle-bottom-panel', 'toggle-changes', 'toggle-files'];
      for (const id of [...menu, 'open-terminal']) await cmd(id);
      for (const id of ['full-view', 'cycle-layout', 'toggle-workspace', 'toggle-bottom-panel']) await cmd('shortcut', id);
      assert.deepEqual(panels(), before);
      // Cmd+W is the window's, and the next-chat key the chats': the hidden pane in full view takes neither
      await cmd('shortcut', 'close-tab');
      assert.deepEqual([closed, calls.filter((c: any[]) => c[0] === 'closePaneTab')], [1, []]);
      await cmd('shortcut', 'next-chat');
      assert.equal(getState().paneActive, 'one');
    } finally {
      domWindow.close = close;
      await cmd('docked', false);
    }
    await unmount();
    reset({ route: { name: 'thread', id: 'a' } });
    await mount();
    await cmd('docked', true);
    await cmd('open-terminal');
    assert.equal(props('TerminalPanel').hidden, true);
    await cmd('docked', false);
    assert.equal(props('TerminalPanel').hidden, false);
    await cmd('toggle-bottom-panel');
    assert.equal(getState().bottomPanelOpen, false, 'back in its place, the key is the terminal’s again');
    await unmount();
  });
}
