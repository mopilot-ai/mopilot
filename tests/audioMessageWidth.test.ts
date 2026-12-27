// The audio message player keeps a definite width: a percentage in it collapses it to nothing inside the composer's chip.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('the audio player’s width is not a share of its chip', () => {
  const css = readFileSync(new URL('../src/styles/app/composer-content.css', import.meta.url), 'utf8');
  const width = css.match(/\.audio-message \{[^}]*?(?<![-\w])width:\s*([^;]+);/)?.[1];
  assert.match(width ?? '', /^\d+px$/);
});
