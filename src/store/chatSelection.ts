// The sidebar's Shift-click selection of several chats: this window only, never saved; Escape, a plain click and any filing clear it.
import { create } from 'zustand';
import { imeComposing } from '../lib/focus';

/** A row as the screen has it: a pinned chat has two, so a range is between rows, not between chats. */
export interface ChatRow {
  id: string;
  /** what tells this row from the chat's other one */
  key: unknown;
  open?: boolean;
}

export const useChatSelection = create<{ ids: string[]; anchor: Omit<ChatRow, 'open'> | null }>(() => ({ ids: [], anchor: null }));

const onKey = (e: KeyboardEvent) => {
  if (e.key === 'Escape' && !imeComposing(e)) clearChatSelection();
};

export function clearChatSelection() {
  window.removeEventListener('keydown', onKey);
  const { ids, anchor } = useChatSelection.getState();
  if (ids.length || anchor) useChatSelection.setState({ ids: [], anchor: null });
}

/**
 * A Shift-click on `rows[to]`: a selected chat is dropped; another one adds every row from the last Shift-clicked one (or
 * the open chat's nearest row) to it, in `rows`, the rows as the screen has them.
 */
export function shiftSelect(rows: readonly ChatRow[], to: number) {
  const { ids, anchor } = useChatSelection.getState();
  const { id, key } = rows[to];
  let next: string[];
  if (ids.includes(id)) next = ids.filter((other) => other !== id);
  else {
    // the very row clicked before; drawn anew since, or the open chat, the row of that chat nearest the clicked one
    let from = anchor ? rows.findIndex((r) => r.key === anchor.key && r.id === anchor.id) : -1;
    const start = anchor?.id ?? rows.find((r) => r.open)?.id;
    if (from < 0)
      rows.forEach((r, i) => {
        if (r.id === start && (from < 0 || Math.abs(i - to) < Math.abs(from - to))) from = i;
      });
    const range = from < 0 ? [id] : rows.slice(Math.min(from, to), Math.max(from, to) + 1).map((r) => r.id);
    next = [...new Set([...ids, ...range])];
  }
  window.addEventListener('keydown', onKey);
  useChatSelection.setState({ ids: next, anchor: { id, key } });
}
