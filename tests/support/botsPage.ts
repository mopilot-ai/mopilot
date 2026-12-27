// The Bots page mounted alone for a test: the modules it reaches into the app through stand in, what it navigates to and says in a toast is collected, and a bot, an item and the page's state come with every field filled.
import { createElement as h } from 'react';
import { stubBotLeaves } from './botLeaves.ts';
import { popoverStubs } from './stubs.ts';
import { render } from './shell-chrome-kit.ts';
import { useFakeNative } from './ports/native.ts';
import type { MollyBot, MollyItem, MollyState } from '../../shared/model/molly';

type Mocker = { module: (specifier: string, options: { namedExports: Record<string, unknown> }) => unknown };

export const navigations: any[] = [];
export const toasts: any[] = [];
/** Where the window is, for the parts that mark the current row. */
export const at = { route: { name: 'home' } as any };

/** Call before importing the page. */
export function stubBotsPage(mock: Mocker) {
  stubBotLeaves(mock);
  mock.module('../../src/components/ui/Popover.tsx', { namedExports: popoverStubs({ item: 'button', closeOnPick: true }) });
  mock.module('../../src/lib/flags.ts', { namedExports: { useFlag: () => true, useEnabledHarnesses: () => ['codex', 'claude'] } });
  mock.module('../../src/session/open.ts', {
    namedExports: {
      openFile: () => {},
      openMessagePath: () => {},
      openLink: () => undefined,
      openPath: () => {},
      openMessageLink: () => {},
    },
  });
  mock.module('../../src/lib/mopilot.ts', { namedExports: { useMoPilot: () => mopilotAccount, isMoPilotKnown: () => true } });
  mock.module('../../src/store/panes.ts', { namedExports: { navigate: (route: any) => navigations.push(route) } });
  mock.module('../../src/store/send.ts', { namedExports: { sendOrDraft: async () => true, giveBackToComposer: () => {} } });
  mock.module('../../src/store/threads.ts', { namedExports: { openThread: async () => undefined } });
  mock.module('../../src/store/core.ts', {
    namedExports: {
      toast: (...args: any[]) => toasts.push(args),
      useStore: (sel: (s: any) => unknown) => sel({ route: at.route }),
    },
  });
  mock.module('../../src/components/thread/ThreadView.tsx', { namedExports: { ThreadView: () => null } });
}

/** The MoPilot account the page sees; a test signs it out by changing it. */
export const mopilotAccount = { signedIn: true, signingIn: false, unavailable: false };

export const bot = (patch: Partial<MollyBot> = {}): MollyBot => ({
  id: 'b1',
  name: 'Molly',
  slug: 'molly',
  purpose: 'Your coding work, delegated.',
  harness: 'codex',
  model: null,
  effort: null,
  permission: 'default',
  paused: false,
  settings: {
    lookAround: { on: false, everyHours: 4, from: 8, to: 20, weekdaysOnly: true, focus: '' },
    tidyUp: { on: true, hour: 3 },
    asks: { mode: 'off', github: [], linear: [], slack: [], fullAccess: false },
    events: [],
    tools: [],
  },
  createdAt: 1,
  updatedAt: 1,
  home: '/tmp/molly',
  folder: 'molly',
  soul: '# Molly\n\nFinds bugs.',
  soulDescription: 'Finds bugs.',
  memoryLines: 1,
  memoryOmitted: 0,
  memoryFacts: [{ line: '- ', date: '2026-12-01', text: 'Likes tests' }],
  counts: { needs_you: 0, working: 0, waiting: 0, planned: 0, done: 0, canceled: 0 },
  items: [],
  closed: [],
  chats: [],
  activity: [],
  suggestions: [],
  waits: [],
  memoryHistory: [],
  runs: [],
  asks: [],
  ...patch,
});

export const item = (patch: Partial<MollyItem> = {}): MollyItem => ({
  uid: 'i1',
  number: 1,
  botId: 'b1',
  chatId: 'c1',
  source: 'chat',
  title: 'Fix it',
  description: null,
  doneMeans: null,
  status: 'working',
  ask: null,
  closeNote: null,
  version: 1,
  lastEventId: 1,
  lastActivityAt: 1,
  snoozedUntil: null,
  createdAt: 1,
  updatedAt: 1,
  closedAt: null,
  events: [],
  links: [],
  ...patch,
});

export const ok = (...bots: MollyBot[]): MollyState => ({ ok: true, dir: '/tmp', bots });

/** The page on one route with main answering `state` and whatever else `molly` gives. */
export async function openBots(t: any, state: MollyState, molly: any = {}, route: any = { name: 'bots', tab: 'home' }) {
  const { BotsRoute } = await import('../../src/components/bots/BotsRoute.tsx');
  const { refreshMolly } = await import('../../src/components/bots/useMolly.ts');
  // biome-ignore lint/correctness/useHookAtTopLevel: a test helper installs the bridge's fake for the rest of the test
  const native = useFakeNative(t, { molly: { state: async () => state, onChanged: () => () => undefined, ...molly } });
  toasts.length = 0;
  navigations.length = 0;
  await refreshMolly();
  const view = await render(h(BotsRoute, { route }));
  return { native, view, root: view.host, text: () => view.host.textContent ?? '' };
}
