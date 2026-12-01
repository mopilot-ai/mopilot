// A basic harness's thought levels as the picker shows them: opencode's per-model variants arrive as "none" (reasoning
// off), "default" (no variant: the model decides) and the model's real levels, in the order it lists them, named by the
// agent in its own style. Pure; BasicPanel and the composer chip read it.

/** The level that is no variant at all: the model's own default. */
export const NO_VARIANT = 'default';

/** Values an agent names reasoning off by (opencode's `none` variant: reasoningEffort none). */
const OFF = new Set(['none', 'off', 'disabled']);
const title = (s: string) => s.replace(/[-_]+/g, ' ').replace(/\b[a-z]/g, (c) => c.toUpperCase());
const is = (v: unknown, word: string) => String(v).toLowerCase() === word;
const isOff = (v: unknown) => OFF.has(String(v).toLowerCase());

/** A level's name: "Auto" for the no-variant level (the model decides), "Thinking off" for reasoning off, the rest title-cased. */
export function levelName(value: unknown, name?: string | null): string {
  if (is(value, NO_VARIANT)) return 'Auto';
  if (isOff(value)) return 'Thinking off';
  return title((name || String(value)).trim());
}

/**
 * The levels to offer, lowest first (thinking off, then auto, then the model's own, as listed) with their names; none when the
 * agent lists only the no-variant level (the model has no effort).
 */
export function basicEffortLevels(values: { value: unknown; name?: string | null }[]): { value: unknown; name: string }[] {
  if (values.every((v) => is(v.value, NO_VARIANT))) return [];
  const rank = (v: unknown) => (isOff(v) ? 0 : is(v, NO_VARIANT) ? 1 : 2);
  return values
    .map((v, i) => ({ v, i }))
    .sort((a, b) => rank(a.v.value) - rank(b.v.value) || a.i - b.i)
    .map(({ v }) => ({ value: v.value, name: levelName(v.value, v.name) }));
}

/** Whether the composer chip names the level: not at the default, as Claude's names nothing extra there. */
export const effortOnChip = (effort: string | null | undefined): effort is string => !!effort && !is(effort, NO_VARIANT);
