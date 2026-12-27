// Pinch to zoom (a trackpad pinch arrives as a wheel with Ctrl) from 100% to 400%, keeping the point under the pointer.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

export const PINCH_MAX = 4;

export const pinched = (zoom: number, deltaY: number) => Math.min(PINCH_MAX, Math.max(1, zoom * Math.exp(-deltaY / 100)));

type Anchor = { zoom: number; fx: number; fy: number; x: number; y: number };

/** The returned ref goes on the scrolling element; the zoomed thing is the picture or canvas inside it. */
export function usePinchZoom(zoom: number, onZoom: (zoom: number, content: Element | null) => void) {
  const [node, setNode] = useState<HTMLElement | null>(null);
  const latest = useRef({ zoom, onZoom });
  latest.current = { zoom, onZoom };
  const anchor = useRef<Anchor | null>(null);
  useEffect(() => {
    if (!node) return;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      // the window would zoom instead
      event.preventDefault();
      const next = pinched(latest.current.zoom, event.deltaY);
      if (next === latest.current.zoom) return;
      const content = node.querySelector('canvas, img');
      const box = content?.getBoundingClientRect();
      if (box?.width && box.height)
        anchor.current = {
          zoom: next,
          fx: (event.clientX - box.left) / box.width,
          fy: (event.clientY - box.top) / box.height,
          x: event.clientX,
          y: event.clientY,
        };
      latest.current.zoom = next;
      latest.current.onZoom(next, content);
    };
    node.addEventListener('wheel', wheel, { passive: false });
    return () => node.removeEventListener('wheel', wheel);
  }, [node]);
  useLayoutEffect(() => {
    const from = anchor.current;
    anchor.current = null;
    const box = node?.querySelector('canvas, img')?.getBoundingClientRect();
    // a zoom picked from the menu keeps the scroll where it is
    if (from?.zoom !== zoom || !box) return;
    node!.scrollLeft += box.left + from.fx * box.width - from.x;
    node!.scrollTop += box.top + from.fy * box.height - from.y;
  }, [zoom, node]);
  return setNode;
}

/** A fitted picture that pinches larger: its style while zoomed, and the way back. */
export function usePinchImage() {
  const [zoom, setZoom] = useState(1);
  const fitted = useRef(0);
  const ref = usePinchZoom(zoom, (next, image) => {
    if (zoom === 1) fitted.current = image?.getBoundingClientRect().width ?? 0;
    setZoom(next);
  });
  const zoomed = zoom > 1 && fitted.current > 0;
  const style = zoomed ? { width: fitted.current * zoom, maxWidth: 'none', maxHeight: 'none' } : undefined;
  return { ref, zoomed, style, fit: () => setZoom(1) };
}
