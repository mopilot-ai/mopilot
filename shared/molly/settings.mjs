// A bot's settings as the app keeps them: look around (on, how often, which hours, weekdays only, its focus), the nightly memory tidy-up, requests from outside (mode and Who can ask, shared/molly/asks.mjs), event automations (shared/molly/events.mjs), with the defaults Orca's bots use, and whether each background run is due now. Pure, so the service, the tools and the window agree.

import { askSettings } from './asks.mjs';
import { eventList } from './events.mjs';
import { factsOf } from './memory.mjs';

/** Look around starts off: the owner turns it on, as each look uses their plan. */
export const LOOK_DEFAULTS = Object.freeze({ on: false, everyHours: 4, from: 8, to: 20, weekdaysOnly: true, focus: '' });
/** Tidy-up starts on: it only merges and moves lines, each run has one Undo, and it runs only after nights with chats. */
export const TIDY_DEFAULTS = Object.freeze({ on: true, hour: 3 });
/** The longest focus a look may carry. */
export const FOCUS_MAX = 500;
/** The most gateway servers one bot may use. */
export const TOOLS_MAX = 50;
/** The most folders a bot remembers its owner naming. */
export const FOLDERS_MAX = 50;
/** The fewest lines of MEMORY.md a nightly tidy-up is worth running for. */
export const TIDY_MIN_LINES = 60;
/** How many suggestions one look may add. */
export const LOOK_SUGGESTIONS_MAX = 3;

const int = (v, lo, hi, fallback) => (Number.isSafeInteger(v) && v >= lo && v <= hi ? v : fallback);

/** Every setting with its default filled in; unknown or out-of-range values fall back. */
export function botSettings(raw) {
  const s = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const look = s.lookAround && typeof s.lookAround === 'object' ? s.lookAround : {};
  const tidy = s.tidyUp && typeof s.tidyUp === 'object' ? s.tidyUp : {};
  const from = int(look.from, 0, 23, LOOK_DEFAULTS.from);
  const to = int(look.to, 1, 24, LOOK_DEFAULTS.to);
  return {
    ...s,
    lookAround: {
      on: look.on === true,
      everyHours: int(look.everyHours, 1, 24, LOOK_DEFAULTS.everyHours),
      from: from < to ? from : LOOK_DEFAULTS.from,
      to: from < to ? to : LOOK_DEFAULTS.to,
      weekdaysOnly: look.weekdaysOnly !== false,
      focus: typeof look.focus === 'string' ? look.focus.slice(0, FOCUS_MAX) : '',
    },
    tidyUp: { on: tidy.on !== false, hour: int(tidy.hour, 0, 23, TIDY_DEFAULTS.hour) },
    asks: askSettings(s.asks),
    events: eventList(s.events),
    // the MCP gateway's servers this bot may use, by key (bots get none by default)
    // folders the owner named to this bot in their own words: real paths, newest last
    folders: Array.isArray(s.folders) ? [...new Set(s.folders.filter((k) => typeof k === 'string' && k))].slice(-FOLDERS_MAX) : [],
    tools: Array.isArray(s.tools) ? [...new Set(s.tools.filter((k) => typeof k === 'string' && k))].slice(0, TOOLS_MAX) : [],
  };
}

/** Whether a look around is due: on, inside its hours and days, and its interval since the last look has passed. */
export function lookDue(settings, lastAt, now) {
  const look = botSettings(settings).lookAround;
  if (!look.on) return false;
  const d = new Date(now);
  const day = d.getDay();
  if (look.weekdaysOnly && (day === 0 || day === 6)) return false;
  const hour = d.getHours();
  if (hour < look.from || hour >= look.to) return false;
  return !Number.isFinite(lastAt) || now - lastAt >= look.everyHours * 3_600_000;
}

/**
 * Whether tonight's tidy-up is due: on, past its hour, not yet run since that hour, and only when a chat of the bot's
 * moved since the last tidy-up (a quiet night changes nothing).
 */
export function tidyDue(settings, lastAt, lastChatAt, now) {
  const tidy = botSettings(settings).tidyUp;
  if (!tidy.on) return false;
  const slot = new Date(now);
  slot.setHours(tidy.hour, 0, 0, 0);
  if (slot.getTime() > now) slot.setDate(slot.getDate() - 1);
  const since = slot.getTime();
  if (Number.isFinite(lastAt) && lastAt >= since) return false;
  return Number.isFinite(lastChatAt) && lastChatAt > (Number.isFinite(lastAt) ? lastAt : 0);
}

/**
 * Whether MEMORY.md is worth a tidy-up: at least TIDY_MIN_LINES lines, and not as the last tidy-up left it
 * (`left` is null when none ran yet). A bot with little memory costs nothing at night.
 */
export function memoryWorthTidy(memory, left) {
  const text = typeof memory === 'string' ? memory : '';
  return factsOf(text).length >= TIDY_MIN_LINES && text !== left;
}
