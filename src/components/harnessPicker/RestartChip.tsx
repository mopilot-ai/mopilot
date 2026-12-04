// Above the composer while an edited message waits to take the chat back there: a rewind where the session can (opencode on
// its own server), else a restart in a new session (Antigravity, opencode over ACP).
import type { ReactNode } from 'react';

const REWINDS = {
  restores: 'Rewinds to here: later messages and their file changes are undone',
  keeps: 'Rewinds to here: later messages are removed, files stay as they are',
  'no-git': 'Rewinds to here: later messages are removed, files stay (not a git folder)',
};

export function RestartChip({
  icon,
  label,
  onUndo,
  rewind,
}: {
  icon: ReactNode;
  label: string;
  onUndo: () => void;
  /** the session rewinds there itself: the files come back too, are kept, or can't come back (not a git folder) */
  rewind?: 'restores' | 'keeps' | 'no-git';
}) {
  return (
    <div className="switch-chip">
      {icon}
      <span>
        {!rewind ? (
          <>
            Restarts from here: <b>{label}</b> opens a new session with the earlier messages
          </>
        ) : (
          REWINDS[rewind]
        )}
      </span>
      <button className="btn-pill" aria-label="Cancel restart" onClick={onUndo}>
        Undo
      </button>
    </div>
  );
}
