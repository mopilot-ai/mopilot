// What the queue tray offers a chat: whether a queued message can be steered into its running turn, and reordering by
// drag, keyboard or menu (main moves the row: electron/session/controllerQueue.cjs moveQueued).
import { useState, type DragEvent, type KeyboardEvent } from 'react';
import { currentFamily, firstTierOf } from '../../harness/family';
import { userError } from '../../lib/ignored';
import { useChatMachine } from '../../lib/chatMachine';
import { toast, useStore } from '../../store/core';
import { moveQueued, pauseQueue } from '../../store/send';
import { useChatCaps } from '../../store/session/useCaps';
import { useComposerSteers } from './useComposerSteers';

/** The drag type of a queued row, so nothing else takes the drop and a row takes nothing else. */
export const QUEUED_ROW_TYPE = 'application/x-mopilot-queued';

/** Where a dragged row would land beside this one. */
export type DropSide = 'before' | 'after';

/** Whether the chat's agent takes a message into its running turn, as the composer's own Send label reads it. */
export function useQueueSteers(threadId: string): boolean {
  const family = useStore((s) => currentFamily(s.segments?.[threadId], threadId));
  const chat = useChatCaps(threadId);
  return useComposerSteers(threadId, chat.loaded ? chat.caps.steer : null, firstTierOf(family) ? null : family);
}

/** Reorder and pause are this Mac's queue's own: a chat on a machine keeps its queue on its Host. */
export function useQueueIsLocal(threadId: string): boolean {
  const { machine, pending } = useChatMachine(threadId);
  return !machine && !pending;
}

const report = (what: string) => (error: unknown) => toast(`${what}: ${userError(error)}`, 'error');

export const setQueuePause = (threadId: string, paused: boolean) =>
  void pauseQueue(threadId, paused).catch(report(paused ? 'Could not pause the queue' : 'Could not resume the queue'));

/** How one row moves among `ids`, the queued messages in order; null where the queue can't be reordered. */
export function useQueueMove(threadId: string, id: string, ids: string[], enabled: boolean) {
  const [drop, setDrop] = useState<DropSide | null>(null);
  const at = ids.indexOf(id);
  if (!enabled || at < 0 || ids.length < 2) return null;
  const move = (what: string, beforeId: string | null) =>
    void moveQueued(threadId, what, beforeId).catch(report('Could not move the message'));
  const up = at > 0 ? () => move(id, ids[at - 1]) : null;
  const down = at < ids.length - 1 ? () => move(id, ids[at + 2] ?? null) : null;
  const sideOf = (e: DragEvent): DropSide => {
    const box = e.currentTarget.getBoundingClientRect();
    return e.clientY > box.top + box.height / 2 ? 'after' : 'before';
  };
  const ours = (e: DragEvent) => e.dataTransfer.types.includes(QUEUED_ROW_TYPE);
  return {
    up,
    down,
    drop,
    /** Alt with an arrow moves the focused row; true when the key was taken. */
    onKey(e: KeyboardEvent) {
      const step = !e.altKey ? null : e.key === 'ArrowUp' ? up : e.key === 'ArrowDown' ? down : null;
      if (!step) return false;
      e.preventDefault();
      step();
      return true;
    },
    row: {
      draggable: true,
      onDragStart(e: DragEvent) {
        e.dataTransfer.setData(QUEUED_ROW_TYPE, id);
        e.dataTransfer.effectAllowed = 'move';
      },
      onDragOver(e: DragEvent) {
        if (!ours(e)) return;
        e.preventDefault();
        setDrop(sideOf(e));
      },
      onDragLeave: () => setDrop(null),
      onDragEnd: () => setDrop(null),
      onDrop(e: DragEvent) {
        if (!ours(e)) return;
        e.preventDefault();
        setDrop(null);
        const what = e.dataTransfer.getData(QUEUED_ROW_TYPE);
        const from = ids.indexOf(what);
        const before = sideOf(e) === 'before' ? id : (ids[at + 1] ?? null);
        // dropped where it already is: nothing to ask of main
        if (from < 0 || before === what || before === (ids[from + 1] ?? null)) return;
        move(what, before);
      },
    },
  };
}
