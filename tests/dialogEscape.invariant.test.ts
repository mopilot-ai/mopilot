// Every dialog of the app answers Escape: src/lib/dialogKeys.ts hands the key to the one on top, which needs a handler for it (#6727).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const SRC = path.join(import.meta.dirname, '..', 'src');
/** Draws a dialog, by one of the two marks dialogKeys.ts finds it with. */
const isDialog = (text: string) => /className="[^"]*\bsketch-backdrop\b|aria-modal="true"/.test(text);
const hearsEscape = (text: string) => /'Escape'|\bcancelOnEscape\(|\buseDialog\(/.test(text);

test('a file that draws a dialog hears Escape', () => {
  const files = fs.readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.tsx'));
  const dialogs = files.map((f) => [f, fs.readFileSync(path.join(SRC, f), 'utf8')]).filter(([, text]) => isDialog(text));
  assert.ok(dialogs.length > 20, `only ${dialogs.length} dialogs found: the marks have changed`);
  assert.deepEqual(
    dialogs.filter(([, text]) => !hearsEscape(text)).map(([f]) => f),
    [],
    'close the dialog on Escape: cancelOnEscape (src/lib/focus.ts) on its backdrop',
  );
});
