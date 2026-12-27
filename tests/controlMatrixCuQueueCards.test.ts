// Control matrix, computer use (docs/control-plane/matrix.md, group D): a confirmation card and the line for the Mac
// (electron/capabilities/tools/deskQueue.cjs). A call that had to wait does nothing, so the card for an action that can't be
// undone comes only once the chat has the screen or the app: the user's Allow is never spent on a call that did nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rig as appRig, rejects as appRejects } from './support/app-scoped-kit.ts';
import { NOTES, rig as deskRig, rejects } from './support/desktop-kit.ts';

export const GUARDS = ['electron/capabilities/tools/'];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const settled = (p: Promise<any>) =>
  p.then(
    () => null,
    (e: any) => e,
  );
const NOTES_ID = NOTES.bundleId;
const cards = (r: any) => r.asks.filter((a: any) => a.kind === 'computerConfirm').length;
/** Runs `see` as the user reads the card, then answers it. */
const whileAsked = (r: any, see: () => void, decision: 'allow' | 'deny') =>
  Object.defineProperty(r.answers, 'computerConfirm', { configurable: true, get: () => (see(), { decision }) });
/** Cards stay up until they are answered: `up(n)` waits for the n-th and gives the function that answers it. */
function leaveCardsUp(r: any) {
  const open: ((decision: 'allow' | 'deny') => void)[] = [];
  const value = () => new Promise((done) => open.push((decision) => done({ decision })));
  Object.defineProperty(r.answers, 'computerConfirm', { configurable: true, value });
  return async (n: number) => {
    while (open.length < n) await sleep(1);
    return open[n - 1];
  };
}

