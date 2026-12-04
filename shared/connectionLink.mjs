// What a mopilot://settings/connections… link asks for (the links `codex://settings/connections/…` has): a tab, Add a machine prefilled with an ssh alias or host, or a pairing code to enter. Strictly read: a repeated or unknown parameter, or a bad value, makes the whole link invalid. It only ever prefills; the window asks for a click before anything runs.
import { APP_SCHEME } from './deepLink.mjs';
import { parseSshAddress } from './host/sshDestination.mjs';

/** Characters a folder from a link may not carry: controls, and the invisible and direction marks that would make the shown path read as another. */
const UNSHOWABLE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/;
/** The longest folder a link may name. */
export const LINK_FOLDER_MAX = 4096;
/** What the Add a machine field accepts: user@host, host:port or a name from the ssh config; ssh:// is the same thing spelled as a URL. */
export const TYPED_DESTINATION = /^(ssh:\/\/)?[\w.@:-]+\/?$/;
/** A pairing code: eight characters of the code alphabet (shared/host/codePair.mjs ALPHABET, kept here so the window does not load the pairing protocol). */
const CODE = /^[A-HJKMNP-Z2-9]{8}$/;
/** The code as eight characters, however it was cased, spaced or dashed; '' when it is no code. @param {unknown} text */
export function linkCode(text) {
  const clean = typeof text === 'string' ? text.toUpperCase().replace(/[\s-]/g, '') : '';
  return CODE.test(clean) ? clean : '';
}
/** An ssh config name: no user, no port. */
const ALIAS = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,254}$/;
const TABS = { '': 'this-mac', 'this-mac': 'this-mac', computer: 'this-mac', other: 'other', devices: 'other', ssh: 'ssh' };

const INVALID = Object.freeze({ kind: 'invalid' });

/** The link's parameters when each is known and given once, else null. @param {URLSearchParams} params @param {string[]} known */
function once(params, known) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const [key, value] of params) {
    if (!known.includes(key) || Object.hasOwn(out, key)) return null;
    out[key] = value;
  }
  return out;
}

/** The folder part of a link: '' when none is named, null when what is named is not usable. @param {Record<string, string>} p */
function folderOf(p) {
  const { projectPath, activate = 'true' } = p;
  if (activate !== 'true' && activate !== 'false') return null;
  if (projectPath === undefined) return { folder: '', activate: activate === 'true' };
  if (!projectPath.startsWith('/') || projectPath.length > LINK_FOLDER_MAX || UNSHOWABLE.test(projectPath)) return null;
  return { folder: projectPath, activate: activate === 'true' };
}

/** @param {Record<string, string>} p */
function sshLink(p) {
  const { alias, host } = p;
  if (alias !== undefined && host !== undefined) return INVALID;
  const at = folderOf(p);
  if (!at) return INVALID;
  if (alias === undefined && host === undefined) return at.folder ? INVALID : { kind: 'ssh', destination: '', ...at };
  if (alias !== undefined) return ALIAS.test(alias) ? { kind: 'ssh', destination: alias, ...at } : INVALID;
  const destination = parseSshAddress(host)?.destination;
  // `local:` names this Mac's own Host (electron/host/localHost.cjs), which a link must not add
  if (!destination || destination.startsWith('local:') || !TYPED_DESTINATION.test(destination)) return INVALID;
  return { kind: 'ssh', destination, ...at };
}

/** @param {Record<string, string>} p */
function codeLink(p) {
  const at = folderOf(p);
  const code = linkCode(p.pairingCode);
  return at && code ? { kind: 'code', code, ...at } : INVALID;
}

/**
 * @param {unknown} url
 * @returns {import('./connectionLink.mjs').ConnectionLink | null} null when it is no connections link at all
 */
export function parseConnectionLink(url) {
  let u;
  try {
    u = new URL(String(url));
  } catch {
    return null;
  }
  if (u.protocol !== `${APP_SCHEME}:` || u.hostname !== 'settings') return null;
  const [, root, ...rest] = u.pathname.replace(/\/+$/, '').split('/');
  if (root !== 'connections') return null;
  if (u.username || u.password || u.port || u.hash) return INVALID;
  const path = rest.join('/');
  if (path === 'ssh/add') {
    const p = once(u.searchParams, ['alias', 'host', 'projectPath', 'activate']);
    return p ? sshLink(p) : INVALID;
  }
  if (path === 'remoteControl/add') {
    const p = once(u.searchParams, ['pairingCode', 'projectPath', 'activate']);
    return p ? codeLink(p) : INVALID;
  }
  const tab = Object.hasOwn(TABS, path) ? TABS[/** @type {keyof typeof TABS} */ (path)] : null;
  return tab && !u.search ? { kind: 'tab', tab: /** @type {'this-mac' | 'other' | 'ssh'} */ (tab) } : INVALID;
}
