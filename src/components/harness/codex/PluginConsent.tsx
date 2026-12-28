// Asks, once, before MoPilot adds its plugins to Codex (electron/plugins/codexMirror.cjs): above a Codex chat's composer and
// on the Plugins page, which keeps the way to say yes after a no, or to try again after a yes that didn't take.
import { useEffect, useState } from 'react';
import { native } from '../../../lib/native';
import type { CodexConsent } from '../../../lib/native/plugins';
import { currentFamily } from '../../../harness/family';
import { isFirstTier } from '../../../harness/adapter';
import { createLatestLoader } from '../../../lib/latestLoader';
import { useChatMachine } from '../../../lib/chatMachine';
import { noteIgnored } from '../../../lib/ignored';
import { toast, toastFailure, useStore } from '../../../store/core';
import { useSession } from '../../../store/session/useSession';
import { Blocks } from '../../ui/icons';
import { pluginTitle } from '../../plugins/pluginView';

/** The answer and what waits on it, read again when main says it changed; null until read. */
export function useCodexConsent() {
  const [view, setView] = useState<CodexConsent | null>(null);
  const [loader] = useState(() =>
    createLatestLoader(
      () =>
        native.plugins.codexConsent().catch((error) => {
          // no card rather than a broken one: the Plugins page reports a store it can't read
          noteIgnored('read the answer to adding plugins to Codex', error);
          return null;
        }),
      setView,
    ),
  );
  useEffect(() => {
    void loader.load();
    const off = native.plugins.onChanged(() => void loader.load());
    return () => {
      loader.cancel();
      off();
    };
  }, [loader]);
  return view;
}

const TITLES = { asking: 'Add MoPilot plugins to Codex?', off: 'Plugins are off in Codex', behind: 'Plugins aren’t in Codex yet' };

/** `onPage`: the Plugins page, which still shows an answered question while the plugins aren't in Codex. */
export function CodexConsentCard({ onPage = false }: { onPage?: boolean }) {
  const view = useCodexConsent();
  const [busy, setBusy] = useState(false);
  if (!view?.plugins.length || (view.decision && !onPage)) return null;
  const state = view.decision === 'declined' ? 'off' : view.decision === 'granted' ? 'behind' : 'asking';
  const answer = async (decision: 'granted' | 'declined') => {
    setBusy(true);
    try {
      const { running, error: refused } = await native.plugins.setCodexConsent(decision);
      // in a chat the card is gone by now, and a Retry refused again leaves it as it was: what came of the press is said
      if (refused) toast(`Couldn’t add plugins to Codex. ${refused}`, 'error');
      else if (decision === 'granted' && !running) toast('Codex isn’t running. Plugins are added when it starts.');
    } catch (error) {
      toastFailure("Couldn't update Codex's plugins")(error);
    } finally {
      setBusy(false);
    }
  };
  const names = view.plugins.map((p) => pluginTitle({ name: p.name, displayName: p.displayName ?? p.name })).join(', ');
  return (
    <div className="elsewhere-notice codex-consent" role="status" data-state={state}>
      <span className="elsewhere-icon">
        <Blocks size={14} />
      </span>
      <div className="elsewhere-text">
        <div className="elsewhere-title">{TITLES[state]}</div>
        {state === 'behind' && view.error ? (
          <div className="elsewhere-body">
            Couldn’t add {names}. {view.error}
          </div>
        ) : (
          <div className="elsewhere-body">
            Adds {names} to <code>{view.file}</code>, which the Codex app and CLI also read.
            {view.servers && ' Until then, their MCP servers don’t run in Codex.'}
          </div>
        )}
      </div>
      <div className="elsewhere-actions">
        {state === 'asking' && (
          <button className="btn-pill ghost" disabled={busy} onClick={() => void answer('declined')}>
            Don’t add
          </button>
        )}
        <button className="btn-pill" disabled={busy} onClick={() => void answer('granted')}>
          {state === 'behind' ? 'Retry' : 'Add'}
        </button>
      </div>
    </div>
  );
}

/** The question in a chat whose next message goes to Codex on this Mac (a machine's Codex takes nothing from here). */
export function CodexConsentNotice({ threadId }: { threadId: string }) {
  const pending = useSession(threadId).pendingSwitch;
  const family = useStore((s) =>
    pending ? (isFirstTier(pending.harness) ? pending.harness : 'acp') : currentFamily(s.segments[threadId], threadId),
  );
  const location = useChatMachine(threadId);
  return family === 'codex' && !location.machine && !location.pending ? <CodexConsentCard /> : null;
}
