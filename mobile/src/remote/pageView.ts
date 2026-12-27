// Where the reader is in the list, shared with its pages: a page far from the view is replaced by an empty View of its own height, so only a page crossing the line renders again, not every scroll report.
import { useRef, useSyncExternalStore } from 'react';

/** A page within this many screens of the view is mounted again, and one beyond FAR_SCREENS is replaced: the gap between them keeps a page at the line from flipping. */
export const NEAR_SCREENS = 3;
export const FAR_SCREENS = 4;

export type PageView = {
  /** The view's offset and height, as the last scroll report said. */
  set(y: number, height: number): void;
  get(): { y: number; height: number };
  subscribe(listener: () => void): () => void;
  /** Pages the reader is being taken to (a quote's row): near until the view moves, whatever their distance. */
  pinned: Set<string>;
  pin(id: string): void;
};

export function createPageView(): PageView {
  let now = { y: 0, height: 0 };
  const listeners = new Set<() => void>();
  const pinned = new Set<string>();
  const tell = () => {
    for (const listener of [...listeners]) listener();
  };
  return {
    pinned,
    pin(id) {
      pinned.add(id);
      tell();
    },
    set(y, height) {
      if (y === now.y && height === now.height) return;
      now = { y, height };
      pinned.clear();
      tell();
    },
    get: () => now,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** The distance in points between the view and a page that spans `top` to `top + size`; 0 while they overlap. */
export const gapTo = (view: { y: number; height: number }, top: number, size: number) =>
  Math.max(0, top - (view.y + view.height), view.y - (top + size));

/**
 * Whether a page is far from the view. `place` says where the page is (null until it has been laid out: not far); `was` is whether it was far, so that a page between
 * NEAR and FAR keeps its state. Read as a store snapshot: the same answer until the page crosses a line.
 */
export function farFrom(view: { y: number; height: number }, place: { top: number; size: number } | null, was: boolean): boolean {
  if (!place || view.height <= 0) return false;
  const gap = gapTo(view, place.top, place.size);
  return was ? gap >= NEAR_SCREENS * view.height : gap > FAR_SCREENS * view.height;
}

/** Whether the page whose place `place()` names is far from the view of `view`; always false without a view. */
export function useFar(view: PageView | undefined, place: () => { top: number; size: number } | null, id = ''): boolean {
  const was = useRef(false);
  return useSyncExternalStore(
    (listener) => (view ? view.subscribe(listener) : () => undefined),
    () => (was.current = view && !view.pinned.has(id) ? farFrom(view.get(), place(), was.current) : false),
  );
}
