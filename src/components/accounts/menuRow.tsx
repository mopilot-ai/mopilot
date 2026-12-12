// A harness's row in the profile menu: its name with what it has left on the right, the account line under it, and a
// thin meter of the window that figure is about with the date that window resets.
import type { ReactNode } from 'react';
import { LOW_LEFT } from '../../harness/accountMenuUsage';
import type { FigureMeter } from '../../harness/usageWindows';

/** Little enough left (or none) that the figure and its meter read as a warning. */
const isLow = (meter: FigureMeter | null) => meter?.left != null && meter.left < LOW_LEFT;

/** The row's first line: the harness's name, and its figure ("62% left (weekly)", the window's name quieter) on the right. */
export function HarnessRowHead({ name, figure, meter }: { name: ReactNode; figure: string | null; meter: FigureMeter | null }) {
  const named = figure ? /^(.+?)( \(.+\))$/.exec(figure) : null;
  return (
    <span className="pmh-head">
      <span className="pmh-name">{name}</span>
      {figure && (
        <span className={`pmh-figure${isLow(meter) ? ' warn' : ''}`}>
          {named ? (
            <>
              {named[1]}
              <span className="pmh-window">{named[2]}</span>
            </>
          ) : (
            figure
          )}
        </span>
      )}
    </span>
  );
}

/** Under the name: who it runs as (or its state), then the meter and reset date when its figure has a window. */
export function HarnessRowBody({ line, meter }: { line: ReactNode; meter: FigureMeter | null }) {
  return (
    <span className="pmh-body">
      {line}
      {meter && (
        <span className={`pmh-meter${isLow(meter) ? ' warn' : ''}`}>
          {meter.left !== null && (
            // the figure above says the number; the bar only draws it
            <span className="pmh-bar" aria-hidden="true">
              <span style={{ width: `${meter.left}%` }} />
            </span>
          )}
          {meter.reset && <span className="pmh-reset">{meter.reset}</span>}
        </span>
      )}
    </span>
  );
}
