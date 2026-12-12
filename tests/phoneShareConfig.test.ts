// The share extension target and the optional phone targets: off unless asked for, the identifiers, Info.plist, entitlements, build settings, limits equal to the app's, Xcode target and written files.
import edition from '../mobile/config/edition.json' with { type: 'json' };
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import './support/phone/register.ts';
import { MAX_FILE_BYTES, MAX_TEXT } from '../shared/remote/schema.mjs';

const require = createRequire(new URL('../mobile/package.json', import.meta.url));
const { resolveIdentifiers } = require('./config/identifiers.js');
const { phoneTargets, discover } = require('./config/phoneTargets.js');
const files = require('./plugins/shareFiles.js');
const plugin = require('./plugins/withShareExtension.js');
const nsePlugin = require('./plugins/withNotificationServiceExtension.js');
const appConfig = require('./app.config.js');
const xcode = require('xcode');
const plist = require('@expo/plist').default;
const fixture = new URL('./fixtures/mobile/template.pbxproj', import.meta.url).pathname;
const { MAX_FILES } = await import(new URL('../mobile/src/remote/useAttachments.ts', import.meta.url).href);

const ids = resolveIdentifiers({ MOPILOT_APPLE_TEAM_ID: 'TEAM123456' });

test('no optional target is in a build that does not ask for it, nor in a free-account device build', () => {
  assert.deepEqual(phoneTargets({}, ids), { plugins: [], extra: {} });
  assert.deepEqual(phoneTargets({ MOPILOT_PHONE_SHARE: '0' }, ids), { plugins: [], extra: {} });
  assert.deepEqual(phoneTargets({ MOPILOT_PHONE_SHARE: '1' }, { ...ids, deviceBuild: true }), { plugins: [], extra: {} });
  assert.ok(discover().some((t: any) => t.name === 'share'));
});

test('asked for, the share target adds its plugin and tells the app', () => {
  const on = phoneTargets(
    { MOPILOT_PHONE_SHARE: ' 1 ' },
    ids,
    discover().filter((t: any) => t.name === 'share'),
  );
  assert.deepEqual(on.plugins, [['./plugins/withShareExtension', ids]]);
  assert.deepEqual(on.extra, { phoneTargets: { share: true }, appGroup: `group.${edition.iosId}` });
});

test('the app config carries the target only with its variable', () => {
  const base = require('./app.json').expo;
  const held = process.env.MOPILOT_PHONE_SHARE;
  try {
    delete process.env.MOPILOT_PHONE_SHARE;
    const off = appConfig({ config: base });
    assert.equal(off.extra.phoneTargets, undefined);
    assert.ok(!JSON.stringify(off.plugins).includes('withShareExtension'));
    process.env.MOPILOT_PHONE_SHARE = '1';
    const on = appConfig({ config: base });
    assert.deepEqual(on.extra.phoneTargets, { share: true });
    assert.ok(JSON.stringify(on.plugins).includes('withShareExtension'));
  } finally {
    if (held === undefined) delete process.env.MOPILOT_PHONE_SHARE;
    else process.env.MOPILOT_PHONE_SHARE = held;
  }
});

test('the limits written into the extension are the composer’s and the computer’s', () => {
  assert.deepEqual({ ...files.LIMITS }, { maxFiles: MAX_FILES, maxFileBytes: MAX_FILE_BYTES, maxText: MAX_TEXT });
  const swift = files.limitsSwift();
  assert.match(swift, new RegExp(`maxFiles = ${MAX_FILES}\\n`));
  assert.match(swift, new RegExp(`maxFileBytes = ${MAX_FILE_BYTES}\\n`));
  assert.match(swift, new RegExp(`maxText = ${MAX_TEXT}\\n`));
});

