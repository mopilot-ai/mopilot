// A basic harness's mode wherever its session declares it, shared by main and the window: ACP session modes
// (session/set_mode) or a select config option of category 'mode' (session/set_config_option), as opencode sends.

/**
 * A select option's values, with groups flattened.
 * @param {{ options?: unknown } | null | undefined} o
 * @returns {{ value: unknown, name: string, description?: string | null }[]}
 */
export function selectValues(o) {
  const list = Array.isArray(o?.options) ? o.options : [];
  return list.flatMap((x) => (Array.isArray(x?.options) ? x.options : [x])).filter((x) => x && typeof x === 'object');
}

/**
 * How the session's mode is read and changed, or null when it declares none.
 * @param {{ modes?: any, configOptions?: any } | null | undefined} acp
 * @returns {{ via: 'mode' | 'config', configId: string | null, current: string | null, options: { id: string, name: string, description: string | null }[] } | null}
 */
export function acpModeControl(acp) {
  const modes = acp?.modes;
  if (Array.isArray(modes?.availableModes) && modes.availableModes.length)
    return {
      via: 'mode',
      configId: null,
      current: typeof modes.currentModeId === 'string' ? modes.currentModeId : null,
      options: modes.availableModes.map((m) => ({ id: String(m.id), name: String(m.name ?? m.id), description: m.description ?? null })),
    };
  const opt = (Array.isArray(acp?.configOptions) ? acp.configOptions : []).find((o) => o?.category === 'mode' && o.type === 'select');
  const options = selectValues(opt)
    .filter((v) => typeof v.value === 'string')
    .map((v) => ({ id: /** @type {string} */ (v.value), name: String(v.name ?? v.value), description: v.description ?? null }));
  if (!options.length) return null;
  return { via: 'config', configId: opt.id, current: typeof opt.currentValue === 'string' ? opt.currentValue : null, options };
}

/**
 * The permission row a mode stands for under the quirks' map, or null for one of the agent's own modes. Only the map's
 * own keys count, so a mode id such as "constructor" is never mistaken for a mapped one.
 * @param {Record<string, string> | null | undefined} permissionModes
 * @param {string} id
 * @returns {string | null}
 */
export function permissionOf(permissionModes, id) {
  const p = permissionModes && Object.hasOwn(permissionModes, id) ? permissionModes[id] : null;
  return typeof p === 'string' ? p : null;
}

/**
 * Whether a mode is one of the agent's own (its quirks' agentModes), rather than how much it may do (#1875).
 * @param {readonly string[] | null | undefined} agentModes
 * @param {string} id
 */
export const isAgentMode = (agentModes, id) => Array.isArray(agentModes) && agentModes.includes(id);

/** The permission row each anchor stands for; main and the renderer share this so a mode's risk reads the same everywhere (#6336 A1). */
export const ROW_OF_ANCHOR = { readOnly: 'read-only', ask: 'default', auto: 'auto-review', full: 'full-access' };

/**
 * The row a mode truly stands for, by its quirks' anchors (an unlisted mode counts as 'ask', same as main's own anchor
 * lookup) — even one of the agent's own modes, whose real risk is still worth naming though it is no selectable row.
 * @param {Record<string, string> | null | undefined} anchors
 * @param {string} id
 */
export const rowOfMode = (anchors, id) => ROW_OF_ANCHOR[anchors && Object.hasOwn(anchors, id) ? anchors[id] : 'ask'];

/**
 * The target's modes that a switch may set as the chat's row: not one of the agent's own, and anchored by its quirks —
 * an unanchored mode's restriction isn't known, so it carries no access (electron/session/switchPermission.cjs:targetModes,
 * src/session/switchAccess.ts share this so they can't derive different rows for the same harness).
 * @param {{ id: string }[]} options
 * @param {Record<string, string> | null | undefined} anchors
 * @param {readonly string[] | null | undefined} agentModes
 */
export function anchoredRows(options, anchors, agentModes) {
  return options
    .filter((m) => !isAgentMode(agentModes, m.id) && Object.hasOwn(anchors ?? {}, m.id))
    .map((m) => ({ id: m.id, permission: rowOfMode(anchors, m.id) }));
}

