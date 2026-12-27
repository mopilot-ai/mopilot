// The composer: a capsule at rest, a card while a message is written, and one primary button that dictates, sends or stops, whichever is next.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush, click, inputText } from './support/phone/component-kit';
import { mountComposer, styleOf, unmountComposers } from './support/phone/composer-kit';
import { fakeDraft } from './support/phone/drafts';
import { fakeMedia, scripted } from './support/phone/m3';

const composerPath = '../mobile/src/components/Composer';
const shellPath = '../mobile/src/components/ComposerShell';
const threadPath = '../mobile/src/screens/Thread';
const { composerRect, COMPOSER_FOOT } = await import(composerPath);
const { composerSizes, fieldLines, OPEN_MARGIN, REST_MARGIN, COMPOSER_INSET } = await import(shellPath);
const { Thread } = await import(threadPath);
const g = globalThis as any;
afterEach(async () => {
  await unmountComposers();
  for (const name of ['__phoneKeyboardHeight', '__phoneWindowTop', '__phoneFontScale', '__phoneReduceMotion']) delete g[name];
});

const STOP = 'Stop this chat’s turn';
const SEND = 'Send message';
const MIC = 'Dictate';
/** Everything beside +. */
const end = (labels: string[]) => labels.filter((label) => label !== 'Add to session');
const focus = (v: { field: () => any }) => act(async () => v.field().focus());
const blur = (v: { field: () => any }) => act(async () => v.field().blur());
/** The box itself: the first view that carries its margins. */
const box = (host: HTMLElement) =>
  [...host.querySelectorAll('[data-style]')].map(styleOf).find((st) => st.marginLeft === OPEN_MARGIN || st.marginLeft === REST_MARGIN)!;

test('the right end holds what can be done next: dictate, send, or stop, with the others beside it only where they are of use', async () => {
  const stop = () => {};
  const none = null;
  const cases: [string, Parameters<typeof mountComposer>[0], boolean, string[]][] = [
    ['at rest', {}, false, [MIC]],
    ['written in, nothing typed', {}, true, [MIC]],
    ['typed', { draft: 'hi' }, false, [MIC, SEND]],
    ['a turn runs, at rest', { composer: { running: true, stop } }, false, [STOP]],
    ['a turn runs, written in', { composer: { running: true, stop } }, true, [MIC, STOP]],
    ['a turn runs, typed', { draft: 'and this', composer: { running: true, stop } }, false, [STOP, SEND]],
    [
      'a turn runs, files on their way',
      { composer: { running: true, stop, carries: true, tray: createElement('i') } },
      false,
      [STOP, SEND],
    ],
    ['spaces are not a message', { draft: '  ' }, false, [MIC]],
    ['no microphone', { media: none }, false, [SEND]],
    ['no microphone, a turn runs', { media: none, composer: { running: true, stop } }, true, [STOP]],
    ['a new chat has no turn to stop', { composer: { running: true } }, false, [MIC]],
  ];
  for (const [name, options, focused, labels] of cases) {
    const v = await mountComposer(options);
    if (focused) await focus(v);
    assert.deepEqual(end(v.labels()), labels, name);
    await v.done();
  }
});

test('each of them does what it says, and one that cannot is disabled', async () => {
  const calls: string[] = [];
  const v = await mountComposer({ draft: 'hi', composer: { running: true, stop: () => calls.push('stop') } });
  await click(STOP);
  assert.deepEqual(calls, ['stop']);
  await click(SEND);
  assert.deepEqual(v.sent, ['hi']);
  assert.deepEqual(end(v.labels()), [STOP], 'sent: the turn that runs can be stopped, and there is nothing to send');
  await v.done();

  const none = await mountComposer({ media: null });
  assert.equal(none.button(SEND)!.disabled, true, 'nothing is typed');
  assert.equal(none.button('Add to session'), null, 'without media there is no +');
  await none.done();

  const held = await mountComposer({ composer: { running: true, stop: () => {}, stopDisabled: true } });
  assert.equal(held.button(STOP)!.disabled, true);
  await held.done();

  const going = await mountComposer({ composer: { running: true, stop: () => {}, stopping: true } });
  assert.deepEqual(end(going.labels()), ['Stopping…'], 'a tapped Stop says so until the turn has ended');
  assert.equal(going.button('Stopping…')!.disabled, true);
  assert.ok(going.host.querySelector('[role="progressbar"]'));
});

test('it is a capsule of one line at rest, and a card while it has the keyboard, a draft, or something to show', async () => {
  const pills = createElement('button', { 'aria-label': 'Model, Opus 5.5' });
  const v = await mountComposer({ composer: { pills } });
  const holder = () => v.button('Model, Opus 5.5')!.parentElement!;
  const rest = () => {
    const b = box(v.host);
    assert.equal(b.marginLeft, REST_MARGIN);
    assert.equal(holder().getAttribute('pointer-events'), 'none', 'at rest the pills take no touch');
    assert.equal(holder().getAttribute('importantforaccessibility'), 'no-hide-descendants', 'and are not read out');
    assert.equal(styleOf(holder()).opacity, 0);
  };
  const card = (why: string) => {
    assert.equal(box(v.host).marginLeft, OPEN_MARGIN, why);
    assert.equal(holder().getAttribute('pointer-events'), 'box-none', why);
    assert.equal(styleOf(holder()).opacity, 1, why);
  };
  rest();
  await focus(v);
  card('the keyboard is in it');
  await inputText('Message', 'hello');
  await blur(v);
  card('a draft keeps it open');
  await act(async () => v.draft.set(''));
  rest();
  await v.done();

  const tray = await mountComposer({ composer: { tray: createElement('b', null, 'a quote') } });
  assert.equal(box(tray.host).marginLeft, OPEN_MARGIN);
  assert.match(tray.text(), /a quote/);
});

