// The streaming reveal as a hook: a timer drives the pacer, and the screen renders only when the shown text actually grows.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Reveal } from './reveal';

export type RevealOptions = {
  /** names the reply for as long as it is mounted */
  id: string;
  /** the reply as it has arrived */
  text: string;
  /** the reply is still arriving; once false, what is left drains within about a second */
  streaming: boolean;
  /** Reduce Motion: what arrived shows as it arrives, unpaced */
  reduced: boolean;
  /** true when the app is back in front after being away: what arrived meanwhile shows now, unpaced */
  flush?: () => boolean;
};

/**
 * The part of `text` to show now. Text already there when the row mounts shows whole; what arrives after is shown in
 * even steps, each ending where its Markdown is complete. A token that does not change what shows (the pacer is still
 * waiting for its next step) renders nothing new: state is set only when the shown length grows.
 */
export function useReveal({ id, text, streaming, reduced, flush }: RevealOptions): string {
  const reveal = useRef<Reveal | null>(null);
  reveal.current ??= new Reveal(id, text, Date.now);
  const [, setLength] = useState(text.length);
  const lastLength = useRef(text.length);
  const wake = useRef<(() => void) | null>(null);
  const back = useRef(flush);
  back.current = flush;

  /** Renders once more when the shown length moved since the last render asked for it. */
  const sync = useCallback(() => {
    const length = reveal.current!.length;
    if (length === lastLength.current) return;
    lastLength.current = length;
    setLength(length);
  }, []);

  useEffect(() => {
    const r = reveal.current!;
    r.push(text, streaming);
    if (reduced || back.current?.()) r.flush();
    sync();
    if (!reduced) wake.current?.();
  }, [text, streaming, reduced, sync]);

  useEffect(() => {
    const r = reveal.current!;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const run = () => {
      timer = null;
      const wait = r.tick(Date.now());
      sync();
      if (wait !== null) timer = setTimeout(run, wait);
    };
    wake.current = () => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(run, 0);
    };
    return () => {
      wake.current = null;
      if (timer !== null) clearTimeout(timer);
    };
  }, [sync]);

  return reduced ? text : reveal.current.view(text);
}
