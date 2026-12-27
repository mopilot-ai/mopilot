// One step up or down a model's effort levels, for the raise/lower effort keys. Pure; every picker (Claude Code, Codex, other agents, a machine's) feeds it its own levels.

/**
 * The level one step from `current` in `levels` (lowest first), or null when the key changes nothing: no levels, already at the end
 * it moves toward, or a level that is no stop of the list (Auto, a pick the model dropped) with nothing to lower to. From no known
 * level raising goes to the lowest stop. `beyond`: the current choice sits above the top stop (Codex's several-agents effort), so lowering reaches the top stop.
 */
export function stepEffort(levels: string[], current: string | null, delta: 1 | -1, beyond = false): string | null {
  if (!levels.length) return null;
  const at = beyond ? levels.length : current === null ? -1 : levels.indexOf(current);
  if (at < 0) return delta > 0 ? levels[0] : null;
  const next = at + delta;
  return next >= 0 && next < levels.length ? levels[next] : null;
}