test('the discs keep their place when it opens, and Reduce Motion takes the way there', async () => {
  const bar = (host: HTMLElement) => [...host.querySelectorAll('[data-style]')].map(styleOf).find((st) => st.left === COMPOSER_INSET)!;
  const v = await mountComposer();
  const { rest, disc } = composerSizes(1);
  assert.equal(rest, 56);
  assert.equal(bar(v.host).marginBottom, disc, 'in the middle of the capsule');
  assert.equal(disc, COMPOSER_INSET, 'as far from its edge as from the card’s');
  assert.equal(box(v.host).transitionDuration, 350, 'it opens with the keyboard');
  await v.done();
  g.__phoneReduceMotion = true;
  const still = await mountComposer();
  assert.equal(box(still.host).transitionDuration, undefined);
});

test('at larger text the capsule grows with its line, and the field never takes more than its share of the screen', () => {
  assert.equal(composerSizes(1.35).rest, 24 * 1.35 + 32);
  assert.equal(fieldLines(926, 24, false), 6, 'six lines, then it scrolls');
  assert.equal(fieldLines(667, 24, false), 4, 'fewer where the keyboard leaves little');
  assert.equal(fieldLines(667, 24, true), 2, 'and fewer still under files');
  assert.equal(fieldLines(568, 60, true), 2, 'never less than two');
});

test('a tap anywhere on its text takes the keyboard, and a new key builds the field anew', async () => {
  const v = await mountComposer();
  let wrapper = v.field();
  while (!wrapper.__touchEnd) wrapper = wrapper.parentElement;
  let focused = 0;
  v.field().focus = () => focused++;
  await act(async () => wrapper.__touchEnd());
  assert.equal(focused, 1);
  await v.done();
  const auto = await mountComposer({ composer: { focusKey: 'plan', autoFocus: true } });
  assert.equal(auto.field().getAttribute('data-auto-focus'), 'true');
  assert.equal(box(auto.host).marginLeft, OPEN_MARGIN, 'it opens with the field that takes the keyboard');
});

test('+ hands over where the box stands: right above the keyboard while that is up, which a measure does not see', async () => {
  const boxes: any[] = [];
  g.__phoneWindowTop = 830;
  const v = await mountComposer({ composer: { onAttach: (at: any) => boxes.push(at) } });
  await click('Add to session');
  g.__phoneKeyboardHeight = 336;
  await click('Add to session');
  assert.deepEqual(boxes, [
    { x: 0, y: 830, width: 300, height: 40 },
    { x: 0, y: 926 - 336 - COMPOSER_FOOT - 40, width: 300, height: 40 },
  ]);
  await v.done();
  const above = { x: 8, y: 200, width: 100, height: 102 };
  assert.deepEqual(composerRect(above, 590), above, 'one that already stands above the keyboard stays where it was measured');
});

test('in a chat + opens the menu over the page, and the mic records into the message', async () => {
  const { runtime } = scripted((m) =>
    m === 'chat.follow' ? { rev: 1, feedSeq: 0, session: { turn: 'idle', cards: [] }, itemsShape: 'rows', items: [] } : undefined,
  );
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const { media, log } = fakeMedia();
  await act(async () => root.render(createElement(Thread, { runtime, chatId: 'c', back: () => {}, drafts: fakeDraft(''), media })));
  await flush();
  assert.equal(host.querySelector('[role="menuitem"]'), null);
  await click('Add to session');
  assert.deepEqual(
    [...host.querySelectorAll('[role="menuitem"]')].map((row) => row.getAttribute('aria-label')),
    ['Camera', 'Photos', 'Files'],
  );
  await click('Camera');
  assert.ok(log.includes('camera'));
  await click(MIC);
  assert.ok(log.includes('start'));
  await click('Cancel recording');
  assert.ok(log.includes('cancel'));
  await act(async () => root.unmount());
  host.remove();
});

test('Stop asks the computer, for a turn that works and for one that waits for you', async () => {
  for (const turn of ['running', 'awaitingUser']) {
    const { runtime, calls } = scripted((m) =>
      m === 'chat.follow' ? { rev: 1, feedSeq: 0, session: { turn, cards: [] }, itemsShape: 'rows', items: [] } : undefined,
    );
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(createElement(Thread, { runtime, chatId: 'c', back: () => {}, drafts: fakeDraft('') })));
    await flush();
    await click(STOP);
    assert.ok(
      calls.some(([m]) => m === 'chat.stop'),
      turn,
    );
    await act(async () => root.unmount());
    host.remove();
  }
});
