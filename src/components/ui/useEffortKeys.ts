// The effort keys of a model picker: open its effort view, raise or lower the level. Only a picker that has levels answers them.
import { useEffect } from 'react';
import { stepEffort } from '../../harness/effortStep';
import { ownsComposerCommand } from '../../lib/shortcutFocus';

export interface EffortKeys {
  /** the picker's button, which says which composer it belongs to */
  anchor: HTMLElement | null;
  /** shows the picker on its effort view */
  open: () => void;
  /** the stops, lowest first; none (an agent with no effort, Auto's own pick): the keys do nothing */
  levels: string[];
  /** the effort in effect, or null for the model's own default */
  current: string | null;
  /** the effort is above the top stop (Codex's several-agents effort) */
  beyond?: boolean;
  pick: (effort: string) => void;
}

export function useEffortKeys({ anchor, open, levels, current, beyond, pick }: EffortKeys) {
  useEffect(() => {
    const show = (event: Event) => {
      if (levels.length && ownsComposerCommand(event, anchor)) open();
    };
    const step = (event: Event) => {
      if (!ownsComposerCommand(event, anchor)) return;
      const delta = (event as CustomEvent<{ delta: 1 | -1 }>).detail.delta;
      const next = stepEffort(levels, current, delta, beyond);
      if (next !== null) pick(next);
    };
    window.addEventListener('open-effort-picker', show);
    window.addEventListener('step-effort', step);
    return () => {
      window.removeEventListener('open-effort-picker', show);
      window.removeEventListener('step-effort', step);
    };
  }, [anchor, open, levels, current, beyond, pick]);
}
