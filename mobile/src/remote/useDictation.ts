// Dictating into a composer on the phone itself, as one state machine: the words appear after what was typed while they are said; typing, sending, leaving or another app taking the microphone ends it without losing text.
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { Dictator, Heard } from '../platform/dictation';
import { joinSpoken, speechSegments } from '../presentation/speechSegments';
import { explain } from './client';

export type Dictation =
  | { phase: 'idle' | 'starting' | 'finishing' }
  | { phase: 'listening'; since: number }
  /** another app has the microphone, or the app left the screen */
  | { phase: 'paused' }
  /** a permission was refused: only Settings gives it */
  | { phase: 'denied'; what: 'microphone' | 'speech' }
  | { phase: 'failed'; message: string };

/** How long a stop waits for the recognizer's last words before it gives up on them (ms). */
export const finishing = { wait: 3000 };

let runs = 0;

export function useDictation(native: Dictator, draft: string, setDraft: (text: string) => void) {
  const [state, setState] = useState<Dictation>({ phase: 'idle' });
  const [level, setLevel] = useState(0);
  const phase = useRef(state.phase);
  const put = useCallback((next: Dictation) => {
    phase.current = next.phase;
    setState(next);
  }, []);
  const run = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef(draft);
  latest.current = draft;
  const write = useRef(setDraft);
  write.current = setDraft;
  // the field as this dictation left it, oldest first; a field that reads anything else was changed by someone else
  const ours = useRef<string[]>([]);
  const heard = useRef({ before: '', segments: speechSegments() });
  /** The run is over; nothing more of it is heard. */
  const drop = useCallback(() => {
    run.current = 0;
    clearTimeout(timer.current);
    native.cancel();
    setLevel(0);
  }, [native]);
  const cancel = useCallback(() => {
    if (phase.current === 'idle') return;
    drop();
    put({ phase: 'idle' });
  }, [drop, put]);
  const start = useCallback(async () => {
    if (['starting', 'listening', 'finishing'].includes(phase.current)) return;
    const mine = ++runs;
    run.current = mine;
    heard.current = { before: latest.current, segments: speechSegments() };
    ours.current = [latest.current];
    put({ phase: 'starting' });
    try {
      const answer = await native.start(mine);
      if (run.current !== mine) return;
      if (answer === 'ok') return put({ phase: 'listening', since: Date.now() });
      run.current = 0;
      if (answer === 'mic-denied') put({ phase: 'denied', what: 'microphone' });
      else if (answer === 'speech-denied') put({ phase: 'denied', what: 'speech' });
      else if (answer === 'busy') put({ phase: 'paused' });
      else if (answer === 'unavailable') put({ phase: 'failed', message: 'This iPhone cannot recognize speech offline in your language.' });
      else put({ phase: 'idle' });
    } catch (e) {
      if (run.current !== mine) return;
      run.current = 0;
      put({ phase: 'failed', message: explain(e) });
    }
  }, [native, put]);
  const finish = useCallback(() => {
    if (phase.current !== 'listening') return cancel();
    put({ phase: 'finishing' });
    native.finish();
    timer.current = setTimeout(cancel, finishing.wait);
  }, [native, put, cancel]);
  const pause = useCallback(() => {
    drop();
    put({ phase: 'paused' });
  }, [drop, put]);
  useEffect(
    () =>
      native.listen((event: Heard) => {
        if (event.run !== run.current) return;
        if (event.type === 'level') return setLevel(event.level);
        if (event.type === 'interrupted') return pause();
        if (event.type === 'words') {
          const said = joinSpoken(heard.current.before, heard.current.segments(event.text, event.ends, Date.now()));
          ours.current.push(said);
          return write.current(said);
        }
        drop();
        put(event.failed ? { phase: 'failed', message: 'Couldn’t hear you. Try again.' } : { phase: 'idle' });
      }),
    [native, pause, drop, put],
  );
  // typed over, cleared by a send, or filled by something else: the words said so far stay as the field has them
  useEffect(() => {
    if (!['starting', 'listening', 'finishing'].includes(phase.current)) return;
    const at = ours.current.indexOf(draft);
    if (at < 0) cancel();
    else ours.current.splice(0, at);
  }, [draft, cancel]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'background' && ['listening', 'finishing'].includes(phase.current)) pause();
    });
    return () => subscription.remove();
  }, [pause]);
  useEffect(() => cancel, [cancel]);
  return { state, level, start, finish, cancel };
}
