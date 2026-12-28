// Where the chat's list goes for a field among the messages once the keyboard comes: by what the keyboard or the header would hide of it, and never for the message box.
import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { act, createElement, createRoot } from './support/phone/component-kit';

const path = '../mobile/src/chat/useFieldInSight';
const { cardOfFields, moveFor, pinnedField, readerMoves, useFieldInSight } = await import(path);
const cardPath = '../mobile/src/components/RequestCard';
const { RequestCard } = await import(cardPath);
const g = globalThis as any;

afterEach(() => {
  mock.timers.reset();
  delete g.__phoneReduceMotion;
});

test('a field under the keyboard comes up with what stands below it, one under the header comes down, and one in sight stays', () => {
  assert.equal(moveFor(540, 47, 100, 300), 287, 'its foot stands at the line');
  assert.equal(moveFor(200, 47, 100, 300), 0);
  assert.equal(moveFor(60, 47, 100, 300), -40, 'the lifted list had pushed it under the header');
  assert.equal(moveFor(150, 400, 100, 300), 50, 'a field taller than the room keeps its first line');
});

/** The hook in a page whose list stands with a field `top` down the screen and 1400 down its content; `inside` false: the field is not one of the list's. */
async function page(list = true) {
  const moves: { y: number; animated: boolean }[] = [];
  const place = { top: 540, inside: true, pinned: false };
  const ref = { current: { getInnerViewRef: () => 'content', scrollTo: (to: { y: number; animated: boolean }) => void moves.push(to) } };
  const dock = { current: 60 };
  let typing = false;
  const Page = () => ((typing = useFieldInSight(list ? ref : null, 90, dock, () => place.pinned)), null);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  await act(async () => root.render(createElement(Page)));
  const field = document.body.appendChild(document.createElement('input')) as any;
  field.measureLayout = (content: unknown, done: (...box: number[]) => void, fail: () => void) =>
    content === 'content' && place.inside ? done(0, 1400, 300, 47) : fail();
  field.measureInWindow = (done: (...box: number[]) => void) => done(0, place.top, 300, 47);
  return {
    moves,
    place,
    field,
    keyboard: () => act(async () => g.__keyboardListeners.keyboardWillShow({ endCoordinates: { screenY: 458 } })),
    stands: () => act(async () => g.__keyboardListeners.keyboardDidShow?.({ endCoordinates: { screenY: 458 } })),
    hides: () => act(async () => g.__keyboardListeners.keyboardWillHide({ endCoordinates: { screenY: 812 } })),
    typing: () => typing,
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
      field.remove();
    },
  };
}
const tick = (ms: number) => act(async () => mock.timers.tick(ms));

test('the list moves once the surface has made its own move, and only for a field that is its own', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const p = await page();
  p.field.focus();
  await p.keyboard();
  await tick(49);
  assert.deepEqual(p.moves, [], 'the surface moves first');
  await p.keyboard();
  await tick(50);
  // the field's foot at 458 (the keys) - 60 (the dock) - 96 (the card's buttons) = 302, from 587; the list stood at 1400 - 540
  assert.deepEqual(p.moves, [{ y: 860 + 285, animated: true }], 'told twice, moved once');
  p.place.top = 200;
  await p.keyboard();
  await tick(50);
  p.place.top = 540;
  p.place.inside = false;
  await p.keyboard();
  await tick(50);
  p.field.blur();
  p.place.inside = true;
  await p.keyboard();
  await tick(50);
  assert.equal(p.moves.length, 1, 'one in sight, the message box, and no field at all');
  p.field.focus();
  await p.keyboard();
  await p.done();
  await tick(50);
  assert.equal(p.moves.length, 1, 'a page that is gone moves nothing');
  assert.equal(g.__keyboardListeners.keyboardWillShow, undefined);
});

test('a move that was cut short is finished once the keyboard stands, and one that arrived is left alone', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const p = await page();
  p.field.focus();
  await p.keyboard();
  await tick(50);
  assert.deepEqual(p.moves.splice(0), [{ y: 860 + 285, animated: true }]);
  // an iPhone 13 stopped it 34 points before its end
  p.place.top = 540 - 285 + 34;
  await p.stands();
  await tick(199);
  assert.deepEqual(p.moves, [], 'what is still on its way is not started again');
  await tick(1);
  assert.deepEqual(p.moves.splice(0), [{ y: 1400 - 289 + 34, animated: true }], 'to the same place');
  p.place.top = 540 - 285;
  await p.stands();
  await tick(200);
  assert.deepEqual(p.moves, []);
  // the reader's finger took the list meanwhile: where it goes is theirs
  p.place.top = 540;
  await p.stands();
  await tick(100);
  readerMoves();
  await tick(200);
  assert.deepEqual(p.moves, []);
  // a keyboard that is there at once: one look, not two
  p.place.top = 540;
  await p.keyboard();
  await p.stands();
  await tick(400);
  assert.equal(p.moves.length, 1);
  await p.done();
});

