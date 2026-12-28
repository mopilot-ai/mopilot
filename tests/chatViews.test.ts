// Which chat view a request means (src/lib/chatViews.ts): the one with the focus, else the first in sight; and the chat a page shows
// without being its route, which the app menu's Find in Chat searches on a bot's or MoMo's page.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { chatOnPage, chatViewFor, findInChat } from '../src/lib/chatViews.ts';

beforeEach(() => {
  document.body.innerHTML = '';
});
const draw = (html: string) => {
  document.body.innerHTML = html;
};
const view = (id: string, chat: string) => `<div class="thread-view" id="${id}" data-thread-id="${chat}"><input /></div>`;

test('the view with the focus answers for its chat, else the first in sight; a hidden one never does', () => {
  draw(`<div hidden>${view('behind', 'a')}</div>${view('main', 'a')}${view('side', 'a')}${view('other', 'b')}`);
  assert.equal(chatViewFor('a')?.id, 'main');
  document.querySelector<HTMLElement>('#side input')!.focus();
  assert.equal(chatViewFor('a')?.id, 'side');
  document.querySelector<HTMLElement>('#other input')!.focus();
  assert.equal(chatViewFor('a')?.id, 'main', 'the focus is in another chat');
  assert.equal(chatViewFor('b')?.id, 'other');
  assert.equal(chatViewFor('c'), null);
});

test('the chat a page shows is the first in sight; a transcript that is no chat of MoPilot is none', () => {
  assert.equal(chatOnPage(), null);
  draw(`<div class="thread-view native-session-view"></div><div hidden>${view('kept', 'side')}</div>`);
  assert.equal(chatOnPage(), null);
  draw(`<div hidden>${view('kept', 'side')}</div>${view('bot', 'bot-home')}`);
  assert.equal(chatOnPage(), 'bot-home');
});

test('find is asked of the chat named, else of the one the page shows, and of nobody without either', () => {
  const asked: unknown[] = [];
  const onFind = (event: Event) => asked.push((event as CustomEvent).detail);
  window.addEventListener('find-in-chat', onFind);
  findInChat(null);
  assert.deepEqual(asked, []);
  draw(view('momo', 'momo-chat'));
  findInChat(null);
  findInChat('a');
  window.removeEventListener('find-in-chat', onFind);
  assert.deepEqual(asked, [{ threadId: 'momo-chat' }, { threadId: 'a' }]);
});
