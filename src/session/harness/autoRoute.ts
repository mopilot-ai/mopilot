// The window's side of Auto model routing: a chat's (or new chats') Auto mode, the menu rows that stand for it, and the
// label its last decision gives the model button; main's electron/autoRoute picks the model, effort and harness.
import { useMemo, useSyncExternalStore } from 'react';
import { useStore, setPrefs } from '../../store/core';
import { getClaudeKey, subscribeClaudeKey } from '../../harness/claudeKeyState';
import { setChatConfig } from '../../store/projects';
import { useSessionField } from '../../store/session/useSession';
import { AUTO_MODEL_ID, autoModeFor, autoModeOf, prefersSubscription, type AutoMode } from '../../../shared/autoRoute.mjs';
import { effortLabel, modelLabel } from '../../../shared/modelLabels.mjs';
import { selectValues } from '../../../shared/acpMode.mjs';
import { firstTierKind } from '../../harness/ownership';
import { harnessInfo, hostFamilyLabel } from '../../harness/registry';
import { HARNESS_LABEL, type BasicHarness, type HarnessModel } from '../../harness/types';
import type { AutoRouteDecision, TurnAutoRoute } from '../../../shared/model/session';
import type { Model } from '../../protocol/v2/Model';

export { AUTO_MODEL_ID, AUTO_HARNESS_ID } from '../../../shared/autoRoute.mjs';
export type { AutoMode };

/** The chat's Auto mode, or what new chats start in (no chat). */
export function useAutoMode(threadId: string | null): AutoMode | null {
  return useStore((s) => autoModeFor(threadId, s));
}

/** Turn Auto on (a mode) or off (null) for the chat, or for new chats when there is no chat. */
export function setAutoMode(threadId: string | null, mode: AutoMode | null) {
  if (threadId) setChatConfig(threadId, { autoRoute: mode });
  else setPrefs({ autoRouteNewChats: mode });
}

/**
 * The newest saved turn route of a chat (chat meta autoRoutes, by turn), as the window keeps it, when it ran on
 * `harness`; entries are checked as turnAutoRouteOf checks them. The live session decision is only in main's memory:
 * after a relaunch it is null until the next message. A newest route on another harness (the user switched since)
 * names no model, rather than an older one or one this harness doesn't run.
 */
export function latestSavedDecision(routes: Record<string, TurnAutoRoute> | null | undefined, harness: string): TurnAutoRoute | null {
  let latest: TurnAutoRoute | null = null;
  for (const route of Object.values(routes ?? {})) {
    if (!route || typeof route.harness !== 'string' || !autoModeOf({ autoRoute: route.mode })) continue;
    if (Number.isFinite(route.at) && (!latest || route.at > latest.at)) latest = route;
  }
  return latest?.harness === harness ? latest : null;
}

/**
 * Auto's last decision for the chat: main's live one, else the newest saved turn route on the composer's harness `h`,
 * so the model button still names what the last message ran on after the chat is reopened.
 */
export function useAutoDecision(threadId: string | null, h: string): AutoRouteDecision | null {
  const live = useSessionField(threadId, (s) => s.autoRoute ?? null);
  const saved = useStore((s) => (threadId ? s.chatAutoRoutes?.[threadId] : null));
  return useMemo(() => live ?? latestSavedDecision(saved, h), [live, saved, h]);
}

/** The model menu's Auto row: it saves no model; main picks one for each message (no hover note, as Default has none). */
export function autoModelRow(): HarnessModel {
  return {
    id: AUTO_MODEL_ID,
    label: 'Auto model',
    efforts: [],
    defaultEffort: null,
    fast: false,
    more: false,
  };
}

/**
 * Whether an Auto chat on Claude Code runs on a subscription login though Claude Code is set to pay per use, as main
 * decides (electron/identity/contract/switch.cjs autoPlanLogin) for a chat whose billing reads pay per use (a key, MoPilot credits, a
 * cloud account or a Console login): the preference is on, the key setting is not the user's own provider (a choice of
 * models, which Auto never leaves) and a claude.ai login is signed in. The window doesn't see a login's limit while a key
 * is set, so one at its limit still reads as available here; main falls back to the key setting.
 */
export function autoRunsOnPlan(
  prefs: { autoPreferSubscription?: unknown } | null | undefined,
  keyMode: string | null | undefined,
  pool: { accounts: readonly { loggedIn?: boolean; authMethod?: string | null }[] } | null | undefined,
): boolean {
  // before the key setting is read the chip keeps saying API rather than promise a plan
  if (!prefersSubscription(prefs) || !keyMode || keyMode === 'routed') return false;
  return !!pool?.accounts.some((a) => a.loggedIn && !/api.?key|console/i.test(a.authMethod ?? ''));
}

