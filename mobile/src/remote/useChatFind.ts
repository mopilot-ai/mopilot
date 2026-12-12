// Whether Find is open on a chat, and the row its current match is on: the transcript tints that row and puts a marker before it, which the bar measures to scroll there.
import { type ComponentRef, useCallback, useMemo, useRef, useState } from 'react';
import type { View } from 'react-native';
import { findInChatOn } from './findFlag';

export function useChatFind(chatId: string) {
  // kept with the chat it was opened on, so another chat starts closed
  const [openOn, setOpenOn] = useState<string | null>(null);
  const [row, setRow] = useState<string | null>(null);
  const marker = useRef<ComponentRef<typeof View>>(null);
  const shown = openOn === chatId;
  const close = useCallback(() => {
    setOpenOn(null);
    setRow(null);
  }, []);
  const open = useMemo(
    () =>
      findInChatOn()
        ? () => {
            setRow(null);
            setOpenOn(chatId);
          }
        : undefined,
    [chatId],
  );
  const mark = useMemo(() => (shown && row ? { key: row, marker } : undefined), [shown, row]);
  return { shown, open, close, setRow, marker, mark };
}
export type ChatFind = ReturnType<typeof useChatFind>;
