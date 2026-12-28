// Phone runtime: the requests to the paired computers, most of them to the chosen one. A lost socket ends none of them: each waits for its computer, for its answer, for its own deadline or for the end of what it belongs to.
import { requestError } from './remote/requestError';
import { requestId } from './platform/requestId';
import type { MobileRuntime } from './contracts';
import type { RuntimeContext } from './runtimeContext';

/** Seconds a request waits for an answer while the computer is there, and in all. They are seconds the app ran: a suspended phone counts none. */
export const ANSWER_S = 30;
export const WAIT_S = 60;
/** The same for opening a chat. A computer gives up reading one after 30 s and says so: its own words have time to arrive. */
export const OPEN_S = 40;
/** The same for what a person at the computer has to allow first. */
export const PERSON_S = 300;
const BY_PERSON = new Set(['pty.open']);
/** Once the computer is there again an answer it gave before may still be on its way; after this many seconds it is asked for again. */
export const ASK_AGAIN_S = 3;
/** Seconds in a row without a word from a computer that is there and owes an answer: then it is asked for a sign of life, and a little later the person is told. */
export const QUIET_S = 8;
export const SILENT_S = 11;
/** What tells a computer that a chat is no longer on screen, by the request that puts it there; the person is told when that one takes long. */
const ENDS = new Map([
  ['chat.unfollow', 'chat.follow'],
  ['momo.chat.unfollow', 'momo.chat.follow'],
]);
const FOLLOWS = new Set(ENDS.values());

/**
 * What the computer may be asked twice: it reads, or it says again what is wanted. Anything else is asked again only of a computer that was
 * there all along, which gives its first answer again; one that may have restarted has forgotten that answer and would do it a second time.
 */
const REPEATABLE = new Set(
  `accounts.get bots.state card.answer chat.follow chat.read chat.tasks chat.unfollow chats.recent commands.list dictation.engine diff.list
  diff.read file.read folders.list harnesses.list machine.hello machines.agentStatus machines.folders machines.list machines.usage
  mentions.list messages.image momo.activity.list momo.brain.get momo.channels.list momo.chat.follow momo.chat.unfollow momo.home.view
  momo.loops.list momo.memory.changes momo.memory.docs momo.memory.list momo.memory.past momo.memory.search momo.prefs.get
  momo.routines.list momo.sources.status momo.state.get momo.suggestions.list momo.tasks.list options.get projects.list push.settings.get
  scheduled.list steps.thumbnail surface.current usage.get usage.glance`.split(/\s+/),
);

type Params = Record<string, unknown>;
/** The chat a follow or its end is about. */
const about = (follow: string, params: Params) => JSON.stringify([follow, params.chatId ?? params.channelId ?? null]);

type Reply = { inReplyTo: string; ok: boolean; result?: unknown; error?: Parameters<typeof requestError>[0] };
interface Pending {
  method: string;
  params: Params;
  /** The computer it is for. */
  pair: string;
  /** Asked for what is on screen: it ends when another computer is chosen. */
  onScreen: boolean;
  resolve(value: unknown): void;
  reject(error: Error): void;
  /** Seals and hands it over; a second time under the same id, by which the computer knows it. */
  send(): void;
  /** It left the phone, so the computer may have done it whatever ends it here. */
  sent: boolean;
  /** The computer may have restarted since it was sent. */
  forgotten: boolean;
  waited: number;
  answerable: number;
  /** Seconds until it is asked again; null while nothing says that its answer was lost. */
  again: number | null;
  /** Since when it waits for a computer that is there. */
  since: number;
}

export type Requests = ReturnType<typeof createRequests>;

