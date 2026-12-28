// Whether an extension is installed and turned on in the Chrome profile a page would open in, and which profile has MoPilot's own, read from the profiles' preferences.
const { fs } = require('../../platform/ports/fs.cjs');
const path = require('node:path');
const { chromeUserData, lastUsedProfile, profilesByUse } = require('./chromeMigration.cjs');
const { extensionIds, extensionInProfileOf } = require('./chromeExtensionIds.cjs');

/**
 * Chrome's reason for an extension the user turned off (its disable_reason.h). The others are Chrome's own, such as 8192: an offer
 * the user has not answered. On a Mac MoPilot's (chromeExternalInstall.cjs) is in every profile where they didn't (#6757).
 */
const BY_USER = 1;

/** Why an extension's settings entry says it is off: a list in newer Chrome, a bitmask in older; none when it doesn't. */
const offReasons = (/** @type {any} */ s) => [s.disable_reasons].flat().filter((reason) => Number(reason) > 0);

/** Whether an extension's settings entry says it is turned off. */
const turnedOff = (/** @type {any} */ s) => offReasons(s).length > 0 || s.state === 0;

/** Whether it is off by the user's own word: also where Chrome names no reason. */
const offByUser = (/** @type {any} */ s) => turnedOff(s) && (!offReasons(s).length || offReasons(s).some((reason) => reason & BY_USER));

/**
 * @typedef {{ profileDir?: string | null, userData?: string, env?: Record<string, string | undefined>, fs?: typeof fs }} ProfileWhere
 *   The Chrome profile a page opens in: the one named, else the one Chrome opens (Local State), else Default; the folder
 *   is MOPILOT_CHROME_RELAY_USER_DATA_DIR when set (as openInChrome uses it), else Chrome's own.
 */

/** Chrome's folder a page opens in. @param {ProfileWhere} o */
const folderOf = ({ userData, env = process.env }) => userData ?? (env.MOPILOT_CHROME_RELAY_USER_DATA_DIR || chromeUserData());

/** The profile a page opens in: the one named, else the one Chrome wrote down as its last used. @param {ProfileWhere} o */
const profileOf = (o) => o.profileDir || lastUsedProfile(o.fs ?? fs, folderOf(o)) || 'Default';

/**
 * That profile's preference files, parsed and read one at a time; one that can't be read is left out.
 * @param {ProfileWhere} o @param {string[]} names
 * @returns {Generator<any, void>}
 */
function* profilePrefs(o, names) {
  const f = o.fs ?? fs;
  const root = folderOf(o);
  const profile = profileOf(o);
  for (const name of names) {
    let prefs;
    try {
      prefs = JSON.parse(f.readFileSync(path.join(root, profile, name), 'utf8'));
    } catch {
      continue;
    }
    yield prefs;
  }
}

/**
 * What Chrome wrote down about the extension `id` in the profile a page opens in: null when that profile hasn't got it,
 * undefined when its preferences can't be read.
 * @param {string} id @param {ProfileWhere} o
 */
function settingsOf(id, o) {
  let read = false;
  // Chrome keeps an extension's settings in Secure Preferences, or in Preferences when the profile has none
  for (const prefs of profilePrefs(o, ['Secure Preferences', 'Preferences'])) {
    read = true;
    const s = prefs?.extensions?.settings?.[id];
    if (s && typeof s === 'object') return s;
  }
  return read ? null : undefined;
}

/**
 * The extension `id` in the Chrome profile a page opens in (#1319 G29): 'on', 'off' (installed but turned off) or
 * 'missing', or null when the profile's preferences can't be read (then nothing is decided from them).
 * @param {string} id @param {ProfileWhere} [o]
 * @returns {'on' | 'off' | 'missing' | null}
 */
function extensionInProfile(id, o = {}) {
  const s = settingsOf(id, o);
  if (!s) return s === null ? 'missing' : null;
  return turnedOff(s) ? 'off' : 'on';
}

/**
 * The Chrome profile MoPilot's extension is paired or woken in, and which of its ids is there and its state (chromeExtensionIds.cjs):
 * the one the user named, else the last used. Once the extension has connected (`paired`) and it isn't in that one, or
 * only as an offer the user hasn't answered there, or Chrome hasn't written that one's preferences yet, it is the profile
 * used most lately that has it on (#6646): the user may have gone on in another profile, and Chrome unloads the extension's
 * with its last window. An extension the user turned off in the last used one stays the answer: that is their word.
 * A profile with the extension on is always named: Chrome writes down which one it used last seconds later, so left to
 * pick, it may take another than the one looked at here. Else `profileDir` is as given, '' where Chrome is to pick.
 * @param {ProfileWhere & { paired?: boolean }} [o]
 * @returns {ReturnType<typeof extensionInProfileOf> & { profileDir: string }}
 */
function extensionProfile({ paired = false, ...o } = {}) {
  const here = extensionInProfileOf((id) => extensionInProfile(id, o));
  if (here.state === 'on') return { profileDir: profileOf(o), ...here };
  const usersWord = () => extensionIds().some((id) => offByUser(settingsOf(id, o) ?? {}));
  if (paired && !o.profileDir && !usersWord())
    for (const profileDir of profilesByUse(o.fs ?? fs, folderOf(o))) {
      const found = extensionInProfileOf((id) => extensionInProfile(id, { ...o, profileDir }));
      if (found.state === 'on') return { profileDir, ...found };
    }
  return { profileDir: o.profileDir || '', ...here };
}

module.exports = { extensionInProfile, extensionProfile };
