// Whether this window is docked as the computer-use panel (electron/capabilities/hostDock.cjs): while a chat holds the screen the window is a 520-wide corner panel, so it shows the chat alone, as Claude Desktop's panel does.
import { useSyncExternalStore } from 'react';

let docked = false;
const listeners = new Set<() => void>();
/** The page's width as the window docked, in the screen's pixels: what it has again once the window is back, at any zoom. */
let room = 0;
/** Whether it has it. A zoomed page's width is rounded, so one pixel less counts too. */
const roomy = () => (window.innerWidth + 1) * window.devicePixelRatio >= room;
let stopWaiting: (() => void) | null = null;
/** For a window that comes back smaller than it was: this long after its last step. */
const BACK_MS = 500;
/** For one whose new size never reaches the page; on a busy machine it takes a second or two. */
const LOST_MS = 5000;

/**
 * Main's "docked" command. "Off" is sent as the window gets its bounds back, and can reach the page before its new size does: shown in
 * the small window for that moment, the panels beside the chat would be fitted to it, and so would what runs in their terminals. It
 * counts once the page has its width again.
 */
export function windowDocked(on: boolean): void {
  stopWaiting?.();
  if (on && !docked) room = window.innerWidth * window.devicePixelRatio;
  if (on || roomy()) return setDocked(on);
  const back = () => {
    stopWaiting?.();
    setDocked(false);
  };
  let late = setTimeout(back, LOST_MS);
  const resized = () => {
    if (roomy()) return back();
    clearTimeout(late);
    late = setTimeout(back, BACK_MS);
  };
  window.addEventListener('resize', resized);
  stopWaiting = () => {
    clearTimeout(late);
    window.removeEventListener('resize', resized);
    stopWaiting = null;
  };
}

/** On while the window is the panel, off once it is back in its place. */
export function setDocked(on: boolean): void {
  if (docked === on) return;
  docked = on;
  document.documentElement.classList.toggle('docked', on);
  for (const f of listeners) f();
}

/** Whether the window is the panel now, for a reader that is not a component. */
export const isDocked = () => docked;

/** Calls `f` each time the window docks or comes back; returns the unsubscribe. */
export const onDocked = (f: () => void) => (listeners.add(f), () => void listeners.delete(f));

/** The window's docked state, for the layout: the chat alone while docked. */
export const useDocked = (): boolean => useSyncExternalStore(onDocked, isDocked);

/** Commands that show and hide, or size, what is beside the chat. */
const BESIDE = /^(toggle-(sidebar|activity|summary|bottom-panel|workspace|changes|files)|full-view|cycle-layout)$/;

/**
 * Whether `cmd` acts on a panel the docked window does not show, and so does nothing: hiding a terminal nobody sees would
 * end its shells. A command that opens something still does, for when the window is back.
 */
export const besideWhileDocked = (cmd: string) => docked && BESIDE.test(cmd);
