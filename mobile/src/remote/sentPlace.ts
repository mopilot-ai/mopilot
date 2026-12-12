// How a bubble's layout place reaches the send's pin: the plain list's bubbles already report a place in the content; the recycled list's context adds where the cell or footer starts, and remembers the report to tell it again when that moves (#6332).
import { createContext, useContext, useLayoutEffect, useMemo, useRef } from 'react';
import { reportSentTop } from '../sendOrigin';

export type SentList = {
  /** A bubble laid out at `y` within its cell or footer; `token` is the bubble's own. */
  say: (token: object, y: number, refine?: boolean) => void;
  /** The bubble is gone: what it said is not to be told again. */
  drop: (token: object) => void;
};

export const SentPlaceContext = createContext<SentList>({
  say: (_token, y, refine) => reportSentTop(y, refine),
  // the plain list remembers nothing
  drop: () => undefined,
});

/** One bubble's reporter. */
export function useSentReport() {
  const list = useContext(SentPlaceContext);
  const token = useRef({}).current;
  const bubble = useMemo(
    () => ({ say: (y: number, refine?: boolean) => list.say(token, y, refine), drop: () => list.drop(token) }),
    [list, token],
  );
  // before the list's own commit effect looks at what it remembers
  useLayoutEffect(() => bubble.drop, [bubble]);
  return bubble;
}
