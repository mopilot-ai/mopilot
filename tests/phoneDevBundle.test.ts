// The development device build's pushed JavaScript bundle: the fingerprint, the AppDelegate plugin and its gate (a store build has no trace of it), the push script, and what About shows.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

const require = createRequire(new URL('../mobile/package.json', import.meta.url));
const appConfig = require('./app.config.js');
const withDevBundle = require('./plugins/withDevBundle.js');
const { nativeFingerprint } = require('./config/devBundleFingerprint.js');
const push = await import('../mobile/scripts/push-dev-bundle.mjs');
const versionPath = '../mobile/src/appVersion.ts';
const { displayVersion, isPushedBundle, scriptUrlOf } = await import(versionPath);
const runningScriptPath = '../mobile/src/platform/runningScript.ts';
const { runningScript } = await import(runningScriptPath);
const root = new URL('../mobile/', import.meta.url).pathname;
const appJson = JSON.parse(readFileSync(`${root}app.json`, 'utf8')).expo;

const PROFILE_VARS = ['MOPILOT_BUILD_PROFILE', 'MOPILOT_DEV_HOST', 'MOPILOT_DEV_CLIENT', 'MOPILOT_DEVICE_BUILD', 'MOPILOT_APPLE_TEAM_ID'];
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

/** A scratch mobile/ folder with the files the fingerprint reads. */
function scratch() {
  const dir = mkdtempSync(join(tmpdir(), 'dev-bundle-fp-'));
  for (const folder of ['modules/a/ios', 'modules/a/node_modules/x', 'plugins', 'patches'])
    mkdirSync(join(dir, folder), { recursive: true });
  writeFileSync(join(dir, 'package-lock.json'), '{}');
  writeFileSync(join(dir, 'app.json'), '{}');
  writeFileSync(join(dir, 'modules/a/ios/A.swift'), 'native');
  writeFileSync(join(dir, 'modules/a/index.ts'), 'js');
  writeFileSync(join(dir, 'plugins/p.js'), 'plugin');
  return dir;
}

