// A line between two rows is always there: a view only as high as the line it draws rounds away where it lands between two pixels (the home lost some of its lines that way), so every such line is ui/ds/Hairline.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const SRC = path.resolve(import.meta.dirname, '../mobile/src');
const THIN = String.raw`(?:0?\.\d+|StyleSheet\.hairlineWidth)`;
/** A view whose height is the line's, or an empty view that only its border makes high. */
const VANISHING = [
  new RegExp(String.raw`[{\s]height: ${THIN}`),
  new RegExp(String.raw`<View\s[^<>]*border(?:Top|Bottom)Width: ${THIN}[^<>]*/>`),
];

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : /\.tsx$/.test(e.name) ? [path.join(dir, e.name)] : [],
  );
const vanishing = (source: string) => VANISHING.some((shape) => shape.test(source));

test('the two shapes that vanish are found, and a border of a view with content is not one', () => {
  assert.equal(vanishing('<View style={{ height: 0.5, backgroundColor: c }} />'), true);
  assert.equal(vanishing('<View style={{ marginLeft: 16, height: StyleSheet.hairlineWidth }} />'), true);
  assert.equal(vanishing('<View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c }} />'), true);
  assert.equal(vanishing('<View style={{ borderTopWidth: 0.5 }}>{rows}</View>'), false);
  assert.equal(vanishing('<Text style={{ lineHeight: 20, minHeight: 44 }} />'), false);
});

test('no screen draws a line that can vanish', () => {
  const found = walk(SRC)
    .filter((file) => !file.endsWith('ui/ds/Hairline.tsx') && vanishing(readFileSync(file, 'utf8')))
    .map((file) => path.relative(SRC, file));
  assert.deepEqual(found, []);
});
