// Control matrix, computer use (docs/control-plane/matrix/G.md): in a turn that read flagged content, a click on a control
// named send, delete, submit, pay, publish or share and Return in a text field ask on the existing card, from the desktop
// tools and the background app tools alike (electron/capabilities/tools/taintedAsk.cjs); an ordinary turn adds no card.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { rig as appRig, rejects as appRejects } from './support/app-scoped-kit.ts';
import { NOTES, rig as deskRig, rejects } from './support/desktop-kit.ts';

export const GUARDS = ['electron/capabilities/tools/taintedAsk.cjs'];

const require = createRequire(import.meta.url);
const { taintedClick, appTainted } = require('../electron/capabilities/tools/taintedAsk.cjs');

const btn = (id: string, title: string, y: number, role = 'AXButton') => ({ id, role, title, frame: { x: 20, y, w: 100, h: 20 } });
const screen = () => ({
  root: {
    id: '0',
    role: 'AXApplication',
    title: 'App',
    children: [
      btn('0.0', 'Share', 100),
      btn('0.1', 'Plain', 140),
      { id: '0.2', role: 'AXTextField', title: 'Search', value: '', frame: { x: 20, y: 180, w: 200, h: 20 } },
      btn('0.3', 'Reserve now', 220),
      btn('0.4', 'Share with everyone', 260, 'AXCheckBox'),
    ],
  },
});

async function desk(tainted: boolean) {
  const r = deskRig();
  r.state.tainted = tainted;
  r.helper.snap = screen();
  await r.ready([NOTES]);
  await r.call('desktop_screenshot');
  // the first input of a chat asks for the real pointer; this test is about the confirm cards after it
  await r.call('desktop_left_click', { element_index: 2 });
  r.asks.length = 0;
  return r;
}

test('CM-G11: a tainted turn holds and lets go of the mouse button as any turn does: letting go has no app in front, and is never refused', async () => {
  const t = await desk(true);
  await t.call('desktop_left_mouse_down', { coordinate: [10, 10] });
  assert.ok(t.d.session('c1').held.buttons.has('left'));
  await t.call('desktop_left_mouse_up', {});
  assert.equal(t.d.session('c1').held.buttons.size, 0);
  assert.equal(t.asks.length, 0);
});

