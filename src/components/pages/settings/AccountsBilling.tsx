// Settings → Accounts & billing: the one place for sign-ins, keys and credits, one block per provider (those you are
// signed in to first, the ones you use leading, providerOrder.ts): its accounts with Add account and Use an API key,
// then, under Advanced, how it pays and what happens when every account runs out; the other agents, which sign in on
// their own, one block per brand that bills them (OtherAgentsAccounts); then your own providers and model configs
// (ProvidersModels); last, what the recorded requests would cost (EstimatedCost). Harness pages only link here.
// @plain-copy: user text here names no ACP, CLI, endpoint, Basic or billing type (tests/userCopyJargon.invariant.test.ts)
import { visiblePoll } from '../../../lib/visiblePoll';
import { Fragment, useEffect, type ReactNode } from 'react';
import { useStore } from '../../../store/core';
import { accountRowOf } from '../../../lib/settingsNav';
import { ClaudeAccount, AccountsSettings, RefreshClaudeButton, RefreshCodexButton } from '../../accounts/Accounts';
import { PROVIDER_LABEL, type ProviderId } from '../../../lib/providers';
import { HarnessBilling } from '../HarnessSettings';
import { MoPilotAccountSettings } from '../MoPilotSettings';
import { hasMoPilotService } from '../../../lib/mopilotService';
import { CodexCredits, ProviderExtras } from '../../harness/Usage';
import { RouteUsageNote } from '../../harness/RouteNotice';
import { HARNESS_LABEL, type HarnessId } from '../../../harness/types';
import { AccountActions } from './AccountActions';
import { EstimatedCost } from './EstimatedCost';
import { ProvidersModels } from './ProvidersModels';
import { groupBasics, orderProviders, providerUseOf, useProviderPresence, type PageProvider } from './providerOrder';
import { useHarnessUse } from './providerUse';
import { OtherAgentsAccounts } from './OtherAgentsAccounts';
import { installedBasics } from '../../../harness/launch';

/** A provider's heading: its name (never a harness's) and its own buttons. */
function ProviderHead({ id, children }: { id: ProviderId; children?: ReactNode }) {
  return (
    <div className="provider-head" data-setting="accounts">
      <div className="provider-head-text">
        <h2 className="provider-name">{PROVIDER_LABEL[id]}</h2>
      </div>
      {children}
    </div>
  );
}

/** What a provider's block keeps out of the way until asked: Pay with, the provider URL and the rule for running out. */
function Advanced({ h, children }: { h: HarnessId; children: ReactNode }) {
  return (
    <details className="settings-disclosure acct-advanced" data-setting={`billing-${h}`}>
      <summary>Advanced</summary>
      {children}
    </details>
  );
}

/** Scrolls to the account row a link named (/logout, Log Out) and marks it for a moment. The rows load after the page, so it looks for a while. */
function useFocusRow() {
  const row = useStore((s) => (s.route.name === 'settings' ? accountRowOf(s.route.tab) : null));
  useEffect(() => {
    if (!row) return;
    let tries = 0;
    let off: ReturnType<typeof setTimeout> | undefined;
    const look = visiblePoll(
      'accounts-focus-row',
      100,
      () => {
        const el = Array.from(
          // the page's own rows: menus and cards mark the same account with the same key
          document.querySelectorAll<HTMLElement>('.acct-row[data-account]'),
        ).find((e) => e.dataset.account === row);
        if (!el && ++tries < 30) return;
        look();
        if (!el) return;
        el.scrollIntoView({ block: 'center' });
        el.classList.add('acct-focus');
        off = setTimeout(() => el.classList.remove('acct-focus'), 2500);
      },
      { wake: false },
    );
    return () => (look(), clearTimeout(off));
  }, [row]);
}

/** One provider's block. `empty`: known to have no account, so the usage limit resets it has none of stay out. */
function ProviderBlock({ id, empty }: { id: 'mopilot' | 'anthropic' | 'openai'; empty: boolean }) {
  if (id === 'mopilot')
    return (
      <>
        <ProviderHead id="mopilot" />
        <MoPilotAccountSettings />
      </>
    );
  if (id === 'anthropic')
    return (
      <>
        <ProviderHead id="anthropic">
          <RefreshClaudeButton />
        </ProviderHead>
        <ClaudeAccount footer={(add) => <AccountActions h="claude" add={add} />} />
        <RouteUsageNote harness="claude" label={HARNESS_LABEL.claude} />
        {!empty && <ProviderExtras h="claude" />}
        <Advanced h="claude">
          <HarnessBilling h="claude" />
        </Advanced>
      </>
    );
  return (
    <>
      <ProviderHead id="openai">
        <RefreshCodexButton />
      </ProviderHead>
      <AccountsSettings only="codex" footer={(add) => <AccountActions h="codex" add={add} />} />
      <RouteUsageNote harness="codex" label={HARNESS_LABEL.codex} />
      {!empty && <ProviderExtras h="codex" />}
      <Advanced h="codex">
        <HarnessBilling h="codex">
          <CodexCredits />
        </HarnessBilling>
      </Advanced>
    </>
  );
}

export function AccountsBilling() {
  useFocusRow();
  // the store's own list, filtered here: a selector returning a new array would re-render without end
  const groups = groupBasics(installedBasics(useStore((s) => s.basicHarnesses)));
  const presence = useProviderPresence(groups);
  const use = providerUseOf(useHarnessUse(), groups);
  const blocks: PageProvider[] = [
    ...(hasMoPilotService() ? ['mopilot' as const] : []),
    'anthropic',
    'openai',
    ...groups.map((g) => g.block),
  ];
  return (
    <>
      {/* keyed by provider: a block that moves when its sign-in finishes keeps an open form or fold */}
      {orderProviders(blocks, presence, use).map((id) => {
        const group = groups.find((g) => g.block === id);
        return (
          <Fragment key={id}>
            {group ? (
              <OtherAgentsAccounts group={group} />
            ) : (
              <ProviderBlock id={id as 'mopilot' | 'anthropic' | 'openai'} empty={presence[id] === 'none'} />
            )}
          </Fragment>
        );
      })}
      <ProvidersModels />
      <EstimatedCost />
    </>
  );
}
