// An MCP App card holds still where it matters: its question takes a click only after standing where it is, and a card without its frame keeps its height.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { render, flush, byText } from './support/pages-kit.ts';
import { world, card, reset, frameOf, ARM_MS, cardHeights, act } from './support/mcp-app-card.ts';

test('a question takes one pointer click after it has stood, and a press before that starts its wait again', async () => {
  reset();
  world.opened.length = 0;
  const v = await render(card('armed'));
  await flush();
  const frame = frameOf(v.host);
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  // no flush here: it waits on the mocked timers
  await act(async () => {
    const event = new (globalThis as any).window.Event('message');
    const data = { jsonrpc: '2.0', id: 1, method: 'ui/open-link', params: { url: 'https://example.com/a' } };
    Object.assign(event, { data, source: frame.contentWindow });
    window.dispatchEvent(event);
  });
  const open = () => byText(v.host, 'Open').closest('button') as HTMLButtonElement;
  const fire = (type: string, detail = 1) =>
    act(async () => void open().dispatchEvent(new (globalThis as any).window.MouseEvent(type, { bubbles: true, detail })));
  const tick = (ms: number) => act(async () => mock.timers.tick(ms));
  assert.equal(open().getAttribute('aria-disabled'), 'true');
  await tick(ARM_MS - 1);
  await fire('pointerdown');
  await fire('click');
  await tick(ARM_MS - 1);
  await fire('click');
  assert.deepEqual(world.opened, [], 'still waiting');
  await tick(1);
  assert.equal(open().getAttribute('aria-disabled'), 'false');
  await fire('click', 2);
  assert.deepEqual(world.opened, [], 'the second click of a double-click');
  await fire('pointerdown');
  await fire('click');
  assert.deepEqual(world.opened, ['https://example.com/a']);
  mock.timers.reset();
  await v.unmount();
});

test('a key answers a question from a button that has held the focus as long as the question has to stand', async () => {
  reset();
  world.opened.length = 0;
  const v = await render(card('keyed'));
  await flush();
  const frame = frameOf(v.host);
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  await act(async () => {
    const event = new (globalThis as any).window.Event('message');
    const data = { jsonrpc: '2.0', id: 1, method: 'ui/open-link', params: { url: 'https://example.com/k' } };
    Object.assign(event, { data, source: frame.contentWindow });
    window.dispatchEvent(event);
  });
  const open = () => byText(v.host, 'Open').closest('button') as HTMLButtonElement;
  // Enter and Space on a button come as a click that counts no press
  const key = () =>
    act(async () => void open().dispatchEvent(new (globalThis as any).window.MouseEvent('click', { bubbles: true, detail: 0 })));
  const tick = (ms: number) => act(async () => mock.timers.tick(ms));
  await tick(ARM_MS);
  assert.equal(open().getAttribute('aria-disabled'), 'false');
  // tabbed here out of the page's own fields: the Enter that was meant for one of them
  await act(async () => open().focus());
  await key();
  await tick(ARM_MS - 1);
  await key();
  assert.deepEqual(world.opened, []);
  await tick(1);
  await key();
  assert.deepEqual(world.opened, ['https://example.com/k']);
  mock.timers.reset();
  await v.unmount();
});

test('a question that moved waits again, and one longer than its box says so', async () => {
  reset();
  world.opened.length = 0;
  const proto = (globalThis as any).window.HTMLElement.prototype;
  const own = Object.getOwnPropertyDescriptors(proto);
  let top = 0;
  let long = 0;
  Object.defineProperty(proto, 'getBoundingClientRect', { configurable: true, value: () => ({ top, left: 0 }) });
  Object.defineProperty(proto, 'scrollHeight', { configurable: true, get: () => long });
  const v = await render(card('moving'));
  await flush();
  const frame = frameOf(v.host);
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  await act(async () => {
    const event = new (globalThis as any).window.Event('message');
    const data = { jsonrpc: '2.0', id: 1, method: 'ui/open-link', params: { url: 'https://example.com/m' } };
    Object.assign(event, { data, source: frame.contentWindow });
    window.dispatchEvent(event);
  });
  const open = () => byText(v.host, 'Open').closest('button') as HTMLButtonElement;
  const press = () =>
    act(async () => void open().dispatchEvent(new (globalThis as any).window.MouseEvent('click', { bubbles: true, detail: 1 })));
  const tick = async (times: number) => {
    for (let i = 0; i < times; i++) await act(async () => mock.timers.tick(100));
  };
  await tick(ARM_MS / 100);
  assert.equal(open().getAttribute('aria-disabled'), 'false');
  assert.doesNotMatch(v.host.textContent ?? '', /Scroll to read it all/);
  // moved since the last look: the click that lands on it answers nothing
  top = 500;
  await press();
  assert.deepEqual(world.opened, []);
  assert.equal(open().getAttribute('aria-disabled'), 'true');
  await tick(ARM_MS / 100);
  // a move is seen without a click too
  top = 200;
  long = 400;
  await tick(1);
  assert.equal(open().getAttribute('aria-disabled'), 'true');
  assert.match(v.host.textContent ?? '', /Scroll to read it all\./);
  await tick(ARM_MS / 100);
  await press();
  assert.deepEqual(world.opened, ['https://example.com/m']);
  mock.timers.reset();
  await v.unmount();
  Object.defineProperty(proto, 'getBoundingClientRect', own.getBoundingClientRect ?? { configurable: true, value: undefined });
  if (!own.getBoundingClientRect) delete proto.getBoundingClientRect;
  if (own.scrollHeight) Object.defineProperty(proto, 'scrollHeight', own.scrollHeight);
  else delete proto.scrollHeight;
});

test('a card without its frame keeps the height it had', async () => {
  reset();
  world.near = false;
  const room = (host: Element) => (host.querySelector('[data-mcp-app] > div[style]') as HTMLElement).style.height;
  const first = await render(card('new'));
  assert.equal(room(first.host), '240px');
  await first.unmount();
  cardHeights.set('t:back', 640);
  const back = await render(card('back'));
  assert.match(back.host.textContent ?? '', /Loading card…/);
  assert.equal(room(back.host), '640px');
  await back.unmount();
});
