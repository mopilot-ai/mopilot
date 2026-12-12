// The real app entry in a build without the widgets, and the titles choice the widgets read from the push controller.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './support/dom.ts';
import './support/phone/entry-register.ts';
import { act, createElement } from 'react';
import { controllerRig } from './support/phone/push-controller-rig';
const { createRoot } = await import('react-dom/client');
const g = globalThis as any;
g.__phoneRuntimeCount = 0;
g.__phoneRuntimes = [];
g.__phonePushes = [];
g.__phoneActivities = [];
g.__phoneTaskInstalls = 0;
g.__phoneNoWidgets = true;
const app = '../mobile/App';
const { default: App } = await import(app);

test('a build without the widgets mounts and leaves with nothing to start', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(App)));
  assert.match(host.textContent!, /Runtime 1/);
  await act(async () => root.unmount());
  assert.equal(g.__phoneWidgets, undefined);
  host.remove();
});

test('the titles choice is unknown until the saved one is read', async () => {
  const rig = controllerRig();
  assert.equal(rig.ctl.titlesChoice(), null);
  await rig.ctl.start();
  assert.equal(rig.ctl.titlesChoice(), rig.ctl.ui().prefs.titles);
  rig.ctl.stop();
});
