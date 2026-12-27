// The terminal's find bar: the browser pane's, at the pane's top right, with a match-case toggle.

import { FindBar } from './browserPanel/FindBar';
import type { TerminalFind } from './useTerminalFind';

export function TerminalFindBar({ find, hidden }: { find: TerminalFind; hidden?: boolean }) {
  if (!find.open) return null;
  return (
    // no height of its own: the bar floats over the terminal's top right, whatever holds the view
    // hidden with its tab, never unmounted: a bar that mounts takes the keyboard
    <div className="term-find" hidden={hidden}>
      <FindBar
        find={find}
        label="Find in terminal"
        extra={
          <button
            type="button"
            className={`icon-btn xs term-find-case ${find.matchCase ? 'on' : ''}`}
            aria-label="Match case"
            title="Match case"
            aria-pressed={find.matchCase}
            onClick={find.toggleCase}
          >
            Aa
          </button>
        }
      />
    </div>
  );
}
