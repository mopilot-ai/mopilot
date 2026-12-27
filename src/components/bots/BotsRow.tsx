// The sidebar's one Bots row: opens the Bots page, with the count of everything every bot needs the person for. Shown while the flag is on, from the window's first frame (it has no count until the bots were read), also before the first bot (the page invites it) and when they could not open (the page recovers them).
import { navigate } from '../../store/panes';
import { useStore } from '../../store/core';
import { waitingLabel } from '../../lib/tasks';
import { Bot } from '../ui/icons';
import { useMollyEnabled, useMollyState } from './useMolly';
import { needsYou } from './parts';
import s from './bots.module.css';

export function BotsRow() {
  const enabled = useMollyEnabled();
  const { state, loading } = useMollyState();
  const here = useStore((st) => st.route.name === 'bots');
  // while the bots are read the row is already there: coming with them, it would move the rows under it from a press.
  // Neither read nor being read: a window whose bridge has no bots
  if (!enabled || (!state && !loading)) return null;
  // a store that could not open keeps its row: the page behind it is where the copy and Start again are
  if (state && !state.ok && state.error.code === 'off') return null;
  const needs = (state?.ok ? state.bots : []).reduce((sum, bot) => sum + needsYou(bot), 0);
  return (
    <button
      type="button"
      className={`side-row ${here ? 'selected' : ''}`}
      aria-current={here ? 'page' : undefined}
      onClick={() => navigate({ name: 'bots' })}
    >
      <span className="side-row-icon">
        <Bot size={16} strokeWidth={1.7} />
      </span>
      <span className="side-row-label">Bots</span>
      {needs ? (
        <>
          <span className={s.badge} aria-hidden="true">
            {needs}
          </span>
          <span className="sr-only">{`, ${waitingLabel(needs)}`}</span>
        </>
      ) : null}
    </button>
  );
}
