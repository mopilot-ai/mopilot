// What a switch to `target` does with the chat's access (#6336 A1), as the sheet and the chip say it: the same decision main enforces (shared/switchAccess.mjs).
// Null while the flag is off or the chat stands on no row.
import { useStore } from '../store/core';
import { chatBasicHarness, chatHarnessLabel } from '../store/chats';
import { useSessionField } from '../store/session/useSession';
import { useFlag } from '../lib/flags';
import { effectivePermission, reportedPermission, standingMode } from '../../shared/effectivePermission.mjs';
import { acpCurrentMode, acpModeControl, acpPlanOn, anchoredRows, isAgentMode, rowOfMode } from '../../shared/acpMode.mjs';
import { switchAccess, type AccessDecision } from '../../shared/switchAccess.mjs';
import { HARNESS_LABEL } from '../../shared/handoff.mjs';
import { basicLabel } from './harness/acp';
import { isFirstTier, type HarnessKind } from '../harness/adapter';
import { acpHarnessOf } from '../harness/types';

const ROWS = ['read-only', 'default', 'auto-review', 'full-access'].map((id) => ({ id, permission: id }));

/** The chat's row now, for a chat on any harness: "plan" while it plans, else the row its mode stands for. */
export function useChatAccessRow(threadId: string): string | null {
  const config = useStore((s) => s.chatConfig[threadId]);
  const fallback = useStore((s) => s.prefs.permission);
  const source = useStore((s) => chatBasicHarness(threadId, s));
  const entry = useStore((s) => s.basicHarnesses.find((h) => h.id === source));
  const session = useSessionField(threadId, (s) => ({ permission: standingMode(s), acp: s.acp, plan: s.plan }));
  // Plan is on, which its agent hears only with the next message: what the chat goes back to is not what it may do now
  if (session.plan === true) return 'plan';
  if (!source) return effectivePermission(config, fallback, { permission: session.permission });
  // in its plan mode, which some agents also have as their Read-only one
  if (session.plan !== false && acpPlanOn(session.acp)) return 'plan';
  const mode = acpCurrentMode(session.acp);
  return mode === 'plan' && isAgentMode(entry?.agentModes, 'plan') ? 'plan' : reportedPermission(session, true);
}

/**
 * The row the chat stands on for the divider's "Allow Full access": where the composer's permission slot says it is. A chat on Codex or Claude Code is on its saved
 * choice (a raise made now reaches the session at its next message), a basic agent on its current mode.
 */
export function useChatStandingRow(threadId: string): string | null {
  const row = useChatAccessRow(threadId);
  const saved = useStore((s) => (chatBasicHarness(threadId, s) ? null : effectivePermission(s.chatConfig[threadId], s.prefs.permission)));
  return saved ?? row;
}

/** What the switch of `threadId` to `target` does with its access, or null with the flag off. */
export function useSwitchAccess(threadId: string, target: HarnessKind): AccessDecision | null {
  const on = useFlag('chat.switchKeepsAccess');
  const from = useChatAccessRow(threadId);
  const fromLabel = useStore(() => chatHarnessLabel(threadId));
  const entry = useStore((s) => (isFirstTier(target) ? undefined : s.basicHarnesses.find((h) => h.id === acpHarnessOf(target))));
  if (!on) return null;
  const tier = isFirstTier(target);
  // acpModeControl reads either transport (session/set_mode or a config option, as opencode and kimi send): the same
  // abstraction main's targetModes() uses, so a config-option harness isn't read as having no modes at all
  const control = tier ? null : acpModeControl(entry?.catalog ?? undefined);
  const options = control?.options ?? [];
  // the same derivation as main's targetModes() (electron/session/switchPermission.cjs): anchors are static per
  // harness, from its quirks, so this reads the same rows main would even before any live session of it exists
  const rows = tier ? ROWS : anchoredRows(options, entry?.anchors, entry?.agentModes);
  const plan = entry?.planMode ?? 'plan';
  const planId = tier || options.some((m) => m.id === plan) ? plan : null;
  const landing = !tier && control?.current ? { permission: rowOfMode(entry?.anchors, control.current) } : null;
  return switchAccess({
    from,
    rows,
    planId,
    landing,
    label: tier ? HARNESS_LABEL[target as 'codex' | 'claude'] : basicLabel(acpHarnessOf(target) ?? ''),
    fromLabel,
  });
}
