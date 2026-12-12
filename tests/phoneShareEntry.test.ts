// The real app entry in a build with the share extension: one queue per mounted app, started with it and stopped with it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './support/dom.ts';
import './support/phone/entry-register.ts';
import { act, createElement } from 'react';
const { createRoot } = await import('react-dom/client');
const g = globalThis as any;
g.__phoneRuntimeCount = 0;
g.__phoneRuntimes = [];
g.__phonePushes = [];
g.__phoneActivities = [];
g.__phoneTaskInstalls = 0;
g.__phoneShares = [];
const app = '../mobile/App';
const { default: App } = await import(app);

test('the share queue starts with the app, once, and stops with it', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(App)));
  await act(async () => root.render(createElement(App)));
  assert.deepEqual(
    g.__phoneShares.map((s: any) => [s.started, s.stopped]),
    [[1, 0]],
  );
  await act(async () => root.unmount());
  assert.deepEqual(
    g.__phoneShares.map((s: any) => [s.started, s.stopped]),
    [[1, 1]],
  );
  host.remove();
});