test('with Reduce Motion the list is there at once, and the older path has nothing to do', async () => {
  g.__phoneReduceMotion = true;
  mock.timers.enable({ apis: ['setTimeout'] });
  const p = await page();
  p.field.focus();
  await p.keyboard();
  await tick(50);
  assert.deepEqual(p.moves, [{ y: 1145, animated: false }]);
  await p.done();
  const older = await page(false);
  assert.equal(g.__keyboardListeners?.keyboardWillShow, undefined);
  await older.done();
});

/** A card from 400 to 730 on the screen: the field's foot is at 587. */
const box = (tall = 330) => ({ measureInWindow: (done: (...box: number[]) => void) => done(0, 400, 300, tall) });
/** 458 (the keys) - 60 (the dock) - 143 (from the field to the card's end) - 12 = 243, from 587. */
const WHOLE = { y: 860 + 344, animated: true };

test('in a card all that stands under the field is in sight too, down to the card’s end', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const p = await page();
  const own = document.body.appendChild(Object.assign(document.createElement('div'), box()));
  const covered = document.body.appendChild(Object.assign(document.createElement('div'), box()));
  const gone = cardOfFields(covered);
  const look = async () => {
    p.field.focus();
    await p.keyboard();
    await tick(50);
    return p.moves.splice(0);
  };
  assert.deepEqual(
    await look(),
    [{ y: 860 + 285, animated: true }],
    'a card at the same height in a chat under this one is not the field’s',
  );
  own.append(p.field);
  const leave = cardOfFields(own);
  assert.deepEqual(await look(), [WHOLE]);
  leave();
  assert.deepEqual(await look(), [{ y: 860 + 285, animated: true }], 'a card that is gone counts no more');
  gone();
  await p.done();
  own.remove();
  covered.remove();
});

test('of a form taller than the room the field goes up only as far as the words over it stay under the header', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const p = await page();
  const form = document.body.appendChild(Object.assign(document.createElement('div'), box(700)));
  form.append(p.field);
  const leave = cardOfFields(form);
  p.field.focus();
  await p.keyboard();
  await tick(50);
  // the header ends at 90: 12 of air and 40 for the words, so the field stands at 142 and not at 102
  assert.deepEqual(p.moves.splice(0), [{ y: 860 + 398, animated: true }]);
  // one that stands higher already comes down for them: an iPhone 13 had the field right under the header and its words behind it
  p.place.top = 102;
  await p.keyboard();
  await tick(50);
  assert.deepEqual(p.moves.splice(0), [{ y: 860 + 398, animated: true }]);
  // and one that stands there stays
  p.place.top = 142;
  await p.keyboard();
  await tick(50);
  assert.deepEqual(p.moves, []);
  leave();
  await p.done();
  form.remove();
});

test('a card that is not drawn, as a renderer without views gives it, is none', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  assert.equal(cardOfFields(null), undefined);
  const p = await page();
  p.field.focus();
  await p.keyboard();
  await tick(50);
  assert.deepEqual(p.moves, [{ y: 860 + 285, animated: true }]);
  await p.done();
});

test('the last question of a card, with Back under its buttons, comes up as a whole', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const p = await page();
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const card = {
    id: 1,
    rev: 1,
    title: 'Questions',
    questions: [{ id: 'a', question: 'Anything else?', isOther: true }],
    choices: [{ key: 'send', label: 'Send answers' }],
  };
  await act(async () => root.render(createElement(RequestCard, { card, answer: async () => true })));
  Object.assign(host.firstElementChild!, box());
  const words = host.querySelector('input')!;
  Object.assign(words, { measureLayout: p.field.measureLayout, measureInWindow: p.field.measureInWindow });
  words.focus();
  await p.keyboard();
  await tick(50);
  assert.deepEqual(p.moves, [WHOLE]);
  await act(async () => root.unmount());
  host.remove();
  await p.done();
});

test('while a field among the messages has the keyboard the page is told, so that the round arrow does not stand on the next one', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const p = await page();
  p.field.focus();
  assert.equal(p.typing(), false);
  await p.keyboard();
  await tick(50);
  assert.equal(p.typing(), true);
  // over to the message box, the keyboard still up
  p.place.inside = false;
  await p.keyboard();
  await tick(50);
  assert.equal(p.typing(), false);
  // a message being changed stands pinned at the top: it is one of the list's as well
  p.place.pinned = true;
  let again = 0;
  pinnedField(p.field, () => void again++);
  await p.keyboard();
  await tick(50);
  assert.deepEqual([p.typing(), again], [true, 1]);
  // the keyboard goes, and with it a look that still waited
  p.place.pinned = false;
  p.place.inside = true;
  p.moves.splice(0);
  await p.stands();
  await p.hides();
  await tick(400);
  assert.deepEqual([p.typing(), p.moves], [false, []]);
  await p.done();
});
