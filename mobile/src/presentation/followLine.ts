// The requests that follow a chat and let it go, one line per chat and connection: an end waits for the follow before it, a follow for the end before it. A chat opened again while it is still being read waits for that answer: the computer is not asked twice, and the wait does not start over.
import type { MobileRuntime } from '../contracts';

type Send = () => Promise<unknown>;
type Question = {
  /** The chat, null while only the answer will name it. */
  chat: string | null;
  /** What is asked for: only the same question can take the answer. Null for one of its own. */
  same: string | null;
  /** The gaps in the connection so far (`relinks`): what came of the chat in one is lost. */
  gaps: number;
};
type Follow = Question & {
  answer: Promise<unknown>;
  /** Something came of the chat since: a screen that opens now has not heard it, and the answer may not hold it. */
  moved: boolean;
};
type Line = { tail: Promise<unknown> | null; follow: Follow | null; end: { dropped: boolean } | null };

export type FollowLines = ReturnType<typeof createFollowLines>;

/** `listen` hears the runtime's events until the call it returns: only while a screen holds a chat or a request is out, so nothing is left behind by a runtime that is made for one page. */
export function createFollowLines(listen: (heard: (chat: string) => void) => () => void) {
  const lines = new Map<string, Line>();
  let screens = 0;
  let deaf: (() => void) | null = null;
  /** Something came of a chat: whoever opens it while it is read may not have heard it. */
  const heard = (chat: string) => {
    for (const { follow } of lines.values()) if (follow && (follow.chat ?? chat) === chat) follow.moved = true;
  };
  const tune = () => {
    if (screens || lines.size) deaf ??= listen(heard);
    else {
      deaf?.();
      deaf = null;
    }
  };
  /** Puts a request at the end of the chat's line; `after` names the one it needs the answer of. */
  function push(key: string, send: Send, after?: Promise<unknown>) {
    const line: Line = lines.get(key) ?? { tail: null, follow: null, end: null };
    lines.set(key, line);
    tune();
    let result: Promise<unknown>;
    if (after !== undefined) result = after.then(send);
    else if (line.tail !== null)
      result = line.tail
        .catch(() => {
          /* Continue the line after a refused request. */
        })
        .then(send);
    else {
      // nothing ahead of it: the request leaves in this call, not a tick later, so it is first on the wire
      try {
        result = Promise.resolve(send());
      } catch (error) {
        result = Promise.reject(error);
      }
    }
    line.tail = result;
    const over = () => {
      if (line.tail !== result) return;
      lines.delete(key);
      tune();
    };
    void result.then(over, over);
    return { line, result };
  }
  return {
    /** A screen that shows a chat: it hears the events from here on. Returns the call that ends it. */
    screen() {
      screens++;
      tune();
      return () => {
        screens--;
        tune();
      };
    },
    follow(key: string, question: Question, send: Send): Promise<unknown> {
      const now = lines.get(key);
      const out = question.same !== null && now?.follow?.same === question.same ? now.follow : null;
      // the chat is on screen again: an end that has not left yet would stop what this screen waits for
      if (out && now?.end) now.end.dropped = true;
      if (out && !out.moved && out.gaps === question.gaps) return out.answer;
      // asked once more after the answer that is on its way; a failure of that one is told at once, the wait does not start over
      const { line, result } = push(key, send, out?.answer);
      const own: Follow = { ...question, answer: result, moved: false };
      line.follow = own;
      const over = () => {
        if (line.follow === own) line.follow = null;
      };
      void result.then(over, over);
      return result;
    },
    end(key: string, send: Send): Promise<unknown> {
      const own = { dropped: false };
      const { line, result } = push(key, () => (own.dropped ? Promise.resolve({}) : send()));
      line.end = own;
      return result;
    },
  };
}

/** The lines of a runtime, made when first asked for. */
export function linesOf(all: WeakMap<MobileRuntime, FollowLines>, runtime: MobileRuntime): FollowLines {
  // (a runtime without events, as some test doubles are, has nothing to hear)
  const listen = (heard: (chat: string) => void) =>
    runtime.onEvent?.((event) => void (typeof event.chatId === 'string' && heard(event.chatId))) ?? (() => undefined);
  const own = all.get(runtime) ?? createFollowLines(listen);
  all.set(runtime, own);
  return own;
}