/**
 * Whether an Auto chat on Codex runs on a ChatGPT login though an added API key (or MoPilot credits) is active: main
 * says which login its app-server holds for Auto chats (electron/identity/accounts/autoPlan.cjs), and the preference is on.
 */
export function codexRunsOnPlan(
  prefs: { autoPreferSubscription?: unknown } | null | undefined,
  accounts: { planMain?: string | null } | null | undefined,
): boolean {
  return prefersSubscription(prefs) && !!accounts?.planMain;
}

/**
 * Whether the composer's API chip gives way for a chat in Auto on harness `h`, because main runs it on a subscription
 * rather than the key the harness is set to (autoRunsOnPlan, codexRunsOnPlan).
 */
export function useAutoRunsOnPlan(h: string, auto: boolean): boolean {
  const keyMode = useSyncExternalStore(subscribeClaudeKey, () => getClaudeKey()?.mode ?? null);
  return useStore(
    (s) =>
      auto && (h === 'claude' ? autoRunsOnPlan(s.prefs, keyMode, s.claudeAccounts) : h === 'codex' && codexRunsOnPlan(s.prefs, s.accounts)),
  );
}

/** What the model button says in Auto: the model the last message ran on (by the harness's own name for it), or Auto. */
export function autoButtonLabel(decision: AutoRouteDecision | null, models: readonly HarnessModel[] = []): string {
  if (!decision?.model || decision.fallback) return 'Auto';
  return `Auto · ${models.find((m) => m.id === decision.model)?.label ?? decision.modelLabel ?? modelLabel(decision.model)}`;
}

export interface AutoRouteCatalogs {
  codex?: readonly Pick<Model, 'model' | 'displayName'>[];
  claude?: readonly Pick<HarnessModel, 'id' | 'label'>[];
  basic?: readonly Pick<BasicHarness, 'id' | 'label' | 'catalog'>[];
}

/** Human-readable harness name for a recorded turn route, from the registry and discovered harnesses. */
export function autoRouteHarnessName(harness: string, basic?: readonly Pick<BasicHarness, 'id' | 'label'>[]): string {
  const first = firstTierKind(harness);
  if (first) return HARNESS_LABEL[first];
  if (harness.startsWith('acp:')) {
    const id = harness.slice(4);
    return hostFamilyLabel(id) ?? harnessInfo(harness as `acp:${string}`)?.label ?? basic?.find((b) => b.id === id)?.label ?? id;
  }
  return harness;
}

/** Human-readable model name for a recorded turn route: saved label, live catalog lookup, formatted id, or Default on fallback. */
export function autoRouteModelName(route: TurnAutoRoute, catalogs: AutoRouteCatalogs = {}): string | null {
  const saved = typeof route.modelLabel === 'string' ? route.modelLabel.trim() : '';
  if (saved) return saved;
  if (route.model) {
    if (route.harness === 'codex') {
      const found = catalogs.codex?.find((m) => m.model === route.model)?.displayName;
      if (found) return found;
    } else if (route.harness === 'claude') {
      const found = catalogs.claude?.find((m) => m.id === route.model)?.label;
      if (found) return found;
    } else if (route.harness.startsWith('acp:')) {
      const id = route.harness.slice(4);
      const opts = catalogs.basic?.find((b) => b.id === id)?.catalog?.configOptions;
      const modelOpt = opts?.find((o) => o.category === 'model' && o.type === 'select');
      const found = modelOpt ? selectValues(modelOpt).find((v) => String(v.value) === route.model)?.name : undefined;
      if (found) return found;
    }
    return modelLabel(route.model);
  }
  return route.fallback ? 'Default' : null;
}

/** Build the badge line and tooltip from resolved harness and model names. */
export function formatAutoRoute(harness: string, model: string | null, route: TurnAutoRoute): { text: string; tip: string } {
  const effort = route.effort ? effortLabel(route.effort) : null;
  const text = [harness, model, effort].filter((part): part is string => !!part).join(' · ');
  const mode = route.mode === 'global' ? 'Auto (all harnesses)' : 'Auto';
  const reason = route.reason?.trim() ?? '';
  const tip = route.fallback
    ? `${mode} used the chat’s own selection${reason ? `: ${reason}` : ''}`
    : `${mode}: ${text}${reason ? ` — ${reason}` : ''}`;
  return { text, tip };
}

/** Display line and tooltip for one Auto-routed turn's badge. */
export function autoRouteSummary(route: TurnAutoRoute, catalogs: AutoRouteCatalogs = {}): { text: string; tip: string } {
  return formatAutoRoute(autoRouteHarnessName(route.harness, catalogs.basic), autoRouteModelName(route, catalogs), route);
}
