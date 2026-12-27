// How the model pill and the permission pill share the composer's bar: which words are drawn at a given width, so the model's name is never the part that is cut.
import { letterWidth } from '../components/rowLayout';

/** The pill's words. `state`: the second word says what a move to another agent is doing; it is shown before the permission's words are. */
export type PillWords = { model: string; detail?: string; state?: boolean };
export type PillPlan = { detail: boolean; permission: 'none' | 'words' | 'sign' };

/** The width of a letter of the pills' 15 pt text, a little over the average. */
const LETTER = 7.7;
/** What a pill adds to its words: its two ends, the gap before the second word, and the permission's dot. */
const MODEL_ENDS = 28;
const DETAIL_GAP = 5;
const PERMISSION_ENDS = 28;
const DOT = 12;
const BETWEEN = 8;
const SIGN = 36;

const wide = (words: string, scale: number) => letterWidth(words) * LETTER * scale;

/** The permission that is not worth a word: the one a chat starts with. */
export const usualPermission = (id: string | null | undefined): boolean => !id || id === 'default';
/** Full access is the one permission that is a warning. */
export const permissionTone = (id: string): 'bad' | 'ink' => (id === 'full-access' ? 'bad' : 'ink');

/** The first of the ways to draw them that fits `room` (points between + and the controls at the right); the shortest one when none does. */
export function planPills(words: PillWords, permission: { id: string; label: string } | null, room: number, scale: number): PillPlan {
  const model = MODEL_ENDS + wide(words.model, scale);
  const detail = words.detail ? DETAIL_GAP + wide(words.detail, scale) : 0;
  if (!permission) return { detail: !!words.detail && (!!words.state || model + detail <= room), permission: 'none' };
  const said = BETWEEN + PERMISSION_ENDS + wide(permission.label, scale) + (permissionTone(permission.id) === 'bad' ? DOT : 0);
  // the effort gives way to a permission that is not the usual one; what a move is doing does not
  const kept = words.state ? detail : 0;
  return { detail: !!words.state && !!words.detail, permission: model + kept + said <= room ? 'words' : 'sign' };
}

/** The room the pills have on a window this wide: the card's margin and inset on both sides, + at the left, and two discs at the right (one more may appear with the first letter typed). */
export const pillRoom = (window: number): number => window - 2 * 8 - 2 * 10 - (SIGN + BETWEEN) - (2 * SIGN + 2 * BETWEEN);
