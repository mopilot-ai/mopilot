// An open chat's last-known values (remote/lastKnown.ts) for its screen: what to draw before the Mac answers, the learning of what it answers, and the keeping of it with the chat's sealed rows when the screen is left.
import { useCallback, useEffect, useRef } from 'react';
import { pillWords } from '../components/ChatModelSheet';
import { recentChanges, recentRows, recentWorking } from '../presentation/threadCache';
import type { ChangeCounts } from './useChangeCounts';
import type { ChatControls } from './controls';
import { known, learn, takeUnsaved, useKnown, type Known } from './lastKnown';
import type { PagedChatCache } from './pageCache';

export function useKnownChat(
  historyKey: string | undefined,
  rowCache: PagedChatCache | null | undefined,
  controls: ChatControls | null,
  lines: ChangeCounts | null | undefined,
) {
  const last = useKnown(historyKey);
  const learned = useCallback((patch: Known) => learn(historyKey, patch), [historyKey]);
  // the controls as the Mac read them: a pick on its way, a move of agent and a held move are the person's, not the chat's
  const settled = controls && !controls.saving && !controls.moved && !controls.switching && !controls.sending ? controls : null;
  const words = settled && pillWords(settled);
  const model = words?.model;
  const detail = words?.detail;
  // so is a permission that waits for the next message: the chat runs in the other one
  const runs = settled?.options.permissionRuns;
  const permission = runs?.label ?? settled?.options.permissionLabel ?? undefined;
  const permissionId = runs?.id ?? settled?.options.permission ?? settled?.options.permissionNow;
  const agent = settled ? (settled.harness?.label ?? null) : undefined;
  useEffect(() => {
    if (agent === undefined) return;
    const allowed = permission && permissionId ? { permission, permissionId } : {};
    learned({ agent, pill: model ? { model, ...(detail ? { detail } : {}), ...allowed } : null });
  }, [agent, model, detail, permission, permissionId, learned]);
  // a count that could not be read says nothing new: the last one stays
  useEffect(() => {
    if (lines) learned({ changes: lines });
  }, [lines, learned]);
  // leaving: what was learned after the rows were last written goes in with them
  const keep = useRef({ historyKey, rowCache });
  keep.current = { historyKey, rowCache };
  useEffect(
    () => () => {
      const { historyKey: key, rowCache: cache } = keep.current;
      if (!key || !cache || !takeUnsaved(key)) return;
      const rows = recentRows(key);
      const kept = known(key);
      if (rows.length && kept) void cache.save(key, rows, recentChanges(key), recentWorking(key), kept).catch(() => undefined);
    },
    [],
  );
  return { last, learned };
}
