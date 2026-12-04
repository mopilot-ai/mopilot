// The composer's token seam (plan R6): colours, styles and the scheme hook follow the phone's light or dark scheme, and a style sheet is built once per scheme.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';

const themePath = '../mobile/src/ui/composer/theme';
const dsPath = '../mobile/src/ui/ds';
const { colors, themedStyleSheet, useMobileColorScheme } = await import(themePath);
const { tokensFor } = await import(dsPath);
const g = globalThis as { __phoneDark?: boolean };
after(() => {
  g.__phoneDark = false;
});

test('colours read the scheme the phone shows now, in both directions', () => {
  g.__phoneDark = false;
  assert.equal(colors.textPrimary, tokensFor('light').ink);
  assert.equal(colors.bgBase, tokensFor('light').bg);
  g.__phoneDark = true;
  assert.equal(colors.textPrimary, tokensFor('dark').ink);
  assert.equal(colors.composerBorder, tokensFor('dark').line);
});

test('a themed style sheet builds once per scheme and every key follows the scheme', () => {
  let built = 0;
  g.__phoneDark = false;
  const styles = themedStyleSheet(() => {
    built++;
    return { box: { backgroundColor: colors.bgBase } };
  });
  assert.equal(styles.box.backgroundColor, tokensFor('light').bg);
  g.__phoneDark = true;
  assert.equal(styles.box.backgroundColor, tokensFor('dark').bg);
  assert.equal(styles.box.backgroundColor, tokensFor('dark').bg);
  g.__phoneDark = false;
  assert.equal(styles.box.backgroundColor, tokensFor('light').bg);
  assert.equal(built, 2);
});

test('the scheme hook reports light or dark so a component draws again when the phone changes', async () => {
  const seen: string[] = [];
  const Probe = () => {
    seen.push(useMobileColorScheme());
    return null;
  };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  g.__phoneDark = false;
  await act(async () => root.render(createElement(Probe)));
  g.__phoneDark = true;
  await act(async () => root.render(createElement(Probe)));
  await flush();
  assert.deepEqual([...new Set(seen)], ['light', 'dark']);
  await act(async () => root.unmount());
  host.remove();
});
