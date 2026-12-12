// A MoMo routine's result as a note in its main chat (#6243 P3): the same note a nudge is (shared/chatNotes.mjs), drawn
// as a quiet card with the routine's name and when it ran (or that it didn't finish), then its paragraph as Markdown.
// Distinct from the user's bubble, from NudgeCard.tsx, and from the Settings › Routines list's own RoutineCard.tsx. Its
// header opens the run's own chat when it had one; Open Sources shows only when that is why it didn't finish.
import { Markdown } from '../markdown/Markdown';
import { openMomoSources } from '../../store/chats';
import { navigate } from '../../store/panes';
import { OPEN_RUN, OPEN_SOURCES, routineNoteHeader } from './routineCopy';
import type { RoutineNote } from '../../../shared/model/store';

export function RoutineNoteCard({
  text,
  routine,
  at,
  cwd,
}: {
  text?: string | null;
  /** missing, or without a usable name: the card draws nothing (BlockItems.tsx keeps the plain note instead) */
  routine?: RoutineNote;
  /** when the note carries it; omitted (today's shape) leaves the header without a time */
  at?: number;
  cwd: string;
}) {
  const name = typeof routine?.name === 'string' ? routine.name.trim() : '';
  if (!name) return null;
  const completed = routine?.completed !== false;
  const header = routineNoteHeader(name, typeof at === 'number' && Number.isFinite(at) ? at : null, completed);
  const chatId = routine?.chatId;
  return (
    <div className="step-row status-note routine momo-routine" data-routine={name}>
      {chatId ? (
        <button
          type="button"
          className="btn-link momo-routine-head"
          title={OPEN_RUN}
          onClick={() => navigate({ name: 'momo', tab: 'chat', chatId })}
        >
          {header}
        </button>
      ) : (
        <div className="momo-routine-head">{header}</div>
      )}
      <div className="momo-routine-body">
        <Markdown text={text ?? ''} cwd={cwd} />
      </div>
      {routine?.reason === 'blocked' && (
        <button type="button" className="btn-link momo-routine-sources" onClick={openMomoSources}>
          {OPEN_SOURCES}
        </button>
      )}
    </div>
  );
}
