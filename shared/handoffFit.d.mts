/** A turn's stable id in a handoff: `t12` is "Turn 12", counted over the whole chat. */
export const turnId: (n: number) => string;
/** Turn numbers `from`..`to` as ids in one range. */
export const idRange: (from: number, to: number) => string;
/** The fewest tokens the newest turn may be cut to. */
export const MIN_TURN_TOKENS: number;
/** The most turns one read-back returns. */
export const READBACK_MAX_TURNS: number;
/** `text` cut to `max` tokens at a line end where it can, with the cut said; never half of a character. */
export function clipTo(text: string, max: number, note: string): string;
/** Turn numbers from the ids a handoff named (`t12`, `3-7`, `t3-t7`). */
export function parseTurnIds(list: unknown, limit?: number): { numbers: number[]; bad: string[]; more: number };
