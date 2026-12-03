// A basic (ACP) harness's thought levels as every surface names and orders them: opencode's per-model variants arrive as "none" (reasoning off), "default" (no variant: the model decides) and the model's real levels. The no-variant level is no level: a named choice of its own, kept apart from the levels. Pure; the Mac's local picker (src/harness/basicEffort.ts), a machine's picker and the phone read it.

/** The level that is no variant at all: the model's own default. */
export const NO_VARIANT = 'default';

/** The name of the no-variant choice, as opencode itself calls it. */
export const DEFAULT_NAME = 'Default';

/** Values an agent names reasoning off by (opencode's `none` variant: reasoningEffort none). */
const OFF = new Set(['none', 'off', 'disabled']);
/** @param {string} s */
const title = (s) => s.replace(/[-_]+/g, ' ').replace(/\b[a-z]/g, (c) => c.toUpperCase());
/** @param {unknown} v @param {string} word */
const is = (v, word) => String(v).toLowerCase() === word;
/** @param {unknown} v */
const isOff = (v) => OFF.has(String(v).toLowerCase());

/** A level's name: "Default" for the no-variant choice (the model decides), "Thinking off" for reasoning off, the rest title-cased. @param {unknown} value @param {string | null} [name] */
export function levelName(value, name) {
  if (is(value, NO_VARIANT)) return DEFAULT_NAME;
  if (isOff(value)) return 'Thinking off';
  return title((name || String(value)).trim());
}

/** The agent's no-variant choice among the values it lists, as it gave it; none: the agent offers no such choice. @param {{ value: unknown }[]} values @returns {{ value: unknown } | undefined} */
export const basicDefault = (values) => values.find((v) => is(v.value, NO_VARIANT));

/** Whether `effort` is the no-variant choice. @param {unknown} effort */
export const isBasicDefault = (effort) => is(effort, NO_VARIANT);

/**
 * The levels to offer, lowest first (thinking off, then the model's own, as listed) with their names, without the no-variant
 * choice, which is no level (basicDefault); none when the agent lists only that one (the model has no effort).
 * @param {{ value: unknown, name?: string | null }[]} values
 * @returns {{ value: unknown, name: string }[]}
 */
export function basicEffortLevels(values) {
  return values
    .filter((v) => !is(v.value, NO_VARIANT))
    .map((v, i) => ({ v, i }))
    .sort((a, b) => Number(!isOff(a.v.value)) - Number(!isOff(b.v.value)) || a.i - b.i)
    .map(({ v }) => ({ value: v.value, name: levelName(v.value, v.name) }));
}

/** Whether the composer chip names the level: not at the default, as Claude's names nothing extra there. @param {string | null | undefined} effort @returns {effort is string} */
export const effortOnChip = (effort) => !!effort && !is(effort, NO_VARIANT);

/**
 * A machine's model of a basic harness as the local picker shows it: its levels in the local order, none when the agent lists
 * only the no-variant choice (no slider), and the no-variant choice as its default when it offers one — the bar's first stop,
 * never a level. A model without it defaults to the level its Host reports, else its first level.
 * @template {{ efforts: string[], defaultEffort: string | null }} M
 * @param {M} model
 * @returns {M}
 */
export function basicMachineModel(model) {
  const levels = basicEffortLevels(model.efforts.map((value) => ({ value })));
  const efforts = levels.map((l) => String(l.value));
  // the agent's own value (opencode's "default" may come as "Default"): what the picker saves back must be that value
  const own = model.efforts.find((e) => is(e, NO_VARIANT)) ?? null;
  const defaultEffort = !efforts.length ? null : (own ?? (efforts.includes(model.defaultEffort ?? '') ? model.defaultEffort : efforts[0]));
  return { ...model, efforts, defaultEffort };
}
