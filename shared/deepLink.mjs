// The hash that opens an app window on one chat ("thread=<encoded id>"), shared by main and the window (src/lib/deepLink.ts).
import edition from './edition.json' with { type: 'json' };

/** The hash (without '#') that opens a window on this chat. Ids can hold ':' and other reserved characters, so they are URI-encoded. */
export function threadHash(id) {
  return `thread=${encodeURIComponent(id)}`;
}

/** The URL scheme the app answers to (Info.plist CFBundleURLTypes): the macOS Quick Actions open `mopilot://chat/new?...`. */
export const APP_SCHEME = edition.desktop.scheme;
/** The most text one link may carry into a draft, and the most files it may name. */
export const LINK_TEXT_MAX = 16_384;
export const LINK_FILES_MAX = 32;

/**
 * What a `mopilot://chat/new` link asks for: a draft (`q`), a folder to start in (`folder`), files to mention
 * (`file`, repeated). Anything else is null; a link only ever prefills a new chat, it never sends one.
 * @param {unknown} url
 * @returns {{ text: string, folder: string | null, files: string[] } | null}
 */
export function parseNewChatLink(url) {
  let u;
  try {
    u = new URL(String(url));
  } catch {
    return null;
  }
  if (u.protocol !== `${APP_SCHEME}:` || u.hostname !== 'chat' || u.pathname !== '/new') return null;
  const absolute = (p) => p.startsWith('/') && !/[\u0000-\u001f]/.test(p);
  const folders = u.searchParams.getAll('folder').filter(absolute);
  const files = u.searchParams.getAll('file').filter(absolute).slice(0, LINK_FILES_MAX);
  const text = (u.searchParams.get('q') ?? '').slice(0, LINK_TEXT_MAX);
  if (!text.trim() && !folders.length && !files.length) return null;
  return { text, folder: folders[0] ?? null, files };
}

/** The longest chat id a link may carry (ids are short; this only bounds what a web page can hand the app). */
export const CHAT_ID_MAX = 512;

/**
 * The link that opens one chat: `mopilot://chat/<id>`, the id URI-encoded (ids hold ':' and other reserved characters).
 * @param {string} id
 */
export function chatLink(id) {
  return `${APP_SCHEME}://chat/${encodeURIComponent(id)}`;
}

/**
 * The chat id a `mopilot://chat/<id>` link names, or null for any other link. A link only ever names a chat to show: no
 * parameter is read, and `new` stays the new-chat link's word (parseNewChatLink).
 * @param {unknown} url
 * @returns {string | null}
 */
export function parseChatLink(url) {
  let u;
  try {
    u = new URL(String(url));
  } catch {
    return null;
  }
  if (u.protocol !== `${APP_SCHEME}:` || u.hostname !== 'chat') return null;
  const raw = u.pathname.replace(/^\//, '');
  if (!raw || raw.includes('/')) return null;
  let id;
  try {
    id = decodeURIComponent(raw);
  } catch {
    return null;
  }
  return id && id !== 'new' && id.length <= CHAT_ID_MAX && !/[\u0000-\u001f]/.test(id) ? id : null;
}
