// Which Enter and number presses are the end of somebody's typing rather than an answer to a card (src/components/thread/typingTail.ts).
import { beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { window } from './support/dom.ts';

const { cardCame, endsTyping, TYPING_QUIET_MS } = await import('../src/components/thread/typingTail.ts');

let now = 1_000_000;
mock.method(performance, 'now', () => now);
let box: HTMLTextAreaElement;
/** A chat's message box, holding `text`. */
function messageBox(text = '', tag = 'textarea') {
  const wrap = document.createElement('div');
  wrap.dataset.composerChat = 'chat';
  box = document.createElement(tag) as HTMLTextAreaElement;
  // the app's own box is an editor, not a form field
  if (tag === 'div') Object.defineProperty(box, 'isContentEditable', { value: true });
  if (tag === 'div') box.textContent = text;
  else box.value = text;
  wrap.append(box);
  document.body.append(wrap);
}
messageBox();
const comeTo = (at: Element) => at.dispatchEvent(new window.FocusEvent('focusin', { bubbles: true }) as any);

/** Presses a key `after` ms after the last one, outside any field unless `at` says so: whether a card must leave it alone. */
function press(key: string, after = 50, at: Element = document.body, init: Record<string, unknown> = {}): boolean {
  now += after;
  const e = new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  at.dispatchEvent(e as any);
  return endsTyping(e);
}
/** Types into the box as a person does, a key and what it wrote at a time. */
function type(text: string) {
  for (const c of text) {
    press(c, 50, box);
    box.value += c;
  }
}
const click = (at: Element) => at.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true }) as any);

beforeEach(() => {
  now += 60_000;
  box.value = '';
  click(document.body);
});

test('Enter and the numbers answer when nothing was typed', () => {
  assert.equal(press('Enter'), false);
  assert.equal(press('1'), false);
  assert.equal(press('2'), false);
  assert.equal(press('Enter', 50, document.body, { metaKey: true }), false);
});

test('the rest of a sentence answers nothing once the card stands where the box was, until the keys are quiet', () => {
  type('run the ');
  assert.equal(press('3'), true);
  press('x');
  press(' ');
  press('Backspace');
  assert.equal(press('Enter', TYPING_QUIET_MS - 1), true);
  assert.equal(press('Enter', TYPING_QUIET_MS), false);
});

test('a chord that sends or allows is held back like Enter alone', () => {
  type('ship it');
  assert.equal(press('Enter', 50, document.body, { metaKey: true }), true);
  type('ship it');
  assert.equal(press('Enter', 50, document.body, { metaKey: true, shiftKey: true }), true);
});

test('digits go on from words, and pasting is typing; a shortcut is not', () => {
  type('version ');
  for (const digit of '12345678912345') assert.equal(press(digit, 200), true);
  press('v', TYPING_QUIET_MS + 1, document.body, { metaKey: true });
  assert.equal(press('Enter'), true);
  press('V', TYPING_QUIET_MS + 1, document.body, { ctrlKey: true });
  assert.equal(press('Enter'), true);
  press('k', TYPING_QUIET_MS + 1, document.body, { metaKey: true });
  assert.equal(press('Enter'), false);
});

test('the same key again is a person waiting for the card: a second after the first it answers', () => {
  type('go');
  assert.equal(press('Enter', 900), true);
  assert.equal(press('Enter', 500), true);
  assert.equal(press('Enter', 499), true);
  assert.equal(press('Enter', 1), false);
  // a different one goes on from the typing
  type('go');
  assert.equal(press('1', 900), true);
  assert.equal(press('2', 900), true);
  assert.equal(press('2', 900), true);
  assert.equal(press('2', 100), false);
});

test("an input method's keys and a dead key are typing, a modifier alone is nothing", () => {
  for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
    press('n', 60_000, box, init);
    assert.equal(press('Enter'), true);
  }
  for (const key of ['Process', 'Dead']) {
    press(key, 60_000);
    assert.equal(press('1'), true);
  }
  for (const key of ['Shift', 'Control', 'Alt', 'Meta']) press(key, 60_000);
  assert.equal(press('Enter'), false);
  // a browser filling in a form sends keys with no name
  const nameless = new window.KeyboardEvent('keydown', { bubbles: true });
  Object.defineProperty(nameless, 'key', { value: undefined });
  document.body.dispatchEvent(nameless as any);
  assert.equal(press('Enter'), false);
});

test('Tab, an arrow or a click outside a field is the person looking at the card', () => {
  for (const key of ['Tab', 'ArrowUp', 'ArrowDown']) {
    type('wait');
    press(key);
    assert.equal(press('Enter'), false);
  }
  type('wait');
  click(document.body);
  assert.equal(press('1'), false);
  // a click that puts the caret in the box is not
  type('wait');
  click(box);
  assert.equal(press('1'), true);
  // nor an arrow in it
  type('wait');
  press('ArrowUp', 50, box);
  assert.equal(press('1'), true);
});

test('a new line in the box is typing; the Enter that sends is not', () => {
  press('Enter', 60_000, box, { shiftKey: true });
  assert.equal(press('1'), true);
  press('Enter', 60_000, box);
  assert.equal(press('1'), false);
});

test('an answer typed into a question card is done with its Enter: the next question takes a number at once', () => {
  const question = document.createElement('div');
  question.className = 'question-card';
  const field = document.createElement('input');
  question.append(field);
  document.body.append(question);
  press('y', 60_000, field);
  press('Enter', 50, field);
  assert.equal(press('1'), false);
  question.remove();
});

/** A card comes in the place of a chat's message box, which goes with the words it holds; the next chat has an empty one. */
function cardFor(text: string, tag = 'textarea') {
  box.parentElement!.remove();
  cardCame();
  messageBox(text, tag);
}

test('a card in the place of words not sent yet takes no Enter for a second, however they came there', () => {
  type('and then the tests');
  now += 30_000;
  cardFor('');
  assert.equal(press('Enter', 300), true);
  assert.equal(press('Enter', TYPING_QUIET_MS), false);
  // the words count once: the next card in line takes an answer at once
  cardCame();
  assert.equal(press('1', 10), false);

  // a draft that was there before, an earlier message brought back: come to with a click, no key and no typing
  for (const tag of ['textarea', 'div']) {
    cardFor('a draft', tag);
    click(document.body);
    comeTo(box);
    now += 30_000;
    cardFor('');
    assert.equal(press('Enter', 10), true, tag);
    now += 60_000;
  }
});

test('an empty box, one left with a click or one still there keeps no card waiting', () => {
  for (const text of ['', '  ']) {
    cardFor(text);
    comeTo(box);
    cardFor('');
    assert.equal(press('Enter', 10), false);
  }
  type('left');
  click(document.body);
  cardFor('');
  assert.equal(press('Enter', 10), false);
  // a sub-agent's card above the box in use
  type('still here');
  now += 30_000;
  cardCame();
  assert.equal(press('Enter', 10), false);
  // a field that is no message box: the chat search, which goes as its Enter opens a chat with a card
  const search = document.createElement('input');
  search.value = 'release';
  document.body.append(search);
  click(document.body);
  comeTo(search);
  search.remove();
  cardCame();
  assert.equal(press('Enter', 10), false);
});

test('a key a busy window handles late does not cut the wait short', () => {
  type('and then');
  now += 5000;
  cardFor('');
  const late = new window.KeyboardEvent('keydown', { key: 'x', bubbles: true });
  Object.defineProperty(late, 'timeStamp', { value: now - 3000 });
  document.body.dispatchEvent(late as any);
  assert.equal(press('Enter', 10), true);
});
