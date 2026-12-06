// The sidebar's one Bots row: opens the Bots page, with the count of everything every bot needs the person for. Shown while the flag is on and the bots could be read, also before the first bot, which the page then invites.
import { navigate } from '../../store/panes';
import { useStore } from '../../store/core';
import { Bot } from '../ui/icons';
import { useMollyEnabled, useMollyState } from './useMolly';
import s from './bots.module.css';

export function BotsRow() {
  const enabled = useMollyEnabled();
  const { state } = useMollyState();
  const here = useStore((st) => st.route.name === 'bots');
  if (!enabled || !state?.ok) return null;
  const needs = state.bots.reduce((sum, bot) => sum + bot.counts.needs_you, 0);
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
          <span className="sr-only">{`, ${needs} need you`}</span>
        </>
      ) : null}
    </button>
  );
}