test('the Info.plist is a share extension for text, one link and up to ten files, naming the App Group', () => {
  const info = plist.parse(files.infoPlist(ids));
  assert.equal(info.CFBundleDisplayName, 'Send to MoPilot');
  assert.equal(info.NSExtension.NSExtensionPointIdentifier, 'com.apple.share-services');
  assert.equal(info.NSExtension.NSExtensionPrincipalClass, 'ShareViewController');
  assert.deepEqual(
    { ...info.NSExtension.NSExtensionAttributes.NSExtensionActivationRule },
    {
      NSExtensionActivationSupportsText: true,
      NSExtensionActivationSupportsWebURLWithMaxCount: 1,
      NSExtensionActivationSupportsImageWithMaxCount: 10,
      NSExtensionActivationSupportsMovieWithMaxCount: 10,
      NSExtensionActivationSupportsFileWithMaxCount: 10,
      NSExtensionActivationSupportsAttachmentsWithMaxCount: 10,
    },
  );
  assert.equal(info.MPAppGroup, `group.${edition.iosId}`);
  assert.equal('ITSAppUsesNonExemptEncryption' in info, false);
  assert.equal('NSAppTransportSecurity' in info, false);
});

test('the extension holds only the App Group: no keychain group, no network', () => {
  assert.deepEqual(files.entitlementsPlist(ids), { 'com.apple.security.application-groups': [`group.${edition.iosId}`] });
  const dir = new URL('../mobile/plugins/Share/', import.meta.url);
  for (const name of readdirSync(dir))
    assert.doesNotMatch(readFileSync(new URL(name, dir), 'utf8'), /URLSession|NWConnection|SecItem/, name);
});

test('the build settings embed an iPhone extension under its own id, with no pod to link', () => {
  const s = files.buildSettings(ids, '1.2.3', '7');
  assert.equal(s.PRODUCT_BUNDLE_IDENTIFIER, `${edition.iosId}.share`);
  assert.equal(s.CODE_SIGN_ENTITLEMENTS, '"ShareExtension/ShareExtension.entitlements"');
  assert.equal(s.IPHONEOS_DEPLOYMENT_TARGET, '16.4');
  assert.equal(s.APPLICATION_EXTENSION_API_ONLY, 'YES');
  assert.equal(s.MARKETING_VERSION, '"1.2.3"');
  assert.equal(s.CURRENT_PROJECT_VERSION, '"7"');
  assert.equal('OTHER_LDFLAGS' in s, false);
});

test('the target joins the project beside the notification extension, once, with its sources', () => {
  const project = xcode.project(fixture);
  project.parseSync();
  nsePlugin.addExtensionTarget(project, ids, '1.0.0');
  plugin.addShareTarget(project, ids, '1.0.0', '3');
  const count = Object.keys(project.pbxNativeTargetSection()).length;
  plugin.addShareTarget(project, ids, '1.0.0', '3');
  assert.equal(Object.keys(project.pbxNativeTargetSection()).length, count);
  const out = project.writeSync();
  for (const source of plugin.SOURCES) assert.ok(out.includes(`ShareExtension/${source}`) || out.includes(source), source);
});

test('the files are written under ios/ShareExtension and the plugin runs its mods', async () => {
  const root = mkdtempSync(join(tmpdir(), 'share-plugin-'));
  try {
    const config = plugin({ name: 'MoPilot', slug: 'm', ios: { buildNumber: '4' } }, ids);
    const info = await config.mods.ios.infoPlist({ ...config, modResults: {}, modRequest: {} });
    assert.equal(info.modResults.MPAppGroup, ids.appGroup);
    await config.mods.ios.dangerous({ ...config, modResults: {}, modRequest: { platformProjectRoot: root } });
    for (const name of [...plugin.SOURCES, 'ShareExtension-Info.plist', 'ShareExtension.entitlements', 'PrivacyInfo.xcprivacy'])
      assert.ok(existsSync(join(root, 'ShareExtension', name)), name);
    const privacy = plist.parse(readFileSync(join(root, 'ShareExtension', 'PrivacyInfo.xcprivacy'), 'utf8'));
    assert.equal(privacy.NSPrivacyTracking, false);
    for (const version of [undefined, '9.9.9']) {
      const project = xcode.project(fixture);
      project.parseSync();
      const result = await config.mods.ios.xcodeproj({ ...config, version, modResults: project, modRequest: {} });
      assert.ok(plugin.addShareTarget(result.modResults, ids, '1.0.0'));
    }
  } finally {
    rmSync(root, { recursive: true });
  }
});
