// The phone's client for a running chat's controls: model, effort and permission, the agent a chat moves to, pinning, renaming and archiving; each says "update your Mac" when the Mac lacks the method.
import { updateLine } from '../../../shared/compat.mjs';
import { bad, capabilities, list, needs, readOptions, rec, str, type Capabilities, type Harness, type Options, type Owned } from './client';

/** What the Mac offers for one chat now: its menus, the agents it can move to, and which controls this Mac supports. */
export type ChatControls = {
  options: Options;
  /** The agent the chat runs on, or the one it moves to with its next message; null when the Mac does not name it (the agent switch is then left out). */
  harness: { id: string; label: string } | null;
  /** A move to another agent waits for the chat's next message. */
  switching: boolean;
  /** The agents the chat can move to: this Mac's, or for a chat on a machine that machine's, each with its state there (`unavailable`, and `detail` saying why in the machine's words). */
  harnesses: Harness[];
  /** For a chat on a machine: its name and the agent it runs on now (`harness` is the one a held move goes to); absent for a chat of this Mac or from a Mac that does not say. */
  machine?: { name: string; current: string | null };
  /** A pick of the person's is showing and the Mac has not answered it (the sheet shows it at once; see useChatControls). */
  saving?: true;
  /** While a pick shows: the agent and held move as the Mac last said them, which the pick's own change must not count as the chat changing. */
  asRead?: { agent: string | undefined; held: boolean };
  /** The chat's next message that carries the held move is on its way: the pill says "Moving" until the Mac has moved the chat (see useChatControls). */
  sending?: true;
  /** The person moved the chat to another agent and the menus above are still the old agent's until they are read again. */
  moved?: { from: string | undefined };
  /** Per control: the method this Mac sets it with, or null when it has none (the screen then says to update the Mac). */
  methods: {
    pick: string | null;
    permit: string | null;
    agent: boolean;
    account: boolean;
    pin: boolean;
    rename: boolean;
    archive: boolean;
    sideChat: boolean;
  };
};

/** A pick's answer that is the chat's controls (a move's, from a Mac that sends them). */
export const isControls = (answer: unknown): answer is ChatControls =>
  !!answer && typeof answer === 'object' && 'options' in answer && 'methods' in answer && 'harnesses' in answer;

/** What a control says when this Mac lacks the method behind it. */
export const UPDATE = {
  pick: updateLine('your computer', 'change the model from your phone'),
  permit: updateLine('your computer', 'change permissions from your phone'),
  agent: updateLine('your computer', 'switch agents from your phone'),
  pin: updateLine('your computer', 'pin chats from your phone'),
  /** Under a chat menu entry this Mac cannot do yet (Rename, Archive). */
  menu: updateLine('your Mac').slice(0, -1),
  all: 'change a chat’s settings',
};
/** A Mac that did not say what it offers is tried; one that listed its methods is believed. */
const has = (caps: Capabilities, method: string) => !caps.methods || caps.methods.has(method);
/** The method that sets a model and effort on this Mac: `options.set`, else the older `card.choose`; null when it has neither. */
const pickMethod = (caps: Capabilities) => ['options.set', 'card.choose'].find((m) => has(caps, m)) ?? null;
/** The method that sets a permission on this Mac: `options.set`, else the older `card.permit`. */
const permitMethod = (caps: Capabilities) => ['options.set', 'card.permit'].find((m) => has(caps, m)) ?? null;

/** The agents of this Mac as a read of the chat's controls last got them, and when: a read soon after reuses them instead of asking again. */
export type KnownAgents = { harnesses: Harness[]; at: number };
/** How long a Mac's list of agents is reused (it changes when an agent is installed, not with a pick). */
export const AGENTS_FRESH_MS = 60_000;

/**
 * Reads a chat's menus and what this Mac lets the phone change; throws Unavailable when the Mac cannot even list them.
 * `known`: the Mac's agents from a read a moment ago, so the read after a pick is one request, not two (a chat on a machine never asks this Mac's list).
 */
export async function loadChatControls(request: Owned, chatId: string, known?: KnownAgents | null): Promise<ChatControls> {
  // a Mac that does not answer machine.hello is treated as unknown, and requests are tried
  const caps = await capabilities(request).catch((): Capabilities => ({ methods: null, ceiling: 'auto-review' }));
  needs(caps, 'options.get', UPDATE.all);
  const reply = await request('options.get', { chatId });
  return controlsFromReply(request, reply, caps, known);
}