export function createRequests(ctx: RuntimeContext, changed: () => void) {
  const pending = new Map<string, Pending>();
  /** The ends of follows that a computer was not told, by computer and chat: it goes on sending what nobody looks at until it hears them. */
  const owed = new Map<string, Map<string, [method: string, params: Params]>>();
  let clock: ReturnType<typeof setInterval> | null = null;
  /** Seconds in a row that the computer was there, owed an answer and said nothing at all. */
  let quiet = 0;
  let silent = false;

  /** A second is counted while anybody waits, or while the computer has yet to say a word again. */
  function tick() {
    if ((pending.size || silent) && !clock) {
      clock = setInterval(second, 1000);
      // a pending deadline must not keep a process alive; React Native timers have no unref
      (clock as { unref?: () => void }).unref?.();
    } else if (!pending.size && !silent && clock) {
      clearInterval(clock);
      clock = null;
    }
    if (!pending.size && !silent) quiet = 0;
  }

  /** The computer said something, or it is known to be away: its silence is over. */
  function heard() {
    quiet = 0;
    if (!silent) return;
    silent = false;
    tick();
    ctx.connection.silent(false);
  }

  /** Takes a request off the list; undefined when it already ended. */
  function take(id: string) {
    const item = pending.get(id);
    if (!item) return;
    pending.delete(id);
    tick();
    changed();
    if (FOLLOWS.has(item.method)) ctx.connection.look();
    return item;
  }
  /** Keeps the end of a follow for when its computer is there again. */
  function owe(pair: string, method: string, params: Params) {
    const own = owed.get(pair) ?? new Map<string, [string, Params]>();
    owed.set(pair, own.set(about(ENDS.get(method) as string, params), [method, params]));
  }
  /** The chat is on screen again: an end of its follow that has not arrived must not come after this. */
  function followed(pair: string, method: string, params: Params) {
    const chat = about(method, params);
    owed.get(pair)?.delete(chat);
    for (const [id, item] of [...pending])
      if (item.pair === pair && ENDS.get(item.method) === method && about(method, item.params) === chat) take(id)?.resolve({});
  }
  /** Ends it without an answer: what never left the phone was not done, of the rest nothing is known. The end of a follow is nobody's to wait for. */
  const give = (id: string, words: string) => {
    const item = take(id);
    if (item && ENDS.has(item.method)) {
      owe(item.pair, item.method, item.params);
      item.resolve({});
    } else item?.reject(new Error(item.sent ? words : 'Connect to a computer first'));
  };

  /** Nobody will answer these, and the silence of the computer on screen is over. */
  function end(which: (item: Pending) => boolean) {
    for (const [id, item] of [...pending]) if (which(item)) give(id, 'Connection closed');
    heard();
  }

  /** A computer that is there and says nothing: asked for the cheapest sign of life, then told as not answering, and asked on until it says a word. */
  function listen(there: boolean) {
    if (!there) return heard();
    const owed = [...pending.values()].filter((item) => item.sent && item.pair === ctx.state.selectedPair);
    if (!owed.length && !silent) return;
    quiet++;
    if (quiet >= QUIET_S && !owed.some((item) => item.method === 'machine.hello')) void request('machine.hello', {}).catch(() => undefined);
    if (quiet < SILENT_S || silent) return;
    silent = true;
    ctx.connection.silent(true);
  }

  function second() {
    listen(ctx.connection.there(ctx.state.selectedPair));
    for (const [id, item] of [...pending]) {
      const there = ctx.connection.there(item.pair);
      if (there) item.answerable++;
      const [all, answer] = BY_PERSON.has(item.method) ? [PERSON_S, PERSON_S] : [WAIT_S, FOLLOWS.has(item.method) ? OPEN_S : ANSWER_S];
      if (++item.waited >= all || item.answerable >= answer) give(id, 'Request timed out');
      else if (there && item.again !== null && --item.again <= 0) {
        if (item.forgotten && !REPEATABLE.has(item.method)) give(id, 'Connection closed');
        else item.send();
      }
    }
  }

  const request: MobileRuntime['request'] = (method, params, to) => {
    const { selectedPair, phase } = ctx.state;
    const pair = to ?? selectedPair;
    const chosen = pair === selectedPair;
    const channel = chosen ? ctx.session : ctx.channels.get(pair as string);
    // the chosen computer is waited for through a gap too short to be shown; for another one nobody looks, so it is asked while it is there
    const snapshot = JSON.parse(JSON.stringify(params));
    if (!pair || !channel || !(chosen ? phase === 'online' : ctx.connection.there(pair))) {
      if (!pair || !channel || !ENDS.has(method)) return Promise.reject(new Error('Connect to a computer first'));
      owe(pair, method, snapshot);
      return Promise.resolve({});
    }
    const id = requestId(ctx.prim.randomBytes);
    if (pending.has(id)) return Promise.reject(new Error('Request identity collision'));
    if (FOLLOWS.has(method)) followed(pair, method, snapshot);
    let asked = 0;
    const answer = new Promise<unknown>((resolve, reject) => {
      const item: Pending = {
        method,
        params: snapshot,
        pair,
        onScreen: to === undefined,
        resolve,
        reject,
        send() {
          const turn = ++asked;
          Object.assign(item, { sent: true, again: null });
          changed();
          channel
            .send({ id, t: Date.now(), kind: 'request', method, params: snapshot }, { expired: () => pending.get(id) !== item })
            .catch((error: unknown) => {
              // an earlier asking that fails late says nothing about the one that is out now, nor about what holds this id next
              if (turn === asked && pending.get(id) === item) take(id)?.reject(error instanceof Error ? error : new Error('Send failed'));
            });
        },
        sent: false,
        forgotten: false,
        waited: 0,
        answerable: 0,
        again: null,
        since: ctx.now(),
      };
      pending.set(id, item);
      tick();
      if (FOLLOWS.has(method)) ctx.connection.look();
      // in a gap too short to be shown it is not sealed before the computer is there: a sealed one could run hours later, unasked
      if (ctx.connection.there(pair)) item.send();
    });
    if (method === 'machine.hello') ctx.observeHello(answer, pair);
    return answer;
  };

  return {
    request,
    heard,
    /**
     * Since when an open chat waits to be shown as it is now; null when none does. A read that names the answer on screen (`have`) only looks whether that is
     * still so, every 8 to 20 s of a quiet chat: a slow line makes such a look last, but nobody waits for it.
     */
    followSince: () => {
      const waited = [...pending.values()].filter((item) => FOLLOWS.has(item.method) && item.params.have === undefined);
      const since = waited.map((item) => item.since);
      return since.length ? Math.min(...since) : null;
    },
    /** Requests that left the phone and have no answer yet. */
    open: () => [...pending.values()].filter((item) => item.sent).length,
    /** That computer is there again: what waited for it leaves, and an answer that does not come by itself is asked for. */
    there(pair: string, restarted: boolean) {
      for (const item of [...pending.values()]) {
        if (item.pair !== pair) continue;
        item.since = ctx.now();
        item.forgotten ||= restarted;
        if (item.sent) item.again = ASK_AGAIN_S;
        else item.send();
      }
      const ends = owed.get(pair);
      owed.delete(pair);
      for (const [method, params] of ends?.values() ?? []) void request(method, params, pair).catch(() => undefined);
    },
    /** An answer, which counts only from the computer that was asked. */
    answered(message: Reply, from: string) {
      const item = pending.get(message.inReplyTo)?.pair === from ? take(message.inReplyTo) : undefined;
      if (item) message.ok ? item.resolve(message.result) : item.reject(requestError(message.error));
    },
    /** The computer's reply could not be read: only the request it answers fails. */
    unreadable(inReplyTo: string | null, from: string) {
      if (inReplyTo && pending.get(inReplyTo)?.pair === from)
        take(inReplyTo)?.reject(requestError({ code: 'reply_unreadable', message: 'The computer sent a reply this phone could not read' }));
    },
    /** That computer is away, and the person was told: nobody goes on waiting for its answer. */
    away(pair: string) {
      end((item) => item.pair === pair);
    },
    /** Another computer is chosen: what was asked for the screens has nobody left to answer to; a message on its way goes on. */
    leave() {
      end((item) => item.onScreen);
    },
    /** The sign-in ended: nobody will answer anything. */
    end() {
      end(() => true);
      owed.clear();
    },
  };
}
