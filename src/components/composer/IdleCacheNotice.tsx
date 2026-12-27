// The quiet line above a Claude Code chat's composer once the chat's prompt cache has run out on a long conversation: the next message re-reads it all, so it offers to compact first (then sends what is waiting in the box) or to say nothing more about it for now.
import { useRef, useState, type RefObject } from 'react';
import { useStore, setPrefs, toastFailure } from '../../store/core';
import { useContextSnapshot } from '../../session/useContextSnapshot';
import { useCompact } from '../context/useCompact';
import { formatTokens } from '../../lib/format';
import { useEffectOn } from '../../lib/effects';
import { IDLE_CACHE_HINT_CHATS, dismissedIn, dismissedStamp, rememberDismissed } from '../../lib/idleCacheHint';
import { cacheExpiresAt, coldCache } from '../../../shared/cacheIdle.mjs';
import { X } from '../ui/icons';

/** Whether the line shows now, with what it says; the clock moves it on when the cache runs out while the chat is open. */
export function useIdleCache(threadId: string) {
  const running = useStore((s) => !!s.runtime[threadId]?.activeTurnId);
  const snapshot = useContextSnapshot(threadId, 'idle-cache');
  const told = useStore((s) => s.prefs.idleCacheDismissedIn);
  const [now, setNow] = useState(() => Date.now());
  const [, setSeen] = useState(0);
  // only an agent that reports a prompt cache has one in its snapshot
  const end = cacheExpiresAt(snapshot?.cache);
  useEffectOn([end], () => {
    setNow(Date.now());
    if (end === null || end <= Date.now()) return;
    const timer = setTimeout(() => setNow(Date.now()), end - Date.now() + 50);
    return () => clearTimeout(timer);
  });
  const stamp = snapshot?.cache?.at ?? 0;
  // dismissed in a chat: quiet until its next message (a newer stamp), also after a reload; in three chats: quiet for good
  const show =
    !running &&
    snapshot?.stale !== 'compacted' &&
    coldCache(snapshot, now) &&
    (told?.length ?? 0) < IDLE_CACHE_HINT_CHATS &&
    dismissedStamp(threadId) !== stamp;
  return {
    show,
    tokens: snapshot?.used ?? 0,
    dismiss: () => {
      rememberDismissed(threadId, stamp);
      setPrefs({ idleCacheDismissedIn: dismissedIn(told, threadId) });
      setSeen((n) => n + 1);
    },
  };
}

type Props = { threadId: string; hasDraft: boolean; sendDraft: () => unknown };

/** The line itself: mounted only while it shows, so a quiet chat carries none of its hooks. `latest`: the box as the last render of the composer has it, which is what goes out once the compaction ends. */
function IdleCacheLine({
  threadId,
  hasDraft,
  latest,
  tokens,
  dismiss,
}: Pick<Props, 'threadId' | 'hasDraft'> & { latest: RefObject<Props>; tokens: number; dismiss: () => void }) {
  const running = useStore((s) => !!s.runtime[threadId]?.activeTurnId);
  const { why, queued, compacting, compactAndWait, refused } = useCompact(threadId, running);
  if (compacting) return null;
  const first = () => {
    compactAndWait()
      .then((took) => {
        // the line is gone once the compaction is under way, and the box may have changed since the press: what is in it now goes
        const box = latest.current;
        if (took && box.hasDraft) box.sendDraft();
      })
      .catch(toastFailure("Couldn't compact"));
  };
  return (
    <div className="switch-chip routing-chip" data-idle-cache-notice>
      <span>
        {refused
          ? `${refused}${hasDraft ? ' Your message is still in the box.' : ''}`
          : `Next message re-reads about ${formatTokens(tokens)} tokens.`}
      </span>
      <button className="btn-pill" disabled={!!why || queued} title={why ?? undefined} onClick={first}>
        Compact first
      </button>
      <button className="icon-btn xs" aria-label="Dismiss" onClick={dismiss}>
        <X size={13} />
      </button>
    </div>
  );
}

/** @param hasDraft words or files wait in the box: Compact first sends them once the compaction is under way @param sendDraft the box's own send */
export function IdleCacheNotice(props: Props) {
  const { show, tokens, dismiss } = useIdleCache(props.threadId);
  const latest = useRef(props);
  latest.current = props;
  return show ? (
    <IdleCacheLine threadId={props.threadId} hasDraft={props.hasDraft} latest={latest} tokens={tokens} dismiss={dismiss} />
  ) : null;
}
