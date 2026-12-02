// The wire words of native sessions on a Host (#5576, Phase 4): sessions a person started with Claude Code or Codex outside MoPilot, listed read-only by `host.chats` when asked for `origin: 'native'` or `'all'`. Owns the features (list, events, read), the origins, the row id `native:<family>:<id>` and what a request needs of its peer; the Host's discovery and index live in host/src/native*.mjs.
import { appChatId, hostChatId } from './chatIds.mjs';

export const NATIVE_LIST_FEATURE = 'nativeList';
export const NATIVE_EVENTS_FEATURE = 'nativeEvents';
/** `host.native.read`: a page of a listed native session's transcript, read-only (shared/host/methods/chats.mjs). Its own feature, so a Host that lists native sessions but cannot read them is never asked. */
export const NATIVE_READ_FEATURE = 'nativeRead';

/** Which rows a `host.chats` call lists: the chats this Host runs (the default, so an older client sees what it always saw), the native sessions, or both in one order. */
export const CHAT_ORIGINS = /** @type {const} */ (['host', 'native', 'all']);

/** The first-tier agents whose sessions a Host discovers by themselves. */
export const NATIVE_FAMILIES = /** @type {const} */ (['claude', 'codex']);

/** @typedef {'claude' | 'codex' | `acp:${string}`} NativeFamily an agent family: Claude Code, Codex, or an ACP agent by its app harness id (`acp:opencode`, `acp:antigravity`) */

/** The harness id of an ACP agent as a family names it: `acp:` and the agent's id, kept to the characters a harness id has. */
const ACP_FAMILY = /^acp:(?!host-)[a-z0-9][a-z0-9_-]{0,63}$/;
/** Whether `family` is one a Host can list native sessions of. @param {unknown} family @returns {family is NativeFamily} */
export const isNativeFamily = (family) =>
  NATIVE_FAMILIES.includes(/** @type {any} */ (family)) || (typeof family === 'string' && ACP_FAMILY.test(family));

const PREFIX = 'native:';
/** One id of a native session: what the agent's own store calls it (a UUID in practice), kept to characters no path or id of ours can be confused by. */
const NATIVE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/** The id a native session is listed under. @param {NativeFamily} family @param {string} id the agent's own session id */
export const nativeChatId = (family, id) => `${PREFIX}${family}:${id}`;

/** The family and the agent's own id of a listed native row, or null for any other id (a Host chat's, a malformed one). @param {unknown} chatId @returns {{ family: NativeFamily, id: string } | null} */
export function parseNativeChatId(chatId) {
  if (typeof chatId !== 'string' || !chatId.startsWith(PREFIX)) return null;
  const rest = chatId.slice(PREFIX.length);
  // an ACP family carries its own colon (`acp:opencode`), so the family ends at the second one
  const m = /^((?:acp:)?[^:]+):(.*)$/.exec(rest);
  return m && isNativeFamily(m[1]) && NATIVE_ID.test(m[2]) ? { family: m[1], id: m[2] } : null;
}

/** The id a Host chat of the same session has on this Host (`claude:<id>`, the bare id of a Codex thread, `acp:<agent>:<id>` for an ACP agent): a native row is never listed while the Host owns the session. @param {NativeFamily} family @param {string} id */
export const hostIdOfNative = (family, id) => (ACP_FAMILY.test(family) ? `${family}:${id}` : hostChatId(`acp:host-${family}:${id}`));

/** Whether a `host.chats` request lists native rows. @param {unknown} origin */
export const wantsNative = (origin) => origin === 'native' || origin === 'all';

/** What a request needs of its peer, so an older Host that would answer with its own chats only is never sent one it would misread. @param {string} method @param {any} params */
export function nativeNeeds(method, params) {
  return [
    ...(method === 'host.chats' && wantsNative(params?.origin) ? [NATIVE_LIST_FEATURE] : []),
    ...(method === 'host.chats.watch' && params?.native === true ? [NATIVE_EVENTS_FEATURE] : []),
  ];
}

const HOST_APP_ID = /^acp:host-(claude|codex):(.+)$/;
const ACP_APP_ID = /^(acp:(?!host-)[a-z0-9][a-z0-9_-]{0,63}):([^:]+)$/;
/** The listed native row, if any, that a chat this Host runs under `hostId` would be the same session as: `claude:<id>` is Claude Code's, a bare id a Codex thread's, anything else (a basic agent's) none. @param {string} hostId @returns {string | null} */
export function nativeChatIdOfHostChat(hostId) {
  const app = appChatId(hostId);
  const m = HOST_APP_ID.exec(app);
  if (m) return nativeChatId(/** @type {'claude' | 'codex'} */ (m[1]), /** @type {string} */ (m[2]));
  const a = ACP_APP_ID.exec(app);
  return a ? nativeChatId(/** @type {NativeFamily} */ (a[1]), a[2]) : null;
}
