// Pushes the current JavaScript to a development test build (bundle id ending .devtest or .dev) as a Release-style Hermes bundle in its Documents/dev-bundle folder, so a JS change needs no new signed build; plugins/withDevBundle.js loads it.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const mobileDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { nativeFingerprint } = require('../config/devBundleFingerprint.js');
const { treeCommit } = require('../config/commit.js');

export const DEFAULT_BUNDLE_ID = 'ai.mopilot.phone.devtest';
const USAGE = 'usage: node mobile/scripts/push-dev-bundle.mjs (--device <udid> | --simulator <udid>) [--bundle-id <id ending .devtest or .dev>] [--dry-run]';

/** A store app must never receive a bundle: only the development builds, whose ids end in .devtest or .dev. @param {string} id */
export const isDevBundleId = (id) => /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.(devtest|dev)$/.test(id);

/** @param {string[]} argv */
export function parseArgs(argv) {
  /** @type {{ device: string | undefined, simulator: string | undefined, bundleId: string, dryRun: boolean }} */
  const out = { device: undefined, simulator: undefined, bundleId: DEFAULT_BUNDLE_ID, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      const v = argv[++i];
      if (!v || v.startsWith('--')) throw new Error(`${arg} needs a value\n${USAGE}`);
      return v;
    };
    if (arg === '--device') out.device = value();
    else if (arg === '--simulator') out.simulator = value();
    else if (arg === '--bundle-id') out.bundleId = value();
    else if (arg === '--dry-run') out.dryRun = true;
    else throw new Error(`unknown argument ${arg}\n${USAGE}`);
  }
  if (!out.device === !out.simulator) throw new Error(`give exactly one of --device and --simulator\n${USAGE}`);
  if (!isDevBundleId(out.bundleId)) throw new Error(`refusing bundle id ${out.bundleId}: only an id ending in .devtest or .dev may receive a pushed bundle`);
  return out;
}

/**
 * The commands that build the bundle the way Xcode's "Bundle React Native code and images" phase does for Release (react-native-xcode.sh):
 * Expo's export:embed with --dev false --reset-cache --minify false, then hermesc -O to bytecode.
 * @param {{ mobileDir: string, work: string, expoCli: string, hermesc: string, node: string }} c
 */
export function buildCommands(c) {
  const raw = join(c.work, 'raw.jsbundle');
  return [
    { cmd: c.node, args: [c.expoCli, 'export:embed', '--entry-file', join(c.mobileDir, 'index.js'), '--platform', 'ios', '--dev', 'false', '--reset-cache', '--bundle-output', raw, '--assets-dest', join(c.work, 'out'), '--minify', 'false'] },
    { cmd: c.hermesc, args: ['-emit-binary', '-max-diagnostic-width=80', '-O', '-out', join(c.work, 'out', 'main.jsbundle'), raw] },
  ];
}

/**
 * The commands that put the folder into the app's container and start the app again.
 * @param {ReturnType<typeof parseArgs>} o
 * @param {string} folder
 * @returns {{ cmd: string, args: string[], tolerateFailure?: boolean }[]}
 */
export function deliverCommands(o, folder) {
  if (o.device) {
    return [
      { cmd: 'xcrun', args: ['devicectl', 'device', 'copy', 'to', '--device', o.device, '--domain-type', 'appDataContainer', '--domain-identifier', o.bundleId, '--source', folder, '--destination', 'Documents/dev-bundle', '--remove-existing-content', 'true'] },
      { cmd: 'xcrun', args: ['devicectl', 'device', 'process', 'launch', '--device', o.device, '--terminate-existing', o.bundleId] },
    ];
  }
  const sim = String(o.simulator);
  return [
    { cmd: 'xcrun', args: ['simctl', 'terminate', sim, o.bundleId], tolerateFailure: true },
    { cmd: 'sh', args: ['-c', `set -e; C=$(xcrun simctl get_app_container "$0" "$1" data); rm -rf "$C/Documents/dev-bundle"; mkdir -p "$C/Documents"; cp -R "$2" "$C/Documents/dev-bundle"`, sim, o.bundleId, folder] },
    { cmd: 'xcrun', args: ['simctl', 'launch', sim, o.bundleId] },
  ];
}

/** @param {{ commit: string, fingerprint: string, now: Date }} s */
export const stampOf = (s) => ({ commit: s.commit, time: s.now.toISOString(), fingerprint: s.fingerprint });

const show = (/** @type {{ cmd: string, args: string[] }} */ c) => [c.cmd, ...c.args].map((a) => (/^[\w./:=@%+-]+$/.test(a) ? a : JSON.stringify(a))).join(' ');

/** @param {string[]} argv @param {{ log?: (line: string) => void, run?: (cmd: string, args: string[], env: NodeJS.ProcessEnv) => number, commit?: string }} [io] */
export function main(argv, io = {}) {
  const log = io.log ?? console.log;
  const run = io.run ?? ((cmd, args, env) => spawnSync(cmd, args, { stdio: 'inherit', env, cwd: mobileDir }).status ?? 1);
  const o = parseArgs(argv);
  const commit = io.commit ?? treeCommit(resolve(mobileDir, '..'));
  if (!commit) throw new Error('no git commit to name the bundle with');
  const work = o.dryRun ? join(tmpdir(), 'mopilot-dev-bundle-DRY-RUN') : mkdtempSync(join(tmpdir(), 'mopilot-dev-bundle-'));
  const expoCli = require.resolve('@expo/cli', { paths: [require.resolve('expo/package.json', { paths: [mobileDir] })] });
  const hermesc = process.env.HERMES_CLI_PATH || join(dirname(require.resolve('hermes-compiler/package.json', { paths: [mobileDir] })), 'hermesc', 'osx-bin', 'hermesc');
  const stamp = stampOf({ commit, fingerprint: nativeFingerprint(mobileDir), now: new Date() });
  // the same variables the dev device build is made with; EXPO_PUBLIC_ is inlined by Metro, which is how the About page learns the pushed commit
  const env = { ...process.env, NODE_ENV: 'production', MOPILOT_BUILD_PROFILE: 'development', MOPILOT_DEVICE_BUILD: '1', EXPO_PUBLIC_MOPILOT_PUSHED_COMMIT: commit };
  const folder = join(work, 'out');
  const steps = [...buildCommands({ mobileDir, work, expoCli, hermesc, node: process.execPath }), ...deliverCommands(o, folder)];
  if (o.dryRun) {
    log(`stamp: ${JSON.stringify(stamp)}`);
    for (const step of steps) log(show(step));
    return 0;
  }
  mkdirSync(folder, { recursive: true });
  try {
    const [bundle, compile, ...deliver] = steps;
    for (const step of [bundle, compile]) if (run(step.cmd, step.args, env) !== 0) throw new Error(`failed: ${show(step)}`);
    writeFileSync(join(folder, 'stamp.json'), JSON.stringify(stamp));
    for (const step of deliver) if (run(step.cmd, step.args, env) !== 0 && !step.tolerateFailure) throw new Error(`failed: ${show(step)}`);
    log(`pushed ${commit} to ${o.bundleId}`);
    return 0;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
