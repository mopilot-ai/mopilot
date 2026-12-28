// The header frame every harness page shares, whichever family: its mark, its name as the page title, its state with a
// dot, any line under it (why it can't run, a sign-in waiting), its version line, and Re-check on the right.
import type { ReactNode } from 'react';

export function HarnessHead({
  mark,
  label,
  state,
  tone,
  stateTitle,
  lines,
  version,
  checking = false,
  onRecheck,
}: {
  mark: ReactNode;
  label: string;
  /** its state in a word or two ("Ready") */
  state: string;
  /** the dot's tone: '', 'ok', 'warn' or 'err' */
  tone: string;
  stateTitle?: string;
  /** under the state: what it needs or why it can't run, only when there is something to say */
  lines?: ReactNode;
  version: ReactNode;
  /** a check under way: Re-check waits for it */
  checking?: boolean;
  onRecheck: () => void;
}) {
  return (
    <div className="harness-head" data-setting="agent">
      <span className="harness-head-mark">{mark}</span>
      <div className="harness-head-text">
        <h1 className="settings-title harness-head-title">{label}</h1>
        <div className="harness-head-meta" title={stateTitle}>
          <span className={`harness-dot ${tone}`} />
          {state}
        </div>
        {lines}
        {version}
      </div>
      <button type="button" className="btn-pill harness-head-action" disabled={checking} onClick={onRecheck}>
        Re-check
      </button>
    </div>
  );
}
