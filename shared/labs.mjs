// The Labs list: the features that are built but not on for everyone, each one a flag a person may switch for themselves. A feature gets in here by review, never by itself; main refuses any other key.

/**
 * @typedef {{ key: string, name: string, line: string, needs: string | null, restart: boolean }} LabsFeature
 * `needs` is the Labs key that must be on for this row to show (and to work); `restart` says the switch needs a restart to apply.
 */

/** @type {readonly LabsFeature[]} */
export const LABS = Object.freeze(
  [
    {
      key: 'molly',
      name: 'Bots',
      line: 'Named agents that keep a to-do list and start worker chats.',
      needs: null,
      restart: false,
    },
    // Not listed yet, so they stay off for everyone: 'molly.asks' (requests from GitHub and Linear, event automations,
    // webhooks) and 'molly.slack' (requests from Slack). They wait for a trial with a real Claude Code. A request's chat
    // already sees only its own thread's items (bot_item_list and bot_item_show, electron/molly/tools.cjs).
  ].map((f) => Object.freeze(f)),
);

/** The keys a person may switch from Labs. */
export const LABS_KEYS = Object.freeze(LABS.map((f) => f.key));

/** Whether `key` is a Labs feature. */
export const isLabsKey = (key) => typeof key === 'string' && LABS_KEYS.includes(key);

/** The one line shown above the list. */
export const LABS_NOTE = 'These features can change, or have rough edges.';

/**
 * The rows to show, given which keys are on now: a feature that needs another is listed only while that one is on.
 * @param {Readonly<Record<string, boolean>>} on
 * @param {readonly LabsFeature[]} [rows] the features to choose among (all of them by default)
 */
export function labsRows(on, rows = LABS) {
  return rows.filter((f) => !f.needs || on[f.needs] === true);
}

/** Keeps only the choices that are booleans for Labs keys (a stored file may hold anything). */
export function cleanChoices(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const k of LABS_KEYS) if (Object.hasOwn(raw, k) && typeof raw[k] === 'boolean') out[k] = raw[k];
  return out;
}
