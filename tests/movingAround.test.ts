// Mouse back and forward, the Mac's swipe, the prompt actions and the turn rail's search.
import { window } from './support/dom.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { installNative } = await import('../src/lib/native.ts');
const { fakeNative } = await import('./support/ports/native.ts');
installNative(fakeNative({}));
const { createElement: h, act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { useStore } = await import('../src/store/core.ts');
const { mouseHistoryButtons, swipeHistory } = await import('../src/session/movingAround.ts');
const { stepPrompt } = await import('../src/lib/promptStep.ts');
const { useMessageSteps } = await import('../src/components/thread/useMessageSteps.ts');
const { TurnSearch } = await import('../src/components/thread/TurnSearch.tsx');

const route = () => (useStore.getState().route as { id?: string }).id;
const history = () =>
  useStore.setState({
    route: { name: 'thread', id: 'b' },
    back: [{ name: 'thread', id: 'a' }],
    forward: [{ name: 'thread', id: 'c' }],
  } as never);
const mouse = (type: string, button: number, target: EventTarget = window as never) =>
  target.dispatchEvent(new window.MouseEvent(type, { button, bubbles: true, cancelable: true }) as never);

test('buttons 3 and 4 go back and forward once; the browser pane and a dialog keep theirs', () => {
  const off = mouseHistoryButtons();
  history();
  assert.equal(mouse('mousedown', 3), false);
  assert.equal(route(), 'b', 'the press alone moves nothing');
  mouse('mouseup', 3);
  assert.equal(route(), 'a');
  history();
  mouse('mouseup', 4);
  assert.equal(route(), 'c');
  history();
  assert.equal(mouse('mousedown', 0), true);
  mouse('mouseup', 0);
  const pane = document.body.appendChild(document.createElement('div'));
  pane.className = 'browser-pane';
  mouse('mouseup', 3, pane);
  assert.equal(route(), 'b');
  pane.className = 'popover-layer';
  mouse('mouseup', 3);
  assert.equal(route(), 'b');
  pane.remove();
  off();
  mouse('mouseup', 3);
  assert.equal(route(), 'b');
});

test('a swipe turns the app history, or the browser page it is over', () => {
  document.elementFromPoint ??= () => null;
  history();
  swipeHistory(undefined);
  swipeHistory({ direction: 'up' });
  assert.equal(route(), 'b');
  swipeHistory({ direction: 'left' });
  assert.equal(route(), 'a');
  history();
  swipeHistory({ direction: 'right' });
  assert.equal(route(), 'c');
  history();
  const asked: unknown[] = [];
  const on = (e: Event) => asked.push((e as CustomEvent).detail);
  window.addEventListener('workspace-shortcut', on as never);
  // a native page view gives no :hover: the pane under the pointer's point is looked up, and the swipe goes to it
  const pane = document.body.appendChild(document.createElement('div'));
  pane.className = 'browser-pane';
  pane.dataset.paneId = 'tab-2';
  const stage = pane.appendChild(document.createElement('div'));
  const under = document.elementFromPoint;
  document.elementFromPoint = ((x: number, y: number) => (x === 700 && y === 40 ? stage : null)) as never;
  swipeHistory({ direction: 'left', x: 700, y: 40 });
  swipeHistory({ direction: 'right', x: 700, y: 40 });
  assert.equal(route(), 'b');
  swipeHistory({ direction: 'left', x: 1, y: 40 });
  assert.equal(route(), 'a', 'beside the pane it is the app that goes back');
  document.elementFromPoint = under;
  pane.remove();
  window.removeEventListener('workspace-shortcut', on as never);
  assert.deepEqual(asked, [
    { id: 'browser-back', paneId: 'tab-2' },
    { id: 'browser-forward', paneId: 'tab-2' },
  ]);
});

const items = ['First question', 'Second question about the parser', `${'long '.repeat(30)}needle tail`].map((prompt, i) => ({
  id: `p${i}`,
  prompt,
}));

test('Previous and Next prompt scroll the named chat only, and do nothing past either end', async () => {
  const went: string[] = [];
  const scroll = document.createElement('div');
  scroll.innerHTML = items.map((i) => `<p data-navigation-id="${i.id}"></p>`).join('');
  Object.defineProperty(scroll, 'clientHeight', { value: 500 });
  scroll.getBoundingClientRect = () => ({ top: 0 }) as DOMRect;
  [...scroll.children].forEach((el, i) => ((el as HTMLElement).getBoundingClientRect = () => ({ top: (i - 1) * 400 }) as DOMRect));
  const ref = { current: scroll };
  const onNavigate = (id: string) => went.push(id);
  const onStep = () => {};
  const Probe = () => (useMessageSteps({ threadId: 't', items: items as never, scrollRef: ref, inPane: false, onNavigate, onStep }), null);
  const root = createRoot(document.createElement('div'));
  await act(async () => root.render(h(Probe)));
  stepPrompt('t', false);
  stepPrompt('t', true);
  stepPrompt('other', true);
  stepPrompt(null, true);
  assert.deepEqual(went, ['p1', 'p2']);
  ref.current = null as never;
  stepPrompt('t', true);
  assert.equal(went.length, 2);
  await act(async () => root.unmount());
});

test('the rail search filters as one types, marks the match, and Escape clears before it closes', async () => {
  const went: string[] = [];
  let opened = 0;
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const props = { items: items as never, onOpen: () => opened++, onNavigate: (id: string) => went.push(id) };
  const none = { hasOlder: false, loadingOlder: false, onLoadOlder: async () => {} };
  await act(async () => root.render(h(TurnSearch, { ...props, ...none })));
  const button = host.querySelector('button')!;
  const click = (el: Element) => act(async () => (el as HTMLElement).click());
  const input = () => document.querySelector('.turn-search-input') as HTMLInputElement | null;
  const list = () => [...document.querySelectorAll('.turn-search-row')];
  const type = (value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(input(), value);
      input()!.dispatchEvent(new window.Event('input', { bubbles: true }) as never);
    });
  const press = (name: string, on: EventTarget = input()!) =>
    act(async () => void on.dispatchEvent(new window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }) as never));
  await click(button);
  assert.equal(opened, 1);
  assert.equal(list().length, 3);
  await type('PARSER');
  assert.equal(list().length, 1);
  assert.equal(document.querySelector('.turn-search-row mark')!.textContent, 'parser');
  await type('needle');
  assert.match(list()[0].textContent!, /^….*needle tail$/);
  await type('zzz');
  assert.equal(document.querySelector('.turn-search-none')!.textContent, 'No matches');
  await press('Enter');
  await press('x');
  await press('Escape');
  assert.equal(input()!.value, '');
  await press('Escape');
  assert.equal(input(), null);
  await click(button);
  await type('second');
  await press('Enter');
  assert.deepEqual(went, ['p1']);
  assert.equal(input(), null);
  await click(button);
  await click(list()[0]);
  assert.deepEqual(went, ['p1', 'p0']);
  await click(button);
  await click(button);
  assert.equal(input(), null);
  await act(async () => root.unmount());
  host.remove();
});

