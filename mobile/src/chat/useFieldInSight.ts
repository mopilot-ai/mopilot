// A field among the messages (your own words for a question, a form's, a message being changed) stays in sight while you type: a list that keeps its place let the keyboard come up over it.
import { type RefObject, useEffect, useRef, useState } from 'react';
import { Keyboard } from 'react-native';
import { focusedField } from '../ui/ds/TextInput';
import { useReducedMotionEnabled } from '../ui/ds/useReducedMotion';

/** What stays free over the field, and at least under it: the lines it still grows by. In a card it is all that stands under the field there (`cardOfFields`). */
const OVER = 12;
const UNDER = 96;
/** The words over a field that say what it asks stay in sight, however much of its card stands under it. */
const LABEL = 40;
/** By then the surface has made its own move for the keyboard. */
const OWN_MOVE = 50;
/** By then, from the moment the keyboard stands, the list has come to rest. A busy phone cuts its move short (34 points before its end on an iPhone 13), so where the field is gets a second look. */
const AT_REST = 200;

type Box = (x: number, y: number, width: number, height: number) => void;
type Field = { measureLayout: (content: unknown, done: Box, fail: () => void) => void; measureInWindow: (done: Box) => void };
type Card = { contains: (view: unknown) => boolean; measureInWindow: (done: Box) => void };
type List = { getInnerViewRef?: () => unknown; scrollTo: (to: { y: number; animated: boolean }) => void };

const cards = new Set<Card>();
/** The ref of a card among the messages that has fields: its buttons stand under them, and the last of them is in sight too while you type. */
export const cardOfFields = (card: unknown) => {
  if (!card) return;
  cards.add(card as Card);
  return () => void cards.delete(card as Card);
};
const waits = new Set<() => void>();
/** The reader's finger moves the list: where it goes is theirs, and a look that still waits is dropped. */
export const readerMoves = () => waits.forEach((drop) => drop());
const pins = new WeakMap<object, () => void>();
/**
 * A field whose message the page pinned at the top (one being changed): while the pin holds, that is its place. `again` pins it once more when the keyboard has come, for the
 * surface lifts the list to keep what stands under the message in sight (a card that waits), and the message went behind the header.
 */
export const pinnedField = (field: object | null, again: () => void) => void (field && pins.set(field, again));

/** How much further the list goes for a field at `top` to stand between `from` and `to` (less than 0: back). A field too tall for that keeps its first line. */
export function moveFor(top: number, height: number, from: number, to: number): number {
  const room = top - from;
  return room < 0 ? room : Math.min(room, Math.max(0, top + height - to));
}

/**
 * `list` is the list itself: its own scrollTo takes the plain offset and moves with an animation, where the surface's is at once and counts from the header. `header` and
 * `dock` are what covers it at its top and over the keyboard; `holdsPin`: a message still stands pinned at the top. No list: the older path, whose own view gets smaller.
 *
 * React Native may still count the list where it stood before a move of the surface's own. The place it is sent to is right all the same, but it may be sent there without need.
 *
 * True while such a field has the keyboard: what floats over the list stands aside then (the round arrow covered the middle of a card's next field).
 */
export function useFieldInSight(list: RefObject<unknown> | null, header: number, dock: RefObject<number>, holdsPin: () => boolean) {
  const animated = !useReducedMotionEnabled();
  const latest = useRef({ header, animated, holdsPin });
  latest.current = { header, animated, holdsPin };
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    if (!list) return;
    let wait: ReturnType<typeof setTimeout> | undefined;
    const look = (keyboard: number) => {
      const view = list.current as List | null;
      const content = view?.getInnerViewRef?.();
      const field = focusedField() as unknown as Field | null;
      if (!view || !content || !field) return;
      const pin = latest.current.holdsPin() ? pins.get(field) : undefined;
      if (pin) {
        setTyping(true);
        return pin();
      }
      field.measureLayout(
        content,
        (_x, y, _width, height) => {
          setTyping(true);
          field.measureInWindow((_left, top) => {
            const line = keyboard - dock.current;
            let [from, to] = [latest.current.header + OVER, line - UNDER];
            // in a card also the words over it and all that stands under it there (a card of a chat this page covers still says where it would stand)
            for (const card of cards)
              if (card.contains(field))
                card.measureInWindow((_x, start, _width, tall) => {
                  from += LABEL;
                  to = Math.min(to, line - (start + tall - top - height + OVER));
                });
            const move = moveFor(top, height, from, to);
            if (move) view.scrollTo({ y: y - top + move, animated: latest.current.animated });
          });
        },
        // the message box, or Find's: not one of the list's
        () => setTyping(false),
      );
    };
    const drop = () => clearTimeout(wait);
    const then = (ms: number) => (event: { endCoordinates: { screenY: number } }) => {
      drop();
      wait = setTimeout(() => look(event.endCoordinates.screenY), ms);
    };
    waits.add(drop);
    const heard = [
      Keyboard.addListener('keyboardWillShow', then(OWN_MOVE)),
      Keyboard.addListener('keyboardDidShow', then(AT_REST)),
      Keyboard.addListener('keyboardWillHide', () => {
        drop();
        setTyping(false);
      }),
    ];
    return () => {
      drop();
      waits.delete(drop);
      heard.forEach((one) => one.remove());
    };
  }, [list, dock]);
  return typing;
}
