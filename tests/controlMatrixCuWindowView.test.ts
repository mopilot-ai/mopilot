// Control matrix, computer use (docs/control-plane/matrix.md, group D): the "working in" card's picture and its opened live
// view (electron/capabilities/workingInViews.cjs) are of the window the chat works in, not of the app's front window.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rig as wired } from './support/computer-use-setup-rig.ts';
import { rig } from './support/working-in-views-rig.ts';

export const GUARDS = ['electron/capabilities/'];

test('CM-D36: a picture is of the window the chat works in; once that window is gone, of the app’s front window', async () => {
  let window: number | null = 5;
  const asked: any[] = [];
  const r = rig({ windowOf: (chatId: string, bundleId: string) => (asked.push([chatId, bundleId]), window) });
  const last = () => r.calls.filter((c) => c[0] === 'app.screenshot').at(-1)[1];
  await r.v.thumbnail('c1', 'TextEdit', 't1', 'large');
  assert.equal(last().windowId, 5);
  assert.deepEqual(asked, [['c1', 'com.apple.TextEdit']]);
  // the helper no longer finds it (closed): the front window
  const { call } = r.helper;
  r.helper.call = async (method: string, params: any, opts: any) => {
    const out = await call(method, params, opts);
    if (params.windowId) throw new Error('that window is gone');
    return out;
  };
  r.tick(500);
  assert.equal((await r.v.thumbnail('c1', 'TextEdit', 't1', 'large')).thumbnail, 'data:image/jpeg;base64,SlBH');
  assert.equal('windowId' in last(), false);
  // the card went while the helper answered: no second capture
  const before = r.calls.length;
  r.helper.call = async (method: string, params: any, opts: any) => {
    r.calls.push([method, params, opts]);
    r.v.forget('c1');
    throw new Error('that window is gone');
  };
  r.tick(500);
  assert.deepEqual(await r.v.thumbnail('c1', 'TextEdit', 't1', 'large'), { thumbnail: null, bundleId: null });
  assert.equal(r.calls.slice(before).filter((c) => c[0] === 'app.screenshot').length, 1);
  // no window known (the whole-screen tools, a vendor's own computer use): the front window at once
  window = null;
  r.helper.call = call;
  await r.v.thumbnail('c1', 'TextEdit', 't1', 'large');
  assert.equal('windowId' in last(), false);
});

test('CM-D36: through main’s wiring the "working in" picture is of the window the chat works in, only in an app it holds', async () => {
  // everything around it as main builds it (computerUse.cjs), over fakes
  const r = wired();
  const { helper } = r.runtime;
  const shots: any[] = [];
  helper.permissionStatus = async () => ({ screenRecording: true });
  helper.resolveApps = async () => ({ apps: [{ app: { bundleId: 'com.apple.Notes', running: true, pid: 7 } }] });
  helper.call = async (method: string, params: any) => (shots.push([method, params.windowId]), { jpeg: 'QQ' });
  r.states.set('c1', { appControl: { apps: [{ bundleId: 'com.apple.Notes', windowId: 5 }] } });
  const picture = { thumbnail: 'data:image/jpeg;base64,QQ', bundleId: 'com.apple.Notes' };
  assert.deepEqual(await r.ipc('computer:workingThumb', 'c1', 'Notes', 't1', 'large'), picture);
  assert.deepEqual(await r.ipc('computer:workingThumb', 'c2', 'Notes', 't1', 'large'), picture);
  assert.deepEqual(shots, [
    ['app.screenshot', 5],
    ['app.screenshot', undefined],
  ]);
});
