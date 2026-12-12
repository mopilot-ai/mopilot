// The menu-bar status tests' shared world: main's session store, the panel operations it reads and a status built on them (tests/menuStatus*.test.ts).
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createMenuStatus } = require('../../electron/app/menuStatus.cjs');

export const t = (text: string, values: unknown[] = []) => text.replace(/\{(\d)\}/g, (_m, i) => String(values[Number(i)]));
export const flush = () => new Promise((r) => setImmediate(r));
export const labels = (items: any[]) => items.map((i) => (i.type === 'separator' ? '-' : i.label));
export const find = (items: any[], label: string | RegExp) =>
  items.find((i) => (typeof label === 'string' ? i.label === label : label.test(i.label ?? '')));

export const NOW = new Date(2026, 11, 4, 12, 0, 0).getTime();
const sec = (ms: number) => Math.round(ms / 1000);
export const win = (over: object = {}) => ({ label: '5h', usedPercent: 38, resetsAt: sec(NOW + 3 * 3600_000), stale: false, ...over });
export const account = (over: object = {}) => ({
  harness: 'claude',
  account: 'a',
  label: 'a@x.com',
  status: 'ok',
  state: 'available',
  windows: [win()],
  ...over,
});

/** Main's session store as the status reads it. */
export function world(chats: Record<string, any>) {
  const heard: any[] = [];
  const state: any = {
    publish: (p: unknown) => heard.push(p),
    all: () => Object.keys(chats),
    get: (id: string) => chats[id],
    approvalToken: (id: string, request: string) => chats[id].approvals.find((a: any) => a.id === request),
  };
  const calls: any[] = [];
  let callChange: (() => void) | null = null;
  const ops: any = {
    waitingCards: (id: string) => chats[id].handoffs ?? [],
    reachable: (id: string) => !chats[id].hidden,
    onCallChange: (fn: () => void) => ((callChange = fn), () => void (callChange = null)),
    answer: async (p: unknown) => (calls.push(['answer', p]), true),
    stop: async (id: string) => void calls.push(['stop', id]),
    usage: async (p: unknown) => (calls.push(['usage', p]), { accounts: [account({ windows: [win({ resetsAt: null })] })] }),
  };
  const titles: Record<string, string> = {};
  const live: any = {
    controller: { state, chatTitle: (id: string) => chats[id].title ?? titles[id] ?? null },
    chromePanel: { o: ops },
    chats: { records: new Map() },
  };
  return { live, ops, state, chats, calls, heard, titles, change: () => callChange?.() };
}
export const chat = (over: object = {}) => ({ turn: 'running', activeTurn: { id: 't1' }, approvals: [], questions: [], ...over });
export const approval = (command: string, id = 'cperm-1') => ({
  id,
  method: 'claude/permission',
  params: { toolName: 'Bash', input: { command } },
});

export function status(w: ReturnType<typeof world>, over: object = {}) {
  const redraws: number[] = [];
  const commands: unknown[][] = [];
  const opened: string[] = [];
  const s = createMenuStatus({
    live: w.live,
    redraw: () => redraws.push(1),
    command: async (...a: unknown[]) => void commands.push(a),
    openApp: () => opened.push('app'),
    t,
    enabled: () => true,
    readName: async () => null,
    cwdOf: async () => null,
    ...over,
  });
  return { s, redraws, commands, opened };
}