/** The agents of this Mac a read last got, per connection, so a controls answer that rides on a switch needs no list of its own. */
const lastAgents = new Map<string, KnownAgents>();
const agentsKey = (request: Owned) => JSON.stringify([request.pair, request.generation]);
/** Keeps the latest list of one pair only: a reconnect (a new generation) replaces the pair's old entry instead of adding to the map. */
function rememberAgents(request: Owned, harnesses: KnownAgents['harnesses']) {
  for (const key of lastAgents.keys()) if (JSON.parse(key)[0] === request.pair) lastAgents.delete(key);
  lastAgents.set(agentsKey(request), { harnesses, at: Date.now() });
}

/** A chat's controls from an `options.get` answer, or from the `controls` a `chat.switch` answer carries (the same shape). */
async function controlsFromReply(request: Owned, reply: unknown, caps: Capabilities, known?: KnownAgents | null): Promise<ChatControls> {
  const options = readOptions(reply, caps.ceiling);
  const r = rec(reply);
  const id = str(r?.harnessId);
  // switching needs the agent the chat is on: a Mac that does not name it keeps the rest of the controls
  const canSwitch = !!id && has(caps, 'chat.switch');
  const machine = machineOf(r?.machine);
  const reuse = known ?? lastAgents.get(agentsKey(request));
  // a chat on a machine moves among that machine's agents; any other among this Mac's
  const harnesses = !canSwitch
    ? []
    : machine
      ? machine.agents
      : reuse && Date.now() - reuse.at < AGENTS_FRESH_MS
        ? reuse.harnesses
        : list(rec(await request('harnesses.list'))?.harnesses).flatMap((x) => {
            const h = rec(x);
            const hid = str(h?.id);
            return hid ? [{ id: hid, label: str(h?.label) ?? hid }] : [];
          });
  if (harnesses.length && !machine && harnesses !== reuse?.harnesses) rememberAgents(request, harnesses);
  return {
    options,
    harness: id ? { id, label: str(r?.harness) ?? id } : null,
    switching: r?.switching === true,
    harnesses,
    ...(machine ? { machine: { name: machine.name, current: str(r?.current) } } : {}),
    methods: {
      pick: pickMethod(caps),
      permit: permitMethod(caps),
      agent: canSwitch,
      account: has(caps, 'chat.account'),
      pin: has(caps, 'chats.pin'),
      rename: caps.renameChats === true,
      archive: caps.archiveChats === true,
      sideChat: caps.sideChats === true,
    },
  };
}

/** A chat's machine as the Mac names it: its name and the agents there, each by the name the wire moves a chat with, ready or with the machine's own words for why not; null for a chat of this Mac. */
function machineOf(raw: unknown): { name: string; agents: Harness[] } | null {
  const m = rec(raw);
  const name = str(m?.name);
  if (!m || !name) return null;
  const agents = list(m.agents).flatMap((x): Harness[] => {
    const a = rec(x);
    const id = str(a?.id);
    if (!id) return [];
    const ready = a?.state === 'ready';
    return [
      { id, label: str(a?.label) ?? id, ...(ready ? {} : { unavailable: true, detail: str(a?.reason) ?? 'Not ready on this machine' }) },
    ];
  });
  return { name, agents };
}

/** Sets a chat's model and effort with the method the Mac has; the Mac applies them from the chat's next message. */
export async function setModel(request: Owned, method: string, chatId: string, model: string, effort: string | null) {
  await request(method, { chatId, model, effort });
}

/** Sets a chat's permission; the Mac refuses full access and anything above its ceiling, whatever the phone sends. */
export async function setPermission(request: Owned, method: string, chatId: string, value: string) {
  await request(method, { chatId, value });
}

// A switch's RPC belongs to a chat on one connection, not to the sheet or screen that initiated it.
const switchingAgents = new Map<string, { harness: string; open: number }>();
const switchChains = new Map<string, Promise<unknown>>();
const switchListeners = new Set<() => void>();
const switchKey = (request: Owned, chatId: string) => JSON.stringify([request.pair, request.generation, chatId]);
/** A move tapped while another pick of the chat is still saving: asked for, not sent yet, with what it changes on the controls. */
export type QueuedSwitch = { harness: string; apply: (controls: ChatControls) => ChatControls };
const queuedSwitches = new Map<string, QueuedSwitch[]>();
/** The newest move of a chat that waits its turn. */
export const queuedSwitch = (request: Owned, chatId: string) => queuedSwitches.get(switchKey(request, chatId))?.at(-1);
/** Counts a waiting move from its tap; the returned call takes it back, once it is sent or dropped. */
export function queueSwitch(request: Owned, chatId: string, entry: QueuedSwitch): () => void {
  const key = switchKey(request, chatId);
  queuedSwitches.set(key, [...(queuedSwitches.get(key) ?? []), entry]);
  publishSwitch();
  return () => {
    // taken back once, so the list that holds it is still there
    const rest = queuedSwitches.get(key)!.filter((other) => other !== entry);
    if (rest.length) queuedSwitches.set(key, rest);
    else queuedSwitches.delete(key);
    publishSwitch();
  };
}
/** The agent a chat was asked to move to and the Mac has not answered, waiting its turn or sent: until then a message is not sent. */
export const pendingAgentSwitch = (request: Owned, chatId: string) =>
  queuedSwitch(request, chatId)?.harness ?? switchingAgents.get(switchKey(request, chatId))?.harness;
