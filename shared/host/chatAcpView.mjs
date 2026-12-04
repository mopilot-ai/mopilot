// What a client reads from a machine chat's `state.acp` (the agent's own modes and settings, feature `acpModes`): the Host's word taken only in the shape the app draws, and the plan mode that is a setting of the agent.
import { acpModeControl } from '../acpMode.mjs';

const isObject = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (/** @type {unknown} */ v) => typeof v === 'string' && v !== '';

/** The lane's modes and settings, keeping only entries with an id; null when it holds neither. @param {unknown} value */
export function chatAcpOf(value) {
  if (!isObject(value)) return null;
  const { modes, configOptions } = /** @type {any} */ (value);
  const available = Array.isArray(modes?.availableModes) ? modes.availableModes.filter((/** @type {any} */ m) => isText(m?.id)) : [];
  const m = available.length
    ? {
        currentModeId: isText(modes.currentModeId) ? modes.currentModeId : null,
        availableModes: available,
      }
    : null;
  const options = Array.isArray(configOptions) ? configOptions.filter((/** @type {any} */ o) => isText(o?.id)) : [];
  return m || options.length ? { modes: m, configOptions: options.length ? options : null } : null;
}

/** An agent whose plan mode is a value of its mode setting (not one of its modes): the setting and whether it is on; null otherwise. @param {any} acp */
export function configPlanOf(acp) {
  const control = acpModeControl(acp);
  if (control?.via !== 'config' || !control.options.some((o) => o.id === 'plan')) return null;
  return {
    configId: /** @type {string} */ (control.configId),
    on: control.current === 'plan',
  };
}

/**
 * The mode that leaves such a plan: the one the chat was in before, else the one that asks before it acts; null when neither is known, so no mode is guessed.
 * @param {any} acp @param {Record<string, string> | null | undefined} permissionModes @param {string | null | undefined} before
 */
export function planExitOf(acp, permissionModes, before) {
  const ids = (acpModeControl(acp)?.options ?? []).map((o) => o.id).filter((id) => id !== 'plan');
  if (before && ids.includes(before)) return before;
  return ids.find((id) => permissionModes && Object.hasOwn(permissionModes, id) && permissionModes[id] === 'default') ?? null;
}
