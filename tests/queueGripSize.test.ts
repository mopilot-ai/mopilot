// The grip that takes the queue glyph's place on a pointed-at row is exactly its size, so the message's text does not move.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../src/styles/app/composer-content.css', import.meta.url), 'utf8');
const rule = (selector: string) => css.match(new RegExp(`\\n\\${selector} \\{([^}]*)\\}`))![1];
const size = (selector: string) => [...rule(selector).matchAll(/^ {2}(width|height): ([^;]+);/gm)].map((m) => `${m[1]} ${m[2]}`);

test('the grip is the size of the queue glyph', () => {
  assert.deepEqual(size('.queue-grip'), ['width 1em', 'height 1em']);
  assert.deepEqual(size('.queue-grip'), size('.queue-icon'));
});
