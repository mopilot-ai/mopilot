// The colour a person gives a connection (a machine or a saved ssh target): token names only, kept in the app's prefs as `connectionColors` under the Host machine id (`ssh:<destination>` for a saved target), so every surface that shows a connection draws the same one (src/styles/app/connection-colors.css).

export const CONNECTION_COLORS = Object.freeze(['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'gray']);

/** The colour of a machine, or null when it has none (or what is stored is not one). @param {{ connectionColors?: unknown } | null | undefined} prefs @param {string} machineId */
export function connectionColorOf(prefs, machineId) {
  const map = /** @type {any} */ (prefs?.connectionColors);
  const color = map && typeof map === 'object' && Object.hasOwn(map, machineId) ? map[machineId] : null;
  return CONNECTION_COLORS.includes(color) ? color : null;
}

/** The map with `machineId` coloured, or without its entry for null (or a value that is no colour). @param {Record<string, string> | undefined} map @param {string} machineId @param {string | null} color */
export function withConnectionColor(map, machineId, color) {
  const { [machineId]: _old, ...rest } = map ?? {};
  return color && CONNECTION_COLORS.includes(color) ? { ...rest, [machineId]: color } : rest;
}
