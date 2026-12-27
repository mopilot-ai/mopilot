// The phone's text colours stay readable on every surface they may sit on (design-v2 section 2): 4.5:1, 7:1 with Increase Contrast, 3:1 for boundaries; it reads the real theme file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/phone/register.ts';

const themePath = '../mobile/src/theme';
const { light, dark, lightContrast, darkContrast } = await import(themePath);

type Palette = Record<string, string>;
type Rgb = [number, number, number];

/** #rrggbb or rgba(r,g,b,a) to channels and alpha. */
const parse = (value: string): { rgb: Rgb; alpha: number } => {
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return { rgb: [n >> 16, (n >> 8) & 255, n & 255], alpha: 1 };
  }
  const rgba = /^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/.exec(value);
  assert.ok(rgba, `${value} is neither #rrggbb nor rgba(r,g,b,a)`);
  return { rgb: [Number(rgba[1]), Number(rgba[2]), Number(rgba[3])], alpha: Number(rgba[4]) };
};

/** `top` laid over the opaque colour `under`, as the screen shows it. */
const over = (top: string, under: string): Rgb => {
  const { rgb, alpha } = parse(top);
  const base = parse(under).rgb;
  return rgb.map((c, i) => Math.round(alpha * c + (1 - alpha) * base[i])) as Rgb;
};

const luminance = ([r, g, b]: Rgb) => {
  const [lr, lg, lb] = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
};
const ratio = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const solid = (value: string): Rgb => parse(value).rgb;

const TEXT = ['ink', 'ink2', 'ink3', 'accent', 'bad'];
const SURFACES = ['bg', 'fill', 'bubble', 'group', 'sheet'];
// ink3 is a placeholder colour: it may sit on the page, a fill and glass only
const PLACEHOLDER_SURFACES = ['bg', 'fill'];

/** Every pair below the bar, as "palette: token on surface: ratio", so a failure names what to fix. */
const misses = (name: string, p: Palette, bar: number, glass = true, tokens = TEXT): string[] => {
  const out: string[] = [];
  const check = (label: string, fg: Rgb, bg: Rgb, need: number) => {
    const got = ratio(fg, bg);
    if (got < need) out.push(`${name}: ${label} ${got.toFixed(2)} < ${need}`);
  };
  for (const token of tokens) {
    for (const surface of token === 'ink3' ? PLACEHOLDER_SURFACES : SURFACES)
      check(`${token} on ${surface}`, solid(p[token]), solid(p[surface]), bar);
    // glass over the page; with Increase Contrast glass is a solid fill and takes the surface rows above
    if (!glass) continue;
    check(`${token} on glassText`, solid(p[token]), over(p.glassText, p.bg), bar);
    if (token === 'ink' || token === 'ink2' || token === 'ink3') check(`${token} on glass`, solid(p[token]), over(p.glass, p.bg), bar);
  }
  return out;
};

test('light text tokens reach 4.5:1 on every surface they may sit on', () => {
  assert.deepEqual(misses('light', light, 4.5), []);
});

test('dark text tokens reach 4.5:1 on every surface they may sit on', () => {
  assert.deepEqual(misses('dark', dark, 4.5), []);
});

test('Increase Contrast text reaches 7:1, a placeholder is as strong as a fact, and the line is a 3:1 boundary', () => {
  assert.deepEqual(misses('light IC', lightContrast, 7, false), []);
  assert.deepEqual(misses('dark IC', darkContrast, 7, false), []);
  for (const p of [lightContrast, darkContrast]) {
    assert.equal(p.ink3, p.ink2);
    for (const edge of ['line', 'glassEdge'])
      assert.ok(ratio(over(p[edge], p.bg), solid(p.bg)) >= 3, `${edge} is a boundary of at least 3:1`);
  }
});

test('text on ink, on the accent, and the one risk icon are readable', () => {
  for (const [name, p] of [
    ['light', light],
    ['dark', dark],
  ] as const) {
    assert.ok(ratio(solid(p.btnInk), solid(p.btn)) >= 4.5, `${name} text on the ink button`);
    assert.ok(ratio(solid(p.accentInk), solid(p.accent)) >= 4.5, `${name} text on the accent`);
    assert.ok(ratio(solid(p.warn), solid(p.bg)) >= 3, `${name} the risk icon is a 3:1 graphic`);
  }
});

test('the aliases stay one colour and the contrast sets change only what they must', () => {
  for (const p of [light, dark]) {
    assert.equal(p.surface, p.group);
    assert.equal(p.sunken, p.fill);
    assert.equal(p.drawer, p.sheet);
    assert.equal(p.btn, p.ink);
    assert.equal(p.btnInk, p.bg);
    assert.notEqual(p.fill2, p.fill);
  }
  for (const [base, strong] of [
    [light, lightContrast],
    [dark, darkContrast],
  ] as const) {
    const changed = Object.keys(base).filter((k) => base[k as keyof typeof base] !== strong[k as keyof typeof strong]);
    assert.deepEqual(changed.sort(), ['accent', 'bad', 'glassEdge', 'ink2', 'ink3', 'line']);
  }
});

test('colours the code tints by string (withAlpha reads #rrggbb) stay #rrggbb; only the translucent keys are rgba', () => {
  const TRANSLUCENT = ['line', 'glass', 'glassText', 'glassFill', 'glassEdge', 'scrim'];
  for (const p of [light, dark, lightContrast, darkContrast]) {
    for (const [key, value] of Object.entries(p) as [string, string][]) {
      if (TRANSLUCENT.includes(key)) assert.match(value, /^rgba\(\d+,\s*\d+,\s*\d+,\s*[\d.]+\)$/, `${key} is rgba`);
      else assert.match(value, /^#[0-9a-f]{6}$/i, `${key} is #rrggbb`);
    }
  }
});

test('the guard fails on a bad value', () => {
  assert.ok(misses('light', { ...light, ink2: '#9a9a94' }, 4.5).length > 0, 'a pale ink2 is caught');
  assert.ok(
    misses('dark', { ...dark, accent: '#2a4a7a' }, 4.5).some((m) => m.includes('accent on bg')),
    'a dim accent is caught',
  );
  assert.ok(misses('light IC', { ...lightContrast, bad: '#C22F28' }, 7, false).length > 0, 'the normal bad is not enough at 7:1');
  assert.ok(
    misses('light', { ...light, ink3: '#6C6B64', fill: '#D8D4CA' }, 4.5).some((m) => m.includes('ink3 on fill')),
    'a darker fill is caught',
  );
});