test('CM-D37: the screen tools ask about an action that can’t be undone only once the chat has the screen', async () => {
  const r = deskRig();
  await r.ready([NOTES]);
  await r.call('desktop_left_click', { coordinate: [10, 10] });
  await r.grant([NOTES], 'c2');
  r.d.session('c2').consent = true;
  r.d.session('c2').geom = r.d.session('c1').geom;
  r.cu.queue.ms = 5000;
  const risky = () => r.call('desktop_left_click', { coordinate: [10, 10], irreversible: true }, { chatId: 'c2' });
  const waited = settled(risky());
  await sleep(30);
  assert.deepEqual(r.cu.queue.waitingChats(), ['c2']);
  assert.equal(cards(r), 0, 'nobody is asked about a call that is still in line');
  r.cu.controlling = null;
  r.cu.queue.wake();
  assert.equal((await waited).code, 'changed');
  assert.equal(cards(r), 0, 'nor about one that waited: it does nothing');
  assert.equal(r.callsOf('click').length, 1);
  // a no lets go of a screen taken only to ask
  const held: (string | null)[] = [];
  whileAsked(r, () => held.push(r.cu.controlling), 'deny');
  await rejects(risky(), 'denied', /didn't confirm/);
  assert.equal(r.cu.controlling, null);
  // a yes runs the click the user saw on the card, at once
  whileAsked(r, () => held.push(r.cu.controlling), 'allow');
  await risky();
  assert.deepEqual(held, ['c2', 'c2'], 'the screen is the chat’s while the user reads the card');
  assert.equal(r.callsOf('click').length, 2);
  // and a no in a chat that was already at work leaves it the screen
  whileAsked(r, () => {}, 'deny');
  await rejects(risky(), 'denied');
  assert.equal(r.cu.controlling, 'c2');
});

/** Each way the background tools do something that can't be undone, and the helper request that does it. */
const RISKY: [tool: string, args: object, does: string][] = [
  ['desktop_app_click', { app: 'Notes', element_index: 7, irreversible: true }, 'app.click'],
  ['desktop_app_menu', { app: 'Notes', path: ['File', 'Delete Note'] }, 'app.menu'],
  ['desktop_app_batch', { app: 'Notes', actions: [{ action: 'click', element_index: 7, irreversible: true }] }, 'app.click'],
  ['desktop_app_file_panel', { app: 'Notes', folder: '/d', confirm: true, irreversible: true }, 'app.filePanel'],
  ['desktop_app_script', { app: 'Notes', script: 'delete note 1' }, 'app.script'],
];
/** Notes, where c1 works in the background; c2 has seen its window. */
async function sharedNotes() {
  const r = appRig();
  r.helper.answers['app.filePanel'] = () => ({ reached: true, confirmed: true, closed: true, pressed: 'Save' });
  r.helper.answers['app.script'] = (p: any) =>
    p.check ? { ok: true, writes: true, irreversible: ['delete'] } : { ok: true, output: 'done' };
  await r.shoot(NOTES_ID, 'c1');
  await r.shoot(NOTES_ID, 'c2');
  await r.call('desktop_app_click', { app: 'Notes', element_index: 7 }, { chatId: 'c1' });
  r.cu.queue.ms = 5000;
  return r;
}

for (const [tool, args, does] of RISKY)
  test(`CM-D37: ${tool} asks about an action that can’t be undone only once the app is the chat’s`, async () => {
    const r = await sharedNotes();
    // (the helper's own check of a script reads nothing in the app)
    const done = () => r.callsOf(does).filter((c) => !c.params.check).length;
    const before = done();
    const waited = settled(r.call(tool, args, { chatId: 'c2' }));
    await sleep(30);
    assert.deepEqual(r.cu.queue.waitingChats(), ['c2']);
    r.apps.turnEnded('c1');
    const e = await waited;
    // a batch tells the waited step in its own answer
    if (e) assert.equal(e.code, 'changed');
    assert.deepEqual([cards(r), done()], [0, before], 'no card, and nothing done');
    // a no lets go of the app taken only to ask
    const holder = () => r.apps.lockedBy(NOTES_ID, '');
    const held: (string | null)[] = [];
    r.apps.turnEnded('c2');
    await r.shoot(NOTES_ID, 'c2');
    whileAsked(r, () => held.push(holder()), 'deny');
    await settled(r.call(tool, args, { chatId: 'c2' }));
    assert.deepEqual([holder(), done()], [null, 0]);
    // a yes does it, in the app the chat already has
    whileAsked(r, () => held.push(holder()), 'allow');
    await r.call(tool, args, { chatId: 'c2' });
    assert.deepEqual(held, ['c2', 'c2']);
    assert.deepEqual([holder(), done()], ['c2', 1]);
  });

test('CM-D37: a no keeps an app the chat was already working in, and one the user took over while the card was up', async () => {
  const r = await sharedNotes();
  const risky = () => r.call('desktop_app_click', { app: 'Notes', element_index: 7, irreversible: true }, { chatId: 'c1' });
  whileAsked(r, () => {}, 'deny');
  await appRejects(risky(), 'denied');
  assert.equal(r.apps.lockedBy(NOTES_ID, ''), 'c1', 'it goes on working there');
  r.apps.turnEnded('c1');
  await r.shoot(NOTES_ID, 'c1');
  whileAsked(r, () => assert.equal(r.apps.takeOver('c1', NOTES_ID), true), 'deny');
  await appRejects(risky(), 'denied');
  assert.equal(r.apps.lockedBy(NOTES_ID, ''), 'c1', 'the user hands it back: another chat does not get it meanwhile');
  assert.equal(r.apps.handBack('c1', NOTES_ID), true);
});

test('CM-D37: a menu command, which needs no screenshot first, takes the app before it asks as well, and a no gives it back', async () => {
  const r = appRig();
  const holder = () => r.apps.lockedBy(NOTES_ID, '');
  const held: (string | null)[] = [];
  whileAsked(r, () => held.push(holder()), 'deny');
  await appRejects(r.call('desktop_app_menu', { app: 'Notes', path: ['File', 'Delete Note'] }), 'denied');
  assert.deepEqual([held, holder()], [['c1'], null]);
});

test('CM-D37: a no gives back only what its own call took: the chat’s other calls keep the app or the screen', async () => {
  const app = await sharedNotes();
  app.apps.turnEnded('c1');
  await app.shoot(NOTES_ID, 'c1');
  const desk = deskRig();
  await desk.ready([NOTES]);
  const surfaces = [
    {
      r: app,
      holder: () => app.apps.lockedBy(NOTES_ID, ''),
      click: (irreversible: boolean) => app.call('desktop_app_click', { app: 'Notes', element_index: 7, irreversible }),
      endTurn: async () => app.apps.turnEnded('c1'),
    },
    {
      r: desk,
      holder: () => desk.cu.controlling,
      click: (irreversible: boolean) => desk.call('desktop_left_click', { coordinate: [10, 10], irreversible }),
      endTurn: () => desk.d.turnEnded('c1'),
    },
  ];
  for (const { r, holder, click, endTurn } of surfaces) {
    const up = leaveCardsUp(r);
    // one call asks while another of the chat's clicks
    const asking = settled(click(true));
    const answer = await up(1);
    await click(false);
    answer('deny');
    assert.equal((await asking).code, 'denied');
    assert.equal(holder(), 'c1', 'the other call goes on there');
    await endTurn();
    assert.equal(holder(), null);
    // two ask at once: nothing is held once both are turned down
    const both = [settled(click(true)), settled(click(true))];
    for (const n of [2, 3]) (await up(n))('deny');
    assert.deepEqual(
      (await Promise.all(both)).map((e) => e.code),
      ['denied', 'denied'],
    );
    assert.equal(holder(), null);
    // a no that comes after its turn ended says nothing about the next turn's work
    const old = settled(click(true));
    const late = await up(4);
    await endTurn();
    await click(false);
    late('deny');
    await old;
    assert.equal(holder(), 'c1');
  }
});

test('CM-D37: a Shortcut runs in no app: it asks at once, and takes none', async () => {
  const r = await sharedNotes();
  const saved = [{ bundleId: 'com.apple.shortcuts', name: 'Shortcuts', level: 'full' }];
  const s = appRig({ saved });
  s.helper.answers['shortcuts.run'] = () => ({ ok: true, output: '' });
  await s.call('desktop_shortcut_run', { name: 'Send report', irreversible: true });
  assert.equal(cards(s), 1);
  assert.equal(s.callsOf('shortcuts.run').length, 1);
  assert.equal(s.apps.lockedBy('com.apple.shortcuts', ''), null);
  assert.equal(r.apps.lockedBy(NOTES_ID, ''), 'c1');
});

test('CM-D38: a chat gives the screen back in the queue all calls share, never under its own call still at work there; one that holds nothing gives nothing back', async () => {
  const r = deskRig();
  await r.ready([NOTES]);
  await r.call('desktop_left_mouse_down', { coordinate: [10, 10] });
  assert.equal(r.cu.controlling, 'c1');
  /** what happened, in order */
  const order: string[] = [];
  let finish = () => {};
  const working = r.d.serial(async () => {
    await new Promise<void>((resolve) => (finish = resolve));
    order.push(`the call at work ends, the screen is ${r.cu.controlling}'s`);
  });
  const back = r.d.giveScreenBack('c1').then(() => order.push(`given back, the screen is ${r.cu.controlling}'s`));
  await sleep(20);
  assert.deepEqual([order, r.callsOf('releaseInput').length], [[], 0], 'it waits for the call at work');
  finish();
  await Promise.all([working, back]);
  assert.deepEqual(order, ["the call at work ends, the screen is c1's", "given back, the screen is null's"]);
  assert.equal(r.callsOf('releaseInput').length, 1);
  // nothing held: nothing to release, and no place in the queue
  const n = r.released.length;
  await r.d.giveScreenBack('c1');
  await r.d.giveScreenBack('c9');
  assert.equal(r.released.length, n);
});
