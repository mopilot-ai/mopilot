// A sidebar note's row takes no pointer, so the controls inside one must take it back, or they cannot be clicked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const css = fs.readFileSync(new URL('../src/styles/app/sidebar.css', import.meta.url), 'utf8');

test('a button or link inside a sidebar note can be clicked', () => {
  assert.match(css, /\.side-row\.empty-note\s*\{[^}]*pointer-events: none;/);
  assert.match(css, /\.side-row\.empty-note :is\(button, a\)\s*\{\s*pointer-events: auto;/);
});
