// How a bubble's layout place reaches the send's pin: one reporter per bubble, told to the pin of the list the bubble is in (#6332).
import { reportSentTop } from '../sendOrigin';

/** One bubble's reporter: its place in the content, and (nothing to forget) its going. */
const bubble = { say: (y: number, refine?: boolean) => reportSentTop(y, refine), drop: () => undefined };

/** A bubble's reporter. */
export function useSentReport() {
  return bubble;
}
