// Above the composer of a chat whose worktree a cleanup rule removed: says so and brings it back, as the next message would.
import { useRef, useState } from 'react';
import { useStore } from '../../store/core';
import { useSessionField } from '../../store/session/useSession';
import { turnBusy } from '../../store/session/sessionState';
import { useFolderHere } from '../../lib/chatMachine';
import { native } from '../../lib/native';
import { noteIgnored } from '../../lib/ignored';
import { useEffectOn } from '../../lib/effects';
import { followCleanups } from '../../lib/worktreeCleanups';
import { Split } from '../ui/icons';

export function WorktreeCleanedStrip({ threadId }: { threadId: string }) {
  const cwd = useFolderHere(threadId, useStore((s) => s.threads[threadId]?.cwd) ?? '');
  // a turn that started has brought the folder back
  const busy = useSessionField(threadId, turnBusy);
  const [gone, setGone] = useState<{ id: string; branch: string } | null>(null);
  const [turn, setTurn] = useState(0);
  // the chats whose restore is under way: a second press does nothing
  const running = useRef(new Set<string>());
  const [restoring, setRestoring] = useState<ReadonlySet<string>>(running.current);

  useEffectOn([], () => followCleanups(() => setTurn((n) => n + 1), false));
  useEffectOn([threadId, busy, turn], () => {
    let stale = false;
    const ask = async () => {
      try {
        const entry = await native.git.worktreeCleaned(threadId);
        if (!stale) setGone(entry ? { id: threadId, branch: entry.branch } : null);
      } catch (e) {
        // the card is left out; the chat itself is unaffected
        noteIgnored("ask whether the chat's worktree was cleaned up", e);
      }
    };
    void ask();
    return () => {
      stale = true;
    };
  });

  // the chat actions are loaded on the press: every composer draws this strip
  const restore = async () => {
    if (running.current.has(threadId)) return;
    running.current.add(threadId);
    setRestoring(new Set(running.current));
    try {
      const { restoreWorktree } = await import('../../store/actions');
      await restoreWorktree(threadId, cwd);
    } finally {
      running.current.delete(threadId);
      setRestoring(new Set(running.current));
      setTurn((n) => n + 1);
    }
  };

  if (gone?.id !== threadId) return null;
  return (
    <div className="fa-banner wt-hint" role="status">
      <Split size={16} strokeWidth={1.8} className="fa-icon" />
      <div className="fa-text">
        <div className="fa-title">Worktree cleaned up</div>
        {gone.branch} is kept. Your next message brings the worktree back.
      </div>
      <span className="fa-sep" />
      {/* not `disabled`: that would take the keyboard's place away */}
      <button className="fa-dont" aria-disabled={restoring.has(threadId)} onClick={() => void restore()}>
        {restoring.has(threadId) ? 'Restoring\u2026' : 'Restore'}
      </button>
    </div>
  );
}
