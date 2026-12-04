// The bots on the phone (designs/molly B9): whether the computer offers them (its hello lists `bots.state`), the view checked as untrusted, and the owner's few actions.
import type { MobileRuntime } from '../contracts';

export type PhoneItem = {
  number: number;
  title: string;
  status: string;
  doneMeans: string | null;
  ask: { text: string; options: string[]; recommended: number | null } | null;
};
export type PhoneBot = {
  id: string;
  name: string;
  purpose: string;
  paused: boolean;
  needsYou: number;
  items: PhoneItem[];
  held: { id: string; source: string; actor: string; text: string }[];
  chats: { chatId: string; role: string; item: number | null }[];
};
export type PhoneGroup = { id: string; name: string; members: string[]; messages: { id: number; author: string | null; text: string }[] };
export type PhoneBots = { bots: PhoneBot[]; groups: PhoneGroup[] };

type Loose = Record<string, unknown>;
const record = (v: unknown): v is Loose => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const list = (v: unknown): Loose[] => (Array.isArray(v) ? v.filter(record) : []);
const int = (v: unknown) => (Number.isSafeInteger(v) ? (v as number) : null);
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

function askOf(v: unknown): PhoneItem['ask'] {
  if (!record(v) || typeof v.text !== 'string') return null;
  return { text: v.text, options: strings(v.options), recommended: int(v.recommended) };
}

/** The computer's view, every field checked; a view it refused is an error with its words. */
export function parseBots(raw: unknown): PhoneBots {
  if (!record(raw)) throw new Error('The computer answered without its bots.');
  if (raw.ok !== true) throw new Error(str(record(raw.error) ? raw.error.message : null) || 'Bots could not open on the computer.');
  return {
    bots: list(raw.bots).map((b) => ({
      id: str(b.id),
      name: str(b.name) || 'Bot',
      purpose: str(b.purpose),
      paused: b.paused === true,
      needsYou: (record(b.counts) ? int(b.counts.needs_you) : null) ?? 0,
      items: list(b.items).map((i) => ({
        number: Number(i.number) || 0,
        title: str(i.title),
        status: str(i.status),
        doneMeans: typeof i.doneMeans === 'string' ? i.doneMeans : null,
        ask: askOf(i.ask),
      })),
      held: list(b.held).map((a) => ({ id: str(a.id), source: str(a.source), actor: str(a.actor), text: str(a.text) })),
      chats: list(b.chats).map((c) => ({ chatId: str(c.chatId), role: str(c.role), item: int(c.item) })),
    })),
    groups: list(raw.groups).map((g) => ({
      id: str(g.id),
      name: str(g.name),
      members: strings(g.members),
      messages: list(g.messages).map((m) => ({
        id: Number(m.id) || 0,
        author: typeof m.author === 'string' ? m.author : null,
        text: str(m.text),
      })),
    })),
  };
}

export function createBotsApi(runtime: MobileRuntime) {
  const call = (method: string, params: Record<string, unknown> = {}) => runtime.request(method, params);
  return {
    /** Whether this computer offers bots to this phone: its hello lists their view. */
    async offered(): Promise<boolean> {
      const methods = ((await call('machine.hello')) as { capabilities?: { methods?: unknown } } | null)?.capabilities?.methods;
      return Array.isArray(methods) && methods.includes('bots.state');
    },
    state: async () => parseBots(await call('bots.state')),
    answer: (botId: string, number: number, text: string) => call('bots.item.answer', { botId, number, text }),
    comment: (botId: string, number: number, text: string) => call('bots.item.comment', { botId, number, text }),
    allow: (botId: string, askId: string) => call('bots.ask.allow', { botId, askId }),
    ignore: (botId: string, askId: string) => call('bots.ask.ignore', { botId, askId }),
    async openChat(botId: string, role: 'home' | 'side'): Promise<string> {
      const r = (await call('bots.chat.open', { botId, role })) as { chatId?: unknown } | null;
      if (typeof r?.chatId !== 'string') throw new Error('The computer did not open the chat.');
      return r.chatId;
    },
    groupPost: (groupId: string, text: string) => call('bots.group.post', { groupId, text }),
  };
}
