// The shortcuts phone target: off unless asked for, refused without the share target, and its App Intents compiled into the app target with the share inbox's and the widget files' readers. Neither intent can talk to anything, and sending needs the phone unlocked.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const require = createRequire(new URL('../mobile/package.json', import.meta.url));
const { resolveIdentifiers } = require('./config/identifiers.js');
const { phoneTargets, discover } = require('./config/phoneTargets.js');
const plugin = require('./plugins/withShortcuts.js');
const appConfig = require('./app.config.js');
const xcode = require('xcode');
const fixture = new URL('./fixtures/mobile/template.pbxproj', import.meta.url).pathname;

const ids = resolveIdentifiers({ MOPILOT_APPLE_TEAM_ID: 'TEAM123456' });
const parsed = () => {
  const project = xcode.project(fixture);
  project.parseSync();
  return project;
};

test('off unless asked for, never in a free-account device build, and refused without the share target', () => {
  const only = discover().filter((t: any) => t.name === 'shortcuts');
  assert.equal(only[0].env, 'MOPILOT_PHONE_SHORTCUTS');
  assert.deepEqual(phoneTargets({}, ids, only), { plugins: [], extra: {} });
  assert.deepEqual(phoneTargets({ MOPILOT_PHONE_SHORTCUTS: '1' }, { ...ids, deviceBuild: true }, only), { plugins: [], extra: {} });
  for (const env of [{ MOPILOT_PHONE_SHORTCUTS: '1' }, { MOPILOT_PHONE_SHORTCUTS: '1', MOPILOT_PHONE_SHARE: '0' }])
    assert.throws(() => phoneTargets(env, ids, only), /needs MOPILOT_PHONE_SHARE=1/);
  const on = phoneTargets({ MOPILOT_PHONE_SHORTCUTS: '1', MOPILOT_PHONE_SHARE: ' 1 ' }, ids, only);
  assert.deepEqual(on.plugins, [['./plugins/withShortcuts', ids]]);
  assert.equal(on.extra.phoneTargets.shortcuts, true);
});

test('the app config refuses the shortcuts alone and carries them with the share target', () => {
  const base = require('./app.json').expo;
  const held = [process.env.MOPILOT_PHONE_SHARE, process.env.MOPILOT_PHONE_SHORTCUTS];
  try {
    delete process.env.MOPILOT_PHONE_SHARE;
    process.env.MOPILOT_PHONE_SHORTCUTS = '1';
    assert.throws(() => appConfig({ config: base }), /needs MOPILOT_PHONE_SHARE=1/);
    process.env.MOPILOT_PHONE_SHARE = '1';
    const on = appConfig({ config: base });
    assert.ok(JSON.stringify(on.plugins).includes('withShortcuts'));
    assert.deepEqual([on.extra.phoneTargets.share, on.extra.phoneTargets.shortcuts], [true, true]);
  } finally {
    for (const [i, name] of ['MOPILOT_PHONE_SHARE', 'MOPILOT_PHONE_SHORTCUTS'].entries()) {
      if (held[i] === undefined) delete process.env[name];
      else process.env[name] = held[i];
    }
  }
});

test('the intents join the app target itself, where iOS looks for them, once and with no new target', () => {
  const project = parsed();
  const before = Object.keys(project.pbxNativeTargetSection()).length;
  plugin.addToApp(project);
  plugin.addToApp(project);
  assert.equal(Object.keys(project.pbxNativeTargetSection()).length, before);
  const [uuid] = Object.entries<any>(project.pbxNativeTargetSection()).find(([, t]) =>
    t.productType?.includes('product-type.application'),
  )!;
  const compiled = project.pbxSourcesBuildPhaseObj(uuid).files.map((f: any) => f.comment.replace(' in Sources', ''));
  for (const source of plugin.SOURCES) assert.equal(compiled.filter((name: string) => name === source).length, 1, source);
  const out = project.writeSync();
  assert.ok(out.includes(`${plugin.DIR}/MoPilotShortcuts.swift`));
});

test('no intent has network code or the Sodium pod, and sending needs the phone unlocked and says when it sends', () => {
  const root = mkdtempSync(join(tmpdir(), 'shortcut-files-'));
  try {
    plugin.writeShortcutFiles(root);
    for (const name of plugin.SOURCES) {
      const source = readFileSync(join(root, plugin.DIR, name), 'utf8');
      assert.doesNotMatch(source, /URLSession|NWConnection|import Network|import Sodium|SecItemAdd|SecItemUpdate/, name);
    }
    const intents = readFileSync(join(root, plugin.DIR, 'MoPilotShortcuts.swift'), 'utf8');
    const send = intents.slice(intents.indexOf('struct SendToChatIntent'), intents.indexOf('struct WhatNeedsMeIntent'));
    assert.match(send, /authenticationPolicy: IntentAuthenticationPolicy = \.requiresLocalDeviceAuthentication/);
    assert.match(send, /It's sent when MoPilot is open\./);
    assert.doesNotMatch(send, /openAppWhenRun/);
    assert.match(intents, /struct MoPilotShortcuts: AppShortcutsProvider/);
    // a chat's title is never handed to the system's index through a phrase
    assert.doesNotMatch(intents, /\\\(\\\.\$chat\) (in|with) \\\(\.applicationName\)|updateAppShortcutParameters/);
  } finally {
    rmSync(root, { recursive: true });
  }
});

test('the plugin writes the app’s files and names the App Group', async () => {
  const root = mkdtempSync(join(tmpdir(), 'shortcut-plugin-'));
  try {
    const config = plugin({ name: 'MoPilot', slug: 'm' }, ids);
    const info = await config.mods.ios.infoPlist({ ...config, modResults: {}, modRequest: {} });
    assert.equal(info.modResults.MPAppGroup, ids.appGroup);
    await config.mods.ios.dangerous({ ...config, modResults: {}, modRequest: { platformProjectRoot: root } });
    for (const name of plugin.SOURCES) assert.ok(existsSync(join(root, plugin.DIR, name)), name);
    const result = await config.mods.ios.xcodeproj({ ...config, modResults: parsed(), modRequest: {} });
    assert.ok(result.modResults.writeSync().includes(plugin.DIR));
  } finally {
    rmSync(root, { recursive: true });
  }
});
