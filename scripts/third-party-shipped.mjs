// Which npm packages an artifact ships and the license texts installed with them: derived from the lockfile and the renderer's imports, so no package list is kept by hand (scripts/gen-third-party.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { LEFT_OUT, packageOf, packagesIn } from './runtime-deps.mjs';

/** The folders vite bundles into the renderer: their npm imports ship even when the package is a development dependency. */
export const BUNDLED_DIRS = ['src', 'shared'];

const SOURCE = /\.(?:[cm]?[jt]sx?|css)$/;
const DECLARATION = /\.d\.[cm]?ts$/;
const TYPE_ONLY = /^\s*(?:import|export)\s+type\s[^;]*?from\s*['"][^'"]+['"];?/gm;
const CSS_IMPORT = /@import\s+(?:url\()?['"]([^'"]+)['"]/g;
// a license or notice file by its name; a script or a JSON file that happens to start that way is code, not a notice
const NOTICE_FILE = /^(?:licen[sc]e|copying|notice|third[-_ ]?party)/i;
const CODE_FILE = /\.(?:[cm]?[jt]sx?|json|map)$/i;

/** Packages and crates in the notices' order: by name, then version. */
export const byName = (a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version);

const sources = (root, dir) => {
  const full = path.join(root, dir);
  if (!fs.existsSync(full)) return [];
  return fs.readdirSync(full, { withFileTypes: true }).flatMap((entry) => {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sources(root, rel);
    return SOURCE.test(entry.name) && !DECLARATION.test(entry.name) ? [rel] : [];
  });
};

/** The packages the bundled sources import, type-only imports left out (they are erased before anything ships). */
export function bundledImports(root) {
  const found = new Set();
  for (const file of BUNDLED_DIRS.flatMap((dir) => sources(root, dir))) {
    const text = fs.readFileSync(path.join(root, file), 'utf8').replace(TYPE_ONLY, '');
    for (const name of packagesIn(text)) found.add(name);
    for (const m of text.matchAll(CSS_IMPORT)) {
      const name = packageOf(m[1]);
      if (name) found.add(name);
    }
  }
  return [...found].sort();
}

const nameOf = (key) => key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);

/** Whether a package never reaches a shipped artifact: left out by the packager, or declared as not bundled by the feature that depends on it. */
export const leftOut = (key, notBundled = []) => {
  const name = nameOf(key);
  return LEFT_OUT.some((pattern) => pattern.test(`/${key}`)) || notBundled.some((n) => name === n || name.startsWith(`${n}-`));
};

/**
 * Every package the app ships: the closure of `dependencies` (the packaged node_modules) and of what the renderer
 * bundle imports. `closure` is the generator's lockfile walk.
 */
/** @param {{ packages: any, manifest: any, root: string, notBundled?: string[], closure: Function }} o */
export function shippedPackages({ packages, manifest, root, notBundled = [], closure }) {
  const production = Object.keys(manifest.dependencies ?? {});
  const bundled = bundledImports(root).filter((name) => packages[`node_modules/${name}`] && !production.includes(name));
  const walk = (roots, includeDev) => closure(packages, roots, includeDev, (key) => leftOut(key, notBundled));
  const all = new Map([...walk(production, false), ...walk(bundled, true)].map((p) => [p.key, p]));
  return [...all.values()].sort(byName);
}

export const normalize = (text) =>
  text
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .trim();

/** The license and notice files in one folder, by name. */
export function noticeFiles(dir) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && NOTICE_FILE.test(e.name) && !CODE_FILE.test(e.name))
    .map((e) => e.name)
    .sort()
    .map((file) => ({ file, text: normalize(fs.readFileSync(path.join(dir, file), 'utf8')) }));
}

/**
 * Each package with the texts installed beside it. A package built for one platform is installed only there, so its
 * files are not read: the same lockfile gives the same notices on every machine.
 * `printed` holds the files (repository paths) another part of the notices already carries in full.
 */
export function packageTexts(root, list, printed = new Set()) {
  return list.map((p) => {
    if (p.os || p.cpu) return { ...p, files: [], platform: true };
    const dir = path.join(root, p.key);
    if (!fs.existsSync(dir)) throw new Error(`${p.key} is not installed; run npm ci`);
    const all = noticeFiles(dir);
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    const author = typeof manifest.author === 'string' ? manifest.author : (manifest.author?.name ?? '');
    return { ...p, files: all.filter((f) => !printed.has(`${p.key}/${f.file}`)), carries: all.length > 0, author };
  });
}

/** A code fence longer than any run of backticks in `text`. */
const fenced = (text) => {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = '`'.repeat(longest + 1);
  return [`${fence}text`, text, fence];
};

const cell = (s) => String(s).replace(/\|/g, '\\|');

/** One row per name and version: the lockfile may hold the same copy under several folders. */
export const unique = (list, seen = new Set()) =>
  list.filter((p) => !seen.has(`${p.name}@${p.version}`) && !!seen.add(`${p.name}@${p.version}`));

/** A table of packages or crates. */
export const table = (title, list, heading = 'Package') => [
  title,
  '',
  `| ${heading} | Version | License |`,
  '| --- | --- | --- |',
  ...list.map((p) => `| \`${p.name}\` | ${p.version} | ${cell(p.license ?? 'not stated')} |`),
  '',
];

/** The full texts, each printed once under every package that carries it, then the packages that carry none. */
export function textSections(list) {
  const byText = new Map();
  for (const p of unique(list))
    for (const f of p.files) {
      const owners = byText.get(f.text) ?? [];
      byText.set(f.text, [...owners, `\`${p.name}@${p.version}\` ${f.file}`]);
    }
  const L = [];
  for (const [text, owners] of byText) L.push(`#### ${owners.join(', ')}`, '', ...fenced(text), '');
  const bare = unique(list).filter((p) => p.carries === false);
  if (bare.length) {
    L.push('#### Packages that ship no license file', '');
    L.push('Each is used under the license its own metadata states; the standard texts are below.', '');
    for (const p of bare) L.push(`- \`${p.name}@${p.version}\`: ${p.license ?? 'not stated'}${p.author ? `, ${p.author}` : ''}`);
    L.push('');
  }
  return L;
}
