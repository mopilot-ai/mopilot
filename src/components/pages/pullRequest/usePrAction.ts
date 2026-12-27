// One action on the pull request page at a time: progress while GitHub answers, GitHub's reason when it refuses, a refresh of the page after either, and no answer for another page shown after a link change.
import { useCallback, useEffect, useRef, useState } from 'react';
import { native } from '../../../lib/native';
import { errorText } from '../../../lib/ignored';
import { doneWords } from '../../../lib/prActions';
import type { PrAction } from '../../../lib/native/codePages';

export interface PrActionApi {
  /** the key of the action in flight (`merge`, `reply:<thread>`), else null */
  busy: string | null;
  /** what the last action said: the reason GitHub refused, or what was done */
  said: { ok: boolean; text: string } | null;
  /** false when another action is in flight or the page changed meanwhile */
  run(key: string, action: PrAction): Promise<boolean>;
  dismiss(): void;
}

export function usePrAction(url: string, reload: () => void): PrActionApi {
  const [state, setState] = useState<{ busy: string | null; said: PrActionApi['said'] }>({ busy: null, said: null });
  const inFlight = useRef(false);
  const current = useRef(url);
  useEffect(() => {
    current.current = url;
    inFlight.current = false;
    setState({ busy: null, said: null });
  }, [url]);
  const run = useCallback(
    async (key: string, action: PrAction) => {
      // two clicks in one frame must not send two
      if (inFlight.current) return false;
      inFlight.current = true;
      setState({ busy: key, said: null });
      let said: { ok: boolean; text: string };
      try {
        const r = await native.codePages.act(url, action);
        said = r.ok ? { ok: true, text: doneWords(r.done) } : { ok: false, text: r.error };
      } catch (e) {
        said = { ok: false, text: errorText(e) };
      }
      if (current.current !== url) return false;
      inFlight.current = false;
      setState({ busy: null, said });
      // a refusal refreshes too: a head that moved shows its new commits
      reload();
      return said.ok;
    },
    [url, reload],
  );
  const dismiss = useCallback(() => setState((s) => ({ ...s, said: null })), []);
  return { ...state, run, dismiss };
}
