// The widgets phone target: off unless asked for, its identifiers, Info.plist, entitlements, Sodium pod and build settings, the notification extension's added sources and condition, and the written files. A build without it leaves that extension as it was.
import edition from '../mobile/config/edition.json' with { type: 'json' };
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const require = createRequire(new URL('../mobile/package.json', import.meta.url));
const { resolveIdentifiers } = require('./config/identifiers.js');
const { phoneTargets, discover } = require('./config/phoneTargets.js');
const files = require('./plugins/widgetsFiles.js');
const plugin = require('./plugins/withStatusWidgets.js');
const nsePlugin = require('./plugins/withNotificationServiceExtension.js');
const livePlugin = require('./plugins/withLiveActivity.js');
const xcode = require('xcode');
const plist = require('@expo/plist').default;
const fixture = new URL('./fixtures/mobile/template.pbxproj', import.meta.url).pathname;

const ids = resolveIdentifiers({ MOPILOT_APPLE_TEAM_ID: 'TEAM123456' });
const parsed = () => {
  const project = xcode.project(fixture);
  project.parseSync();
  return project;
};
/** The sources one target compiles, and its configurations' settings. */
function targetOf(project: any, name: string) {
  const [uuid, target] = Object.entries<any>(project.pbxNativeTargetSection()).find(([, t]) => t.name?.replace(/"/g, '') === name)!;
  const sources = project.pbxSourcesBuildPhaseObj(uuid).files.map((f: any) => f.comment.replace(' in Sources', ''));
  const settings = project
    .pbxXCConfigurationList()
    [target.buildConfigurationList].buildConfigurations.map((c: any) => project.pbxXCBuildConfigurationSection()[c.value].buildSettings);
  return { sources, settings };
}

test('the widgets are a target of their own, off unless asked for and never in a free-account device build', () => {
  const only = discover().filter((t: any) => t.name === 'widgets');
  assert.equal(only[0].env, 'MOPILOT_PHONE_WIDGETS');
  assert.deepEqual(phoneTargets({}, ids, only), { plugins: [], extra: {} });
  assert.deepEqual(phoneTargets({ MOPILOT_PHONE_WIDGETS: '1' }, { ...ids, deviceBuild: true }, only), { plugins: [], extra: {} });
  const on = phoneTargets({ MOPILOT_PHONE_WIDGETS: '1' }, ids, only);
  assert.deepEqual(on.plugins, [['./plugins/withStatusWidgets', ids]]);
  assert.deepEqual(on.extra, { phoneTargets: { widgets: true }, appGroup: `group.${edition.iosId}` });
});

test('the Info.plist, groups, pod and settings of the widget target', () => {
  const info = plist.parse(files.infoPlist(ids));
  assert.equal(info.NSExtension.NSExtensionPointIdentifier, 'com.apple.widgetkit-extension');
  assert.equal(info.MPKeychainService, 'mopilot-push');
  assert.equal(info.MPAppGroup, `group.${edition.iosId}`);
  assert.equal('ITSAppUsesNonExemptEncryption' in info, false);
  assert.deepEqual(files.entitlementsPlist(ids)['keychain-access-groups'], [`$(AppIdentifierPrefix)${edition.iosId}.shared`]);
  assert.match(files.podfileBlock(ids), /target 'StatusWidgetsExtension' do[\s\S]*pod 'Sodium'/);
  const s = files.buildSettings(ids, '1.2.3', '7');
  assert.equal(s.PRODUCT_BUNDLE_IDENTIFIER, `${edition.iosId}.widgets`);
  assert.notEqual(s.PRODUCT_BUNDLE_IDENTIFIER, ids.widgetBundleId);
  assert.equal(s.CODE_SIGN_ENTITLEMENTS, '"StatusWidgetsExtension/StatusWidgetsExtension.entitlements"');
  assert.equal(s.IPHONEOS_DEPLOYMENT_TARGET, '16.4');
  assert.equal(s.APPLICATION_EXTENSION_API_ONLY, 'YES');
  assert.equal(s.CURRENT_PROJECT_VERSION, '"7"');
});

test('the widget reads only: no network and no write of the keychain or of any file', () => {
  const dir = new URL('../mobile/plugins/Widgets/', import.meta.url);
  for (const name of plugin.SOURCES.filter((s: string) => s !== 'SealedTitle.swift')) {
    const source = readFileSync(new URL(name, dir), 'utf8');
    assert.doesNotMatch(source, /URLSession|NWConnection|SecItemAdd|SecItemUpdate|SecItemDelete/, name);
    assert.doesNotMatch(source, /policy: \.never/, name);
  }
});

test('without the target the notification extension is as it was; with it, it compiles the record and the condition, whichever plugin ran first', () => {
  const plain = parsed();
  nsePlugin.addExtensionTarget(plain, ids, '1.0.0');
  const before = targetOf(plain, ids.extensionName);
  assert.deepEqual(before.sources, ['NotificationService.swift', 'SealedTitle.swift']);
  assert.ok(before.settings.every((s: any) => !s.SWIFT_ACTIVE_COMPILATION_CONDITIONS));
  const swift = readFileSync(new URL('../mobile/plugins/NotificationService.swift', import.meta.url), 'utf8');
  assert.match(swift, /#if MOPILOT_WIDGETS\n[^#]*WidgetPush\.take\(request\.content\.userInfo\)\n\s*#endif/);
  assert.equal(swift.match(/Widget/g)!.length, swift.match(/#if MOPILOT_WIDGETS[\s\S]*?#endif/)![0].match(/Widget/g)!.length);

  for (const nseFirst of [true, false]) {
    const project = parsed();
    if (nseFirst) nsePlugin.addExtensionTarget(project, ids, '1.0.0', '3');
    plugin.extendNotificationService(project, ids, '1.0.0', '3');
    plugin.addStatusTarget(project, ids, '1.0.0', '3');
    nsePlugin.addExtensionTarget(project, ids, '1.0.0', '3');
    livePlugin.addWidgetTarget(project, ids, '1.0.0', '3');
    plugin.extendNotificationService(project, ids, '1.0.0', '3');
    const count = Object.keys(project.pbxNativeTargetSection()).length;
    plugin.addStatusTarget(project, ids, '1.0.0', '3');
    assert.equal(Object.keys(project.pbxNativeTargetSection()).length, count);
    const nse = targetOf(project, ids.extensionName);
    assert.deepEqual(nse.sources, ['NotificationService.swift', 'SealedTitle.swift', ...plugin.IN_NOTIFICATIONS]);
    assert.ok(nse.settings.every((s: any) => s.SWIFT_ACTIVE_COMPILATION_CONDITIONS === '"$(inherited) MOPILOT_WIDGETS"'));
    assert.deepEqual(targetOf(project, files.NAME).sources, plugin.SOURCES);
    assert.ok(targetOf(project, ids.widgetName).settings.every((s: any) => !s.SWIFT_ACTIVE_COMPILATION_CONDITIONS));
    const out = project.writeSync();
    for (const file of plugin.IN_NOTIFICATIONS) assert.ok(out.includes(`${ids.extensionName}/${file}`), file);
  }
});

test('the plugin writes both targets’ files, appends its pod target once and names the App Group', async () => {
  const root = mkdtempSync(join(tmpdir(), 'widgets-plugin-'));
  try {
    writeFileSync(join(root, 'Podfile'), "target 'MoPilot' do\nend\n");
    const config = plugin({ name: 'MoPilot', slug: 'm', ios: { buildNumber: '4' } }, ids);
    const info = await config.mods.ios.infoPlist({ ...config, modResults: {}, modRequest: {} });
    assert.equal(info.modResults.MPAppGroup, ids.appGroup);
    for (let i = 0; i < 2; i++) await config.mods.ios.dangerous({ ...config, modResults: {}, modRequest: { platformProjectRoot: root } });
    for (const name of [...plugin.SOURCES, `${files.NAME}-Info.plist`, `${files.NAME}.entitlements`, 'PrivacyInfo.xcprivacy'])
      assert.ok(existsSync(join(root, files.NAME, name)), name);
    for (const name of plugin.IN_NOTIFICATIONS) assert.ok(existsSync(join(root, ids.extensionName, name)), name);
    assert.equal(readFileSync(join(root, 'Podfile'), 'utf8').match(/target 'StatusWidgetsExtension'/g)!.length, 1);
    for (const version of [undefined, '9.9.9']) {
      const result = await config.mods.ios.xcodeproj({ ...config, version, modResults: parsed(), modRequest: {} });
      assert.ok(plugin.findTarget(result.modResults, files.NAME));
    }
  } finally {
    rmSync(root, { recursive: true });
  }
});
