// extensionInProfile: an extension on, off or missing in the Chrome profile a page opens in, from that profile's preferences; ownExtensionInProfile: MoPilot's own, and whether the store warns before it is added there; extensionProfile: which profile has it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const {
  extensionInProfile,
  ownExtensionInProfile,
  extensionProfile,
} = require('../electron/capabilities/browser/chromeProfileExtension.cjs');
const { extensionIds } = require('../electron/capabilities/browser/chromeExtensionIds.cjs');

const ID = 'jhnfobeoiefjfneilcdkljfnapchmoej';
const ROOT = '/u/Chrome';

/** A Chrome user data folder of files (path → text); anything else is ENOENT. */
const fakeFs = (files: Record<string, string>) =>
  ({
    readFileSync: (p: string) => {
      if (Object.hasOwn(files, p)) return files[p];
      throw Object.assign(new Error(`ENOENT ${p}`), { code: 'ENOENT' });
    },
  }) as any;
const prefs = (settings: any) => JSON.stringify({ extensions: { settings } });
const at = (profile: string, name = 'Secure Preferences') => path.join(ROOT, profile, name);
const read = (files: Record<string, string>, o: any = {}) => extensionInProfile(ID, { userData: ROOT, fs: fakeFs(files), ...o });

test('on, off (a reason list, a reason bitmask, state 0) and missing, from Secure Preferences or Preferences', () => {
  assert.equal(read({ [at('Default')]: prefs({ [ID]: { path: '/x' } }) }), 'on');
  assert.equal(read({ [at('Default')]: prefs({ [ID]: { disable_reasons: [1] } }) }), 'off');
  assert.equal(read({ [at('Default')]: prefs({ [ID]: { disable_reasons: 8192 } }) }), 'off');
  assert.equal(read({ [at('Default')]: prefs({ [ID]: { disable_reasons: [], state: 0 } }) }), 'off');
  assert.equal(read({ [at('Default')]: prefs({ [ID]: { disable_reasons: [], state: 1 } }) }), 'on');
  // an entry that is no object, or another extension's, is not it
  assert.equal(read({ [at('Default')]: prefs({ [ID]: true, other: {} }) }), 'missing');
  // not in Secure Preferences: Preferences is read next
  assert.equal(read({ [at('Default')]: prefs({}), [at('Default', 'Preferences')]: prefs({ [ID]: {} }) }), 'on');
  assert.equal(read({ [at('Default', 'Preferences')]: '{}' }), 'missing');
});

test('the profile: the one named, else the one Chrome opens, else Default; the comparison folder when set; unreadable decides nothing', () => {
  const files = {
    [path.join(ROOT, 'Local State')]: JSON.stringify({ profile: { last_used: 'Profile 2' } }),
    [at('Profile 2')]: prefs({ [ID]: {} }),
    [at('Profile 3')]: prefs({}),
  };
  assert.equal(read(files), 'on');
  assert.equal(read(files, { profileDir: 'Profile 3' }), 'missing');
  // no Local State: Default, which isn't there
  assert.equal(read({ [at('Profile 2')]: prefs({ [ID]: {} }) }), null);
  assert.equal(read({ [at('Default')]: 'not json' }), null);
  // MOPILOT_CHROME_RELAY_USER_DATA_DIR is the folder the page opens in
  const scratch = '/s/compare';
  assert.equal(
    extensionInProfile(ID, {
      env: { MOPILOT_CHROME_RELAY_USER_DATA_DIR: scratch },
      fs: fakeFs({ [path.join(scratch, 'Default', 'Secure Preferences')]: prefs({}) }),
    }),
    'missing',
  );
  // Chrome's own folder when nothing is set (none here: unreadable)
  assert.equal(extensionInProfile(ID, { env: {}, fs: fakeFs({}) }), null);
});

