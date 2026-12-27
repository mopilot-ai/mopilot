// The stand-ins an MCP App card's tests share: the bridge, what is on screen, the store, each frame's window and the page's messages.
import { mock } from 'node:test';
import './dom.ts';
// loaded before store/core is stood in for: what it pulls in reads names the stand-in leaves out
import '../../src/lib/composerEvents.ts';
import { flush, byText, until } from './pages-kit.ts';
import { installNativeStub } from './ports/native.ts';

export const { createElement: h, act } = await import('react');
export const world = {
  near: true,
  calls: [] as any[],
  opened: [] as string[],
  drafts: {} as Record<string, any>,
  threads: {} as Record<string, any>,
  cards: [] as any[],
  changed: null as null | ((e: { chatId: string }) => void),
  open: async (): Promise<any> => page(),
  call: async (): Promise<any> => ({ ok: true, result: { done: 1 } }),
  answer: async (): Promise<any> => ({ ok: true, result: { ran: 1 } }),
  retry: async (): Promise<any> => ({ ok: true }),
  list: async (): Promise<any> => world.cards,
};
let pages = 0;
export const page = (over: object = {}) => ({
  ok: true,
  url: `mopilot-app://p${++pages}/`,
  server: 'demo',
  border: true,
  tool: { name: 'show' },
  arguments: {},
  result: { content: [] },
  serverResources: true,
  ...over,
});
export const api = new Proxy(
  {},
  {
    get:
      (_t, name: string) =>
      (...args: any[]) => {
        if (name === 'onChanged') return (world.changed = args[0]), () => {};
        world.calls.push([name, ...args]);
        return (world as any)[name]?.() ?? Promise.resolve({ ok: true, result: { read: 1 } });
      },
  },
);
export const bridge: { mcpApps: any } = { mcpApps: api };
installNativeStub(bridge);
mock.module('../../src/lib/onScreen.ts', {
  namedExports: { useOnScreen: (ref: { current: Element | null }) => (ref.current?.closest('[data-off]') ? false : world.near) },
});
mock.module('../../src/session/open.ts', { namedExports: { openUrl: (u: string) => world.opened.push(u) } });
mock.module('../../src/store/core.ts', {
  namedExports: {
    useStore: { getState: () => ({ drafts: world.drafts, threads: world.threads }) },
    setDraft: (k: string, d: unknown) => (world.drafts[k] = d),
  },
});
mock.module('../../src/components/thread/Items.tsx', {
  namedExports: { StepGroup: ({ items }: any) => h('div', { 'data-step': items[0].id }) },
});

export const frames: any[] = [];
Object.defineProperty((globalThis as any).window.HTMLIFrameElement.prototype, 'contentWindow', {
  configurable: true,
  get() {
    this.fake ??= { posted: [] as any[], postMessage: (m: any) => this.fake.posted.push(m) };
    if (!frames.includes(this)) frames.push(this);
    return this.fake;
  },
});

export const { McpAppCard, LIVE_FRAMES, START_MS, ARM_MS } = await import('../../src/components/thread/McpAppCard.tsx');
export const { McpAppBlock, useTurnApps } = await import('../../src/components/thread/McpAppBlock.tsx');
export const { resetChatCards, cardHeights } = await import('../../src/store/mcpApps.ts');
export const { callSig } = await import('../../shared/mcpApps.mjs');

export const ref = (callId = 'c1') => ({ turnId: 't', callId, sig: 's', server: 'demo' });
export const card = (callId = 'c1', chatId = 'chat') => h(McpAppCard, { key: callId, chatId, card: ref(callId) });
export const reset = () => {
  world.near = true;
  world.calls = [];
  frames.length = 0;
  world.open = async () => page();
  world.call = async () => ({ ok: true, result: { done: 1 } });
};
export const frameOf = (host: Element) => host.querySelector('iframe') as any;
/** A message from the page in `frame`. */
export const say = async (frame: any, data: object) => {
  await act(async () => {
    const event = new (globalThis as any).window.Event('message');
    Object.assign(event, { data: { jsonrpc: '2.0', ...data }, source: frame.contentWindow });
    window.dispatchEvent(event);
  });
  await flush();
};
export const press = async (host: Element, label: string, detail = 1) => {
  // a question takes a click once it has stood long enough
  await until(`${label} takes a click`, () => byText(host, label).closest('button')?.getAttribute('aria-disabled') !== 'true');
  await act(async () => {
    byText(host, label).dispatchEvent(new (globalThis as any).window.MouseEvent('click', { bubbles: true, detail }));
  });
  await flush();
};
export const reply = (frame: any, id: number) => frame.contentWindow.posted.find((m: any) => m.id === id);
