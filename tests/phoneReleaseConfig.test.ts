// The phone app's store build: the build profile, the config app.config.js evaluates for a store build and a development build, and the native projects Expo prebuild really generates from them.
import edition from '../mobile/config/edition.json' with { type: 'json' };
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

const require = createRequire(new URL('../mobile/package.json', import.meta.url));
const { resolveProfile, PROFILES } = require('./config/profile.js');
const appConfig = require('./app.config.js');
const hardening = require('./plugins/withReleaseHardening.js');
const plist = require('@expo/plist').default;
const root = new URL('../mobile/', import.meta.url).pathname;
const appJson = JSON.parse(readFileSync(`${root}app.json`, 'utf8')).expo;
const EMPTY_ENV = {};

/** Environment variables that choose a profile or a dev host; every test starts without them. */
const PROFILE_VARS = [
  'MOPILOT_BUILD_PROFILE',
  'MOPILOT_DEV_HOST',
  'MOPILOT_DEV_CLIENT',
  'MOPILOT_DEVICE_BUILD',
  'MOPILOT_APPLE_TEAM_ID',
  'EXPO_PUBLIC_MOPILOT_DICTATION',
];

function evaluate(env: Record<string, string>) {
  const saved = { ...process.env };
  try {
    for (const name of PROFILE_VARS) delete process.env[name];
    Object.assign(process.env, env);
    return appConfig({ config: structuredClone(appJson) });
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
}

const pluginNames = (out: any) => out.plugins.map((p: unknown) => (Array.isArray(p) ? p[0] : p));
const pluginOptions = (out: any, name: string) => out.plugins.find((p: unknown) => Array.isArray(p) && p[0] === name)?.[1];

test('a build is a store build unless something asks for development, and a store profile refuses every development signal', () => {
  assert.deepEqual(PROFILES, ['development', 'preview', 'production']);
  assert.deepEqual(resolveProfile(EMPTY_ENV, false), { name: 'production', development: false });
  assert.deepEqual(resolveProfile({ MOPILOT_BUILD_PROFILE: '  preview ' }, false), { name: 'preview', development: false });
  assert.deepEqual(resolveProfile({ MOPILOT_BUILD_PROFILE: 'development' }, false), { name: 'development', development: true });
  assert.deepEqual(resolveProfile(EMPTY_ENV, true), { name: 'development', development: true });
  assert.equal(resolveProfile({ MOPILOT_DEVICE_BUILD: '1' }, false).development, true);
  assert.equal(resolveProfile({ MOPILOT_DEV_CLIENT: '1' }, false).development, true);
  assert.equal(resolveProfile({ MOPILOT_DEVICE_BUILD: '0', MOPILOT_DEV_CLIENT: '' }, false).development, false);
  assert.throws(
    () => resolveProfile({ MOPILOT_BUILD_PROFILE: 'staging' }, false),
    /one of development, preview, production, got "staging"/,
  );
  assert.throws(() => resolveProfile({ MOPILOT_BUILD_PROFILE: 'production' }, true), /production build cannot use MOPILOT_DEV_HOST/);
  assert.throws(
    () => resolveProfile({ MOPILOT_BUILD_PROFILE: 'preview', MOPILOT_DEVICE_BUILD: '1', MOPILOT_DEV_CLIENT: '1' }, false),
    /preview build cannot use MOPILOT_DEVICE_BUILD=1 or MOPILOT_DEV_CLIENT=1/,
  );
});

test('the config for a store build carries no dev host, no local-network access and no dev-only permission', () => {
  const out = evaluate({ MOPILOT_BUILD_PROFILE: 'production' });
  const preview = evaluate({ MOPILOT_BUILD_PROFILE: 'preview' });
  assert.deepEqual(preview.ios, out.ios);
  assert.deepEqual(preview.android, out.android);
  // the one entry is a query, not an exception: the schemes the app may ask iOS about (googlegmail, so MoMo's draft card can tell whether Gmail is installed)
  // and the Speech Recognition purpose string every build carries (see the dictation test below)
  assert.deepEqual(
    Object.keys(out.ios.infoPlist).sort(),
    ['LSApplicationQueriesSchemes', 'NSSpeechRecognitionUsageDescription'],
    'no Info.plist exception of any kind',
  );
  assert.deepEqual(out.ios.infoPlist.LSApplicationQueriesSchemes, ['googlegmail']);
  assert.equal(out.extra.devHost, undefined);
  assert.equal(out.extra.devClient, undefined);
  assert.equal(out.extra.development, undefined, 'a store build is not marked as a development one: no developer switches');
  assert.equal(preview.extra.development, undefined);
  assert.equal(evaluate(EMPTY_ENV).extra.development, undefined, 'nor is a build with nothing set');
  assert.deepEqual(out.android.permissions, ['POST_NOTIFICATIONS']);
  assert.ok(out.android.blockedPermissions.includes('android.permission.SYSTEM_ALERT_WINDOW'));
  assert.deepEqual(pluginOptions(out, './plugins/withReleaseHardening'), { name: 'production', development: false });
  assert.equal(pluginOptions(out, 'expo-notifications').mode, 'production');
  assert.equal(out.android.allowBackup, false);
  // the same with nothing set at all: a forgotten variable can only remove access
  assert.deepEqual(evaluate(EMPTY_ENV).ios, out.ios);
  assert.deepEqual(evaluate(EMPTY_ENV).android.blockedPermissions, out.android.blockedPermissions);
});

test('every build carries the Speech Recognition string (the dictation module is linked flag or not), and only a dictating build words the microphone string for dictation', () => {
  const SPEECH = 'Allow MoPilot to turn your speech into text on this iPhone when you dictate.';
  const store = evaluate({ MOPILOT_BUILD_PROFILE: 'production' });
  assert.equal(store.ios.infoPlist.NSSpeechRecognitionUsageDescription, SPEECH, 'App Store Connect refuses a build without it (90683)');
  assert.match(pluginOptions(store, 'expo-audio').microphonePermission, /voice notes that your computer turns into text/);
  for (const value of ['', '0', 'true']) {
    const off = evaluate({ EXPO_PUBLIC_MOPILOT_DICTATION: value });
    assert.equal(off.ios.infoPlist.NSSpeechRecognitionUsageDescription, SPEECH);
    assert.match(pluginOptions(off, 'expo-audio').microphonePermission, /voice notes that your computer turns into text/);
  }
  const on = evaluate({ MOPILOT_BUILD_PROFILE: 'production', EXPO_PUBLIC_MOPILOT_DICTATION: ' 1 ' });
  assert.deepEqual(on.ios.infoPlist, { LSApplicationQueriesSchemes: ['googlegmail'], NSSpeechRecognitionUsageDescription: SPEECH });
  assert.equal(pluginOptions(on, 'expo-audio').microphonePermission, 'Allow MoPilot to hear you when you dictate or record a voice note.');
  assert.equal(pluginOptions(on, 'expo-audio').enableBackgroundPlayback, false, 'the rest of the plugin is as it was');
  const dev = evaluate({ MOPILOT_DEV_HOST: 'http://192.168.1.5:8787', EXPO_PUBLIC_MOPILOT_DICTATION: '1' });
  assert.deepEqual(dev.ios.infoPlist.NSAppTransportSecurity, { NSAllowsLocalNetworking: true });
  assert.equal(dev.ios.infoPlist.NSSpeechRecognitionUsageDescription, SPEECH);
});

test('the config for a development build keeps the dev host exception, and only that', () => {
  const out = evaluate({ MOPILOT_DEV_HOST: 'http://192.168.1.5:8787', MOPILOT_DEV_CLIENT: ' 1 ' });
  assert.deepEqual(out.ios.infoPlist.NSAppTransportSecurity, { NSAllowsLocalNetworking: true });
  assert.match(out.ios.infoPlist.NSLocalNetworkUsageDescription, /development build/);
  assert.equal(out.extra.devHost, 'http://192.168.1.5:8787');
  assert.equal(out.extra.devClient, true);
  assert.equal(out.extra.development, true, 'the developer switches are for this build');
  assert.equal(out.android.blockedPermissions.includes('android.permission.SYSTEM_ALERT_WINDOW'), false);
  assert.deepEqual(pluginOptions(out, './plugins/withReleaseHardening'), { name: 'development', development: true });
  assert.equal(pluginOptions(out, 'expo-notifications').mode, 'development');
  assert.throws(
    () => evaluate({ MOPILOT_BUILD_PROFILE: 'production', MOPILOT_DEV_HOST: 'http://localhost:8787' }),
    /production build cannot use/,
  );
});

test('every store build has the same privacy manifest, the plugin that removes the dev access runs first, and the unused modules are switched off', () => {
  for (const profile of ['preview', 'production']) {
    const out = evaluate({ MOPILOT_BUILD_PROFILE: profile });
    assert.deepEqual(out.ios.privacyManifests, require('./config/privacy.js').privacyManifests);
    assert.equal(pluginNames(out)[0], './plugins/withReleaseHardening');
  }
  assert.equal(pluginOptions(appJson, 'expo-audio').enableBackgroundPlayback, false);
  assert.equal(pluginOptions(appJson, 'expo-camera').recordAudioAndroid, false);
  assert.equal(pluginOptions(appJson, 'expo-secure-store').faceIDPermission, false);
});

test('the hardening plugin removes unused background modes everywhere and the dev client access from store builds only', async () => {
  const dev = {
    UIBackgroundModes: ['fetch', 'audio', 'remote-notification'],
    NSBonjourServices: ['_expo._tcp'],
    NSLocalNetworkUsageDescription: 'Expo Dev Launcher',
    NSAppTransportSecurity: { NSAllowsArbitraryLoads: false, NSAllowsLocalNetworking: true },
    CFBundleURLTypes: [{ CFBundleURLSchemes: ['mopilot'] }, { CFBundleURLSchemes: ['exp+mopilot-remote'] }, { CFBundleURLSchemes: [] }],
  };
  const store = hardening.dropDevAccess(hardening.dropBackgroundModes(structuredClone(dev)));
  assert.deepEqual(store, { UIBackgroundModes: ['remote-notification'], CFBundleURLTypes: [{ CFBundleURLSchemes: ['mopilot'] }] });
  assert.deepEqual(hardening.dropBackgroundModes({ UIBackgroundModes: ['fetch'] }), {});
  assert.deepEqual(hardening.dropBackgroundModes({}), {});
  // ATS keeps whatever else a file sets; a type without schemes is dropped too
  assert.deepEqual(hardening.dropDevAccess({ NSAppTransportSecurity: { NSExceptionDomains: {} }, CFBundleURLTypes: [{}] }), {
    NSAppTransportSecurity: { NSExceptionDomains: {} },
    CFBundleURLTypes: [],
  });
  assert.deepEqual(hardening.dropDevAccess({}), {});

  const run = async (profile: { development: boolean }, modResults: unknown) => {
    const out = hardening({ name: 'x', slug: 'x', ios: {} }, profile);
    return (await out.mods.ios.infoPlist({ modRequest: {}, ...out, modResults })).modResults;
  };
  assert.deepEqual((await run({ development: true }, structuredClone(dev))).UIBackgroundModes, ['remote-notification']);
  assert.ok((await run({ development: true }, structuredClone(dev))).NSBonjourServices, 'a development build keeps its discovery');
  assert.equal((await run({ development: false }, structuredClone(dev))).NSBonjourServices, undefined);
  assert.equal(hardening({ name: 'x', slug: 'x' }, { development: true }).mods.android, undefined);

  const manifest = () => ({
    manifest: {
      application: [
        {
          activity: [
            {
              'intent-filter': [
                { data: [{ $: { 'android:scheme': 'mopilot' } }, { $: { 'android:scheme': 'exp+mopilot-remote' } }] },
                { action: [] },
              ],
            },
            { 'intent-filter': [{ data: [{ $: { 'android:scheme': 'exp+only' } }] }] },
            {},
          ],
        },
        {},
      ],
    },
  });
  const cleaned = hardening.dropAndroidDevScheme(manifest()).manifest.application[0].activity;
  assert.deepEqual(cleaned[0]['intent-filter'][0].data, [{ $: { 'android:scheme': 'mopilot' } }]);
  assert.equal(cleaned[0]['intent-filter'].length, 2, 'a filter that keeps a scheme, or never had one, stays');
  assert.deepEqual(cleaned[1]['intent-filter'], [], 'a link filter that only matched the dev scheme is dropped whole');
  assert.deepEqual(hardening.dropAndroidDevScheme({ manifest: {} }), { manifest: {} });
  const out = hardening({ name: 'x', slug: 'x' }, { development: false });
  const result = await out.mods.android.manifest({ modRequest: {}, ...out, modResults: manifest() });
  assert.deepEqual(result.modResults.manifest.application[0].activity[1]['intent-filter'], []);
});

/** Runs Expo prebuild on a scratch copy of the phone app, as the store build does, and returns the folder with ios/ and android/. */
function prebuild(env: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'mopilot-prebuild-'));
  // only the app's own generated folders are left out: a local module keeps its own ios/ folder
  const generated = ['node_modules', 'ios', 'android'].map((name) => `${root}${name}`);
  cpSync(root, dir, { recursive: true, filter: (src) => !generated.includes(src.replace(/\/$/, '')) });
  symlinkSync(`${root}node_modules`, join(dir, 'node_modules'));
  const base = { ...process.env, CI: '1', EXPO_OFFLINE: '1', MOPILOT_APPLE_TEAM_ID: 'TEAM123456' };
  for (const name of PROFILE_VARS) delete (base as Record<string, string | undefined>)[name];
  const run = spawnSync(process.execPath, [join(root, 'node_modules/expo/bin/cli'), 'prebuild', '--no-install'], {
    cwd: dir,
    env: { ...base, MOPILOT_APPLE_TEAM_ID: 'TEAM123456', ...env },
    encoding: 'utf8',
  });
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  return dir;
}

