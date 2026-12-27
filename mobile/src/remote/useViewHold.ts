// A jump to a row (Find or a quote) borrows the view from the follow hook: while it holds it nothing the chat does moves the view, whatever the reader or a send asks for next takes it back, and the one place it lands is cut to the content. It serves the platforms without the native chat surface (Android, the web preview, the older-path switch).
import { type ComponentRef, type MutableRefObject, useMemo, useRef } from 'react';
import type { ScrollView } from 'react-native';

/** The view as the holder has it. A hold that was taken back does nothing. */
export type ViewHold = {
  /** Scrolls to `y`, no further than the content reaches (its footer and bottom padding count), and gives the view back. */
  land(y: number, animated: boolean): void;
  /** Gives the view back where it is. */
  release(): void;
};

export function useViewHold(o: {
  /** The reader leaves the end: nothing is followed and no pin is live. */
  leave: () => void;
  ref: MutableRefObject<ComponentRef<typeof ScrollView> | null>;
  size: MutableRefObject<{ content: number; view: number; y: number }>;
  /** The last scroll report: forgotten, so the jump's own move is not read as the reader's. */
  last: MutableRefObject<unknown>;
  publish: () => void;
  measure: () => void;
  scrolled: (why: string) => void;
}) {
  const latest = useRef(o);
  latest.current = o;
  const holder = useRef<(() => void) | null>(null);
  return useMemo(() => {
    const now = () => latest.current;
    const release = (taken: () => void) => {
      if (holder.current !== taken) return;
      holder.current = null;
      now().last.current = null;
      now().measure();
    };
    return {
      held: () => holder.current !== null,
      /** The view is asked for by someone else (a finger, the arrow, a send, another chat): the holder is told, and holds nothing any more. */
      take() {
        const taken = holder.current;
        holder.current = null;
        taken?.();
      },
      /** `taken` runs if the view is taken back before it is given back. */
      hold(taken: () => void): ViewHold {
        now().leave();
        now().last.current = null;
        holder.current = taken;
        return {
          land(y, animated) {
            if (holder.current !== taken) return;
            const { size, ref, publish, scrolled } = now();
            const { content, view } = size.current;
            const to = Math.max(0, view > 0 && content > 0 ? Math.min(y, content - view) : y);
            size.current.y = to;
            publish();
            scrolled('find');
            ref.current?.scrollTo({ y: to, animated });
            release(taken);
          },
          release: () => release(taken),
        };
      },
    };
  }, []);
}
