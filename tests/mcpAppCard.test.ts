// An MCP App's card: it loads when near view, asks in its own bar by a click only, keeps six frames live and says what happened when its page can't be drawn.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { render, flush, click, byText, maybeText, until } from './support/pages-kit.ts';
import { dispatchComposerText } from '../src/lib/composerEvents.ts';
import {
  world,
  ref,
  card,
  reset,
  frameOf,
  say,
  press,
  reply,
  page,
  api,
  bridge,
  LIVE_FRAMES,
  START_MS,
  McpAppBlock,
  useTurnApps,
  resetChatCards,
  cardHeights,
  callSig,
  h,
  act,
} from './support/mcp-app-card.ts';

test('the frame is sandboxed with no same origin, loads when near view and gives its page back', async () => {
  reset();
  world.near = false;
  const v = await render(card());
  assert.match(v.host.textContent ?? '', /From demoLoading card…/);
  assert.equal(world.calls.length, 0);
  world.near = true;
  await v.rerender(card());
  await flush();
  const frame = frameOf(v.host);
  assert.equal(frame.getAttribute('sandbox'), 'allow-scripts allow-forms');
  assert.equal(frame.getAttribute('allow'), "focus-without-user-activation 'none'");
  assert.equal(frame.getAttribute('title'), 'demo card');
  assert.match(frame.getAttribute('src'), /^mopilot-app:/);
  await v.unmount();
  assert.ok(world.calls.some((c) => c[0] === 'close'));
});

