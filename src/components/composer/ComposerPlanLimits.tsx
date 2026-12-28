// A harness's plan limits inside the composer's usage popover, the same row for every harness (session/harness/composerPlan.ts says what it holds), with reset times, refresh and a link to the Usage pane.
import type { UsageWindow } from '../../harness/types';
import { LOW_LEFT } from '../../harness/accountMenuUsage';
import { percentLeft, planWindowName, RESET_SINCE_READ, resetWhen, usedNow } from '../../harness/usageWindows';
import { withKeys } from '../../lib/listKeys';
import { type ComposerPlanUsage, refreshComposerUsage } from '../../session/harness/composerPlan';
import { besideChat } from '../../session/besideChat';
import { openSessionPane } from '../../store/outputs/pane';
import { RefreshCw } from '../ui/icons';
import { PaceTick, PaceWord, windowPace } from '../accounts/pace';

export { planWindowName };

export function windowUsed(window: UsageWindow): number | null {
  const used = usedNow(window);
  return used === null ? null : 100 - percentLeft(used);
}

export function limitLevel(used: number): 'ok' | 'warn' | 'full' {
  return used >= 100 ? 'full' : 100 - used < LOW_LEFT ? 'warn' : 'ok';
}

function PlanWindow({ harness, window }: { harness: string; window: UsageWindow }) {
  const name = planWindowName(harness, window.label);
  const used = windowUsed(window);
  const reset = used === null ? RESET_SINCE_READ : resetWhen(window);
  const pace = windowPace(window);
  return (
    <div className="limit-row" data-level={used === null ? undefined : limitLevel(used)}>
      <span>
        {name} <PaceWord pace={pace} />
      </span>
      <span className="usage-limit-value">{used === null ? '—' : `${used}% used`}</span>
      <div
        className="limit-row-bar"
        {...(used === null
          ? { 'aria-hidden': true }
          : {
              role: 'meter',
              'aria-label': name,
              'aria-valuemin': 0,
              'aria-valuemax': 100,
              'aria-valuenow': used,
            })}
      >
        {used !== null && <i style={{ width: `${used}%` }} />}
        <PaceTick pace={pace} side="used" />
      </div>
      {reset && <span className="limit-row-reset">{reset}</span>}
    </div>
  );
}

function readingAge(at: number | null): string | null {
  if (!at) return null;
  const mins = Math.max(0, Math.floor((Date.now() - at) / 60_000));
  return mins < 1 ? 'Updated just now' : mins < 60 ? `Updated ${mins}m ago` : `Updated ${Math.floor(mins / 60)}h ago`;
}

export function ComposerPlanLimits({ usage, threadId, onDone }: { usage: ComposerPlanUsage; threadId: string | null; onDone: () => void }) {
  const { harness, label, windows, identity, note, local, at, machine } = usage;
  const age = readingAge(at);
  // a machine's login is read by its Host, and this Mac's Usage pane shows this Mac's logins: neither applies to it
  const pane = machine ? null : threadId;
  return (
    <section className="ctx-limits" aria-label="Usage limits">
      <div className="ctx-limits-head">
        <span className="ctx-title">{label} usage limits</span>
        {!machine && (
          <button
            type="button"
            className="btn-pill icon"
            title="Refresh usage"
            aria-label="Refresh usage"
            onClick={() => refreshComposerUsage(harness, 'now')}
          >
            <RefreshCw size={13} />
          </button>
        )}
      </div>
      {identity && <span className="ctx-sub">{identity}</span>}
      {windows.length > 0 && (
        <div className="composer-plan-windows">
          {withKeys(windows, (window) => window.label).map(({ key, item }) => (
            <PlanWindow key={key} harness={harness} window={item} />
          ))}
        </div>
      )}
      {note && (
        <span className="ctx-sub" role="status" data-tone={note.tone}>
          {note.text}
        </span>
      )}
      {local && <span className="ctx-sub">{local}</span>}
      {(age || pane) && (
        <div className="ctx-limits-foot">
          {age && <span className="ctx-sub">{age}</span>}
          {pane && (
            <button
              type="button"
              className="btn-link"
              onClick={() => {
                onDone();
                besideChat(pane, () => openSessionPane(pane, 'usage'));
              }}
            >
              All usage
            </button>
          )}
        </div>
      )}
    </section>
  );
}