test('with older messages unloaded the search says what it looked through, and loads more', async () => {
  let asked = 0;
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const onLoadOlder = async () => void asked++;
  const render = (more: { items: object[]; hasOlder: boolean; loadingOlder: boolean }) =>
    act(async () =>
      root.render(h(TurnSearch, { ...(more as never as object), onOpen: () => {}, onNavigate: () => {}, onLoadOlder } as never)),
    );
  await render({ items, hasOlder: true, loadingOlder: false });
  await act(async () => host.querySelector('button')!.click());
  const field = document.querySelector('.turn-search-input') as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(field, 'opening');
    field.dispatchEvent(new window.Event('input', { bubbles: true }) as never);
  });
  const none = () => document.querySelector('.turn-search-none')?.textContent;
  const older = () => document.querySelector('.turn-search-older') as HTMLButtonElement | null;
  assert.equal(none(), 'No matches in loaded messages');
  const press = new window.MouseEvent('mousedown', { bubbles: true, cancelable: true });
  assert.equal(older()!.dispatchEvent(press as never), false, 'the box keeps the focus');
  await act(async () => older()!.click());
  assert.equal(asked, 1);
  assert.equal(document.activeElement, field, 'typing goes on in the box');
  await render({ items, hasOlder: true, loadingOlder: true });
  assert.equal(older()!.textContent, 'Loading earlier messages');
  await act(async () => older()!.click());
  assert.equal(asked, 1);
  await render({ items: [{ id: 'p', prompt: 'The opening ask' }, ...items], hasOlder: false, loadingOlder: false });
  assert.equal(document.querySelector('.turn-search-row mark')!.textContent, 'opening');
  assert.equal(older(), null);
  await act(async () => root.unmount());
  host.remove();
});

