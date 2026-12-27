// The phone's follow of chats on Hosts it reaches directly (#2709, X4): one subscription per chat, the Host's frames folded into the Thread's
// snapshot and feed events (shared/host/fold.mjs, threadRows.mjs), and the sends, stops and starts that go to the Host itself, each with a key
// that is the same on every retry, so the outbox's one message is one message however many paths it tried.
import { appChatId, hostChatId } from '../host/chatIds.mjs';
import { parseFrame } from '../host/stream.mjs';
import { createFold, eventOf } from '../host/fold.mjs';
import { createThreadRows } from '../host/threadRows.mjs';
import { sha256Hex } from './sha256.mjs';
import { assertTaken } from '../host/startRefusal.mjs';

/** The events that change which cards a machine waits on. */
const CARD_EVENTS = new Set(['permission', 'question', 'permissionCancelled', 'turnEnd']);

/** The most pages a history fill reads: a Host that never ends a cursor cannot hold the phone. */
const MAX_PAGES = 400;

/** Chats kept as they were read after they are left: opening one again asks the Host only for what is new. */
const KEPT_LEFT = 4;

/** Tells the Thread its picture of the chat is out of date: it reads the chat again. */
const STALE = { ev: 'turn.state', status: null, turnId: null, live: false };

/** How a request ends when the connection went and the Host said nothing: what is held of the chat is as good as it was. */
const LOST = new Set(['unreachable', 'timeout', 'closed']);

/**
 * Whether a delta is words of the reply. The agent's thoughts, what a running command prints and a sub-agent's words travel on the same lane; what the Host
 * records shows none of them as a message, so none is shown as one while it is under way. @param {any} d
 */
const isReply = (d) =>
  typeof d?.text === 'string' &&
  d.text !== '' &&
  typeof d.turnId === 'string' &&
  (d.sessionUpdate ?? 'agent_message_chunk') === 'agent_message_chunk' &&
  !d._meta?.claudeCode?.parentToolUseId;

/** The fewest letters two pieces of a message share where one goes on from the other (fewer, and two lines of dashes would do). */
const SHARED = 24;

/**
 * A long message under way, of which the Host still names only the end: it goes on from the words held where the two overlap. Where they do not, a mark
 * stands for the words in between, until the finished message takes the place of it all.
 * @param {string} held @param {string} end
 */
function continued(held, end) {
  for (let at = Math.max(0, held.length - end.length); at <= held.length - SHARED; at++)
    if (end.startsWith(held.slice(at))) return held.slice(0, at) + end;
  return `${held ? `${held}\n\n` : ''}…\n\n${end}`;
}

/** What a write's reply carries: the Host answers `{ replayed, result }`, and the result is what the effect returned. @param {any} reply */
const resultOf = (reply) => (reply && typeof reply === 'object' && 'result' in reply ? reply.result : reply);

/** The key of one send: the same on every try of the same message, even after the app restarted. @param {string} kind @param {string} id */
export const keyOf = (kind, id) => `phone-${sha256Hex(`${kind}\n${id}`).slice(0, 24)}`;

/**
 * @param {object} o
 * @param {(machineId: string) => Promise<ReturnType<typeof import('./phoneHost.mjs').createPhoneHost>>} o.host the machine's open session
 * @param {(machineId: string) => string | null} o.hostKeyOf the machine's Host key (the scope of its pictures)
 * @param {(chatId: string, event: any) => void} o.emit a feed event of a followed chat
 * @param {(machineId: string) => void} [o.cardsMoved] a card of the machine was raised, withdrawn or closed by its turn ending: the machine's waiting cards are read again
 * @param {(machineId: string) => void} [o.held] a chat of the machine began or stopped being followed: whether its session is in use changed
 * @param {() => number} [o.now]
 */
