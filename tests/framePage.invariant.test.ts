// Every page that runs scripts in a frame of the app's window leaves the keyboard to who is typing and scrolls only itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import vm from 'node:vm';
import { NO_FOCUS, SCROLLS_ITSELF } from '../shared/framePage.mjs';

const root = new URL('..', import.meta.url).pathname;

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.tsx') ? [join(dir, e.name)] : [],
  );

test('a frame that runs scripts lets its page take the keyboard only after a click into it', () => {
  assert.equal(NO_FOCUS, "focus-without-user-activation 'none'");
  const frames = files(join(root, 'src')).flatMap((file) =>
    [...readFileSync(file, 'utf8').matchAll(/<iframe\b[\s\S]*?\/>/g)]
      .map(([tag]) => ({ file: relative(root, file), tag }))
      .filter(({ tag }) => /sandbox="[^"]*allow-scripts/.test(tag)),
  );
  assert.ok(frames.length >= 4, 'the cards, the visualizations and the two previews of a file');
  assert.deepEqual(
    frames.filter(({ tag }) => !/allow=\{NO_FOCUS\}/.test(tag)).map(({ file }) => file),
    [],
    'without allow={NO_FOCUS} (shared/framePage.mjs) the page can take what the person types in the message box',
  );
});

test('each window that draws those frames has the browser enforce it', () => {
  const windows = readFileSync(join(root, 'electron/app/windows.cjs'), 'utf8');
  assert.match(windows, /const APP_PREFS = \{[^}]*enableBlinkFeatures: NO_FOCUS_FEATURE,[^}]*\};/);
  // Chromium ignores the frame's `allow` without it: tests/e2e/mcp-apps.spec.ts sees the page take the keyboard
  assert.deepEqual(windows.match(/webPreferences: .*/g), [
    'webPreferences: { ...APP_PREFS, webviewTag: true },',
    'webPreferences: APP_PREFS,',
  ]);
});

test('scrollIntoView stays inside the page, whatever it was called with', () => {
  const how: object[] = [];
  class Element {
    scrollIntoView(options: object) {
      how.push(options);
    }
  }
  vm.runInNewContext(SCROLLS_ITSELF, { Element, Object });
  const el = new Element() as any;
  el.scrollIntoView();
  el.scrollIntoView(true);
  el.scrollIntoView(false);
  el.scrollIntoView({ behavior: 'smooth', container: 'all' });
  el.scrollIntoViewIfNeeded();
  assert.deepEqual(JSON.parse(JSON.stringify(how)), [
    { container: 'nearest' },
    { container: 'nearest' },
    { block: 'end', container: 'nearest' },
    { behavior: 'smooth', container: 'nearest' },
    { block: 'nearest', inline: 'nearest', container: 'nearest' },
  ]);
});
