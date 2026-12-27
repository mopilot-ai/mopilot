// A view that takes its height from its width has no margin of its own: Yoga takes the margin off that height and draws the view narrower to match, so the camera of the pairing page stood 22 points short of the page's right edge on every phone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const SRC = path.resolve(import.meta.dirname, '../mobile/src');
const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : /\.tsx$/.test(e.name) ? [path.join(dir, e.name)] : [],
  );

/** The style object around every `aspectRatio`, without the objects inside it. */
function shapes(source: string): string[] {
  const found: string[] = [];
  for (let at = source.indexOf('aspectRatio:'); at >= 0; at = source.indexOf('aspectRatio:', at + 1)) {
    let start = at;
    for (let depth = 0; start > 0; start--) {
      if (source[start] === '}') depth++;
      else if (source[start] === '{' && depth-- === 0) break;
    }
    let own = '';
    for (let i = start + 1, depth = 0; i < source.length; i++) {
      if (source[i] === '}' && depth === 0) break;
      if (source[i] === '{') depth++;
      if (depth === 0) own += source[i];
      if (source[i] === '}') depth--;
    }
    found.push(own);
  }
  return found;
}
/** Its width comes from the page and it carries a margin: the shape that is drawn too narrow. */
const narrowed = (source: string) => shapes(source).some((own) => /\bmargin\w*:/.test(own) && !/\b(?:width|height):/.test(own));

test('a fixed shape with a margin is found; one with its own width, or with the margin on the view around it, is not', () => {
  assert.equal(narrowed('<View style={{ aspectRatio: 1.08, marginBottom: 20 }} />'), true);
  assert.equal(narrowed('<View style={{ marginTop: 4, ...(on ? { opacity: 1 } : {}), aspectRatio: 1 }} />'), true);
  assert.equal(narrowed('<View style={{ width: 8, aspectRatio: 1, marginLeft: 4 }} />'), false);
  assert.equal(narrowed('<View style={{ marginBottom: 20 }}><View style={{ aspectRatio: 1.08 }} /></View>'), false);
});

test('no screen draws a fixed shape narrower than its place', () => {
  const found = walk(SRC)
    .filter((file) => narrowed(readFileSync(file, 'utf8')))
    .map((file) => path.relative(SRC, file));
  assert.deepEqual(found, []);
});