test('a link, a message and a tool are asked in the card’s own bar, answered by a click only', async () => {
  reset();
  const v = await render(card());
  await flush();
  const frame = frameOf(v.host);
  await say(frame, { id: 1, method: 'ui/initialize' });
  assert.equal(reply(frame, 1).result.hostContext.platform, 'desktop');
  // a message from another window is not the page's
  await act(async () => {
    const event = new (globalThis as any).window.Event('message');
    Object.assign(event, { data: { jsonrpc: '2.0', id: 99, method: 'ping' }, source: {} });
    window.dispatchEvent(event);
  });
  assert.equal(reply(frame, 99), undefined);

  await say(frame, { id: 2, method: 'ui/open-link', params: { url: 'https://example.com/T-1' } });
  assert.match(v.host.textContent ?? '', /Open this link\?https:\/\/example\.com\/T-1/);
  await press(v.host, 'Open', 0);
  assert.equal(world.opened.length, 0, 'a key on a button without the focus does not answer');
  await say(frame, { id: 3, method: 'ui/message', params: { content: [{ type: 'text', text: 'hi' }] } });
  assert.deepEqual(reply(frame, 3).result, { isError: true }, 'one question at a time');
  await press(v.host, 'Open');
  assert.deepEqual(world.opened, ['https://example.com/T-1']);
  assert.deepEqual(reply(frame, 2).result, {});

  await say(frame, { id: 4, method: 'ui/open-link', params: { url: 'https://example.com/no' } });
  await press(v.host, 'Cancel');
  assert.deepEqual(reply(frame, 4).result, { isError: true });
  assert.equal(world.opened.length, 1);

  // no composer is on screen: the words go to the chat's draft, after what is there, and nothing is sent
  world.drafts.chat = { text: 'typed', attachments: ['a'] };
  await say(frame, { id: 5, method: 'ui/message', params: { content: [{ type: 'text', text: 'What blocks T-1?' }] } });
  assert.match(v.host.textContent ?? '', /Add this to your message\?What blocks T-1\?/);
  await press(v.host, 'Add');
  assert.deepEqual(world.drafts.chat, { text: 'typed\nWhat blocks T-1?', attachments: ['a'] });
  world.drafts.chat = { text: 'typed\n', attachments: undefined };
  await say(frame, { id: 6, method: 'ui/message', params: { content: [{ type: 'text', text: 'two' }] } });
  await press(v.host, 'Add');
  assert.equal(world.drafts.chat.text, 'typed\ntwo');
  delete world.drafts.chat;
  await say(frame, { id: 7, method: 'ui/message', params: { content: [{ type: 'text', text: 'three' }] } });
  await press(v.host, 'Add');
  assert.deepEqual(world.drafts.chat, { text: 'three', attachments: [] });
  await say(frame, { id: 8, method: 'ui/message', params: { content: [{ type: 'text', text: 'no' }] } });
  await press(v.host, 'Cancel');
  assert.deepEqual(reply(frame, 8).result, { isError: true });
  // a mounted composer takes the words itself
  const taken: string[] = [];
  const take = (e: any) => ((e.detail.handled = true), taken.push(e.detail.text));
  window.addEventListener('composer-insert', take);
  await say(frame, { id: 9, method: 'ui/message', params: { content: [{ type: 'text', text: 'four' }] } });
  await press(v.host, 'Add');
  window.removeEventListener('composer-insert', take);
  assert.deepEqual(taken, ['four']);
  assert.ok(dispatchComposerText);

  world.call = async () => ({ ok: true, question: { id: 'q', tool: 'move', server: 'demo', arguments: '{"id":"T-1"}', forCard: true } });
  await say(frame, { id: 10, method: 'tools/call', params: { name: 'move', arguments: { id: 'T-1' } } });
  assert.match(
    v.host.textContent ?? '',
    /Let this card run move\?A card from demo wants to run this tool\.Arguments: \{"id":"T-1"\}DenyAllow for this cardAllow once/,
  );
  await press(v.host, 'Allow once');
  assert.deepEqual(world.calls.at(-1), ['answer', 'q', 'once']);
  assert.deepEqual(reply(frame, 10).result, { ran: 1 });
  world.call = async () => ({ ok: true, question: { id: 'q2', tool: 'move', server: 'demo', arguments: '{}', forCard: false } });
  await say(frame, { id: 11, method: 'tools/call', params: { name: 'move' } });
  assert.equal(maybeText(v.host, 'Allow for this card'), null);
  world.answer = async () => ({ ok: false, gone: true });
  await press(v.host, 'Deny');
  assert.match(v.host.textContent ?? '', /demo isn’t connected, so this card can’t update\./);
  world.answer = async () => ({ ok: true, result: { ran: 1 } });
  // a question that cannot be shown is withdrawn
  await say(frame, { id: 12, method: 'ui/open-link', params: { url: 'https://example.com/x' } });
  world.call = async () => ({ ok: true, question: { id: 'q3', tool: 'move', server: 'demo', arguments: '{}', forCard: true } });
  await say(frame, { id: 13, method: 'tools/call', params: { name: 'move' } });
  assert.deepEqual(world.calls.at(-1), ['withdraw', 'q3']);
  assert.match(reply(frame, 13).error.message, /Another question/);
  await press(v.host, 'Cancel');
  await say(frame, { id: 14, method: 'resources/read', params: { uri: 'ui://a' } });
  assert.deepEqual(reply(frame, 14).result, { read: 1 });
  world.call = async () => ({ ok: false, error: 'This chat is read-only' });
  await say(frame, { id: 15, method: 'tools/call', params: { name: 'move' } });
  assert.match(reply(frame, 15).error.message, /read-only/);

  // unmounting withdraws the question nobody answered
  world.call = async () => ({ ok: true, question: { id: 'q4', tool: 'move', server: 'demo', arguments: '{}', forCard: true } });
  await say(frame, { id: 16, method: 'tools/call', params: { name: 'move' } });
  await v.unmount();
  assert.ok(world.calls.some((c) => c[0] === 'withdraw' && c[1] === 'q4'));
});

test('the page’s size, theme changes, and the height remembered for its return', async () => {
  reset();
  const observers: any[] = [];
  (globalThis as any).ResizeObserver = class {
    fn: () => void;
    constructor(fn: () => void) {
      this.fn = fn;
      observers.push(this);
    }
    observe() {}
    disconnect() {}
  };
  document.documentElement.style.setProperty('--ink', '#111');
  // a bare "r, g, b" token reaches the page as a color
  document.documentElement.style.setProperty('--gray-ink', '127, 127, 127');
  const v = await render(card('tall'));
  await flush();
  const frame = frameOf(v.host);
  await say(frame, { id: 1, method: 'ui/initialize' });
  assert.equal(reply(frame, 1).result.hostContext.styles.variables['--color-text-primary'], '#111');
  assert.equal(reply(frame, 1).result.hostContext.styles.variables['--color-text-secondary'], 'rgb(127, 127, 127)');
  await say(frame, { method: 'ui/notifications/initialized' });
  await say(frame, { method: 'ui/notifications/size-changed', params: { height: 410 } });
  await until('the new height', () => frame.style.height === '410px');
  assert.equal(cardHeights.get('t:tall'), 410);
  const before = frame.contentWindow.posted.length;
  await act(async () => {
    document.documentElement.dataset.theme = 'dark';
  });
  await flush();
  assert.equal(frame.contentWindow.posted.at(-1).params.theme, 'dark');
  await act(async () => observers[0].fn());
  Object.defineProperty(frame, 'clientWidth', { value: 500, configurable: true });
  await act(async () => observers[0].fn());
  assert.equal(frame.contentWindow.posted.at(-1).params.containerDimensions.width, 500);
  assert.ok(frame.contentWindow.posted.length > before);
  delete (globalThis as any).ResizeObserver;
  await v.unmount();
  const again = await render(card('tall'));
  await flush();
  assert.equal(frameOf(again.host).style.height, '410px');
  await again.unmount();
});

