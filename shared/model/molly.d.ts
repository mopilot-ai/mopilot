// What the Bots page reads from main: a bot with what it keeps. Main builds it (electron/molly/view.cjs); the window parses it as untrusted.
export interface MollyItem {
  uid: string;
  number: number;
  botId: string;
  chatId: string;
  source: string;
  title: string;
  description: string | null;
  doneMeans: string | null;
  status: 'planned' | 'working' | 'waiting' | 'needs_you' | 'done' | 'canceled';
  ask: { text: string; options: string[]; recommended: number | null } | null;
  closeNote: string | null;
  version: number;
  lastEventId: number;
  lastActivityAt: number;
  snoozedUntil: number | null;
  createdAt: number;
  updatedAt: number;
  closedAt: number | null;
  events: MollyEvent[];
  links: { kind: string; ref: string; at: number }[];
}

export interface MollyEvent {
  id: number;
  kind: string;
  actor: string;
  data: {
    text?: string;
    from?: string;
    to?: string;
    note?: string | null;
    ask?: unknown;
    kind?: string;
    ref?: string;
    title?: string;
    status?: string;
  };
  at: number;
  number?: number;
  title?: string;
}

export interface MollyHistory {
  id: number;
  action: 'forget' | 'putback' | 'restore' | 'tidy';
  fact: string;
  lineIndex: number;
  data?: string | null;
  at: number;
  undoneAt: number | null;
}

export interface MollySuggestion {
  id: string;
  botId: string;
  text: string;
  createdAt: number;
  dismissedAt: number | null;
  startedItem: number | null;
}

export interface MollyWait {
  id: string;
  botId: string;
  chatId: string;
  kind: 'time' | 'pr' | 'repeat';
  ref: string | null;
  prompt: string;
  dueAt: number | null;
  attempts: number;
  maxAttempts: number;
  status: 'open' | 'fired' | 'canceled';
  itemNumber?: number | null;
  spec?: Record<string, unknown>;
  outcome?: string | null;
  createdAt: number;
  updatedAt: number;
}

/** A background run of a bot: a look around or a memory tidy-up. */
export interface MollyRun {
  id: string;
  botId: string;
  kind: 'look' | 'tidy';
  chatId: string | null;
  status: 'running' | 'done' | 'skipped' | 'failed';
  note: string | null;
  startedAt: number;
  endedAt: number | null;
}

/** A request from outside the computer and what the gate made of it. */
export interface MollyAsk {
  id: string;
  botId: string;
  source: 'github' | 'linear' | 'slack';
  externalId: string;
  threadKey: string;
  threadUrl: string | null;
  actor: string;
  actorName: string | null;
  text: string;
  status: 'observed' | 'accepted' | 'held' | 'refused';
  chatId: string | null;
  createdAt: number;
  updatedAt: number;
}

/** A bot's settings with every default filled in (shared/molly/settings.mjs). */
export interface MollySettings {
  lookAround: { on: boolean; everyHours: number; from: number; to: number; weekdaysOnly: boolean; focus: string };
  tidyUp: { on: boolean; hour: number };
  asks: { mode: 'off' | 'observe' | 'on'; github: string[]; linear: string[]; slack: string[]; fullAccess: boolean };
  events: { id: string; source: string; event: string; prompt: string }[];
  tools: string[];
  template?: string;
  [key: string]: unknown;
}

/** A tab of a bot's page in the route; `home` is its items (named before the Chat tab existed). */
export type MollyTab = 'chat' | 'home' | 'chats' | 'activity' | 'memory' | 'settings';

export interface MollyChat {
  chatId: string;
  role: 'home' | 'side' | 'worker' | 'ask' | 'group' | 'look' | 'tidy' | null;
  item: number | null;
  at: number;
  kind: string | null;
}

export interface MollyBot {
  id: string;
  name: string;
  slug: string;
  purpose: string;
  harness: string;
  model: string | null;
  effort: string | null;
  permission: string;
  paused: boolean;
  settings: MollySettings;
  createdAt: number;
  updatedAt: number;
  home: string;
  folder: string;
  soul: string;
  soulDescription: string | null;
  memoryLines: number;
  memoryOmitted: number;
  memoryFacts: { line: string; date: string | null; text: string; source?: string }[];
  counts: Record<'needs_you' | 'working' | 'waiting' | 'planned' | 'done' | 'canceled', number>;
  items: MollyItem[];
  closed: MollyItem[];
  chats: MollyChat[];
  activity: MollyEvent[];
  suggestions: MollySuggestion[];
  waits: MollyWait[];
  memoryHistory: MollyHistory[];
  runs: MollyRun[];
  asks: MollyAsk[];
  held?: MollyHeld[];
  /** whether this bot's harness can answer requests from outside (its request chats are kept apart) */
  answersRequests?: boolean;
  /** The bot's own Slack app: whether tokens are saved, the live connection, its workspace and last error */
  slack?: { set: boolean; connected: boolean; team: string | null; error: string | null };
}

/** What another bot asked that waits for the owner's Allow, in the chat that shows its card. */
export interface MollyHeld {
  id: string;
  botId: string;
  chatId: string;
  from: string;
  /** In a room, the member asked */
  to?: string;
}

/** A room of two or more bots, as the page shows it. */
export interface MollyGroup {
  id: string;
  name: string;
  replies: 'all' | 'mentioned';
  createdAt: number;
  updatedAt: number;
  members: { botId: string; name: string; chatId: string | null }[];
  messages: { id: number; groupId: string; author: string; text: string; depth: number; paused: boolean; at: number }[];
  items: { botId: string; botName: string; number: number; title: string; status: string }[];
  held?: MollyHeld[];
}

export type MollyState =
  | {
      ok: true;
      dir: string;
      bots: MollyBot[];
      sources?: Record<string, string | null>;
      groups?: MollyGroup[];
      /** the MCP gateway's servers a bot may be given (Settings → MCP servers) */
      toolServers?: { key: string; name: string; status: string }[];
    }
  | { ok: false; error: { code: string; message: string } };