/**
 * Whether the session declares a mode that isn't one of the agent's own: what makes permissions usable on a basic
 * harness.
 * @param {{ modes?: any, configOptions?: any } | null | undefined} acp
 * @param {readonly string[] | null | undefined} agentModes
 */
export function acpHasPermissionModes(acp, agentModes) {
  return !!acpModeControl(acp)?.options.some((m) => !isAgentMode(agentModes, m.id));
}

/** The session's current mode id, from either source; null when it has none. */
export function acpCurrentMode(acp) {
  const id = acp?.modes?.currentModeId;
  return typeof id === 'string' ? id : (acpModeControl(acp)?.current ?? null);
}

/**
 * Whether the basic harness is in the mode, or has the config value, its quirks mark as plan.
 * @param {{ modes?: any, configOptions?: any, plan?: { mode?: string, configOption?: string, value?: unknown } | null } | null | undefined} acp
 * @param {{ mode?: string, configOption?: string, value?: unknown } | null | undefined} [marker]
 */
export function acpPlanOn(acp, marker = acp?.plan) {
  if (!marker || !acp) return false;
  if (typeof marker.mode === 'string') return acp.modes?.currentModeId === marker.mode;
  if (typeof marker.configOption === 'string')
    return (
      (Array.isArray(acp.configOptions) ? acp.configOptions : []).find((o) => o?.id === marker.configOption)?.currentValue === marker.value
    );
  return false;
}

/**
 * Whether the session can be put in the plan mode its quirks mark (harness/acp/planMode.cjs alignPlan): a mode it lists,
 * or a config option it has, with that value among a select's. A session that lists neither yet is taken at its quirks' word.
 * @param {{ modes?: any, configOptions?: any } | null | undefined} acp
 * @param {{ mode?: string, configOption?: string, value?: unknown } | null | undefined} marker
 */
export function acpPlanOffered(acp, marker) {
  if (typeof marker?.mode === 'string') {
    const available = acp?.modes?.availableModes;
    return !Array.isArray(available) || !available.length || available.some((m) => m?.id === marker.mode);
  }
  if (typeof marker?.configOption !== 'string') return false;
  if (!Array.isArray(acp?.configOptions)) return true;
  const opt = acp.configOptions.find((o) => o?.id === marker.configOption);
  return !!opt && (opt.type !== 'select' || selectValues(opt).some((v) => v.value === marker.value));
}

/**
 * Whether the session is in the agent's plan mode (its quirks' plan marker, or a mode called "plan"), so a turn sent now ends in a plan.
 * @param {{ modes?: any, configOptions?: any, plan?: { mode?: string, configOption?: string, value?: unknown } | null } | null | undefined} acp
 */
export const acpInPlanMode = (acp) => acpPlanOn(acp) || /^plan$/i.test(acpModeControl(acp)?.current ?? '');

/**
 * How a plan mode session leaves plan mode: the non-plan value of a separate plan config option (codex-acp's collaboration_mode),
 * or the mode that asks before it acts (the quirks' `ask` anchor), through the call its mode takes. Null when not planning or no exit exists.
 * @param {{ modes?: any, configOptions?: any, anchors?: Record<string, string> | null, plan?: { mode?: string, configOption?: string, value?: unknown } | null } | null | undefined} acp
 * @returns {{ via: 'mode' | 'config', configId: string | null, modeId: string } | null}
 */
export function acpPlanExit(acp) {
  const marker = acp?.plan;
  if (marker && typeof marker.configOption === 'string') {
    if (!acpPlanOn(acp, marker)) return null;
    // active above means the marker's option was found among this session's config options
    const opt = acp.configOptions.find((o) => o?.id === marker.configOption && o.type === 'select');
    if (opt && opt.category !== 'mode') {
      const vals = selectValues(opt).filter((v) => typeof v.value === 'string' && v.value !== marker.value);
      const next = vals.find((v) => v.value === 'default') ?? vals[0];
      return next ? { via: 'config', configId: opt.id, modeId: /** @type {string} */ (next.value) } : null;
    }
  }
  const control = acpModeControl(acp);
  if (!control || !acpInPlanMode(acp)) return null;
  const anchors = acp?.anchors ?? {};
  const ask = control.options.find((o) => Object.hasOwn(anchors, o.id) && anchors[o.id] === 'ask');
  return ask ? { via: control.via, configId: control.configId, modeId: ask.id } : null;
}