test('the fingerprint follows the native build and ignores JavaScript sources and nested node_modules', () => {
  const dir = scratch();
  try {
    const base = nativeFingerprint(dir);
    assert.match(base, /^[0-9a-f]{32}$/);
    assert.equal(nativeFingerprint(dir), base, 'stable');
    writeFileSync(join(dir, 'modules/a/index.ts'), 'changed js');
    writeFileSync(join(dir, 'modules/a/README.md'), 'doc');
    writeFileSync(join(dir, 'modules/a/node_modules/x/n.swift'), 'dependency');
    assert.equal(nativeFingerprint(dir), base, 'a JS change is what a pushed bundle carries');
    for (const [file, text] of [
      ['package-lock.json', '{"a":1}'],
      ['modules/a/ios/A.swift', 'native2'],
      ['plugins/p.js', 'plugin2'],
      ['app.json', '{"a":1}'],
    ]) {
      const before = nativeFingerprint(dir);
      writeFileSync(join(dir, file), text);
      assert.notEqual(nativeFingerprint(dir), before, file);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  assert.match(nativeFingerprint(root), /^[0-9a-f]{32}$/, 'the real app folder');
});

test('only a development device build gets the plugin: a store build, a development build and a bare device flag do not', () => {
  const name = './plugins/withDevBundle';
  assert.ok(pluginNames(evaluate({ MOPILOT_BUILD_PROFILE: 'development', MOPILOT_DEVICE_BUILD: '1' })).includes(name));
  assert.ok(pluginNames(evaluate({ MOPILOT_DEVICE_BUILD: '1' })).includes(name), 'the device flag alone means a development profile');
  const given = evaluate({ MOPILOT_BUILD_PROFILE: 'development', MOPILOT_DEVICE_BUILD: '1' }).plugins.find(
    (p: unknown) => Array.isArray(p) && p[0] === name,
  )[1];
  assert.equal(given.fingerprint, nativeFingerprint(root));
  for (const env of [
    { MOPILOT_BUILD_PROFILE: 'production' } as Record<string, string>,
    { MOPILOT_BUILD_PROFILE: 'preview' },
    {},
    { MOPILOT_BUILD_PROFILE: 'development' },
    { MOPILOT_DEV_HOST: 'http://192.168.1.5:8787', MOPILOT_DEV_CLIENT: '1' },
  ]) {
    const text = JSON.stringify(evaluate(env));
    assert.equal(pluginNames(evaluate(env)).includes(name), false, JSON.stringify(env));
    for (const feature of ['withDevBundle', 'dev-bundle', 'MoPilotNativeFingerprint', 'MoPilotDevBundle', 'PUSHED_COMMIT'])
      assert.equal(text.includes(feature), false, `${feature} is absent from ${JSON.stringify(env)}`);
  }
});

const SWIFT = readFileSync(new URL('./fixtures/mobile/AppDelegate.swift', import.meta.url), 'utf8');

test('the AppDelegate patch swaps the release branch only, once, and refuses a file it does not know', () => {
  const patched = withDevBundle.patchAppDelegate(SWIFT);
  assert.match(patched, /return MoPilotDevBundle\.url \?\? Bundle\.main\.url\(forResource: "main", withExtension: "jsbundle"\)/);
  assert.match(patched, /#if DEBUG\n\s+return RCTBundleURLProvider/, 'the debug branch is untouched');
  assert.match(patched, /RCTContentDidAppearNotification/);
  assert.match(patched, /forInfoDictionaryKey: "MoPilotNativeFingerprint"/);
  assert.equal(withDevBundle.patchAppDelegate(patched), patched, 'idempotent');
  assert.throws(() => withDevBundle.patchAppDelegate('class A {}'), /release branch of bundleURL\(\) .* changed/);
});

test('the plugin writes the fingerprint into Info.plist and patches the AppDelegate through its mods', async () => {
  const out = withDevBundle({ name: 'x', slug: 'x' }, { fingerprint: 'abc' });
  const info = await out.mods.ios.infoPlist({ modRequest: {}, ...out, modResults: {} });
  assert.deepEqual(info.modResults, { [withDevBundle.PLIST_KEY]: 'abc' });
  const delegate = await out.mods.ios.appDelegate({ modRequest: {}, ...out, modResults: { contents: SWIFT, language: 'swift' } });
  assert.ok(delegate.modResults.contents.includes('MoPilotDevBundle'));
});

/** Runs Expo prebuild on a scratch copy of the phone app and returns the generated AppDelegate.swift and Info.plist text. */
function prebuild(env: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'mopilot-devbundle-prebuild-'));
  const generated = ['node_modules', 'ios', 'android'].map((name) => `${root}${name}`);
  cpSync(root, dir, { recursive: true, filter: (src) => !generated.includes(src.replace(/\/$/, '')) });
  symlinkSync(`${root}node_modules`, join(dir, 'node_modules'));
  const base: Record<string, string | undefined> = { ...process.env, CI: '1', EXPO_OFFLINE: '1', MOPILOT_APPLE_TEAM_ID: 'TEAM123456' };
  for (const name of PROFILE_VARS) delete base[name];
  const run = spawnSync(process.execPath, [join(root, 'node_modules/expo/bin/cli'), 'prebuild', '--platform', 'ios', '--no-install'], {
    cwd: dir,
    env: { ...base, ...env } as NodeJS.ProcessEnv,
    encoding: 'utf8',
  });
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  const project = readdirSync(join(dir, 'ios'))
    .find((entry) => entry.endsWith('.xcodeproj'))!
    .replace(/\.xcodeproj$/, '');
  const read = (file: string) => readFileSync(join(dir, 'ios', project, file), 'utf8');
  return { swift: read('AppDelegate.swift'), info: read('Info.plist'), dir };
}

test('prebuild: a store build and a plain development build keep the generated Swift as Expo wrote it, a development device build gets the loader', () => {
  const results = [
    { env: { MOPILOT_BUILD_PROFILE: 'production' } as Record<string, string>, on: false },
    { env: { MOPILOT_BUILD_PROFILE: 'development', MOPILOT_DEV_HOST: 'http://192.168.1.5:8787' }, on: false },
    { env: { MOPILOT_BUILD_PROFILE: 'development', MOPILOT_DEVICE_BUILD: '1' }, on: true },
  ].map((c) => ({ ...c, ...prebuild(c.env) }));
  try {
    for (const r of results) {
      assert.equal(r.swift.includes('MoPilotDevBundle'), r.on, JSON.stringify(r.env));
      assert.equal(r.swift.includes('dev-bundle'), r.on, JSON.stringify(r.env));
      assert.equal(r.info.includes('MoPilotNativeFingerprint'), r.on, JSON.stringify(r.env));
      if (!r.on) assert.equal(r.swift, SWIFT, 'the Swift is exactly what Expo generates');
    }
  } finally {
    for (const r of results) rmSync(r.dir, { recursive: true, force: true });
  }
});

test('the push script refuses any app that is not a development build, and needs exactly one target', () => {
  assert.equal(push.isDevBundleId('ai.mopilot.phone.devtest'), true);
  assert.equal(push.isDevBundleId('ai.mopilot.phone.dev'), true);
  for (const id of ['ai.mopilot.phone', 'ai.mopilot.phone.devtest.x', 'devtest', 'ai.mopilot.phone.devtest; rm', 'ai.mopilot.phone.prod'])
    assert.equal(push.isDevBundleId(id), false, id);
  assert.deepEqual(push.parseArgs(['--device', 'U', '--dry-run']), {
    device: 'U',
    simulator: undefined,
    bundleId: push.DEFAULT_BUNDLE_ID,
    dryRun: true,
  });
  assert.equal(push.parseArgs(['--simulator', 'S', '--bundle-id', 'x.y.dev']).bundleId, 'x.y.dev');
  assert.throws(() => push.parseArgs(['--device', 'U', '--bundle-id', 'ai.mopilot.phone']), /only an id ending in \.devtest or \.dev/);
  assert.throws(() => push.parseArgs([]), /exactly one of/);
  assert.throws(() => push.parseArgs(['--device', 'U', '--simulator', 'S']), /exactly one of/);
  assert.throws(() => push.parseArgs(['--device']), /needs a value/);
  assert.throws(() => push.parseArgs(['--device', '--dry-run']), /needs a value/);
  assert.throws(() => push.parseArgs(['--nope']), /unknown argument/);
});

test('the commands bundle like Xcode Release and deliver to the device or the simulator container', () => {
  const [bundle, compile] = push.buildCommands({ mobileDir: '/m', work: '/w', expoCli: '/cli.js', hermesc: '/hermesc', node: '/node' });
  assert.deepEqual(bundle.args.slice(0, 2), ['/cli.js', 'export:embed']);
  for (const flag of ['--dev false', '--reset-cache', '--minify false', '--platform ios', '--assets-dest /w/out'])
    assert.ok(bundle.args.join(' ').includes(flag), flag);
  assert.equal(compile.cmd, '/hermesc');
  assert.deepEqual(compile.args.slice(0, 3), ['-emit-binary', '-max-diagnostic-width=80', '-O']);
  assert.ok(compile.args.join(' ').endsWith('-out /w/out/main.jsbundle /w/raw.jsbundle'));

  const device = push.deliverCommands(push.parseArgs(['--device', 'UDID']), '/w/out');
  assert.equal(
    device[0].args.join(' '),
    'devicectl device copy to --device UDID --domain-type appDataContainer --domain-identifier ai.mopilot.phone.devtest --source /w/out --destination Documents/dev-bundle --remove-existing-content true',
  );
  assert.equal(device[1].args.join(' '), 'devicectl device process launch --device UDID --terminate-existing ai.mopilot.phone.devtest');
  const sim = push.deliverCommands(push.parseArgs(['--simulator', 'SIM']), '/w/out');
  assert.equal(sim[0].tolerateFailure, true, 'the app may not be running');
  assert.match(sim[1].args[1]!, /get_app_container/);
  assert.deepEqual(sim[1].args.slice(2), ['SIM', 'ai.mopilot.phone.devtest', '/w/out']);
  assert.equal(sim[2].args.join(' '), 'simctl launch SIM ai.mopilot.phone.devtest');
  assert.deepEqual(push.stampOf({ commit: 'c', fingerprint: 'f', now: new Date(0) }), {
    commit: 'c',
    time: '1970-01-01T00:00:00.000Z',
    fingerprint: 'f',
  });
});

test('a dry run prints the commands and runs nothing; a real run builds, stamps, delivers and cleans up', () => {
  const lines: string[] = [];
  const ran: string[] = [];
  assert.equal(
    push.main(['--device', 'U', '--dry-run'], {
      log: (l: string) => lines.push(l),
      run: () => assert.fail('dry run runs nothing'),
      commit: 'abc1234',
    }),
    0,
  );
  assert.match(lines[0], /^stamp: \{"commit":"abc1234",/);
  assert.equal(lines.length, 5);
  assert.ok(lines.some((l) => l.includes('devicectl device copy to') && l.includes('Documents/dev-bundle')));
  assert.ok(lines.some((l) => l.includes('export:embed')));
  assert.ok(lines.some((l) => l.includes('"$0"') && l.includes('get_app_container')) === false, 'a device push has no simulator step');

  let out = '';
  const log = (l: string) => lines.push(l);
  let envSeen: NodeJS.ProcessEnv = {};
  const run = (cmd: string, args: string[], env: NodeJS.ProcessEnv) => {
    ran.push(`${cmd} ${args[0]}`);
    envSeen = env;
    if (args[0] === 'devicectl' && args[2] === 'copy') out = readFileSync(`${args[args.indexOf('--source') + 1]}/stamp.json`, 'utf8');
    return 0;
  };
  assert.equal(push.main(['--device', 'U'], { log, run, commit: 'abc1234' }), 0);
  assert.equal(JSON.parse(out).commit, 'abc1234');
  assert.equal(JSON.parse(out).fingerprint, nativeFingerprint(root));
  assert.equal(envSeen.EXPO_PUBLIC_MOPILOT_PUSHED_COMMIT, 'abc1234');
  assert.equal(envSeen.NODE_ENV, 'production');
  assert.equal(ran.length, 4);
  assert.ok(lines.at(-1)!.startsWith('pushed abc1234 to ai.mopilot.phone.devtest'));

  // a simulator push tolerates the app not running (terminate fails), but a failing build or launch stops it
  const simRan: string[] = [];
  const terminateFails = (cmd: string, args: string[]) => (simRan.push(`${cmd} ${args[0]} ${args[1]}`), args[1] === 'terminate' ? 1 : 0);
  assert.equal(push.main(['--simulator', 'S'], { log, run: terminateFails, commit: 'c0ffee1' }), 0);
  assert.equal(simRan.length, 5);
  assert.throws(
    () =>
      push.main(['--simulator', 'S'], {
        log,
        run: (_c: string, args: string[]) => (args[0] === 'sh' || args[1] === 'launch' ? 1 : 0),
        commit: 'c0ffee1',
      }),
    /failed: xcrun simctl launch|failed: sh -c/,
  );
  assert.throws(() => push.main(['--device', 'U'], { log, run: () => 1, commit: 'c0ffee1' }), /failed: .*export:embed/);
  assert.throws(
    () => push.main(['--device', 'U'], { log, run: (cmd: string) => (cmd.endsWith('hermesc') ? 1 : 0), commit: 'c0ffee1' }),
    /failed: .*hermesc/,
  );
  assert.throws(() => push.main(['--device', 'U'], { log, run: () => 0, commit: '' }), /no git commit/);
});

test('run as a command it exits 0 on a dry run and 1 with the reason on a refused target', () => {
  const script = join(root, 'scripts/push-dev-bundle.mjs');
  const ok = spawnSync(process.execPath, [script, '--simulator', 'S', '--dry-run'], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /simctl launch S ai\.mopilot\.phone\.devtest/);
  const refused = spawnSync(process.execPath, [script, '--device', 'U', '--bundle-id', 'ai.mopilot.phone'], { encoding: 'utf8' });
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /only an id ending in \.devtest or \.dev/);
  const odd = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', `process.argv[1]=${JSON.stringify(script)};await import(${JSON.stringify(script)}).catch(()=>{})`],
    { encoding: 'utf8' },
  );
  assert.equal(typeof odd.status, 'number');
});

