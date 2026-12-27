// The rewind question (flag `chat.rewindKeepFiles`), asked where a rewind would restore files: the files named, then [Cancel] [Keep files] [Restore files].
import { useEffect, useRef } from 'react';
import { answerRewind, usePendingRewind } from '../../store/rewindChoice';
import { imeComposing } from '../../lib/focus';
import { useFocusWhileOpen } from '../ui/MenuList';

export function RewindDialog() {
  const q = usePendingRewind();
  const box = useRef<HTMLDivElement>(null);
  useFocusWhileOpen(box, !!q);
  useEffect(() => {
    if (!q) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && !imeComposing(e) && answerRewind('cancel');
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [q]);
  if (!q) return null;
  const n = q.files.length + q.more;
  return (
    <div className="sketch-backdrop" onMouseDown={(e) => e.target === e.currentTarget && answerRewind('cancel')}>
      <div ref={box} className="mk-dialog" role="dialog" aria-modal="true" aria-label="Rewind to this message?" tabIndex={-1}>
        <div className="mk-title">Rewind to this message?</div>
        <div className="mk-sub">
          {n === 1 ? '1 file' : `${n} files`} changed since then:
          <pre className="rewind-files">{q.files.join('\n') + (q.more ? `\n…and ${q.more} more` : '')}</pre>
          Restoring undoes edits made to them since, by anyone.{q.undo ? ' You can undo it afterwards.' : ''}
          {q.note ? <div>{q.note}</div> : null}
        </div>
        <div className="mk-foot">
          <button type="button" className="mk-btn" onClick={() => answerRewind('cancel')}>
            Cancel
          </button>
          <button type="button" className="mk-btn" onClick={() => answerRewind('keep')}>
            Keep files
          </button>
          <button type="button" className="mk-btn primary" onClick={() => answerRewind('restore')}>
            Restore files
          </button>
        </div>
      </div>
    </div>
  );
}
