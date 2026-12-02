// A basic (ACP) harness's thought levels as every surface names and orders them: opencode's per-model variants arrive as "none" (reasoning off), "default" (no variant: the model decides) and the model's real levels. Pure; the Mac's local picker (src/harness/basicEffort.ts), a machine's picker and the phone read it.

/** The level that is no variant at all: the model's own default. */
export const NO_VARIANT = 'default';

/** Values an agent names reasoning off by (opencode's `none` variant: reasoningEffort none). */
const OFF = new Set(['none', 'off', 'disabled']);
/** @param {string} s */
const title = (s) => s.replace(/[-_]+/g, ' ').replace(/\b[a-z]/g, (c) => c.toUpperCase());
/** @param {unknown} v @param {string} word */
const is = (v, word) => String(v).toLowerCase() === word;
/** @param {unknown} v */
const isOff = (v) => OFF.has(String(v).toLowerCase());

/** A level's name: "Auto" for the no-variant level (the model decides), "Thinking off" for reasoning off, the rest title-cased. @param {unknown} value @param {string | null} [name] */
export function levelName(value, name) {
  if (is(value, NO_VARIANT)) return 'Auto';
  if (isOff(value)) return 'Thinking off';
  return title((name || String(value)).trim());
}

/**
 * The levels to offer, lowest first (thinking off, then auto, then the model's own, as listed) with their names; none when the agent lists only the no-variant level (the model has no effort).
 * @param {{ value: unknown, name?: string | null }[]} values
 * @returns {{ value: unknown, name: string }[]}
 */
export function basicEffortLevels(values) {
  if (values.every((v) => is(v.value, NO_VARIANT))) return [];
  /** @param {unknown} v */
  const rank = (v) => (isOff(v) ? 0 : is(v, NO_VARIANT) ? 1 : 2);
  return values
    .map((v, i) => ({ v, i }))
    .sort((a, b) => rank(a.v.value) - rank(b.v.value) || a.i - b.i)
    .map(({ v }) => ({ value: v.value, name: levelName(v.value, v.name) }));
}

/** Whether the composer chip names the level: not at the default, as Claude's names nothing extra there. @param {string | null | undefined} effort @returns {effort is string} */
export const effortOnChip = (effort) => !!effort && !is(effort, NO_VARIANT);

/**
 * A machine's model of a basic harness as the local picker shows it: its levels in the local order, none when the agent lists only the no-variant level (no slider), and the no-variant level its default when it has levels.
 * @template {{ efforts: string[], defaultEffort: string | null }} M
 * @param {M} model
 * @returns {M}
 */
export function basicMachineModel(model) {
  const levels = basicEffortLevels(model.efforts.map((value) => ({ value })));
  const efforts = levels.map((l) => String(l.value));
  const defaultEffort = efforts.includes(NO_VARIANT)
    ? NO_VARIANT
    : efforts.includes(model.defaultEffort ?? '')
      ? model.defaultEffort
      : (efforts[0] ?? null);
  return { ...model, efforts, defaultEffort };
}
