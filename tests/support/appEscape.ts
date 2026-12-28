// The app's own Escape as a test hears it: on the window from before anything drawn later, as src/session/appShortcuts.ts adds its own.
import { window } from './dom.ts';

let taken = false;
window.addEventListener('keydown', (e) => void (taken = e.defaultPrevented));

/**
 * Whether the app's own listener found the last key taken by what it was meant for. A listener added later on the same window is
 * only heard first in the capture phase: asking the event itself once it is over would not tell.
 */
export const takenBeforeTheApp = () => taken;
