// The plan limits of the harness the composer's picker names, in one shape for every harness: a Codex or Claude Code login's (the chat's, or one picked with a pending switch), a basic harness's own as main reads it (docs/acp-usage.md), or, for a chat on a machine, the login there as its Host reports it.
import { parseKind } from '../../../shared/harnessKind.mjs';
import { machineChatAgent } from '../../../shared/host/permissions.mjs';
import { identityKey } from '../../../shared/identityKey.mjs';
import { accountName, accountStatusText, MOPILOT_PLAN } from '../../harness/accounts';
import type { HarnessKind } from '../../harness/adapter';
import type { BasicUsageView } from '../../harness/basicUsageView';
import { currentFamily, firstTierOf } from '../../harness/family';
import { firstTierKind } from '../../harness/ownership';
import { harnessInfo, hostFamilyLabel } from '../../harness/registry';
import { HARNESS_LABEL, type HarnessId, type UsageReason, type UsageWindow } from '../../harness/types';
import type { SpendSource } from '../../lib/costView';
import { useHostMachines } from '../../lib/hostMachines';
import { noteIgnored } from '../../lib/ignored';
import { activeLogin } from '../../harness/machinePicker';
import { chatBasicHarness } from '../../store/chats';
import { useStore } from '../../store/core';
import { useSessionField } from '../../store/session/useSession';
import { switchTargetOf } from '../switchTarget';
import { useHostAgentChoice } from '../useHostAgentChoice';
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
  /** what it counted on this computer; null for a login, or when it counted nothing */
  local: string | null;
  /** when the windows were read (ms); null when not known */
  at: number | null;
  /** a subscription login, shown even before its windows are read */
  login: boolean;
  /** the windows speak for the whole harness, so the ring may call it low or out; false when they meter only some models */
  ring: boolean;
  /** the machine whose login the windows are, as its Host reported them: this Mac can neither read them again nor show them in its Usage pane */
  machine?: string;
};

/**
 * The plan to draw, and a key that changes with whose it is (never with whether there is one), so an open panel is not carried
 * over to another's. `spend`: the ledger's name for a harness that bills per use (an API key, an agent with no plan), whose
 * spend today the panel shows instead of limits.
 */
export type ComposerPlan = { plan: ComposerPlanUsage | null; owner: string; spend?: SpendSource | null };

export function refreshComposerUsage(harness: HarnessKind, reason: UsageReason) {
  const basic = parseKind(harness)?.basic;
  const read = basic ? refreshBasicUsage(basic, reason) : refreshPlanUsage(harness as HarnessId, reason);
  void read.catch((e) => noteIgnored(`refresh ${harness}'s plan usage for the composer`, e));
}

/**
 * The plan the next message spends: that of the harness `selection` names (before a switched chat's session changes),
 * else of chat `threadId`'s current session. No plan when not `here` (another machine's chat, Momo, Global Auto), for
 * a key or MoPilot-billed login, and for a terminal agent.
 */
export function useComposerPlan(threadId: string | null, selection: HarnessKind | null, here: boolean): ComposerPlan {
  // no harness picked yet: no plan limits, not the open chat's harness's
  const first = useStore((s) => (!here || !selection ? null : firstTierKind(selection)));
  const basic = useStore((s) => {
    const id = !here || !selection ? null : parseKind(selection)?.basic;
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
  // what a key or an agent with no plan spends is told by the request ledger (the ledger names a basic agent by its id)
  const spend: SpendSource | null =
    !first && basic && !own?.windows.length
      ? { harness: basic, noPlan: true }
      : first && account?.kind === 'apiKey' && account.plan !== MOPILOT_PLAN
        ? { harness: first, noPlan: false }
        : null;
  const of = (plan: ComposerPlanUsage | null) => ({ plan, owner, spend });
  if (basic && own) {
    return of({
      harness: `acp:${basic}`,
      label: harnessInfo(`acp:${basic}`)?.label ?? basic,
      windows: own.windows,
      identity: own.plan,
      note: own.note,
      local: own.local,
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
    local: null,
    login: true,
    ring: true,
  });
}

/**
 * The plan of the login the agent of a chat on machine `machineId` (a new chat there when `threadId` is null) runs on, as
 * the machine's Host reports it with its logins (shared/host/logins.mjs `usage`, read again on each status). No plan with
 * no machine, for an agent there that runs on a key or an organization's access, a key login or one that is signed out,
 * and for an agent other than Claude Code and Codex (the basic agents' own plans are not reported by a Host).
 */
export function useMachinePlan(threadId: string | null, machineId: string | null): ComposerPlan {
  const { machines } = useHostMachines();
  const draft = useHostAgentChoice();
  // a chat the Host moved to another agent: the one it said, else the one the chat's id names (as its model picker reads it)
  const chatAgent = useStore((s) =>
    machineId && threadId
      ? machineChatAgent({
          hostAgent: s.chatConfig[threadId]?.hostAgent,
          ownBasic: chatBasicHarness(threadId, s),
          harness: s.segments?.[threadId]?.length ? firstTierOf(currentFamily(s.segments[threadId], threadId)) : null,
        })
      : null,
  );
  const agentId = !machineId ? null : threadId ? chatAgent : (draft?.choice?.harness ?? draft?.want ?? null);
  const machine = machineId ? machines.find((m) => m.id === machineId) : undefined;
  const agent = machine?.agents.find((a) => a.id === agentId);
  const login = agent && agent.using !== 'key' && agent.using !== 'org' ? activeLogin(agent) : null;
  const owner = identityKey('machine', machineId, agentId, login?.id ?? null);
  const harness = agentId === 'claude' || agentId === 'codex' ? agentId : null;
  if (!machine || !harness || !login || login.billing === 'apiKey' || login.state !== 'ok') return { plan: null, owner };
  const windows = login.usage ?? [];
  // the CLI's own record (of its own login only) names the login where the Host only calls it the machine's
  const record = login.id === 'default' ? agent?.loginAccount : undefined;
  const name = login.label.includes('@') ? login.label : (record?.email ?? record?.name ?? null);
  return {
    plan: {
      harness,
      label: HARNESS_LABEL[harness],
      windows,
      identity: [name, record?.plan, `on ${machine.name}`].filter(Boolean).join(' · '),
      note: windows.length ? null : { text: `Usage not reported by ${machine.name}.`, tone: 'ok' },
      local: null,
      at: null,
      login: true,
      ring: true,
      machine: machine.name,
    },
    owner,
  };
}
