// A tool call that has an MCP App: its tool row as ever, and its card under it.
import { memo, useMemo } from 'react';
import { cardFor } from '../../../shared/mcpApps.mjs';
import type { McpAppRef } from '../../lib/native/mcpApps';
import type { ActivityUx } from '../../session/activityUx';
import { useStore } from '../../store/core';
import { useChatCards } from '../../store/mcpApps';
import { StepGroup, type DisplayItem } from './Items';
import { McpAppCard } from './McpAppCard';

/** The turn's rows that have a card, by item id. */
export function useTurnApps(chatId: string, turnId: string, items: readonly { id: string }[]): ReadonlyMap<string, McpAppRef> {
  const cards = useChatCards(chatId);
  return useMemo(() => {
    const found = new Map<string, McpAppRef>();
    if (!cards.length) return found;
    const turns = new Set(useStore.getState().threads[chatId]?.turns.map((t) => t.id));
    for (const item of items) {
      const card = cardFor(cards, turnId, item, turns);
      if (card) found.set(item.id, card);
    }
    return found;
  }, [cards, chatId, turnId, items]);
}

export const McpAppBlock = memo(function McpAppBlock({
  item,
  card,
  chatId,
  cwd,
  ux,
}: {
  item: DisplayItem;
  card: McpAppRef;
  chatId: string;
  cwd: string;
  ux: ActivityUx;
}) {
  return (
    <>
      <StepGroup items={[item]} cwd={cwd} ux={ux} active={false} />
      <McpAppCard key={`${card.turnId}:${card.callId}`} chatId={chatId} card={card} />
    </>
  );
});
