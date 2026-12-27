// A recorded global hotkey in the glyphs the app shows (src/lib/hotkeyLabel.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hotkeyGlyphs } from '../src/lib/hotkeyLabel.ts';

test('modifiers become glyphs in one order, and the key stays', () => {
  assert.equal(hotkeyGlyphs('Control+Alt+Shift+Command+K'), '⌃⌥⇧⌘K');
  assert.equal(hotkeyGlyphs('Command+Shift+Space'), '⇧⌘Space');
  assert.equal(hotkeyGlyphs('Alt+F5'), '⌥F5');
  assert.equal(hotkeyGlyphs('K'), 'K');
});