test('closing the search gives the focus and the caret back', async () => {
  const draft = document.body.appendChild(document.createElement('div'));
  draft.contentEditable = 'true';
  draft.tabIndex = 0;
  draft.textContent = 'kept draft';
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const props = { items: items as never, onOpen: () => {}, onNavigate: () => {}, hasOlder: false, loadingOlder: false };
  await act(async () => root.render(h(TurnSearch, { ...props, onLoadOlder: async () => {} })));
  const button = host.querySelector('button')!;
  draft.focus();
  window.getSelection()!.collapse(draft.firstChild! as never, 3);
  const escape = () =>
    act(
      async () =>
        void document.activeElement!.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }) as never),
    );
  for (const close of [escape, () => act(async () => (document.querySelector('.turn-search-row') as HTMLElement).click())]) {
    const press = new window.MouseEvent('mousedown', { bubbles: true, cancelable: true });
    assert.equal(button.dispatchEvent(press as never), false, 'the press takes no focus');
    await act(async () => button.click());
    window.getSelection()!.removeAllRanges();
    assert.notEqual(document.activeElement, draft);
    await close();
    assert.equal(document.activeElement, draft);
    assert.equal(window.getSelection()!.anchorOffset, 3);
  }
  // what had the focus is gone by the time the list closes
  draft.focus();
  await act(async () => button.click());
  draft.remove();
  await escape();
  assert.equal(document.querySelector('.turn-search-input'), null);
  await act(async () => root.unmount());
  host.remove();
});

test('a match far into a prompt is cut around, so the one line shows it', async () => {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const prompt = `${'x'.repeat(34)} needle and more`;
  const props = { onOpen: () => {}, onNavigate: () => {}, hasOlder: false, loadingOlder: false, onLoadOlder: async () => {} };
  await act(async () => root.render(h(TurnSearch, { ...props, items: [{ id: 'p', prompt }] as never })));
  await act(async () => host.querySelector('button')!.click());
  const field = document.querySelector('.turn-search-input') as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(field, 'needle');
    field.dispatchEvent(new window.Event('input', { bubbles: true }) as never);
  });
  const row = document.querySelector('.turn-search-row')!.textContent!;
  assert.ok(row.indexOf('needle') <= 8, row);
  await act(async () => root.unmount());
  host.remove();
});

test('a second press while the scroll is still on its way goes one prompt further, not to the same one again', async () => {
  const went: string[] = [];
  const scroll = document.createElement('div');
  scroll.innerHTML = items.map((i) => `<p data-navigation-id="${i.id}"></p>`).join('');
  Object.defineProperty(scroll, 'clientHeight', { value: 500 });
  scroll.getBoundingClientRect = () => ({ top: 0 }) as DOMRect;
  // mid-scroll: the view is still below every prompt, so measuring would name the last one each time
  [...scroll.children].forEach((el) => ((el as HTMLElement).getBoundingClientRect = () => ({ top: -100 }) as DOMRect));
  const ref = { current: scroll };
  let coming: string | null = null;
  const onNavigate = (id: string) => went.push((coming = id));
  const onStep = () => {};
  const heading = () => coming;
  const Probe = () => (
    useMessageSteps({ threadId: 't', items: items as never, scrollRef: ref, inPane: false, onNavigate, onStep, heading }), null
  );
  const root = createRoot(document.createElement('div'));
  await act(async () => root.render(h(Probe)));
  for (const _ of items) stepPrompt('t', false);
  assert.deepEqual(went, items.map((i) => i.id).reverse());
  // back down before the scroll arrived: the one after it, too
  stepPrompt('t', true);
  assert.equal(went.at(-1), items[1].id);
  await act(async () => root.unmount());
});
