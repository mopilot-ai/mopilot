// Connection colours (shared/connectionColors.mjs): only known tokens are read or stored, an entry is removed by null, the pref starts empty, and every token has CSS that reads a theme token.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CONNECTION_COLORS, connectionColorOf, withConnectionColor } from '../shared/connectionColors.mjs';
import { DEFAULT_PREFS } from '../src/store/types.ts';

test('a machine reads only a colour that exists', () => {
  const prefs = { connectionColors: { 'ssh:a': 'blue', 'ssh:b': '#ff0000' } };
  assert.equal(connectionColorOf(prefs, 'ssh:a'), 'blue');
  assert.equal(connectionColorOf(prefs, 'ssh:b'), null);
  assert.equal(connectionColorOf(prefs, 'constructor'), null);
  for (const p of [null, undefined, {}, { connectionColors: 'x' }]) assert.equal(connectionColorOf(p, 'ssh:a'), null);
});

test('colouring returns a new map; null or an unknown value removes the entry', () => {
  const map = { 'ssh:a': 'blue' };
  assert.deepEqual(withConnectionColor(map, 'local', 'red'), { 'ssh:a': 'blue', local: 'red' });
  assert.deepEqual(withConnectionColor(map, 'ssh:a', null), {});
  assert.deepEqual(withConnectionColor(map, 'ssh:a', 'teal' as never), {});
  assert.deepEqual(withConnectionColor(undefined, 'ssh:a', 'gray'), { 'ssh:a': 'gray' });
  assert.deepEqual(map, { 'ssh:a': 'blue' });
});

test('no connection is coloured at first, and every colour has a style that follows the theme', () => {
  assert.deepEqual(DEFAULT_PREFS.connectionColors, {});
  const css = fs.readFileSync(new URL('../src/styles/app/connection-colors.css', import.meta.url), 'utf8');
  for (const c of CONNECTION_COLORS) {
    assert.match(css, new RegExp(`^\\.conn-color-${c} \\{ --conn-color: [a-z-]*(var|color-mix)\\(`, 'm'), c);
  }
});