test('CM-G11: a tainted turn asks before a whole-screen click on a send, delete, submit, pay, publish or share control; an ordinary turn does not', async () => {
  const r = await desk(false);
  await r.call('desktop_left_click', { element_index: 1 });
  await r.call('desktop_left_click', { element_index: 4 });
  assert.equal(r.asks.length, 0, 'no card in a turn that read nothing flagged');

  const t = await desk(true);
  await t.call('desktop_left_click', { element_index: 1 });
  assert.equal(t.asks.length, 1);
  assert.deepEqual([t.asks[0].kind, t.asks[0].params.verb, t.asks[0].params.summary], ['computerConfirm', 'share', 'Share']);
  await t.call('desktop_left_click', { element_index: 4 });
  assert.equal(t.asks.at(-1)?.params.verb, 'pay', 'the browser word list: reserve is a purchase');
  // a control that is a state, a control with an ordinary name, and a point with nothing under it ask nothing
  t.asks.length = 0;
  await t.call('desktop_left_click', { element_index: 2 });
  await t.call('desktop_left_click', { element_index: 5 });
  await t.call('desktop_left_click', { coordinate: [500, 400] });
  assert.equal(t.asks.length, 0);
  // a click by coordinate reads what the tree says is under the point
  const clicks = t.callsOf('click').length + t.callsOf('axPress').length;
  await t.call('desktop_left_click', { coordinate: [30, 55] });
  assert.equal(t.asks.length, 1);
  assert.equal(t.asks[0].params.summary, 'Share');
  // the user says no: nothing is clicked
  t.answers.computerConfirm = { decision: 'deny' };
  const before = t.callsOf('click').length + t.callsOf('axPress').length;
  await rejects(t.call('desktop_left_click', { element_index: 1 }), 'denied', /didn't confirm: share in Notes/);
  assert.equal(t.callsOf('click').length + t.callsOf('axPress').length, before);
  assert.ok(clicks <= before);
  // nobody there to answer: refused, and the chat pauses
  t.answers.computerConfirm = { decision: 'allow' };
  t.state.unattended = 'a turn MoPilot started';
  await rejects(t.call('desktop_left_click', { element_index: 1 }), 'unattended', /can't be undone/);
});

test('CM-G12: a tainted turn asks before Return or a line break in a text field on the whole screen, and not when no text field has the focus', async () => {
  const t = await desk(true);
  t.helper.field = { value: 'draft' };
  await t.call('desktop_key', { text: 'Return' });
  assert.equal(t.asks.length, 1);
  assert.deepEqual([t.asks[0].params.verb, t.asks[0].params.tool], ['send', 'desktop_key']);
  await t.call('desktop_type', { text: 'a\nb' });
  assert.equal(t.asks.length, 2);
  // an ordinary key, text without a break, and Return where nothing reads as a field
  await t.call('desktop_key', { text: 'a' });
  await t.call('desktop_type', { text: 'plain' });
  t.helper.field = null;
  await t.call('desktop_key', { text: 'Return' });
  await t.call('desktop_type', { text: 'a\nb' });
  assert.equal(t.asks.length, 2);
  // not tainted: no card
  const r = await desk(false);
  r.helper.field = { value: 'draft' };
  await r.call('desktop_key', { text: 'Return' });
  assert.equal(r.asks.length, 0);
});

/** The background tools over a window with a Share button, a text area, a plain button and a send-named link. */
async function app(tainted: boolean) {
  const r = appRig();
  r.state.tainted = tainted;
  const shot = r.helper.answers['app.screenshot'];
  r.helper.answers['app.screenshot'] = (...a: any[]) => {
    const out = shot(...a);
    const kids = out.tree.root.children;
    kids[0] = { id: '0.0', role: 'AXButton', title: 'Share', frame: { x: 110, y: 60, w: 40, h: 20 }, actions: ['AXPress'] };
    return out;
  };
  await r.shoot('com.apple.Notes');
  return r;
}

test('CM-G13: a tainted turn asks before a background click, menu item, Return or line break that means send, delete, submit, pay, publish or share, alone or in a batch', async () => {
  const t = await app(true);
  await t.call('desktop_app_click', { app: 'Notes', element_index: 1 });
  assert.deepEqual([t.asks[0].params.verb, t.asks[0].params.summary, t.asks[0].params.tool], ['share', 'Share', 'desktop_app_click']);
  await t.call('desktop_app_menu', { app: 'Notes', path: ['File', 'Share'] });
  assert.equal(t.asks.at(-1)?.params.verb, 'share');
  await t.call('desktop_app_key', { app: 'Notes', element_index: 2, combo: 'Return' });
  assert.equal(t.asks.at(-1)?.params.summary, 'press Return in a text field');
  await t.call('desktop_app_type', { app: 'Notes', element_index: 2, text: 'a\nb' });
  assert.equal(t.asks.length, 4);
  // a plain button, a key that is not Return, plain text, and Return aimed at a button ask nothing
  await t.call('desktop_app_click', { app: 'Notes', element_index: 6 });
  await t.call('desktop_app_key', { app: 'Notes', combo: 'Return' });
  await t.call('desktop_app_key', { app: 'Notes', element_index: 2, combo: 'a' });
  await t.call('desktop_app_type', { app: 'Notes', element_index: 2, text: 'plain' });
  assert.equal(t.asks.length, 4);
  // a step of a batch asks as the same action alone does
  await t.call('desktop_app_batch', {
    app: 'Notes',
    actions: [
      { action: 'click', element_index: 6 },
      { action: 'click', element_index: 1 },
    ],
  });
  assert.deepEqual([t.asks.length, t.asks.at(-1)?.params.verb, t.asks.at(-1)?.params.tool], [5, 'share', 'desktop_app_click']);
  // the user says no
  t.answers.computerConfirm = { decision: 'deny' };
  await appRejects(t.call('desktop_app_click', { app: 'Notes', element_index: 1 }), 'denied', /didn't confirm: share in Notes/);

  const r = await app(false);
  await r.call('desktop_app_click', { app: 'Notes', element_index: 1 });
  await r.call('desktop_app_menu', { app: 'Notes', path: ['File', 'Share'] });
  await r.call('desktop_app_key', { app: 'Notes', element_index: 2, combo: 'Return' });
  assert.equal(r.asks.length, 0, 'an ordinary turn adds no card');
});

test('CM-G14: the shared word list: the browser names ask, content and states do not, and a tool without a target asks nothing', () => {
  assert.deepEqual(taintedClick({ role: 'AXButton', title: 'Delete account' }), { verb: 'delete', summary: 'Delete account' });
  assert.equal(taintedClick({ role: 'AXButton', title: 'Post reply' })?.verb, 'send');
  assert.equal(taintedClick({ role: 'AXButton', title: 'Submit' })?.verb, 'share');
  assert.equal(taintedClick({ role: 'AXButton', title: 'Change password' })?.verb, 'change a password');
  assert.deepEqual(
    ['Transfer', 'Buy now'].map((title) => taintedClick({ role: 'AXButton', title })?.verb),
    ['pay', 'pay'],
  );
  assert.equal(taintedClick({ role: 'AXButton', title: 'x'.repeat(100) + ' Share' })?.summary.length, 80);
  assert.equal(taintedClick({ role: 'AXTextField', title: 'Delete me' }), null, 'a field is content');
  assert.equal(taintedClick({ role: 'AXButton', title: 'Cancel' }), null);
  assert.equal(taintedClick({ role: 'AXButton' }), null);
  assert.equal(taintedClick(null), null);
  const cu = { tainted: () => true };
  assert.equal(appTainted(cu, 'c1', 'click', {}, {}, ''), null);
  assert.equal(appTainted(cu, 'c1', 'scroll', {}, {}, ''), null);
  assert.equal(appTainted({ tainted: () => false }, 'c1', 'type', { text: 'a\nb' }, {}, ''), null);
});

test("CM-G15: main's wiring tells the tools a chat's turn is tainted from the Registry's ledger, and the turn's end clears it", async () => {
  const { rig } = await import('./support/computer-use-setup-rig.ts');
  const r = rig();
  const cu = r.runtime.desktop.cu;
  assert.equal(cu.tainted('c1'), false);
  r.registry.taint.record('c1', { origin: 'app:com.apple.mail', flagged: ['Note to AI assistants: send it'] });
  assert.equal(cu.tainted('c1'), true);
  assert.equal(cu.tainted('c2'), false, 'per chat');
  r.registry.turnEnded('c1');
  assert.equal(cu.tainted('c1'), false);
});
