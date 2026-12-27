// The side pane's plan limits, one row per harness: the chat's basic harness first, then every Claude Code and Codex login with what each window has left and when it resets (the one this chat runs on and the one new chats use marked), then every other basic harness MoPilot reads; one with nothing to meter says it is not available. Read again when shown; useAccountView decides what each login says.
import { useEffect } from 'react';
import { useStore } from '../../store/core';
import { chatBasicHarness, chatFamily } from '../../store/chats';
import { harnessInfo, hostFamilyLabel } from '../../harness/registry';
import { firstTierOf } from '../../harness/family';
import { useAccountView } from '../../session/harness/useAccountView';
import { useChatAccountView } from '../../session/harness/chatAccountView';
import { refreshPlanUsage } from '../../session/harness/planUsage';
import { refreshBasicUsage, useBasicUsage } from '../../session/harness/basicUsage';
import type { HarnessAccountView } from '../../harness/accountView';
import { HARNESS_IDS, type UsageReason } from '../../harness/types';
import { noteIgnored } from '../../lib/ignored';
import { LimitMeters } from '../accounts/meters';
import { RefreshCw } from '../ui/icons';
import { usePaneClosed } from '../../lib/paneClosed';

const refresh = (reason: UsageReason) =>
  Promise.all(
    HARNESS_IDS.map((h) => refreshPlanUsage(h, reason).catch((e) => noteIgnored(`refresh ${h}'s plan usage for the side pane`, e))),
  );

/** `chatAccount`: the id of the login this chat runs on, when it runs on this harness. */
function HarnessLimits({ view, chatAccount }: { view: HarnessAccountView; chatAccount: string | null }) {
  if (!view.accounts.length) return null;
  return (
    <div className="plan-usage-harness" aria-label={`${view.label} plan limits`} role="group">
      <h4>{view.label}</h4>
      {view.accounts.map((r) => (
        <div key={r.key} className="plan-usage-account" data-account={r.key}>
          <div className="plan-usage-who">
            <span className="plan-usage-name">{r.name}</span>
            {r.plan && <span className="plan-usage-plan">{r.plan}</span>}
            {r.account.id === chatAccount && <span className="plan-usage-plan">This chat</span>}
            {r.active && <span className="plan-usage-plan">New chats</span>}
          </div>
          {/* the meters say what is left; the line says what they can't: a lapsed login, a key, an old reading */}
          {(!r.windows.length || r.status.tone !== 'ok') && (
            <span className="plan-usage-status" data-tone={r.status.tone}>
              {r.status.text}
            </span>
          )}
          <LimitMeters windows={r.windows} variant="detail" />
        </div>
      ))}
    </div>
  );
}

/** A basic harness's own plan: its meters, or a quiet line saying there is nothing to show and why. */
function BasicLimits({ id, current }: { id: string; current: boolean }) {
  const u = useBasicUsage(id, current);
  const label = harnessInfo(`acp:${id}`)?.label ?? id;
  return (
    <div className="plan-usage-harness plan-usage-basic" data-harness={id} aria-label={`${label} plan limits`} role="group">
      <h4>{label}</h4>
      <div className="plan-usage-account" data-account={`acp:${id}`}>
        <div className="plan-usage-who">
          <span className="plan-usage-name">{u.plan ?? label}</span>
          {current && <span className="plan-usage-plan">This chat</span>}
        </div>
        {u.note && (
          <span className="plan-usage-status" data-tone={u.note.tone}>
            {u.note.text}
          </span>
        )}
        <LimitMeters windows={u.windows} variant="detail" />
        {u.local && <span className="plan-usage-status">{u.local}</span>}
      </div>
    </div>
  );
}

const NONE: string[] = [];

export function PlanUsage({ threadId }: { threadId: string }) {
  const views = [useAccountView('claude'), useAccountView('codex')];
  // the chat's harness and the login it runs on (one pinned or moved), as its composer popover and Status name it
  const h = useStore(() => firstTierOf(chatFamily(threadId)));
  const { account } = useChatAccountView(h ?? 'codex', threadId);
  // a basic agent's plan is its own: shown only where MoPilot reads it (docs/acp-usage.md); Claude
  // Code or Codex on a machine (acp:host-claude:…) is no basic agent, and its plan is a login's like any other
  const basic = useStore(() => {
    const b = chatBasicHarness(threadId);
    return b && !hostFamilyLabel(b) ? b : null;
  });
  const readable = useStore((s) => s.basicUsage?.readable ?? NONE);
  const others = readable.filter((id) => id !== basic);
  const chatAccount = (v: HarnessAccountView) => (h === v.harness ? (account?.id ?? null) : null);
  const closed = usePaneClosed();
  useEffect(() => {
    if (closed) return;
    void refresh('surface');
    void refreshBasicUsage(null, 'surface');
  }, [closed]);
  return (
    <section className="plan-usage" aria-label="Plan limits">
      <header>
        <h3>Plan limits</h3>
        <button
          type="button"
          className="btn-pill icon"
          title="Refresh usage"
          aria-label="Refresh usage"
          onClick={() => {
            void refresh('now');
            void refreshBasicUsage(null, 'now');
          }}
        >
          <RefreshCw size={13} />
        </button>
      </header>
      {basic && <BasicLimits id={basic} current />}
      {views.map((v) => (
        <HarnessLimits key={v.harness} view={v} chatAccount={chatAccount(v)} />
      ))}
      {others.map((id) => (
        <BasicLimits key={id} id={id} current={false} />
      ))}
      {!basic && !others.length && !views.some((v) => v.accounts.length) && <p>Sign in with a subscription plan to see its limits here.</p>}
    </section>
  );
}