test('a page that never says hello failed, and one that loads again is closed', async () => {
  reset();
  mock.timers.enable({ apis: ['setTimeout'] });
  const host = document.createElement('div');
  document.body.append(host);
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(host);
  const settle = () => act(async () => void (await Promise.resolve()));
  await act(async () => root.render(card('quiet')));
  await settle();
  assert.ok(host.querySelector('iframe'));
  await act(async () => mock.timers.tick(START_MS));
  await settle();
  assert.match(host.textContent ?? '', /This card didn’t load\.Try again/);
  mock.timers.reset();
  await act(async () => root.unmount());
  host.remove();

  const v = await render(card('leaver'));
  await flush();
  const frame = frameOf(v.host);
  await act(async () => frame.dispatchEvent(new (globalThis as any).window.Event('load')));
  assert.ok(frameOf(v.host));
  await act(async () => frame.dispatchEvent(new (globalThis as any).window.Event('load')));
  await flush();
  assert.match(v.host.textContent ?? '', /This card tried to leave its page and was closed\./);
  assert.equal(frameOf(v.host), null);
  await v.unmount();
});

test('a page that did not load is tried again; a server that is gone is said', async () => {
  reset();
  world.open = async () => ({ ok: false });
  const v = await render(card());
  await flush();
  assert.match(v.host.textContent ?? '', /This card didn’t load\./);
  world.retry = async () => ({ ok: false, gone: true });
  await click(byText(v.host, 'Try again'));
  assert.match(v.host.textContent ?? '', /demo isn’t connected/);
  world.retry = async () => {
    throw new Error('ipc');
  };
  await click(byText(v.host, 'Try again'));
  world.retry = async () => ({ ok: true });
  world.open = async () => page({ border: false });
  await click(byText(v.host, 'Try again'));
  assert.ok(frameOf(v.host));
  assert.equal(v.host.querySelector('[data-border]'), null);
  await v.unmount();
  world.open = async () => {
    throw new Error('ipc');
  };
  const failed = await render(card('x'));
  await flush();
  assert.match(failed.host.textContent ?? '', /didn’t load/);
  await failed.unmount();
  // an address that arrives after the card left is given back at once
  let give = (_v: unknown) => {};
  world.open = () => new Promise((go) => (give = go));
  const late = await render(card('late'));
  await late.unmount();
  const opened = page();
  give(opened);
  await flush();
  assert.deepEqual(world.calls.at(-1), ['close', opened.url]);
  const none = await render(card('late2'));
  await none.unmount();
  give({ ok: false });
  await flush();
});

