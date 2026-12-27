// Whether an extension is installed and turned on in the Chrome profile a page would open in, whether that profile has Enhanced protection on, and which profile has MoPilot's own, read from the profiles' preferences.
const { fs } = require('../../platform/ports/fs.cjs');
const path = require('node:path');
const { chromeUserData, lastUsedProfile, profilesByUse } = require('./chromeMigration.cjs');
const { extensionInProfileOf } = require('./chromeExtensionIds.cjs');

/** Whether an extension's settings entry says it is turned off (disable_reasons: a bitmask in older Chrome, a list in newer). */
const turnedOff = (/** @type {any} */ s) =>
  (Array.isArray(s.disable_reasons) ? s.disable_reasons.length > 0 : Number(s.disable_reasons) > 0) || s.state === 0;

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
 * The extension `id` in the Chrome profile a page opens in (#1319 G29): 'on', 'off' (installed but turned off) or
 * 'missing', or null when the profile's preferences can't be read (then nothing is decided from them).
 * @param {string} id @param {ProfileWhere} [o]
 * @returns {'on' | 'off' | 'missing' | null}
 */
function extensionInProfile(id, o = {}) {
  let read = false;
  // Chrome keeps an extension's settings in Secure Preferences, or in Preferences when the profile has none
  for (const prefs of profilePrefs(o, ['Secure Preferences', 'Preferences'])) {
    read = true;
    const s = prefs?.extensions?.settings?.[id];
    if (s && typeof s === 'object') return turnedOff(s) ? 'off' : 'on';
  }
  return read ? 'missing' : null;
}

/**
 * Whether that profile has Chrome's Enhanced protection on: its Web Store then warns before it adds an extension Google
 * doesn't trust yet (#6560). Read as Chrome reads it: what a signed-in profile keeps for the account (account_values)
 * before the profile's own value, and never while Safe Browsing itself is off.
 * @param {ProfileWhere} [o]
 */
function enhancedProtection(o = {}) {
  const [prefs] = profilePrefs(o, ['Preferences']);
  const set = { ...prefs?.safebrowsing, ...prefs?.account_values?.safebrowsing };
  return set.enhanced === true && set.enabled !== false;
}

/**
 * MoPilot's own extension in that profile: which of its ids is there and its state (chromeExtensionIds.cjs), and where it
 * is missing, whether adding it stops at a warning first (`enhanced`).
 * @param {ProfileWhere} [o]
 * @returns {ReturnType<typeof extensionInProfileOf> & { enhanced?: boolean }}
 */
function ownExtensionInProfile(o = {}) {
  const found = extensionInProfileOf((id) => extensionInProfile(id, o));
  return found.state === 'missing' ? { ...found, enhanced: enhancedProtection(o) } : found;
}

/**
 * The Chrome profile MoPilot's extension is paired or woken in, and the extension there as ownExtensionInProfile gives it:
 * the one the user named, else the last used. Once the extension has connected (`paired`) and it isn't in that one, or
 * Chrome hasn't written that one's preferences yet, it is the profile used most lately that has it on (#6646): the user
 * may have gone on in another profile, and Chrome unloads the extension's with its last window. An extension turned off
 * in the last used one stays the answer: that is the user's word.
 * A profile with the extension on is always named: Chrome writes down which one it used last seconds later, so left to
 * pick, it may take another than the one looked at here. Else `profileDir` is as given, '' where Chrome is to pick.
 * @param {ProfileWhere & { paired?: boolean }} [o]
 * @returns {ReturnType<typeof ownExtensionInProfile> & { profileDir: string }}
 */
function extensionProfile({ paired = false, ...o } = {}) {
  const here = ownExtensionInProfile(o);
  if (here.state === 'on') return { profileDir: profileOf(o), ...here };
  if (paired && !o.profileDir && here.state !== 'off')
    for (const profileDir of profilesByUse(o.fs ?? fs, folderOf(o))) {
      const found = extensionInProfileOf((id) => extensionInProfile(id, { ...o, profileDir }));
      if (found.state === 'on') return { profileDir, ...found };
    }
  return { profileDir: o.profileDir || '', ...here };
}

module.exports = { extensionInProfile, ownExtensionInProfile, extensionProfile };
