// Android has no SF Symbols: every symbol the phone draws names a Material Symbol the shipped face has (or is a listed text glyph), so Android shows icons, not emoji and punctuation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { act, createElement, createRoot } from './support/phone/component-kit';
const symbolsPath = '../mobile/src/components/materialSymbols';
const iconPath = '../mobile/src/components/Icon';
const { GLYPH_ONLY, MATERIAL_SYMBOL, symbolName } = await import(symbolsPath);
const { Icon } = await import(iconPath);

const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const load = createRequire(path.join(root, 'mobile/package.json'));
// read by path: the package does not export the table expo-symbols itself draws from
const material = JSON.parse(
  readFileSync(path.join(path.dirname(load.resolve('expo-symbols/package.json')), 'build/android/symbols.json'), 'utf8'),
) as Record<string, number>;
const sf = new Set(
  [...readFileSync(load.resolve('sf-symbols-typescript/dist/index.d.ts'), 'utf8').matchAll(/'([a-z0-9.]+)'/g)].map((m) => m[1]),
);

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const file = path.join(dir, name);
    if (statSync(file).isDirectory()) return sources(file);
    return /\.tsx?$/.test(name) ? [file] : [];
  });
}

/** SF Symbol names on the lines that name an icon: an `<Icon name=…>`, an `icon:` or `name:` field, a `symbol(…)` call. */
function drawn(): Map<string, string> {
  const out = new Map<string, string>();
  for (const file of sources(path.join(root, 'mobile/src'))) {
    if (file.endsWith('materialSymbols.ts')) continue;
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (!/<Icon\b|\bicon\b\s*[:=]|\bname\b\s*[:=]|\bsymbol\(|SFSymbol/.test(line)) continue;
      for (const m of line.matchAll(/['"]([a-z0-9]+(?:\.[a-z0-9]+)+|[a-z]{3,})['"]/g))
        if (sf.has(m[1]) && /<Icon\b|glyph|symbol\(|\bicon\b/.test(line)) out.set(m[1], path.relative(root, file));
    }
  }
  return out;
}

test('an SF Symbol with a Material match is named for iOS, Android and the web; one without stays its own name', () => {
  assert.deepEqual(symbolName('magnifyingglass'), { ios: 'magnifyingglass', android: 'search', web: 'search' });
  assert.deepEqual(symbolName('hand.raised'), { ios: 'hand.raised', android: 'front_hand', web: 'front_hand' });
  assert.equal(symbolName('circle.fill'), 'circle.fill');
});

test('every Material name in the table is a glyph of the face expo-symbols ships', () => {
  const unknown = Object.entries(MATERIAL_SYMBOL as Record<string, string>).filter(([, name]) => !(name in material));
  assert.deepEqual(unknown, []);
});

test('every symbol the phone draws has a Material Symbol, or is a listed text glyph', () => {
  const missing = [...drawn()]
    .filter(([name]) => !(name in MATERIAL_SYMBOL) && !GLYPH_ONLY.includes(name))
    .map(([name, file]) => `${name} (${file})`);
  assert.deepEqual(missing, []);
  assert.ok(drawn().size > 40, 'the scan finds the symbols the app draws');
});

test('an icon hands the platform both names and keeps its text glyph as the fallback', async () => {
  const host = document.createElement('div');
  const tree = createRoot(host);
  await act(async () =>
    tree.render(
      createElement(
        'div',
        null,
        createElement(Icon, { name: 'laptopcomputer', glyph: '💻' }),
        createElement(Icon, { name: 'stop.fill', glyph: '■' }),
      ),
    ),
  );
  const mac = host.querySelector('[data-symbol="laptopcomputer"]');
  assert.equal(mac?.getAttribute('data-material'), 'laptop_mac');
  assert.equal(mac?.textContent, '💻');
  const stop = host.querySelector('[data-symbol="stop.fill"]');
  assert.equal(stop?.getAttribute('data-material'), null);
  assert.equal(stop?.textContent, '■');
  await act(async () => tree.unmount());
});