test('About names the commit of the bundle that runs and marks one that came from Documents', () => {
  const constants = { expoConfig: { version: '1.0.0', extra: { buildCommit: 'built111' } } };
  const embedded = 'file:///private/var/containers/Bundle/Application/ABC/MoPilot.app/main.jsbundle';
  const pushed = 'file:///private/var/mobile/Containers/Data/Application/ABC/Documents/dev-bundle/main.jsbundle';
  assert.equal(displayVersion(constants, { scriptUrl: embedded, pushedCommit: 'ignored' }), '1.0.0 (built111)');
  assert.equal(displayVersion(constants, { scriptUrl: pushed, pushedCommit: 'pushed22' }), '1.0.0 (pushed22) (pushed)');
  assert.equal(
    displayVersion(constants, { scriptUrl: pushed }),
    '1.0.0 (built111) (pushed)',
    'a pushed bundle without its own commit falls back to the build commit',
  );
  assert.equal(displayVersion({ expoConfig: { version: '1.0.0' } }, { scriptUrl: pushed }), '1.0.0 (pushed)');
  assert.equal(displayVersion({ expoConfig: null }, { scriptUrl: pushed }), undefined);
  assert.equal(displayVersion(constants), '1.0.0 (built111)');
  assert.equal(isPushedBundle(pushed), true);
  assert.equal(isPushedBundle(embedded), false);
  assert.equal(isPushedBundle(undefined), false);
  assert.equal(scriptUrlOf({ getConstants: () => ({ scriptURL: pushed }) }), pushed);
  assert.equal(scriptUrlOf({ scriptURL: embedded }), embedded);
  assert.equal(scriptUrlOf({ getConstants: () => ({}) }), undefined);
  assert.equal(scriptUrlOf(undefined), undefined);
  assert.equal(scriptUrlOf({ scriptURL: 7 }), undefined);
});

test('the running bundle is asked of React Native, and a shell that cannot say so shows the plain version', () => {
  assert.equal(
    runningScript(() => ({ scriptURL: 'file:///a/main.jsbundle' })),
    'file:///a/main.jsbundle',
  );
  assert.equal(
    runningScript(() => {
      throw new Error('no native module');
    }),
    undefined,
  );
  assert.equal(runningScript(), undefined, 'a plain Node test cannot load react-native');
});
