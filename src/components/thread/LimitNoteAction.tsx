// The button on a chat's active usage-limit note, on every harness: lets the user switch harness or open settings
// while that limit episode is still the latest unresolved one in the chat.
import { isActiveLimitNote } from '../../../shared/limitNotices.mjs';
import { limitNoteAction, limitNoteExtras } from '../../store/chats';
import { useStore } from '../../store/core';

export function LimitNoteAction({ chatId, itemId }: { chatId: string; itemId: string }) {
  // read again as the store changes: another harness may have been set up or the limit episode may have resolved
  const label = useStore((s) => (isActiveLimitNote(s.runtime?.[chatId]?.turns, itemId) ? limitNoteAction(chatId).label : null));
  // the labels only (a string, so the selector's result stays equal while nothing changed); each button's action is worked out at its click
  const extras = useStore((s) =>
    isActiveLimitNote(s.runtime?.[chatId]?.turns, itemId)
      ? limitNoteExtras(chatId)
          .map((x) => x.label)
          .join('|')
      : '',
  );
  if (!label) return null;
  return (
    <>
      {(extras ? extras.split('|') : []).map((name) => (
        <button
          key={name}
          type="button"
          className="btn-pill soft status-note-action"
          onClick={() =>
            void limitNoteExtras(chatId)
              .find((x) => x.label === name)
              ?.run()
          }
        >
          {name}
        </button>
      ))}
      <button type="button" className="btn-pill soft status-note-action" onClick={() => limitNoteAction(chatId).run()}>
        {label}
      </button>
    </>
  );
}