export const watchAgentSwitch = (listener: () => void) => {
  switchListeners.add(listener);
  return () => {
    switchListeners.delete(listener);
  };
};
const publishSwitch = () => switchListeners.forEach((listener) => listener());
/** How many moves of a chat have been asked for and not answered; a read that began before this changed saw the chat mid-move. */
const switchEpochs = new Map<string, number>();
export const switchEpoch = (request: Owned, chatId: string) => switchEpochs.get(switchKey(request, chatId)) ?? 0;

/**
 * Moves a chat to another agent with its next message; its own agent again cancels a move that waits. A move asked for while another
 * is still being sent goes after it, in order. Resolves the chat's controls as the Mac read them after the move (an older Mac or Host
 * sends none: null, and the caller reads them again).
 */
export async function switchAgent(request: Owned, chatId: string, harness: string, account?: string | null): Promise<ChatControls | null> {
  // `account`: a login of the agent it moves to, null for that agent's own choice; left out, the move names none
  const key = switchKey(request, chatId);
  const entry = switchingAgents.get(key) ?? { harness, open: 0 };
  entry.harness = harness;
  entry.open += 1;
  switchingAgents.set(key, entry);
  switchEpochs.set(key, switchEpoch(request, chatId) + 1);
  publishSwitch();
  const run = async () => {
    const answer = rec(await request('chat.switch', { chatId, harness, ...(account !== undefined && { account }) }));
    if (!answer?.controls) return null;
    const caps = await capabilities(request).catch((): Capabilities => ({ methods: null, ceiling: 'auto-review' }));
    // the Mac moved the chat whatever its controls look like: a payload that does not read is the read-back path, never a failed move
    return controlsFromReply(request, answer.controls, caps).catch((): null => null);
  };
  // the first move goes out in the tap itself; one asked for while another is out goes after it
  const earlier = switchChains.get(key);
  const turn = earlier !== undefined ? earlier.catch(() => undefined).then(run) : run();
  switchChains.set(key, turn);
  try {
    return await turn;
  } finally {
    entry.open -= 1;
    switchEpochs.set(key, switchEpoch(request, chatId) + 1);
    if (!entry.open) {
      switchingAgents.delete(key);
      switchChains.delete(key);
    }
    publishSwitch();
  }
}

/** Puts a chat on one login of its agent (null: the agent's own choice again); the Mac applies it from the chat's next message and refuses a login its agent cannot use. */
export async function setChatAccount(request: Owned, chatId: string, account: string | null) {
  const r = rec(await request('chat.account', { chatId, account }));
  if (!r || (r.account ?? null) !== account) bad('the account');
}

/** Pins or unpins a chat, as the app's sidebar does. */
export async function pinChat(request: Owned, chatId: string, pinned: boolean) {
  const r = rec(await request('chats.pin', { chatId, pinned }));
  if (r?.pinned !== pinned) bad('the pin');
}

/** Renames a chat, as the app's sidebar does; resolves the title the Mac kept. */
export async function renameChat(request: Owned, chatId: string, title: string): Promise<string> {
  return str(rec(await request('chats.rename', { chatId, title }))?.title) ?? bad('the new title');
}

/** Archives a chat, as the app's sidebar does. */
export async function archiveChat(request: Owned, chatId: string) {
  const r = rec(await request('chats.archive', { chatId, archived: true }));
  if (r?.archived !== true) bad('the archive');
}

/** Brings an archived chat back, as the sidebar's Restore does. */
export async function restoreChat(request: Owned, chatId: string) {
  const r = rec(await request('chats.archive', { chatId, archived: false }));
  if (r?.archived !== false) bad('the archive');
}

/** Starts the Mac's side chat from a chat (a temporary fork of it); resolves the new chat's id. A harness without one is refused with the Mac's own words. */
export async function sideChat(request: Owned, chatId: string): Promise<string> {
  return str(rec(await request('chat.sideChat', { chatId }))?.chatId) ?? bad('the side chat');
}
