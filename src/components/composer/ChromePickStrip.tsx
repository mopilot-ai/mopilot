// The strip above a composer while the user picks a Chrome tab for their message: their pick waits on a page in Chrome.
import { addChromeTab, cancelChromePick, draftKeyOf, useChromePick } from '../../store/chromePick';
import { Globe, X } from '../ui/icons';

export function ChromePickStrip({ threadId }: { threadId: string | null }) {
  const open = useChromePick((s) => !!s.open[draftKeyOf(threadId)]);
  if (!open) return null;
  return (
    <div className="elsewhere-notice handoff-strip" role="status">
      <span className="elsewhere-icon">
        <Globe size={14} />
      </span>
      <div className="elsewhere-text">
        <div className="elsewhere-title">Pick a tab in Chrome</div>
      </div>
      <div className="elsewhere-actions">
        <button className="btn-pill" onClick={() => void addChromeTab(threadId)}>
          Open tab
        </button>
        <button className="icon-btn xs" aria-label="Cancel" onClick={() => cancelChromePick(threadId)}>
          <X size={13} />
        </button>
      </div>
    </div>
  );
}
