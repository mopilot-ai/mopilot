// An ACP agent's modes and config options as a chat's lane says them (`state.acp`, feature `acpModes`): the agent's raw shapes as it advertised them, kept current from its session, state and update events, bounded so a long model list is not a document on the wire.
import { chatStateOf } from './chatState.mjs';
import { acpSessionState, acpStateUpdate } from '../../shared/acpSessionState.mjs';

/** The most modes, options and values per option one lane carries, and the longest text in them. */
const MODES_MAX = 50;
const OPTIONS_MAX = 30;
const VALUES_MAX = 300;
const TEXT_MAX = 500;
/** How many chats the reducer remembers. */
const CHATS_MAX = 500;

const isObject = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const clip = (/** @type {unknown} */ v) => (typeof v === 'string' && v.length > TEXT_MAX ? v.slice(0, TEXT_MAX) : v);
/** An object with its long strings cut and its nested values (a select's groups) bounded. @param {any} o @param {number} depth */
const bounded = (o, depth = 0) =>
  Array.isArray(o)
    ? depth > 3
      ? []
      : o.slice(0, VALUES_MAX).map((v) => bounded(v, depth + 1))
    : isObject(o)
      ? depth > 3
        ? {}
        : Object.fromEntries(Object.entries(o).map(([k, v]) => [k, bounded(v, depth + 1)]))
      : clip(o);

/** The modes an agent advertises, bounded; null when none. @param {any} m */
export function boundedModes(m) {
  if (!isObject(m) || typeof m.currentModeId !== 'string' || !Array.isArray(m.availableModes) || !m.availableModes.length) return null;
  return {
    currentModeId: clip(m.currentModeId),
    availableModes: m.availableModes
      .filter(isObject)
      .slice(0, MODES_MAX)
      .map((a) => bounded(a)),
  };
}

/** The config options an agent advertises, bounded; null when none. @param {any} o */
export function boundedOptions(o) {
  return Array.isArray(o)
    ? o
        .filter(isObject)
        .slice(0, OPTIONS_MAX)
        .map((x) => bounded(x))
    : null;
}

/**
 * The reducer of a Host's ACP events into the chats' `acp` lane state. `read(event)` returns the patch to publish (the chat's whole `acp` object) when the event changed what the chat's agent advertises, else null.
 */
export function createAcpLane() {
  /** @type {Map<string, { modes: any, configOptions: any }>} */
  const chats = new Map();
  /** @param {string} key @param {{ modes: any, configOptions: any }} next */
  const keep = (key, next) => {
    chats.delete(key);
    chats.set(key, next);
    if (chats.size > CHATS_MAX) chats.delete(/** @type {string} */ (chats.keys().next().value));
  };
  return {
    /** @param {any} e @returns {{ chatId: string, patch: { acp: { modes?: object, configOptions?: object[] } | null } } | null} */
    read(e) {
      if (!isObject(e) || typeof e.key !== 'string') return null;
      const prev = chats.get(e.key);
      /** @type {{ modes: any, configOptions: any } | null} */
      let next = null;
      if (e.kind === 'session') {
        const s = acpSessionState(e, prev);
        next = { modes: s.modes, configOptions: s.configOptions };
      } else if (e.kind === 'state' && isObject(e.state) && (e.state.modes || e.state.configOptions)) {
        next = {
          modes: e.state.modes
            ? {
                ...prev?.modes,
                ...e.state.modes,
                availableModes: e.state.modes.availableModes?.length ? e.state.modes.availableModes : (prev?.modes?.availableModes ?? []),
              }
            : (prev?.modes ?? null),
          configOptions: Array.isArray(e.state.configOptions) ? e.state.configOptions : (prev?.configOptions ?? null),
        };
      } else if (e.kind === 'update' && isObject(e.update) && prev) {
        // an update before the session said what the agent has would publish a list of nothing
        const u = acpStateUpdate(prev, e.update);
        if (u && (e.update.sessionUpdate === 'current_mode_update' || e.update.sessionUpdate === 'config_option_update'))
          next = { modes: u.modes, configOptions: u.configOptions };
      }
      if (!next) return null;
      const modes = boundedModes(next.modes);
      const configOptions = boundedOptions(next.configOptions);
      // what is kept is what is published: the bounded copies, never the agent's raw payload
      const kept = { modes, configOptions };
      const was = prev ? JSON.stringify([prev.modes, prev.configOptions]) : null;
      keep(e.key, kept);
      const now = JSON.stringify([modes, configOptions]);
      if (was === now) return null;
      // a session that advertises nothing (a chat switched to such an agent) clears what the lane said before
      if (!modes && !configOptions) return prev?.modes || prev?.configOptions ? { chatId: e.key, patch: { acp: null } } : null;
      return { chatId: e.key, patch: { acp: { ...(modes ? { modes } : {}), ...(configOptions ? { configOptions } : {}) } } };
    },
    /** Forget a chat (it was removed). @param {string} key */
    forget: (key) => void chats.delete(key),
  };
}

/** What a runtime event says of its chat's lane state: the chat's own (title, goal, mode: ./chatState.mjs) and the agent's modes and settings (feature `acpModes`), each as a patch to publish. */
export function createStateLane() {
  const acp = createAcpLane();
  return {
    /** @param {any} e @returns {{ chatId: string, patch: Record<string, unknown> }[]} */
    read: (e) => [chatStateOf(e), acp.read(e)].filter((c) => c !== null),
  };
}
