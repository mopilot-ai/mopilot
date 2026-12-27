// A shell on the computer in the chat's folder, kept through gaps in the connection: its output in order, read again from what is on screen, and what is typed sent one line after another to the shell it was typed for.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { MobileRuntime } from '../contracts';
import { randomId } from '../platform/randomId';
import { explain } from './client';
import { applyData, emptyTerminal, exitText, type Terminal } from './mirror';
import { useFollowedAgain } from './relinked';
import { useOwnedRequest } from './useOwnedRequest';

type Event = { ev?: string; stream?: string; at?: unknown; data?: unknown; exitCode?: unknown; signal?: unknown };
type Opened = { resumed?: boolean; truncated?: boolean } | null;

/** A terminal on screen that could not be read again is read again after these waits (ms); then the person is told. */
export const AGAIN_MS = [2000, 4000, 8000];
/** An answer that takes longer than this (ms) is waited for in the open: the computer may be asking to allow the terminal. */
export const SLOW_MS = 3000;
export const CUT = 'Some earlier output is no longer available.';
export const NEW_SHELL = 'The terminal ended while this phone was away. This is a new one.';
/** The computer said no, or the terminal is not to be had: asking again changes neither. */
const refused = (error: unknown) => !!(error as { cause?: { code?: string } } | null)?.cause?.code;

export function useTerminal(runtime: MobileRuntime, chatId: string, cols: number) {
  const request = useOwnedRequest(runtime);
  const [stream] = useState(() => randomId());
  const [state, setState] = useState<Terminal>(emptyTerminal());
  const [phase, setPhase] = useState<'opening' | 'open' | 'failed'>('opening');
  const [slow, setSlow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const size = useRef(cols);
  size.current = cols;
  const decoder = useRef(new TextDecoder());
  const have = useRef(0);
  have.current = state.at;
  // events that arrive before pty.open answers wait here, so none is lost or applied out of order
  const gate = useRef<{ opened: boolean; events: Event[] }>({ opened: false, events: [] });
  // the newest pty.open: whether its answer is out, whether the connection was away meanwhile, whether the computer said no, and how often reading again failed
  const asked = useRef<{
    id: number;
    out: boolean;
    missed: boolean;
    no: boolean;
    failures: number;
    timer: ReturnType<typeof setTimeout> | null;
  }>({ id: 0, out: false, missed: false, no: false, failures: 0, timer: null });
  // which shell the screen shows: what was typed for one that ended is not run by the next, which may be in another folder
  const shell = useRef(0);
  const answered = useRef<Promise<unknown>>(Promise.resolve());
  const closed = useRef(false);
  const apply = useCallback((e: Event) => {
    setState((old) =>
      e.ev === 'pty.exit' ? { ...old, exit: exitText(e.exitCode, e.signal) } : applyData(old, decoder.current, e.at, e.data),
    );
  }, []);
  useEffect(
    () =>
      runtime.onEvent((message) => {
        const e = message as Event;
        if (e.stream !== stream || (e.ev !== 'pty.data' && e.ev !== 'pty.exit')) return;
        if (gate.current.opened) apply(e);
        else gate.current.events.push(e);
      }),
    [runtime, stream, apply],
  );
  // `again`: the terminal is on screen already and stays, with the line being typed, while the computer sends what it lacks
  const open = useCallback(
    (again = false) => {
      const now = asked.current;
      const mine = ++now.id;
      now.out = true;
      now.missed = now.no = false;
      if (now.timer !== null) clearTimeout(now.timer);
      now.timer = null;
      gate.current = { opened: false, events: [] };
      // the replay the computer sends answers the gap; a gap that persists is flagged again by the next slice
      setState((old) => (old.gap ? { ...old, gap: false } : old));
      if (!again) setPhase('opening');
      setError(null);
      const wait = setTimeout(() => setSlow(true), SLOW_MS);
      const settle = () => {
        now.out = false;
        clearTimeout(wait);
        setSlow(false);
        const waiting = gate.current.events;
        gate.current = { opened: true, events: [] };
        for (const e of waiting) apply(e);
      };
      answered.current = request('pty.open', {
        chatId,
        stream,
        cols: size.current,
        rows: 24,
        ...(have.current ? { from: have.current } : {}),
      }).then(
        (result) => {
          if (mine !== now.id) return clearTimeout(wait);
          const { resumed, truncated } = (result as Opened) ?? {};
          if (again && resumed === false) {
            shell.current++;
            decoder.current = new TextDecoder();
            have.current = 0;
            // what the one before said stays, and the new one goes on under it
            setState((old) => ({ ...emptyTerminal(), text: `${old.text}\n` }));
            setNote(NEW_SHELL);
          } else setNote(truncated ? CUT : null);
          now.failures = 0;
          settle();
          setPhase('open');
          if (now.missed) open(true);
        },
        (e) => {
          if (mine !== now.id) return clearTimeout(wait);
          settle();
          // a gap took the answer with it: asked again at once, by itself
          if (now.missed && !refused(e)) return open(again);
          if (again && !refused(e) && now.failures < AGAIN_MS.length) {
            now.timer = setTimeout(() => open(true), AGAIN_MS[now.failures++]);
            return;
          }
          now.failures = 0;
          now.no = refused(e);
          setError(explain(e));
          setPhase('failed');
        },
      );
    },
    [request, chatId, stream, apply],
  );
  useEffect(() => {
    open();
    const now = asked.current;
    return () => {
      ++now.id;
      if (now.timer !== null) clearTimeout(now.timer);
    };
  }, [open]);
  // output may have gone by while the connection was away. One that ended is left as it is: asking would start another. So is one the computer refused: a person there may have said no
  useFollowedAgain(runtime, chatId, () => {
    if (state.exit || asked.current.no) return;
    if (asked.current.out) asked.current.missed = true;
    else open(phase === 'open');
  });
  // a slice that skipped ahead: ask the computer to replay from what the screen has
  useEffect(() => {
    if (state.gap && phase === 'open' && asked.current.timer === null) open(true);
  }, [state.gap, phase, open]);
  // keys and lines go out one after another, so what is typed arrives in order
  const writes = useRef<Promise<unknown>>(Promise.resolve());
  // writes not yet answered, so a held key can wait for them
  const queued = useRef(0);
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
      // the computer it runs on is told also when another one is on screen by now: it would go on sending
      void runtime.request('pty.close', { stream }, request.pair ?? undefined).catch(() => undefined);
    };
  }, [runtime, request, stream]);
  useEffect(() => {
    if (phase === 'open') void request('pty.resize', { stream, cols, rows: 24 }).catch(() => undefined);
  }, [phase, cols, request, stream]);
  const write = useCallback(
    (data: string) => {
      const typedFor = shell.current;
      // while the terminal is being read again nobody knows yet which shell will get it
      const known = async () => {
        while (asked.current.out && !closed.current) await answered.current;
      };
      queued.current++;
      writes.current = writes.current
        .then(known)
        .then(() =>
          // what is still queued when the screen is left is dropped, not sent to a closed terminal
          closed.current || typedFor !== shell.current
            ? undefined
            : request('pty.write', { stream, data }).then(
                () => setError(null),
                (e) => setError(explain(e)),
              ),
        )
        .finally(() => void queued.current--);
    },
    [request, stream],
  );
  return {
    text: state.text,
    exit: state.exit,
    phase,
    /** Its opening is waited for, the first time or after a gap. */
    waiting: phase === 'opening' || slow,
    error,
    note,
    open,
    write,
    idle: () => queued.current === 0,
  };
}
