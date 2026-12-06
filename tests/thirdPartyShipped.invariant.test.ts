// Every npm package and Rust crate an artifact ships is in that artifact's committed notices (scripts/third-party-shipped.mjs, scripts/third-party-crates.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { REPO } from './support/scripts-shared-cli.ts';
import { classify } from '../scripts/mobile-licence-scan.mjs';
import { thirdPartyFeatures } from '../scripts/third-party-features.mjs';
import { lockedCrates } from '../scripts/third-party-crates.mjs';
import { LEFT_OUT, runtimePackages } from '../scripts/runtime-deps.mjs';
import { bundledImports, leftOut } from '../scripts/third-party-shipped.mjs';

export const GUARDS = [
  'build/THIRD_PARTY_NOTICES.md',
  'core/Cargo.lock',
  'docs/licenses/',
  'electron/',
  'host/',
  'package-lock.json',
  'package.json',
  'scripts/third-party/',
  'shared/',
  'src/',
];

const gen = await import('../scripts/gen-third-party.mjs');
const read = (rel: string) => fs.readFileSync(path.join(REPO, rel), 'utf8');
const lock = JSON.parse(read('package-lock.json')).packages as Record<string, any>;
const notBundled: string[] = thirdPartyFeatures().flatMap((f: any) => f.notBundled ?? []);
const app = read('build/THIRD_PARTY_NOTICES.md');
const host = read('host/THIRD_PARTY_NOTICES.md');
const row = (name: string, version: string) => `| \`${name}\` | ${version} |`;
// Zlib and Unicode-3.0 are permissive and carried in full in the notices; the phone's scan has not met them
const standing = (licence: unknown) => classify(String(licence ?? '').replace(/\b(Zlib|Unicode-3\.0)\b/g, 'MIT')).status;
const nameOf = (key: string) => key.slice(key.lastIndexOf('node_modules/') + 13);

// built once for the file: each walks the lockfile and the installed packages
const inventory = gen.appInventory();

test('no package or crate is listed twice, and no text heading repeats', () => {
  for (const [name, text] of [
    ['app', app],
    ['host', host],
  ]) {
    const rows = [...text.matchAll(/^\| `([^`]+)` \| ([^|]+) \|/gm)].map((m) => `${m[1]}@${m[2].trim()}`);
    assert.deepEqual(
      rows.filter((r, i) => rows.indexOf(r) !== i),
      [],
      name,
    );
    // a package's own heading ("### name 1.2.3 (MIT)", or the line naming who carries a text); sections within a text may repeat
    const headings = [...text.matchAll(/^(?:### .+ \d+\.\d+\.\d+.* \(.+\)|#### `.+)$/gm)].map((m) => m[0]);
    assert.deepEqual(
      headings.filter((h, i) => headings.indexOf(h) !== i),
      [],
      name,
    );
    for (const owners of headings.filter((h) => h.startsWith('#### `'))) {
      const named = owners.slice(5).split(', ');
      assert.equal(new Set(named).size, named.length, owners);
    }
  }
  // Electron stands in both the component list and the license texts, once in each
  assert.equal(app.split('| `electron` |').length, 2);
  assert.equal(app.split('\n### electron ').length, 2);
});

test('the committed Host notices are what the generator produces (run npm run third-party)', () => {
  assert.equal(host, gen.buildHostNotices());
});

test('every production package of the lockfile that the packager keeps is in the shipped notices', () => {
  // read from the lockfile's own dev flags, not through the generator's walk
  const kept = Object.entries(lock).filter(([key, p]) => key && !p.dev && !p.devOptional && !leftOut(key, notBundled));
  assert.ok(kept.length > 200);
  for (const [key, p] of kept) assert.ok(app.includes(row(nameOf(key), p.version)), key);
});

test('every package the renderer or the main process imports is in the shipped notices', () => {
  const imported = [...new Set([...bundledImports(REPO), ...runtimePackages(REPO).keys()])].filter((n) => lock[`node_modules/${n}`]);
  for (const name of ['react', 'zustand', 'shiki', 'katex', 'lucide-react', 'sodium-native']) assert.ok(imported.includes(name), name);
  for (const name of imported) assert.ok(app.includes(row(name, lock[`node_modules/${name}`].version)), name);
  assert.match(app, /Meta Platforms, Inc/);
  assert.match(app, /libsodium \(compiled into sodium-native\)/);
  assert.match(app, /### electron \S+ \(MIT\)/);
});

test('every crate the core locks is in both notices, each with a license', () => {
  const locked = lockedCrates(read('core/Cargo.lock'));
  assert.ok(locked.length > 20);
  for (const text of [app, host]) for (const c of locked) assert.ok(text.includes(row(c.name, c.version)), c.name);
  for (const c of inventory.crates) assert.notEqual(standing(c.license), 'refused', c.name);
});

test('nothing that ships is copyleft or unlicensed, and every package without a license file has a standard text', () => {
  const { npm } = inventory;
  const odd = npm.filter((p: any) => standing(p.license) === 'refused').map((p: any) => `${p.name} ${p.license}`);
  // each one's own license file is printed in the notices: the Agent SDK (proprietary terms) and url-template (BSD, the old spelling)
  assert.deepEqual(odd.sort(), ['@anthropic-ai/claude-agent-sdk SEE LICENSE IN README.md', 'url-template BSD']);
  for (const p of npm.filter((x: any) => /^(@anthropic-ai\/claude-agent-sdk|url-template)$/.test(x.name)))
    assert.ok(app.includes(`\`${p.name}@${p.version}\` LICENSE`) || app.includes(`### ${p.name} `), p.name);
  const bare = [...app.matchAll(/^- `[^`]+`: ([\w.-]+)/gm)].map((m) => m[1]);
  assert.ok(bare.length > 0);
  for (const licence of bare) assert.ok(licence === 'Apache-2.0' || licence in gen.STANDARD_TEXTS, licence);
});

test('the Host archive carries the notices of every package it takes', () => {
  const { hostFiles } = createRequire(import.meta.url)('../electron/host/bundle.cjs');
  const files: string[] = hostFiles(REPO);
  assert.ok(files.includes('host/THIRD_PARTY_NOTICES.md'));
  const carried = files.filter((f) => /(^|\/)node_modules\/(@[^/]+\/)?[^/]+\/package\.json$/.test(f) && lock[path.posix.dirname(f)]);
  assert.ok(carried.length > 10);
  for (const f of carried) {
    const key = path.posix.dirname(f);
    assert.ok(host.includes(row(nameOf(key), lock[key].version)), key);
  }
});

test('the standalone Host carries its CLI transport without the desktop code-pair implementation', () => {
  const { hostFiles } = createRequire(import.meta.url)('../electron/host/bundle.cjs');
  const files: string[] = hostFiles(REPO);
  assert.ok(files.includes('electron/host/cliLine.cjs'));
  assert.ok(!files.includes('electron/host/codePairHost.cjs'));
  assert.ok(!files.includes('node_modules/sodium-native/package.json'));
});

test('the packager and the notices leave out the same packages', () => {
  assert.match(read('scripts/package.mjs'), /\.\.\.LEFT_OUT/);
  assert.ok(LEFT_OUT.length >= 2);
  const others = app.slice(app.indexOf('## Other packages that ship'));
  assert.ok(others.includes('## Rust crates'));
  assert.ok(!others.includes('claude-agent-sdk-darwin'));
});
