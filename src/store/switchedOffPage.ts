// A page whose feature is switched off: a window showing it goes Home, and Back, Forward and Settings' Back to app never lead into it again.
import { useEffect } from 'react';
import { get as getState, set as setState } from './core';
import { navigate } from './panes';
import type { Route } from './route';

/** `off` only once it is known: a switch that has not been read yet moves nobody. */
export function useSwitchedOffPage(name: Route['name'], here: boolean, off: boolean) {
  useEffect(() => {
    if (!off) return;
    if (here) navigate({ name: 'home' });
    // each of these entries would only bounce off this redirect, or show an empty page
    const other = (r: Route) => r.name !== name;
    const s = getState();
    if (!s.back.every(other) || !s.forward.every(other)) setState({ back: s.back.filter(other), forward: s.forward.filter(other) });
  }, [name, here, off]);
}
