// Runs a handler when a composer command (a shortcut's, dispatched by lib/shortcutFocus.ts) is for this composer.
import { useEffect, useEffectEvent, type RefObject } from 'react';
import { ownsComposerCommand } from '../../lib/shortcutFocus';

/** On `name` for the composer holding `anchor` (the focused one, else the main one), call `run` with the command's detail. */
export function useComposerCommand(name: string, anchor: RefObject<HTMLElement | null>, run: (detail: unknown) => void) {
  const receive = useEffectEvent((event: Event) => {
    if (ownsComposerCommand(event, anchor.current)) run((event as CustomEvent).detail);
  });
  useEffect(() => {
    const listener = (event: Event) => receive(event);
    window.addEventListener(name, listener);
    return () => window.removeEventListener(name, listener);
  }, [name]);
}