export function createPhoneChats({ host, hostKeyOf, emit, cardsMoved, held, now = Date.now }) {
  /** @type {Map<string, any>} */
  const chats = new Map();

  /** @param {string} chatId @param {string} machineId */
  function chatOf(chatId, machineId) {
    let c = chats.get(chatId);
    if (!c || c.machineId !== machineId) {
      c = {
        machineId,
        epoch: 0,
        generation: '',
        rev: 0,
        feedSeq: 0,
        following: false,
        /** `rows` hold everything the Host recorded up to `rev`: the next read asks only for what came after it */
        whole: false,
        /** @type {any[] | null} the frames that came while the chat is read */ held: null,
        /** @type {Promise<any> | null} the read going on */ reading: null,
        /** how often it was left: a read asked for before that follows nothing */ left: 0,
      };
      startOver(c);
      chats.set(chatId, c);
    }
    return c;
  }

  /** Nothing is held of the chat. @param {any} c */
  function startOver(c) {
    c.whole = false;
    c.rev = 0;
    c.fold = createFold({ hostId: hostKeyOf(c.machineId) ?? c.machineId, now });
    c.rows = createThreadRows();
  }

  /** Lets go of the chats left longest ago. */
  function trim() {
    const left = [...chats].filter(([, c]) => !c.following && !c.reading);
    for (const [chatId] of left.slice(0, Math.max(0, left.length - KEPT_LEFT))) chats.delete(chatId);
  }

  /** Runs a request with the chat's epoch; a stale one is retried once with the epoch the Host names. @param {any} c @param {(epoch: number) => Promise<any>} call */
  async function withEpoch(c, call) {
    try {
      return await call(c.epoch);
    } catch (e) {
      const current = /** @type {any} */ (e)?.code === 'stale_epoch' ? /** @type {any} */ (e).details?.current : undefined;
      if (!Number.isSafeInteger(current)) throw e;
      c.epoch = current;
      return call(current);
    }
  }

  /** Tells the Thread of a followed chat what happened. @param {string} chatId @param {any} c @param {any[]} events */
  function tell(chatId, c, events) {
    if (c.following) for (const ev of events) emit(chatId, { ...ev, feedSeq: ++c.feedSeq });
  }

  /** Applies one stream item of the Host; returns the feed events it makes. @param {any} c @param {any} item @param {string} [settles] the words under way it is the finished message of */
  function ingest(c, item, settles) {
    const out = c.fold.push(item);
    // the agent a chat runs on is the one its last settled switch moved it to
    for (const rec of out.records) if (rec.t === 'switch' && rec.to) c.agent = rec.to;
    return out.records.flatMap((/** @type {any} */ rec) => c.rows.push(rec, settles));
  }

  /** The feed events one frame makes; null when a revision before it is missing, or the stream ended. @param {any} c @param {any} frame */
  function apply(c, frame) {
    if (frame.t === 'delta') return isReply(frame.delta) ? c.rows.stream(frame.delta.turnId, frame.key, frame.delta.text) : [];
    // words that will not be recorded: no event takes a message off the page, the next read does
    if (frame.t === 'retract') return c.rows.lift(frame.key).size ? [STALE] : [];
    if (frame.t === 'closed') return null;
    if (frame.t !== 'durable' || frame.rev <= c.rev) return [];
    if (frame.rev > c.rev + 1) return null;
    c.rev = frame.rev;
    const events = ingest(c, frame.item, frame.promotes);
    // the cards are not in the stream: a request that waits, one that was withdrawn and a turn that ended all change what the Host reports as waiting
    if (CARD_EVENTS.has(eventOf(frame.item)?.kind)) cardsMoved?.(c.machineId);
    return events;
  }

  /** @param {string} chatId @param {any} c @param {any} raw */
  function onFrame(chatId, c, raw) {
    let frame;
    try {
      frame = parseFrame(raw);
    } catch {
      // one this app cannot read: if it carried a revision, the next read misses it and asks for the whole chat
      return tell(chatId, c, [STALE]);
    }
    if (c.held) return void c.held.push(frame);
    tell(chatId, c, apply(c, frame) ?? [STALE]);
  }

  /** The whole log of a chat whose hello was clipped, page by page. @param {any} session @param {any} c @param {string} chatId @param {any} hello */
  async function fill(session, c, chatId, hello) {
    /** @type {any[]} */
    const items = [];
    let cursor = { index: 0, offset: 0 };
    for (let n = 0; n < MAX_PAGES; n++) {
      const page = await session.history({
        chatId: hostChatId(chatId),
        epoch: c.epoch,
        generation: hello.generation,
        rev: hello.rev,
        ...cursor,
      });
      if (page?.generation !== hello.generation || page.rev !== hello.rev || typeof page.chunk !== 'string') throw new Error('invalid');
      for (const line of page.chunk.split('\n')) if (line) items.push(JSON.parse(line));
      if (!page.next) return items;
      cursor = page.next;
    }
    throw new Error('invalid');
  }

  /**
   * Reads the chat from the Host: what came after the revision held, or all of it when nothing whole is held or the Host no longer has what came after.
   * The frames that arrive on the way are held, then applied in their order.
   * @param {any} session @param {any} c @param {string} chatId @param {boolean} on whether to go on from what is held
   * @returns {Promise<boolean>} false when what came after was not all there: the chat has to be read from its start
   */
  async function read(session, c, chatId, on) {
    /** @type {any[]} */
    const frames = (c.held = []);
    try {
      const from = on ? { fromRev: c.rev, generation: c.generation } : {};
      await withEpoch(c, (epoch) => session.subscribe({ chatId: hostChatId(chatId), epoch, ...from }));
      const at = frames.findLastIndex((f) => f.t === 'hello');
      const hello = frames[at];
      if (!hello) throw new Error('The machine sent no state for this chat.');
      c.epoch = hello.epoch;
      const all = !on || hello.snapshot;
      const items = hello.snapshot?.paged ? await fill(session, c, chatId, hello) : (hello.snapshot?.items ?? []);
      // nothing waits from here on, so no frame can come in between
      if (all) startOver(c);
      c.whole = false;
      for (const item of items) ingest(c, item);
      if (all) {
        c.rev = hello.rev;
        c.generation = hello.generation;
      }
      const words = c.rows.lift();
      const after = frames.slice(at + 1);
      for (const f of after) if (f.t === 'durable' && f.rev <= hello.rev) apply(c, f);
      if (c.rev !== hello.rev || c.generation !== hello.generation) return false;
      for (const { key, deltas, truncated } of hello.inFlightEphemeral) {
        const said = deltas.filter(isReply);
        const text = said.map((/** @type {any} */ d) => d.text).join('');
        if (text) c.rows.stream(said[0].turnId, key, truncated ? continued(words.get(key) ?? '', text) : text);
      }
      for (const f of after) if (apply(c, f) === null) throw new Error('The chat changed while it was read. Try again.');
      c.whole = true;
      return true;
    } finally {
      c.held = null;
    }
  }

  /** Reads the chat and follows it. @param {any} session @param {any} c @param {string} machineId @param {string} chatId @param {number} left */
  async function catchUp(session, c, machineId, chatId, left) {
    c.following = false;
    const whole =
      c.whole &&
      c.generation &&
      (await read(session, c, chatId, true).catch((error) => {
        if (LOST.has(error?.code)) throw error;
        return false;
      }));
    if (!whole) await read(session, c, chatId, false);
    const snap = c.rows.snapshot();
    c.following = c.left === left;
    trim();
    held?.(machineId);
    return {
      chatId,
      rev: c.rev,
      feedSeq: c.feedSeq,
      session: { turn: snap.turn },
      items: snap.items,
      itemsShape: snap.itemsShape,
      history: snap.history,
      ...(snap.liveTurn ? { liveTurn: snap.liveTurn } : {}),
    };
  }

  return {
    /**
     * `chat.follow`: subscribes and answers with the snapshot the Thread reads. One read of a chat at a time: the frames belong to the read that waits for them.
     * @param {string} machineId @param {string} chatId
     */
    async follow(machineId, chatId) {
      const session = await host(machineId);
      const c = chatOf(chatId, machineId);
      const { reading, left } = c;
      const going = (async () => {
        await reading?.catch(() => undefined);
        return catchUp(session, c, machineId, chatId, left);
      })();
      c.reading = going;
      try {
        return await going;
      } finally {
        if (c.reading === going) c.reading = null;
      }
    },
    /** A line the Host sent on the session of a machine that was not an answer. @param {string} machineId @param {any} line */
    onEvent(machineId, line) {
      // the Host names a Claude Code or Codex chat its own way; the phone follows it by the id the Mac lists
      const named = line?.chatId;
      if (typeof named !== 'string') return;
      const chatId = chats.has(named) ? named : appChatId(named);
      const c = chats.get(chatId);
      if (!c || c.machineId !== machineId) return;
      if (line.event === 'frame') onFrame(chatId, c, line.frame);
      else if (line.event === 'closed' && c.held) c.held.push({ t: 'closed' });
      else if (line.event === 'closed' && c.following) {
        tell(chatId, c, [STALE]);
        c.following = false;
        held?.(machineId);
      }
    },
    /**
     * The machine's session ended (the Host or the relay went, the app was away) or may have missed frames: every chat followed through it
     * is out of date, and the Thread reads it again (which subscribes again once the session is back).
     * @param {string} machineId
     */
    sessionEnded(machineId) {
      for (const [chatId, c] of chats) {
        if (c.machineId !== machineId || !c.following) continue;
        tell(chatId, c, [STALE]);
        c.following = false;
      }
      held?.(machineId);
    },
    /** The chat is left. It stays as it was read, and what its machine still sends of it is taken in. @param {string} chatId */
    unfollow(chatId) {
      const c = chats.get(chatId);
      if (c) {
        c.following = false;
        c.left += 1;
        // the ones left last are at the end
        chats.delete(chatId);
        chats.set(chatId, c);
        trim();
        held?.(c.machineId);
      }
      return { unfollowed: true };
    },
    /** Direct access to a machine was given up: nothing of its chats stays. @param {string} machineId */
    forget(machineId) {
      for (const [chatId, c] of chats) if (c.machineId === machineId) chats.delete(chatId);
    },
    /** Whether a chat is followed through the machine's session. @param {string} machineId */
    holds: (machineId) => [...chats.values()].some((c) => c.machineId === machineId && c.following),
    /** The agent a followed chat's settled switches have moved it to, by the name the wire moves a chat with; none while it has not switched. @param {string} chatId */
    agentOf: (chatId) => chats.get(chatId)?.agent,
    /** The chats being followed now. */
    followed: () => [...chats].filter(([, c]) => c.following).map(([id]) => id),
    /**
     * `chat.send` to the Host itself. Pictures and files are not sent from here yet. @param {string} machineId @param {{ chatId: string, text: string, sendId?: string, attachments?: unknown[], skills?: unknown[] }} p
     */
    async send(machineId, p) {
      if (p.attachments?.length || p.skills?.length)
        throw Object.assign(new Error('Files are not sent to this machine from the phone yet.'), { code: 'unsupported' });
      const session = await host(machineId);
      const c = chatOf(p.chatId, machineId);
      const key = keyOf('send', p.sendId ?? `${p.chatId}\n${p.text}\n${now()}`);
      const sent = await withEpoch(c, (epoch) => session.send({ chatId: hostChatId(p.chatId), epoch, key, text: p.text, human: true }));
      // a start the Host refused is a refused send here too, with its reason
      assertTaken(sent);
      return sent;
    },
    /** @param {string} machineId @param {string} chatId @param {string} [turnId] */
    async stop(machineId, chatId, turnId) {
      const session = await host(machineId);
      const c = chatOf(chatId, machineId);
      const key = keyOf('stop', `${chatId}\n${turnId ?? ''}\n${c.rows.snapshot().liveTurn?.id ?? ''}`);
      return withEpoch(c, (epoch) => session.stop({ chatId: hostChatId(chatId), epoch, key, ...(turnId ? { turnId } : {}) }));
    },
    /**
     * Moves the chat to another agent with its next message, or (the chat's own agent) takes an earlier choice back. One `pickId` per tap: a retry is the same request.
     * @param {string} machineId @param {string} chatId @param {string} pickId @param {{ harness: string, model?: string, effort?: string }} pick
     */
    async switchTo(machineId, chatId, pickId, pick) {
      const session = await host(machineId);
      const c = chatOf(chatId, machineId);
      const key = keyOf('switch', `${chatId}\n${pickId}`);
      return resultOf(await withEpoch(c, (epoch) => session.switchTo({ chatId: hostChatId(chatId), epoch, key, ...pick })));
    },
    /** Sets the chat's permission mode. @param {string} machineId @param {string} chatId @param {string} pickId @param {string} value */
    async permit(machineId, chatId, pickId, value) {
      const session = await host(machineId);
      const c = chatOf(chatId, machineId);
      const key = keyOf('permit', `${chatId}\n${pickId}`);
      return resultOf(await withEpoch(c, (epoch) => session.permit({ chatId: hostChatId(chatId), epoch, key, value })));
    },
    /** A new chat on the machine; `startId` makes a retry the same chat. @param {string} machineId @param {{ chatId: string, startId: string, [k: string]: unknown }} p */
    async start(machineId, p) {
      const session = await host(machineId);
      const { startId, ...rest } = p;
      const started = await session.start({ epoch: 0, ...rest, chatId: hostChatId(rest.chatId), key: keyOf('start', startId) });
      assertTaken(started);
      return started;
    },
  };
}