test('past six live frames the oldest one out of view waits behind Show card', async () => {
  reset();
  const rows = (n: number, off = false) =>
    h(
      'div',
      null,
      Array.from({ length: n }, (_, i) => h('div', { key: `f${i}`, 'data-off': off && i === 0 ? true : undefined }, card(`f${i}`))),
    );
  const v = await render(rows(LIVE_FRAMES));
  await flush();
  // the first one scrolls out of view (seen on the render after the attribute lands)
  await v.rerender(rows(LIVE_FRAMES, true));
  await v.rerender(rows(LIVE_FRAMES, true));
  await v.rerender(rows(LIVE_FRAMES + 1, true));
  await flush();
  assert.equal(v.host.querySelectorAll('iframe').length, LIVE_FRAMES);
  assert.equal(v.host.querySelector('[data-mcp-app="paused"]'), v.host.querySelector('[data-off] [data-mcp-app]'));
  assert.equal((v.host.querySelector('[data-mcp-app="paused"] > div[style]') as HTMLElement).style.height, '240px');
  await click(byText(v.host, 'Show card'));
  await v.rerender(rows(LIVE_FRAMES + 1));
  await v.rerender(rows(LIVE_FRAMES + 1));
  await flush();
  assert.equal(v.host.querySelector('[data-mcp-app="paused"]'), null);
  assert.equal(v.host.querySelector('[data-mcp-app]')?.getAttribute('data-mcp-app'), 'live');
  // with every frame in view none is paused
  await v.rerender(rows(LIVE_FRAMES + 2));
  await flush();
  assert.equal(v.host.querySelector('[data-mcp-app="paused"]'), null);
  await v.unmount();
});

test('the turn’s rows that have a card, read once per chat and again when main says so', async () => {
  reset();
  resetChatCards();
  const item = { id: 'c1', status: 'completed', tool: 'show', arguments: {} };
  world.cards = [{ turnId: 't', callId: 'c1', sig: callSig(item), server: 'demo' }];
  let found: ReadonlyMap<string, unknown> = new Map();
  const items = [item, { id: 'other' }];
  function Probe({ chat }: { chat: string }) {
    found = useTurnApps(chat, 't', items);
    return null;
  }
  const v = await render(h('div', null, h(Probe, { chat: 'a' }), h(Probe, { chat: 'a' })));
  await flush();
  assert.deepEqual([...found.keys()], ['c1']);
  assert.equal(world.calls.filter((c) => c[0] === 'list').length, 1);
  await act(async () => world.changed?.({ chatId: 'a' }));
  await act(async () => world.changed?.({ chatId: 'never-asked' }));
  assert.equal(world.calls.filter((c) => c[0] === 'list').length, 2);
  // with the chat's turns in the store, the row still has its card
  world.threads = { a: { turns: [{ id: 't' }] } };
  world.cards = [...world.cards];
  await act(async () => world.changed?.({ chatId: 'a' }));
  await flush();
  assert.deepEqual([...found.keys()], ['c1']);
  world.list = async () => {
    throw new Error('ipc');
  };
  await v.rerender(h(Probe, { chat: 'b' }));
  await flush();
  assert.equal(found.size, 0);
  await v.unmount();
  bridge.mcpApps = undefined;
  resetChatCards();
  const bare = await render(h(Probe, { chat: 'c' }));
  assert.equal(found.size, 0);
  await bare.unmount();
  bridge.mcpApps = api;
  world.list = async () => world.cards;
  const block = await render(h(McpAppBlock, { item: item as any, card: ref(), chatId: 'chat', cwd: '/w', ux: 'dots' as any }));
  assert.ok(block.host.querySelector('[data-step="c1"]'));
  await block.unmount();
});

test('a question that arrives after the frame went is withdrawn, and a server that answers again clears the line', async () => {
  reset();
  const v = await render(card('gone'));
  await flush();
  world.call = async () => ({ ok: false, gone: true });
  await say(frameOf(v.host), { id: 1, method: 'tools/call', params: { name: 'move' } });
  assert.match(v.host.textContent ?? '', /isn’t connected/);
  world.call = async () => ({ ok: false, error: 'no' });
  await say(frameOf(v.host), { id: 2, method: 'tools/call', params: { name: 'move' } });
  assert.match(v.host.textContent ?? '', /isn’t connected/, 'a refusal says nothing about the server');
  world.call = async () => ({ ok: true, result: { done: 1 } });
  await say(frameOf(v.host), { id: 3, method: 'tools/call', params: { name: 'move' } });
  assert.doesNotMatch(v.host.textContent ?? '', /isn’t connected/);
  let give = (_v: unknown) => {};
  world.call = () => new Promise((go) => (give = go));
  await say(frameOf(v.host), { id: 4, method: 'tools/call', params: { name: 'move' } });
  await v.unmount();
  give({ ok: true, question: { id: 'late', tool: 'move', server: 'demo', arguments: '{}', forCard: true } });
  await flush();
  assert.deepEqual(world.calls.at(-1), ['withdraw', 'late']);
});
