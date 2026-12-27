// Where a pane tab's page keeps its sign-ins, and the line under the toolbar that says so where it differs from what one would expect.
import { useRef } from 'react';
import { browserPartition, isChatPartition } from '../../../../shared/browserStorage.mjs';
import { useStore } from '../../../store/core';

/**
 * The partition of a tab's page: the one main said it is in (ViewSurface), else what Settings → Browser → Storage
 * gives its chat. A page keeps what it started in; a new page (a crash restart, a blank tab's first address) takes
 * the current choice.
 */
export function usePanePartition(kept: string | undefined, chat: string | null, generation: number) {
  const storage = useStore((s) => s.prefs.browserStorage);
  const started = useRef<{ generation: number; partition: string } | null>(null);
  if (started.current?.generation !== generation) started.current = { generation, partition: kept ?? browserPartition(storage, chat) };
  return kept ?? started.current.partition;
}

export function paneContext({ source, chromeChat, partition }: { source: string; chromeChat: boolean; partition: string }) {
  if (!source) return null;
  if (chromeChat) return 'Agents use Your Chrome. This tab has its own sign-in.';
  return isChatPartition(partition) ? "Built-in browser · This chat's own storage, cleared when the chat ends." : null;
}
