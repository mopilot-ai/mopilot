// Colours, font sizes, line heights and corner radii come from the token files; every other phone file may only write fewer literals than its checked-in baseline (the count per file only goes down).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const src = path.join(import.meta.dirname, '..', 'mobile', 'src');
const baselinePath = path.join(import.meta.dirname, 'mobileDesignTokens.baseline.json');
// the files that own the values
const TOKEN_FILES = new Set(['theme.ts', 'typography.ts', 'ui/ds/tokens.ts']);

type Counts = { colour: number; fontSize: number; lineHeight: number; borderRadius: number };
const KINDS = ['colour', 'fontSize', 'lineHeight', 'borderRadius'] as const;

// a quoted #rgb, #rrggbb or #rrggbbaa, or an rgb( / rgba( call
const COLOUR = /['"`]#[0-9a-fA-F]{3,8}['"`]|\brgba?\(/g;
const FONT_SIZE = /\bfontSize\s*:\s*-?\d/g;
const LINE_HEIGHT = /\blineHeight\s*:\s*-?\d/g;
const RADIUS = /\bborder(?:Top|Bottom)?(?:Left|Right)?Radius\s*:\s*-?\d/g;

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return sources(p);
    return /\.tsx?$/.test(e.name) ? [p] : [];
  });

/** Code without comments: a literal named in a comment (a hex in a doc line) is not a style value. */
const codeOf = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

/** How many literals of each kind a file's code writes. */
const countLiterals = (text: string): Counts => {
  const code = codeOf(text);
  const n = (re: RegExp) => code.match(re)?.length ?? 0;
  return { colour: n(COLOUR), fontSize: n(FONT_SIZE), lineHeight: n(LINE_HEIGHT), borderRadius: n(RADIUS) };
};

const measure = (): Record<string, Counts> => {
  const out: Record<string, Counts> = {};
  for (const file of sources(src).sort()) {
    const rel = path.relative(src, file).split(path.sep).join('/');
    if (TOKEN_FILES.has(rel)) continue;
    const counts = countLiterals(readFileSync(file, 'utf8'));
    if (KINDS.some((k) => counts[k] > 0)) out[rel] = counts;
  }
  return out;
};

/** The files whose count of any kind went above their baseline (a file the baseline does not know has a baseline of zero). */
const grew = (now: Record<string, Counts>, baseline: Record<string, Counts>): string[] => {
  const out: string[] = [];
  for (const [file, counts] of Object.entries(now)) {
    for (const kind of KINDS) {
      const allowed = baseline[file]?.[kind] ?? 0;
      if (counts[kind] > allowed) out.push(`${file}: ${kind} ${allowed} -> ${counts[kind]}`);
    }
  }
  return out;
};

test('no phone file writes more colour, size, line height or radius literals than its baseline', () => {
  const now = measure();
  if (process.env.UPDATE_DESIGN_BASELINE === '1') {
    // one line per file keeps two branches that lower different files from conflicting
    const lines = Object.entries(now).map(([file, c]) => `  ${JSON.stringify(file)}: ${JSON.stringify(c)}`);
    writeFileSync(baselinePath, `{\n${lines.join(',\n')}\n}\n`);
  }
  const baseline = JSON.parse(readFileSync(baselinePath, 'utf8')) as Record<string, Counts>;
  assert.deepEqual(
    grew(now, baseline),
    [],
    'a file grew: take the value from theme.ts, typography.ts or ui/ds/tokens.ts instead (or lower the count elsewhere in the same file)',
  );
});

test('the counter sees each kind of literal and ignores comments', () => {
  const text = [
    '// a doc line with #fff and fontSize: 12',
    "const a = { color: '#1a1a18', backgroundColor: 'rgba(0,0,0,0.4)', borderColor: \"#fff\" };",
    'const b = { fontSize: 15, lineHeight: 20, borderRadius: 12, borderTopLeftRadius: 4 };',
    '/* fontSize: 9 */',
    'const c = { fontSize: size, lineHeight: size * 1.2, borderRadius: radii.control, url: "https://x.y/#a" };',
  ].join('\n');
  assert.deepEqual(countLiterals(text), { colour: 3, fontSize: 1, lineHeight: 1, borderRadius: 2 });
});

test('the guard fails on a file that grew and names it', () => {
  const base = { 'a.ts': { colour: 2, fontSize: 0, lineHeight: 0, borderRadius: 1 } };
  assert.deepEqual(grew({ 'a.ts': { colour: 2, fontSize: 0, lineHeight: 0, borderRadius: 1 } }, base), []);
  assert.deepEqual(grew({ 'a.ts': { colour: 1, fontSize: 0, lineHeight: 0, borderRadius: 0 } }, base), [], 'fewer is always allowed');
  assert.deepEqual(grew({ 'a.ts': { colour: 3, fontSize: 0, lineHeight: 0, borderRadius: 1 } }, base), ['a.ts: colour 2 -> 3']);
  assert.deepEqual(grew({ 'new.tsx': { colour: 0, fontSize: 1, lineHeight: 0, borderRadius: 0 } }, base), ['new.tsx: fontSize 0 -> 1']);
});
