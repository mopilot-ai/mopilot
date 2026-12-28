// Which Enter and number presses still belong to what a person was typing as a card took the message box's place: they answer no card until the keys have been quiet for a second, or the person clicks or moves through the card.
import { imeComposing } from '../../lib/focus';

/** How long keys must be quiet after typing before Enter or a number answers a card. */
export const TYPING_QUIET_MS = 1000;
const NEVER = Number.NEGATIVE_INFINITY;
/** When the last key of typing was pressed, by the events' own clock: a window that hung handles its keys late. */
let typedAt = NEVER;
/** The message box last used: once it is gone, a card stands where it was. */
let box: Element | null = null;
/** The answer key last held back: pressed again, it is a person waiting for the card, which adds no more quiet time. */
let held: string | null = null;
const tail = new WeakSet<object>();

const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock', 'Fn']);
/** Pressed outside a field, these move through what is on screen: the person sees the card. */
const MOVES = new Set(['Tab', 'ArrowUp', 'ArrowDown']);

type Field = { tagName?: string; isContentEditable?: boolean } | null;
const takesText = (t: Field) => t?.tagName === 'INPUT' || t?.tagName === 'TEXTAREA' || !!t?.isContentEditable;
/** Whether a field holds words, a message box (an editor) or a plain one. */
export const holdsWords = (t: Element) => !!((t as HTMLTextAreaElement).value ?? t.textContent!).trim();
/** A question card's own answer field: its Enter brings the next question, which the person is waiting for. */
const inQuestion = (t: EventTarget | null) => !!(t as Element).closest('.question-card');

/** A key that writes or pastes, wherever it lands: once a card stands where the box was, the rest of a sentence reaches no field. */
const writes = (e: KeyboardEvent) => (e.metaKey || e.ctrlKey ? e.key?.toLowerCase() === 'v' : e.key?.length === 1 || e.key === 'Backspace');

/** Hears every key before any card does. */
function hear(e: KeyboardEvent) {
  if (MODIFIERS.has(e.key)) return;
  // an input method's keys, and the first half of an accented letter
  const composing = imeComposing(e) || e.key === 'Process' || e.key === 'Dead';
  const field = takesText(e.target as Field);
  const answers = e.key === 'Enter' || /^[1-9]$/.test(e.key);
  const late = answers && e.timeStamp - typedAt < TYPING_QUIET_MS;
  if (late) tail.add(e);
  const again = e.key === held;
  held = late && !field ? e.key : null;
  // in a field every key is part of the typing but the Enter that sends it
  if (composing || (field ? e.key !== 'Enter' || e.shiftKey : answers ? late && !again : writes(e)))
    typedAt = Math.max(typedAt, e.timeStamp);
  else if (MOVES.has(e.key) || (field && inQuestion(e.target))) caughtUp();
}

/** Notes the message box as the person comes to it or writes in it. */
function inBox(e: Event) {
  const t = e.target as Element;
  if (takesText(t) && t.closest('[data-composer-chat]')) box = t;
}

/** The person has seen what is on screen: their next key is about that. */
function caughtUp() {
  typedAt = NEVER;
  box = null;
}

/** Whether this Enter or number was pressed while the person was typing: it is the end of their words, not an answer. */
export const endsTyping = (e: object) => tail.has(e);

/** A card has come. In the message box's place, the next Enter was meant for the words still in it, however long ago they were typed. */
export function cardCame() {
  if (!box || box.isConnected) return;
  if (holdsWords(box)) typedAt = Math.max(typedAt, performance.now());
  box = null;
}

if (typeof window !== 'undefined') {
  window.addEventListener('keydown', hear, true);
  for (const used of ['focusin', 'keydown', 'input']) window.addEventListener(used, inBox, true);
  // a click is the person looking at what they click, unless it only puts the caret in a field
  window.addEventListener('pointerdown', (e) => void (takesText(e.target as Field) || caughtUp()), true);
}
