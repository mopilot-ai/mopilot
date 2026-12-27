// The pieces around chrome_request_tab over an in-memory transport: real Sessions, ShareRequests, ChromeRelay/ChromeLink, TabRequests, tools registry, controller and needs-you; what the chat says and the notices it raises are recorded.
import { createRequire } from 'node:module';
import { world } from './chrome-membership-kit.mjs';
import { waitFor } from './waitFor.ts';
import { tabToken } from '../../shared/tabMentions.mjs';

const require = createRequire(import.meta.url);
const { Registry } = require('../../electron/capabilities/contract/registry.cjs');
const { registerChromeTools } = require('../../electron/capabilities/browser/chromeTools.cjs');
const { installUserTurns } = require('../../electron/capabilities/browser/userTurn.cjs');
const { ChatController } = require('../../electron/session/controller.cjs');
const { SessionStore } = require('../../electron/session/state.cjs');
const { createChromeTabPick } = require('../../electron/capabilities/browser/chromeTabPick.cjs');

/** The page of a request (shareRequests.mjs) as Chrome reports the sender of its messages. */
export const speakerOf = (chrome: any, r: any) => ({
  url: `chrome-extension://${chrome.runtime.id}/share.html?r=${encodeURIComponent(r.request)}&n=${r.nonce}`,
  tab: { id: r.pageTabId },
  frameId: 0,
});

export const until = (f: () => unknown, ms = 60_000) => waitFor(f, `${f}`, { timeoutMs: ms });
const grants = {
  anchor: () => 'ask',
  peek: () => 'ok',
  require: async () => undefined,
  riskOf: () => ({ level: 'normal' }),
  act: async () => undefined,
};

/** The app's pieces around the request: the tools, a controller whose notices are recorded, the chat store, the chat's view for the strip. */
export async function setup(t: any, o: any = {}): Promise<any> {
  const w = world(o);
  t.after(() => w.tabs.dispose());
  const registry = new Registry();
  registerChromeTools(registry, { tabs: w.tabs, grants: { ...grants, browser: 'chrome' }, confirm: async () => true });
  const records = new Map<string, any>([
    ['a', { id: 'a', meta: {}, segments: [{ kind: 'claude', nativeId: 'a', start: 0, count: null }] }],
  ]);
  const chats = {
    records,
    record: (id: string) => records.get(id),
    patchMeta: (id: string, patch: any) => {
      records.get(id).meta = { ...records.get(id).meta, ...patch };
      return true;
    },
  };
  const notices: any[] = [];
  const controller = new ChatController({
    state: new SessionStore(),
    chats,
    codex: {},
    claudeTurns: {},
    acpTurns: {},
    labelOf: () => 'Claude Code',
    notify: (_kind: string, chatId: string, note: any) => notices.push({ chatId, ...note }),
    retract: () => undefined,
    chatTitle: () => 'Fix the login',
    viewing: () => false,
  });
  const chatDeletion: any = {};
  const live: any = { controller, chromeRelay: { tabs: w.tabs, relay: w.relay }, chats, chatDeletion };
  installUserTurns(live);
  const link = await w.relay.connect('a');
  // a call that is still open when the test ends (an assertion failed first) is stopped; one that never answers fails the test instead of hanging it
  const stops = new AbortController();
  t.after(() => stops.abort());
  const call = (args: any = { reason: 'I need the draft you have open' }, chatId = 'a') => {
    const answer = registry.invoke(chatId, 'thread', 'chrome_request_tab', args, { signal: stops.signal });
    let timer: any;
    const never = new Promise<never>((_, no) => {
      timer = setTimeout(() => no(new Error('the request never answered')), 60_000);
    });
    const settled: Promise<any> = Promise.race([answer, never]).finally(() => clearTimeout(timer));
    // a test that failed before it awaited the call does not also crash the run
    settled.catch(() => undefined);
    return settled;
  };
  const tab = (name: string, extra: any = {}) => w.chrome.addTab({ url: `https://example.org/${name}`, title: name, ...extra });
  const speaker = (r = pageOf(w)) => speakerOf(w.chrome, r);
  const note = () => (records.get('a').meta.chatNotes ?? records.get('a').meta.notes ?? []).at(-1) ?? null;
  // the world itself, not a copy: a restarted worker replaces its sessions and shares
  return Object.assign(w, { link, registry, records, chats, notices, controller, chatDeletion, live, call, tab, speaker, note });
}

/** The call is waiting on the user: the page is open and the strip shows. */
export async function asked(w: any, args?: any) {
  const res = w.call(args);
  await until(() => w.tabs.shares.waiting('a').length && pages(w).length);
  // in a box: an async function would otherwise wait for the call itself, which waits for the user
  return [res] as const;
}
export const pageOf = (w: any) => [...w.shares.requests.values()][0];
export const pages = (w: any) => [...w.chrome.tabsById.values()].filter((x: any) => String(x.url).includes('/share.html'));

/** The user picks `tab` on the request's page: the page lists the tabs, then sends the one they chose. */
export async function pick(w: any, tab: any) {
  await w.shares.page({ type: 'shareState' }, w.speaker());
  return w.shares.page({ type: 'shareAnswer', tabId: tab.id }, w.speaker());
}

/** The world of the agent's requests, with the pieces the composer's pick reads: the connection's status and the chat's plan. */
export async function pickWorld(t: any, o: any = {}) {
  const w = await setup(t, o);
  const status = { paired: true, connected: true };
  const plan: { bu: string | null } = { bu: 'mopilot-chrome' };
  const tools = { on: true };
  w.live.chromeRelay = {
    kind: 'extension',
    tabs: w.tabs,
    relay: Object.assign(w.relay, { status: () => status }),
    toolsOn: () => tools.on,
  };
  // `fresh` answers for a chat not started yet, whose agent asks with the chrome_* tools
  const names = { list: ['browser_click', 'chrome_navigate'] };
  w.live.controllerPlans = { snapshot: () => ({ plan }), fresh: () => ({ plan, tools: names.list }) };
  // letting go of a chat ends its session in Chrome too, as the real transport tells the extension (chromeExtensionTransport.cjs)
  const { disconnect } = w.relay;
  w.relay.disconnect = (chatId: string) => {
    disconnect.call(w.relay, chatId);
    void w.sessions.close(chatId);
  };
  const picks = createChromeTabPick(w.live);
  /** The user asks from the composer: the page is open once this resolves. In a box, so awaiting it does not wait for the pick. */
  const ask = async () => {
    const answer = picks.pick('a');
    await until(() => pageOf(w) && pages(w).length);
    return [answer] as const;
  };
  /** The user picks the tab `name`, for a window's new chat when `draft` names it: Chrome's id of it, and the chip the composer puts in the message. */
  const share = async (name: string, draft?: string) => {
    const open = w.tab(name);
    const answer = draft ? picks.pick(null, 'claude', draft) : picks.pick('a');
    await waitFor(() => pages(w).length, 'the page that asks');
    await pick(w, open);
    const { tab } = await answer;
    return { id: tab.id, chip: tabToken({ where: 'chrome', title: tab.title, url: tab.url, tabId: String(tab.id), held: tab.hostId }) };
  };
  /** A message on its way to the agent, as the controller hands it to the harness: the text that goes. */
  const send = async (text: string, human = true, chatId = 'a') => {
    const item = { id: 'm', text, opts: { human } };
    await w.controller.beforeDispatch({ chatId, kind: 'turn', item });
    return item.text;
  };
  return Object.assign(w, { picks, status, plan, tools, names, ask, share, send });
}
