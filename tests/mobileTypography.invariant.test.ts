// The phone draws all text from mobile/src/typography.ts: no raw fontSize, lineHeight or fontWeight literal anywhere else, and the scale is design-v2 section 3 (nothing under 13 pt).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const src = path.join(import.meta.dirname, '..', 'mobile', 'src');

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return sources(p);
    return /\.tsx?$/.test(e.name) && e.name !== 'typography.ts' ? [p] : [];
  });

// a numeric size, a numeric line height, a quoted weight; computed values (`fontSize: size`, a pinch-zoomed terminal) are not literals
const RAW = /\b(?:fontSize|lineHeight)\s*:\s*-?\d|\bfontWeight\s*:\s*['"]\d|\bletterSpacing\s*:\s*-?\d/;

test('no file under mobile/src writes a raw font size, line height, weight or tracking', () => {
  const found: string[] = [];
  for (const file of sources(src)) {
    readFileSync(file, 'utf8')
      .split('\n')
      .forEach((line, i) => {
        if (RAW.test(line)) found.push(`${path.relative(src, file)}:${i + 1}: ${line.trim()}`);
      });
  }
  assert.deepEqual(found, [], 'use ...typo.<token> from typography.ts instead');
});

const SIZES = [13, 15, 17, 20, 22, 28, 30];
/** What is wrong with a scale: a size outside the design's, under 13 pt, or leading tighter than the size. */
const scaleProblems = (scale: Record<string, { fontSize: number; lineHeight: number }>): string[] =>
  Object.entries(scale).flatMap(([name, s]) => [
    ...(SIZES.includes(s.fontSize) ? [] : [`${name}: ${s.fontSize} is not a size of the design scale`]),
    ...(s.fontSize >= 13 ? [] : [`${name} is under 13 pt`]),
    ...(s.lineHeight >= s.fontSize * 1.1 ? [] : [`${name} leads too tight`]),
  ]);

test('the scale is design-v2 section 3: nothing under 13, and the table rows hold', async () => {
  const { typoScale, typo, typoHeading, typoEyebrow } = await import('../mobile/src/typography.ts');
  assert.deepEqual(scaleProblems(typoScale), []);
  // the table's rows, size / line
  const row = (name: keyof typeof typoScale) => [typoScale[name].fontSize, typoScale[name].lineHeight];
  assert.deepEqual(row('largeTitle'), [30, 36]);
  assert.deepEqual(row('reply'), [17, 24]);
  assert.deepEqual(row('body'), [17, 24]);
  assert.deepEqual(row('callout'), [17, 22]);
  assert.deepEqual(row('title2'), [22, 28]);
  assert.deepEqual(row('title3'), [20, 26]);
  assert.deepEqual(row('subhead'), [15, 20]);
  assert.deepEqual(row('footnote'), [13, 18]);
  assert.deepEqual(row('caption'), [13, 18]);
  assert.deepEqual(row('caption2'), [13, 16]);
  assert.deepEqual(row('mono'), [13, 19]);
  assert.deepEqual(row('monoLarge'), [22, 30]);
  // every variant of a token keeps its size and line height and changes only the weight
  for (const name of Object.keys(typoScale) as (keyof typeof typoScale)[]) {
    for (const suffix of ['', 'Medium', 'Semibold', 'Bold'] as const) {
      const v = typo[`${name}${suffix}` as keyof typeof typo];
      assert.equal(v.fontSize, typoScale[name].fontSize);
      assert.equal(v.lineHeight, typoScale[name].lineHeight);
    }
  }
  assert.equal(typo.bodySemibold.fontWeight, '600');
  assert.equal(typo.body.fontWeight, '400');
  // no token sets tracking on top of SF's own, the section label included
  for (const v of [...Object.values(typo), typoEyebrow]) assert.equal(v.letterSpacing, undefined);
  for (let d = 1; d <= 6; d++) assert.ok(typoHeading[d].fontSize! >= 15, `heading ${d} stays readable`);
  assert.equal(typoHeading[1].fontSize, 20, 'a heading in a reply is 20 / 26');
});

test('nothing of ours blocks the system Bold Text setting', async () => {
  // iOS raises 400 to 600 and 600 to 700 itself for the system font: that needs a numeric weight, no family on the tokens, and no global Text override
  const { typo } = await import('../mobile/src/typography.ts');
  for (const v of Object.values(typo)) {
    assert.match(v.fontWeight ?? '', /^[4567]00$/);
    assert.equal((v as Record<string, unknown>).fontFamily, undefined);
  }
  const overrides: string[] = [];
  for (const file of sources(src)) {
    if (/\bText\.defaultProps\b|\bTextInput\.defaultProps\b/.test(readFileSync(file, 'utf8'))) overrides.push(path.relative(src, file));
  }
  assert.deepEqual(overrides, [], 'a global Text default would hide the setting from every screen');
});

test('the guard fails on a bad value', () => {
  assert.deepEqual(scaleProblems({ tiny: { fontSize: 11, lineHeight: 13 }, tight: { fontSize: 17, lineHeight: 17 } }), [
    'tiny: 11 is not a size of the design scale',
    'tiny is under 13 pt',
    'tight leads too tight',
  ]);
  assert.match('const s = { fontSize: 11, lineHeight: 13 };', RAW);
});
