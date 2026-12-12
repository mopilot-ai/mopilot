// The pull request page's reads: the page (kept on screen when a refresh fails), polled while a check runs, and its diff, read when the Files tab asks and again after a push. A late answer for another link or an older read is dropped.
import { useCallback, useEffect, useRef, useState } from 'react';
import { native } from '../../../lib/native';
import { errorText } from '../../../lib/ignored';
import { visiblePoll } from '../../../lib/visiblePoll';
import { pollEvery } from '../../../lib/prPage';
import type { PageRefusal, PullRequestPage } from '../../../lib/native/codePages';

const thrown = (e: unknown): PageRefusal => ({
  ok: false,
  reason: 'failed',
  error: errorText(e),
});

/** A read whose review comments alone failed keeps the ones on screen, beside the reason. */
const keepThreads = (next: PullRequestPage, before: PullRequestPage | null): PullRequestPage =>
  next.threadsError && before ? { ...next, threads: before.threads, threadsLimited: before.threadsLimited } : next;

export function usePrPage(url: string) {
  const [state, setState] = useState<{
    page: PullRequestPage | null;
    error: PageRefusal | null;
    loading: boolean;
  }>({
    page: null,
    error: null,
    loading: true,
  });
  // the newest read; `busy` is it while unanswered, so a poll never stacks a second one on a slow GitHub
  const newest = useRef(0);
  const busy = useRef(false);
  const load = useCallback(() => {
    const n = ++newest.current;
    busy.current = true;
    setState((s) => ({ ...s, loading: true }));
    native.codePages
      .pullRequest(url)
      .catch(thrown)
      .then((r) => {
        if (n !== newest.current) return;
        busy.current = false;
        setState((s) =>
          r.ok ? { page: keepThreads(r.page, s.page), error: null, loading: false } : { page: s.page, error: r, loading: false },
        );
      });
  }, [url]);
  useEffect(() => {
    setState({ page: null, error: null, loading: true });
    load();
    return () => {
      newest.current++;
      busy.current = false;
    };
  }, [load]);
  const every = pollEvery(state.page);
  useEffect(() => {
    if (every === null) return;
    return visiblePoll(`pr-page:${url}`, every, () => {
      if (!busy.current) load();
    });
  }, [url, every, load]);
  return { ...state, reload: load };
}

export function usePrDiff(url: string, head: string | null, wanted: boolean) {
  const [diff, setDiff] = useState<{
    key: string;
    text: string | null;
    error: PageRefusal | null;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const key = `${url}\n${head}\n${attempt}`;
  const asked = useRef('');
  useEffect(() => {
    if (!wanted || !head || asked.current === key) return;
    asked.current = key;
    setDiff({ key, text: null, error: null });
    native.codePages
      .diff(url)
      .catch(thrown)
      .then((r) => {
        if (asked.current !== key) return;
        setDiff(r.ok ? { key, text: r.diff, error: null } : { key, text: null, error: r });
      });
  }, [url, head, wanted, key]);
  const current = diff?.key === key ? diff : null;
  return {
    text: current?.text ?? null,
    error: current?.error ?? null,
    retry: () => setAttempt((a) => a + 1),
  };
}
