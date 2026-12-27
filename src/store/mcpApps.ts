// Which tool rows of each chat have an MCP App card, as main saved them; the height each card last had, so one coming back doesn't jump.
import { useEffect } from 'react';
import { create } from 'zustand';
import { native } from '../lib/native';
import { ignoring } from '../lib/ignored';
import type { McpAppRef } from '../lib/native/mcpApps';

const useCards = create<{ chats: Record<string, McpAppRef[]> }>(() => ({ chats: {} }));

/** By `turnId:callId`. */
export const cardHeights = new Map<string, number>();

const asked = new Set<string>();
let listening = false;

function read(chatId: string) {
  native.mcpApps
    .list(chatId)
    .then((cards) => useCards.setState((s) => ({ chats: { ...s.chats, [chatId]: cards } })))
    .catch(ignoring("read a chat's cards"));
}

const NONE: McpAppRef[] = [];

/** The chat's cards: read once, and again when main says they changed. Empty where there is no bridge (a test, the web). */
export function useChatCards(chatId: string): McpAppRef[] {
  useEffect(() => {
    if (!native?.mcpApps) return;
    if (!listening) {
      listening = true;
      native.mcpApps.onChanged((e) => {
        if (asked.has(e.chatId)) read(e.chatId);
      });
    }
    if (asked.has(chatId)) return;
    asked.add(chatId);
    read(chatId);
  }, [chatId]);
  return useCards((s) => s.chats[chatId] ?? NONE);
}

/** Tests start from nothing. */
export function resetChatCards() {
  asked.clear();
  listening = false;
  cardHeights.clear();
  useCards.setState({ chats: {} });
}
