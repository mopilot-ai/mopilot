// The "Allow Full access" action on the divider of a switch that lowered it.
import { useState } from 'react';
import type { StatusNoteItem } from '../../../store/types';
import { useStore } from '../../../store/core';
import { useChatStandingRow } from '../../../session/switchAccess';
import { allowFullAccess, offersFullAccess } from '../../../session/raiseAccess';

/** The way back from a switch that lowered Full access: raises this chat now. It stands on the latest divider only, while the chat is where the switch left it, and says so where it is refused. */
export function AllowFullAccess({ item, chatId }: { item: StatusNoteItem; chatId: string }) {
  const row = useChatStandingRow(chatId);
  const segments = useStore((s) => s.segments[chatId]);
  const [busy, setBusy] = useState(false);
  if (!offersFullAccess({ id: item.id, lowered: item.lowered }, segments, row)) return null;
  return (
    <button
      type="button"
      className="switch-divider-allow"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        void allowFullAccess(chatId).finally(() => setBusy(false));
      }}
    >
      Allow Full access
    </button>
  );
}
