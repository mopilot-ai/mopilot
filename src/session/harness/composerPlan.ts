// The plan limits of the harness the composer's picker names, in one shape for every harness: a Codex or Claude Code login's (the chat's, or one picked with a pending switch), or a basic harness's own as main reads it (docs/acp-usage.md).
import { parseKind } from '../../../shared/harnessKind.mjs';
import { identityKey } from '../../../shared/identityKey.mjs';
import { accountName, accountStatusText, MOPILOT_PLAN } from '../../harness/accounts';
import type { HarnessKind } from '../../harness/adapter';
import type { BasicUsageView } from '../../harness/basicUsageView';
import { currentFamily, firstTierOf } from '../../harness/family';
import { firstTierKind } from '../../harness/ownership';
import { harnessInfo, hostFamilyLabel } from '../../harness/registry';
import { HARNESS_LABEL, type HarnessId, type UsageReason, type UsageWindow } from '../../harness/types';
import { noteIgnored } from '../../lib/ignored';
import { chatBasicHarness } from '../../store/chats';
import { useStore } from '../../store/core';
import { useSessionField } from '../../store/session/useSession';
import { switchTargetOf } from '../switchTarget';
import { refreshBasicUsage, useBasicUsage } from './basicUsage';
import { useChatAccountView } from './chatAccountView';
import { refreshPlanUsage } from './planUsage';

export type ComposerPlanUsage = {
  /** 'codex', 'claude' or 'acp:<id>' */
  harness: HarnessKind;
  label: string;
  windows: UsageWindow[];
  /** the account and plan the windows are, when known */
  identity: string | null;
  /** what the meters can't say: why there are none, or that they are old */
  note: BasicUsageView['note'];
  /** when the windows were read (ms); null when not known */
  at: number | null;
  /** a subscription login, shown even before its windows are read */
  login: boolean;
  /** the windows speak for the whole harness, so the ring may call it low or out; false when they meter only some models */
  ring: boolean;
};

/** The plan to draw, and a key that changes with whose it is (never with whether there is one), so an open panel is not carried over to another's. */
export type ComposerPlan = { plan: ComposerPlanUsage | null; owner: string };

export function refreshComposerUsage(harness: HarnessKind, reason: UsageReason) {
  const basic = parseKind(harness)?.basic;
  const read = basic ? refreshBasicUsage(basic, reason) : refreshPlanUsage(harness as HarnessId, reason);
  void read.catch((e) => noteIgnored(`refresh ${harness}'s plan usage for the composer`, e));
}

/**
 * The plan the next message spends: that of the harness `selection` names (before a switched chat's session changes),
 * else of chat `threadId`'s current session. No plan when not `here` (another machine's chat, Momo), for a key or
 * MoPilot-billed login, and for a terminal agent.
 */
export function useComposerPlan(threadId: string | null, selection: HarnessKind | null, here: boolean): ComposerPlan {
  const picked = !!selection || !threadId;
  const first = useStore((s) =>
    !here ? null : picked ? firstTierKind(selection) : firstTierOf(currentFamily(s.segments[threadId], threadId)),
  );
  const basic = useStore((s) => {
    const id = !here ? null : picked ? parseKind(selection)?.basic : chatBasicHarness(threadId, s);
    // Claude Code or Codex on a machine is no basic harness: its plan is a login's
    return id && !hostFamilyLabel(id) ? id : null;
  });
  // a switch that waits for the next message may name the login it moves the chat to
  const pending = useSessionField(threadId, (s) => switchTargetOf(s));
  const view = useChatAccountView(first ?? 'codex', threadId, pending?.harness === first ? pending?.account : null);
  // as for a login, the composer being there asks for nothing: opening the ring does, beside main's own schedule
  const own = useBasicUsage(basic, false);
  const account = first ? view.account : null;
  const owner = identityKey(basic ?? first, account?.id ?? null, account?.email ?? null, account?.kind ?? null);
  const of = (plan: ComposerPlanUsage | null) => ({ plan, owner });
  if (basic && own) {
    return of({
      harness: `acp:${basic}`,
      label: harnessInfo(`acp:${basic}`)?.label ?? basic,
      windows: own.windows,
      identity: own.plan,
      note: own.note,
      at: own.at,
      login: false,
      ring: !own.partial,
    });
  }
  if (!first || account?.kind === 'apiKey' || account?.plan === MOPILOT_PLAN) return of(null);
  const login = account?.kind === 'subscription' && account.status === 'ok';
  if (!view.windows.length && !login) return of(null);
  return of({
    harness: first,
    label: HARNESS_LABEL[first],
    windows: view.windows,
    identity: [account && accountName(account), view.plan].filter(Boolean).join(' · ') || null,
    note: view.windows.length || !account ? null : { text: accountStatusText(account).text, tone: 'ok' },
    at: view.at,
    login: true,
    ring: true,
  });
}
