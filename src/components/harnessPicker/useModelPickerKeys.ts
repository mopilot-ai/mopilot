// The composer shortcuts of the model picker: open it (on its harness list when asked), and its effort keys.
import { useEffect } from 'react';
import { ownsComposerCommand } from '../../lib/shortcutFocus';
import { useEffortKeys, type EffortKeys } from '../ui/useEffortKeys';

/** What the picker's anchors (ui/Popover useAnchor) give: the button, and opening or closing its popover. */
type Anchor = { anchor: HTMLElement | null; setOpen: (open: boolean) => void; close: () => void };

/** `a` the picker's popover, `l1` its harness list; `effort` what the effort keys step through (the picker's own levels and pick). */
export function useModelPickerKeys(a: Anchor, l1: Anchor, effort: Omit<EffortKeys, 'anchor' | 'open'>) {
  useEffect(() => {
    const open = (event: Event) => {
      if (!ownsComposerCommand(event, a.anchor)) return;
      a.setOpen(true);
      if ((event as CustomEvent<{ harness?: boolean }>).detail?.harness) l1.setOpen(true);
    };
    window.addEventListener('open-model-picker', open);
    return () => window.removeEventListener('open-model-picker', open);
  }, [a, l1]);
  useEffortKeys({
    ...effort,
    anchor: a.anchor,
    open: () => {
      l1.close();
      a.setOpen(true);
    },
  });
}

/**
 * What the effort keys step through for the picker: nothing in Auto (it picks the effort for each message), a basic
 * harness's own levels, else the model's bar. `effort` is the chat's pick, `defaultEffort` the model's own.
 */
export function pickerEffortKeys(o: {
  auto: boolean;
  basic: { efforts: string[]; effort: string | null; setEffort: (effort: string) => void } | null;
  bar: { levels: string[]; onEffort: (effort: string) => void };
  effort: string | null | undefined;
  defaultEffort: string | null | undefined;
  ultra: string;
}): Omit<EffortKeys, 'anchor' | 'open'> {
  const { basic, bar, effort } = o;
  return {
    levels: o.auto ? [] : basic ? basic.efforts : bar.levels,
    current: basic ? basic.effort : (effort ?? o.defaultEffort ?? null),
    beyond: !basic && effort === o.ultra,
    pick: basic ? basic.setEffort : bar.onEffort,
  };
}
