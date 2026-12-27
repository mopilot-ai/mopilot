// The side pane's terminal tabs as a pane drag moves panes between them.

import { leaf } from '../lib/terminalLayout';
import { movedTabs, type PaneMoves } from '../lib/terminalHandover';
import { frontTab, viewChats } from '../lib/agentTabs';
import { get, set } from './core';
import { chatOf } from './chats';
import { focusedChat } from './split';
import type { PaneTab } from './state';

const terminal = (id: string) => get().paneTabs.find((t) => t.id === id && t.kind === 'terminal');

export const sidePaneMoves: PaneMoves = {
  surface: 'side',
  front: () => {
    const s = get();
    return frontTab(s.paneTabs, s.paneActive, viewChats(focusedChat(s), s.paneTabs), chatOf);
  },
  open: (paneActive) => {
    if (get().paneTabs.some((t) => t.id === paneActive)) set({ paneActive });
  },
  machineOf: (id) => {
    const command = terminal(id)!.command;
    return command && /(^|[\\/])ssh(\.exe)?$/.test(command[0]) ? command.join(' ') : '';
  },
  layoutOf: (id) => {
    const tab = terminal(id);
    return tab ? (tab.termLayout ?? leaf(tab.id)) : null;
  },
  move: (from, pane, drop) => {
    const next = movedTabs<PaneTab>(get().paneTabs, from, pane, drop, {
      layout: (t) => t.termLayout,
      focused: (t) => t.termFocus,
      set: (t, termLayout, termFocus) => ({ ...t, termLayout, termFocus }),
      // its own title and folder, the same chat's tab
      fresh: ({ cwd, title, command, ownerChat }) => ({
        id: `terminal-${crypto.randomUUID()}`,
        kind: 'terminal',
        cwd,
        title,
        command,
        ownerChat,
      }),
    });
    if (next) set({ paneTabs: next.tabs, paneActive: next.front });
  },
};
