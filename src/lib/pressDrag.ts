// A press that becomes a drag of a thing by hand: past a few pixels it is one, Escape or a lost window drops it, and its release is no click.

import { isEnter, imeComposing } from './focus';

/** A press that moves less than this is a click. */
export const DRAG_SLOP = 4;

export type DragPress = Pick<PointerEvent, 'button' | 'clientX' | 'clientY' | 'pointerId'>;

/** Starts on the main button: `move` once it is a drag, then `end` once, `dropped` false for a drag given up. A click calls neither. */
export function startPressDrag(
  press: DragPress,
  move: (x: number, y: number) => void,
  end: (dropped: boolean) => void,
): (() => void) | null {
  if (press.button !== 0) return null;
  // the press keeps its default (a tab clicked takes the focus, a field blurs, a popover closes): only what would turn
  // the drag into the browser's own is refused
  const refuse = (e: Event) => e.preventDefault();
  window.addEventListener('selectstart', refuse, true);
  window.addEventListener('dragstart', refuse, true);
  const held = document.body;
  let dragging = false;
  let over = false;
  const moved = (e: PointerEvent) => {
    if (!dragging) {
      if (Math.hypot(e.clientX - press.clientX, e.clientY - press.clientY) < DRAG_SLOP) return;
      dragging = true;
      // captured: a move or a release over a web page is still heard
      held.setPointerCapture(press.pointerId);
      held.classList.add('dragging-by-hand');
    }
    move(e.clientX, e.clientY);
  };
  // once: the returned cancel may still be called after the drag has ended
  const stop = (dropped: boolean) => {
    if (over) return;
    over = true;
    window.removeEventListener('selectstart', refuse, true);
    window.removeEventListener('dragstart', refuse, true);
    held.removeEventListener('pointermove', moved);
    held.removeEventListener('pointerup', up);
    held.removeEventListener('pointercancel', cancel);
    window.removeEventListener('blur', cancel);
    window.removeEventListener('keydown', key, true);
    if (!dragging) return;
    held.classList.remove('dragging-by-hand');
    if (held.hasPointerCapture(press.pointerId)) held.releasePointerCapture(press.pointerId);
    // the release that ends a drag is no click on what lies under it
    const swallow = (e: Event) => e.stopPropagation();
    window.addEventListener('click', swallow, true);
    setTimeout(() => window.removeEventListener('click', swallow, true), 0);
    end(dropped);
  };
  const up = () => stop(true);
  const cancel = () => stop(false);
  const key = (e: KeyboardEvent) => {
    // the drag's own keys never reach a shell or a focused control
    if (!dragging || (e.key !== 'Escape' && !isEnter(e)) || imeComposing(e)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.key === 'Escape') cancel();
  };
  held.addEventListener('pointermove', moved);
  held.addEventListener('pointerup', up);
  held.addEventListener('pointercancel', cancel);
  window.addEventListener('blur', cancel);
  window.addEventListener('keydown', key, true);
  return cancel;
}