/** A generated plist as plain data (the parser returns objects without a prototype). */
const readPlist = (file: string) => JSON.parse(JSON.stringify(plist.parse(readFileSync(file, 'utf8'))));
const iosProject = (dir: string) => {
  const name = readdirSync(join(dir, 'ios')).find((entry) => entry.endsWith('.xcodeproj'));
  assert.ok(name, 'Expo created the iOS project');
  return name.slice(0, -'.xcodeproj'.length);
};
const infoPlist = (dir: string) => readPlist(join(dir, 'ios', iosProject(dir), 'Info.plist'));
/** Permissions the generated manifest asks for, and the ones it removes from libraries. */
const manifestText = (dir: string) => readFileSync(join(dir, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
function permissions(dir: string) {
  const lines = manifestText(dir).match(/<uses-permission [^>]*>/g) ?? [];
  const name = (line: string) => line.match(/android:name="android\.permission\.(\w+)"/)![1];
  return {
    asked: lines
      .filter((l) => !l.includes('tools:node="remove"'))
      .map(name)
      .sort(),
    removed: lines
      .filter((l) => l.includes('tools:node="remove"'))
      .map(name)
      .sort(),
  };
}

test('prebuild of a build that dictates asks for speech recognition as well, and says dictation in the microphone string', () => {
  const dir = prebuild({ MOPILOT_BUILD_PROFILE: 'production', EXPO_PUBLIC_MOPILOT_DICTATION: '1' });
  try {
    const info = infoPlist(dir);
    assert.deepEqual(
      Object.keys(info)
        .filter((k) => /UsageDescription$/.test(k))
        .sort(),
      ['NSCameraUsageDescription', 'NSMicrophoneUsageDescription', 'NSPhotoLibraryUsageDescription', 'NSSpeechRecognitionUsageDescription'],
    );
    assert.match(info.NSMicrophoneUsageDescription, /dictate/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('prebuild of a store build asks for exactly the camera, photos, microphone and speech recognition (the linked dictation module), with nothing for development', () => {
  const dir = prebuild({ MOPILOT_BUILD_PROFILE: 'production' });
  try {
    const info = infoPlist(dir);
    const strings = Object.keys(info).filter((k) => /UsageDescription$/.test(k));
    assert.deepEqual(strings.sort(), [
      'NSCameraUsageDescription',
      'NSMicrophoneUsageDescription',
      'NSPhotoLibraryUsageDescription',
      'NSSpeechRecognitionUsageDescription',
    ]);
    // the system picker needs no permission: the string is there because the picker's code names the photo library, and App Store Connect refuses a build without it; nothing is ever saved to the library
    assert.match(info.NSPhotoLibraryUsageDescription, /photos and videos you choose/);
    assert.equal('NSPhotoLibraryAddUsageDescription' in info, false);
    // the Live Activity: declared by the app, with the App Group its module writes; the widget is an iPhone-only extension signed with the shared groups
    assert.equal(info.NSSupportsLiveActivities, true);
    assert.equal(info.MPAppGroup, `group.${edition.iosId}`);
    const xcodeProject = readFileSync(join(dir, 'ios', `${iosProject(dir)}.xcodeproj`, 'project.pbxproj'), 'utf8');
    assert.match(xcodeProject, /LiveActivityExtension\.appex/);
    assert.ok(xcodeProject.includes(`PRODUCT_BUNDLE_IDENTIFIER = "${edition.iosId}.live-activity"`));
    const widget = readPlist(join(dir, 'ios/LiveActivityExtension/LiveActivityExtension.entitlements'));
    assert.deepEqual(widget['com.apple.security.application-groups'], [`group.${edition.iosId}`]);
    assert.equal(
      readPlist(join(dir, 'ios/LiveActivityExtension/LiveActivityExtension-Info.plist')).NSExtension.NSExtensionPointIdentifier,
      'com.apple.widgetkit-extension',
    );
    // the module's Swift reaches the pod build through autolinking (see modules/mopilot-live-activity)
    assert.ok(readFileSync(join(dir, 'ios/LiveActivityExtension/ActivityAttributes.swift'), 'utf8').includes('MoPilotActivityAttributes'));
    for (const key of [
      'NSAppTransportSecurity',
      'NSBonjourServices',
      'UIBackgroundModes',
      'NSLocalNetworkUsageDescription',
      'NSFaceIDUsageDescription',
    ]) {
      assert.equal(key in info, false, key);
    }
    assert.deepEqual(
      info.CFBundleURLTypes.flatMap((t: { CFBundleURLSchemes: string[] }) => t.CFBundleURLSchemes),
      [edition.scheme, edition.iosId],
    );
    assert.equal(info.ITSAppUsesNonExemptEncryption, undefined, "the export declaration is the owner's to make");
    const entitlements = readPlist(join(dir, 'ios', iosProject(dir), `${iosProject(dir)}.entitlements`));
    assert.equal(entitlements['aps-environment'], 'production');
    assert.deepEqual(Object.keys(entitlements).sort(), [
      'aps-environment',
      'com.apple.developer.usernotifications.time-sensitive',
      'com.apple.security.application-groups',
      'keychain-access-groups',
    ]);

    const { asked, removed } = permissions(dir);
    // WRITE_EXTERNAL_STORAGE is expo-image-picker's, limited to Android 12 and older, where its camera needs it
    assert.deepEqual(asked, ['CAMERA', 'INTERNET', 'POST_NOTIFICATIONS', 'RECORD_AUDIO', 'VIBRATE', 'WRITE_EXTERNAL_STORAGE']);
    assert.match(manifestText(dir), /WRITE_EXTERNAL_STORAGE"[^>]*android:maxSdkVersion="32"/);
    assert.ok(
      removed.includes('SYSTEM_ALERT_WINDOW') && removed.includes('READ_EXTERNAL_STORAGE') && removed.includes('MODIFY_AUDIO_SETTINGS'),
    );
    // photos come from the system picker: no permission that reads them is in the Android build
    for (const name of [
      'READ_MEDIA_IMAGES',
      'READ_MEDIA_VIDEO',
      'READ_MEDIA_AUDIO',
      'READ_MEDIA_VISUAL_USER_SELECTED',
      'ACCESS_MEDIA_LOCATION',
    ]) {
      assert.ok(removed.includes(name), name);
    }
    const manifest = manifestText(dir);
    assert.doesNotMatch(manifest, /requestLegacyExternalStorage/);
    assert.doesNotMatch(manifest, /exp\+/);
    assert.match(manifest, /android:allowBackup="false"/);
    assert.doesNotMatch(manifest, /AudioControlsService|usesCleartextTraffic/);

    const app = readPlist(join(dir, 'ios', iosProject(dir), 'PrivacyInfo.xcprivacy'));
    assert.equal(app.NSPrivacyTracking, false);
    assert.deepEqual(app.NSPrivacyAccessedAPITypes, require('./config/privacy.js').accessedApis);
    const extension = readPlist(join(dir, 'ios/NotificationServiceExtension/PrivacyInfo.xcprivacy'));
    assert.deepEqual(extension, require('./config/privacy.js').extensionManifest);
    const project = readFileSync(join(dir, 'ios', `${iosProject(dir)}.xcodeproj`, 'project.pbxproj'), 'utf8');
    assert.match(project, /PrivacyInfo\.xcprivacy in Resources/);
    // iPhone only, app and extension alike: Apple then asks for no iPad screenshots
    assert.deepEqual([...new Set([...project.matchAll(/TARGETED_DEVICE_FAMILY = (\S+);/g)].map((m) => m[1]))], ['"1"']);
    assert.equal(appJson.ios.supportsTablet, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('prebuild of a development build keeps the dev host exception and the dev client discovery', () => {
  const dir = prebuild({ MOPILOT_DEV_HOST: 'http://192.168.1.5:8787' });
  try {
    const info = infoPlist(dir);
    assert.deepEqual(info.NSAppTransportSecurity, { NSAllowsLocalNetworking: true });
    assert.deepEqual(info.NSBonjourServices, ['_expo._tcp']);
    assert.ok(permissions(dir).asked.includes('SYSTEM_ALERT_WINDOW'));
    assert.equal('UIBackgroundModes' in info, false, 'no profile keeps modes the app never uses');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
