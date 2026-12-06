// The docked MoPilot panel gets out of the way of a desktop action: it moves to a corner clear of the points the action touches, and the refusal for a real MoPilot window names MoPilot (electron/capabilities/hostDock.cjs, tools/desktopGate.cjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as DK from './support/desktop-kit.ts';

const require = createRequire(import.meta.url);
const { hostWindows } = require('../electron/capabilities/computerPresentation.cjs');

const AREA = { x: 0, y: 25, width: 1440, height: 875 };

function desktop(area = AREA) {
  let bounds = { x: 100, y: 100, width: 1200, height: 800 };
  const w = {
    isVisible: () => true,
    isDestroyed: () => false,
    getBounds: () => bounds,
    setBounds: (b: typeof bounds) => void (bounds = b),
    isAlwaysOnTop: () => false,
    setAlwaysOnTop: () => {},
    setVisibleOnAllWorkspaces: () => {},
    setContentProtection: () => {},
    showInactive: () => {},
  };
  const host = hostWindows(
    { BrowserWindow: { getAllWindows: () => [w] }, screen: { getDisplayMatching: () => ({ workArea: area }) } },
    () => [],
  );
  const covers = (p: { x: number; y: number }) =>
    p.x >= bounds.x && p.x < bounds.x + bounds.width && p.y >= bounds.y && p.y < bounds.y + bounds.height;
  return { host, covers, bounds: () => bounds };
}

async function rig() {
  const d = desktop();
  const r = DK.rig({ hide: true, host: d.host });
  await r.ready([DK.NOTES]);
  r.d.session('c1').consent = true;
  // who a pointer event reaches: MoPilot wherever its panel covers the app
  r.helper.at = (p: { x: number; y: number }) => (d.covers(p) ? { ...DK.MOPILOT, name: 'Notes', bundleId: DK.NOTES.bundleId } : DK.NOTES);
  return { ...r, panel: d };
}

// the display is 2000x1000 points shot at 1000x500 pixels: [550, 100] is the point (1100, 200), under the top-right panel
test('a click on an app the docked panel covers moves the panel aside and reaches the app', async () => {
  const r = await rig();
  await r.call('desktop_left_click', { coordinate: [550, 100] });
  assert.equal(r.panel.covers({ x: 1100, y: 200 }), false);
  assert.equal(r.helper.calls.filter((c: any) => c.method === 'click').length, 1);
});

test('a drag keeps the panel clear of both its ends', async () => {
  const r = await rig();
  await r.call('desktop_left_click_drag', { start_coordinate: [650, 100], coordinate: [300, 100] });
  assert.equal(r.panel.covers({ x: 1300, y: 200 }), false);
  assert.equal(r.panel.covers({ x: 600, y: 200 }), false);
  assert.equal(r.helper.calls.filter((c: any) => c.method === 'drag').length, 1);
});

test('the fallback click that focuses a text field moves the panel off the field first', async () => {
  const r = await rig();
  await r.call('desktop_screenshot', {});
  // the field cannot be focused through accessibility, and its center lies under the panel
  r.helper.focus = { ok: false, center: { x: 1100, y: 200 } };
  let clickedUnderPanel: boolean | null = null;
  const click = r.helper.click;
  r.helper.click = (x: number, y: number, ...rest: any[]) => {
    clickedUnderPanel = r.panel.covers({ x, y });
    return click(x, y, ...rest);
  };
  await r.call('desktop_type', { element_index: 2, text: '' });
  assert.equal(clickedUnderPanel, false);
});

test('a panel that fails to move leaves the gate to refuse the covered point', async () => {
  const r = await rig();
  r.panel.host.avoid = () => {
    throw new Error('window closing');
  };
  await assert.rejects(r.call('desktop_left_click', { coordinate: [550, 100] }), /That point is on MoPilot, which/);
  assert.equal(r.helper.calls.filter((c: any) => c.method === 'click').length, 0);
});

test('while the user has taken over, the panel stays where they see it', async () => {
  const r = await rig();
  await r.call('desktop_left_click', { coordinate: [10, 10] }); // takes the screen: the panel docks
  const docked = r.panel.bounds();
  r.d.cu.takeover.is = () => true;
  r.d.clearHost([{ x: 1100, y: 200 }]);
  assert.deepEqual(r.panel.bounds(), docked);
});

test('the panel moves only for a point under it, to a corner inside its display, and never once control ended', () => {
  const d = desktop();
  assert.equal(d.host.avoid([{ x: 1000, y: 100 }]), false, 'nothing docked');
  d.host.hide();
  const docked = d.bounds();
  assert.equal(d.host.avoid([{ x: 10, y: 880 }]), false, 'not covered');
  assert.deepEqual(d.bounds(), docked);
  assert.equal(d.host.avoid([{ x: 1000, y: 100 }]), true);
  assert.deepEqual(d.bounds(), { x: 12, y: 37, width: 520, height: 720 }, 'top left');
  // points on both top corners: a bottom corner is no help to a 720-tall panel on an 875-tall area, so it stays
  assert.equal(
    d.host.avoid([
      { x: 100, y: 200 },
      { x: 1300, y: 200 },
    ]),
    false,
  );
  d.host.show(false);
  assert.equal(d.host.avoid([{ x: 100, y: 200 }]), false);
});

test('on a tall display the panel can move to a bottom corner', () => {
  const d = desktop({ x: 0, y: 0, width: 1100, height: 2000 });
  d.host.hide();
  assert.equal(
    d.host.avoid([
      { x: 100, y: 100 },
      { x: 1000, y: 100 },
    ]),
    true,
  );
  assert.deepEqual(d.bounds(), { x: 568, y: 1268, width: 520, height: 720 });
});

test('a real MoPilot window at the point is still refused, and the refusal names MoPilot, not the app behind it', async () => {
  const r = await rig();
  r.helper.at = { ...DK.NOTES, refused: 'MoPilot' };
  await assert.rejects(r.call('desktop_left_click', { coordinate: [10, 10] }), /That point is on MoPilot, which/);
  assert.equal(r.helper.calls.filter((c: any) => c.method === 'click').length, 0);
});