test('MoPilot’s own extension: where it is missing, whether Enhanced protection warns before it is added, as Chrome reads that setting', () => {
  const own = (files: Record<string, string>, o: any = {}) => ownExtensionInProfile({ userData: ROOT, fs: fakeFs(files), ...o });
  const chrome = (safebrowsing: unknown, account?: unknown) => ({
    [at('Default', 'Preferences')]: JSON.stringify({ safebrowsing, account_values: account && { safebrowsing: account } }),
  });
  const warns = (safebrowsing: unknown, account?: unknown) => own(chrome(safebrowsing, account)).enhanced;
  assert.equal(warns({ enhanced: true }), true);
  // a profile signed in to Google keeps the setting for the account (a real one read on 2026-12-25), before its own value
  assert.equal(warns({}, { enabled: true, enhanced: true }), true);
  assert.equal(warns({ enabled: false }, { enabled: true, enhanced: true }), true);
  assert.equal(warns({ enhanced: true }, { enhanced: false }), false);
  // Safe Browsing off, standard protection, nothing saved, or something else there
  for (const set of [{ enabled: false, enhanced: true }, { enhanced: false }, {}, undefined, null, 'x', { enhanced: 'yes' }])
    assert.equal(warns(set), false, JSON.stringify(set));
  // Preferences can't be read, while Secure Preferences says the extension is missing
  assert.equal(own({ [at('Default')]: prefs({}) }).enhanced, false);

  // asked of the profile the extension is looked for in
  const two = {
    [path.join(ROOT, 'Local State')]: JSON.stringify({ profile: { last_used: 'Profile 2' } }),
    [at('Profile 2', 'Preferences')]: JSON.stringify({ safebrowsing: { enhanced: true } }),
    [at('Default', 'Preferences')]: '{}',
  };
  assert.equal(own(two).enhanced, true);
  assert.equal(own(two, { profileDir: 'Default' }).enhanced, false);

  // and only where it is missing
  const [id] = extensionIds();
  assert.deepEqual(own({ ...chrome({ enhanced: true }), [at('Default')]: prefs({ [id]: {} }) }), { id, state: 'on' });
  assert.deepEqual(own({ ...chrome({ enhanced: true }), [at('Default')]: prefs({ [id]: { state: 0 } }) }), { id, state: 'off' });
  assert.deepEqual(own({}), { id, state: null });
});

test('the profile MoPilot’s extension is reached in: the last used one, else, once it has connected, the one used most lately that has it on', () => {
  const [id] = extensionIds();
  const on = prefs({ [id]: {} });
  const off = prefs({ [id]: { state: 0 } });
  const none = prefs({});
  /** Chrome's folder: the profile used last, when each one was used, and what each one's preferences say (null: not written yet). */
  const found = (last: string | null, used: Record<string, unknown>, has: Record<string, string | null>, o: any = {}) => {
    const files: Record<string, string> = {
      [path.join(ROOT, 'Local State')]: JSON.stringify({ profile: { last_used: last ?? undefined, info_cache: used } }),
    };
    for (const [profile, text] of Object.entries(has)) if (text) files[at(profile)] = text;
    const { profileDir, state } = extensionProfile({ userData: ROOT, fs: fakeFs(files), paired: true, ...o });
    return [profileDir, state];
  };
  const work = { active_time: 100 };
  const home = { active_time: 200 };
  // the last used one has it; it is named, since Chrome may be in another by now and writes that down seconds later
  assert.deepEqual(found('Work', { Work: home, Home: work }, { Work: on, Home: on }), ['Work', 'on']);
  assert.deepEqual(found(null, {}, { Default: on }), ['Default', 'on']);
  // the user went on in a profile without it, or in one Chrome hasn't written yet (#6646)
  const two = { Home: home, Work: work };
  for (const text of [none, null]) assert.deepEqual(found('Home', two, { Home: text, Work: on }), ['Work', 'on']);
  // turned off where the user is: it stays off, whatever another profile has
  assert.deepEqual(found('Home', two, { Home: off, Work: on }), ['', 'off']);
  // it never connected: the profile in use is the one to add it to, not one it was once added to
  assert.deepEqual(found('Home', two, { Home: none, Work: on }, { paired: false }), ['', 'missing']);
  // of several that have it on, the one used most lately, whatever their order; one with no time comes last
  const used = { Old: { active_time: 1 }, Never: {}, New: { active_time: 9 }, Home: home };
  assert.deepEqual(found('Home', used, { Home: none, Never: on, Old: on, New: on }), ['New', 'on']);
  assert.deepEqual(found('Home', used, { Home: none, Never: on }), ['Never', 'on']);
  // it is on nowhere: what is wrong with the last used one is what the user hears
  assert.deepEqual(found('Home', used, { Home: none, Old: off }), ['', 'missing']);
  assert.deepEqual(found('Home', used, { Home: off, Old: none }), ['', 'off']);
  assert.deepEqual(found('Home', { Home: null }, { Home: null }), ['', null]);
  // no Local State yet, or one that names no profile
  for (const files of [{}, { [path.join(ROOT, 'Local State')]: '{}' }])
    assert.deepEqual(extensionProfile({ userData: ROOT, fs: fakeFs(files), paired: true }), { profileDir: '', id, state: null });
  // a profile named in Settings is the only one looked at
  assert.deepEqual(found('Work', { Work: work, Home: home }, { Work: on, Home: none }, { profileDir: 'Home' }), ['Home', 'missing']);
  assert.deepEqual(found('Home', { Work: work, Home: home }, { Work: on, Home: none }, { profileDir: 'Work' }), ['Work', 'on']);
});
