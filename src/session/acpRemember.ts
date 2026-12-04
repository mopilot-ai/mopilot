// Sync an ACP chat's active or switched model, effort, options and mode into prefs.basicDefaults[harness] on accepted sends.
import { acpModeControl } from '../../shared/acpMode.mjs';
import { acpHarnessOf } from '../harness/types';
import { get as getState, setPrefs } from '../store/core';
import { nativeOf } from '../store/chats';
import { sessionOf } from '../store/session/useSession';
import type { BasicDefaults } from '../store/types';
import type { AcpConfigOption } from '../lib/native';

const automaticEligible = (o: AcpConfigOption) => o.type === 'select' && (o.category === 'model' || o.category === 'thought_level');

/**
 * Remember an ACP chat's active or switched selection in `prefs.basicDefaults[harness]` so subsequent new chats
 * start on the same model, effort, options and mode (parity with Codex/Claude `rememberChatSelection`).
 */
export function rememberAcpSelection(chatId: string, kind: string, switchedConfig?: Record<string, unknown>) {
  const harness = acpHarnessOf(kind);
  if (!harness) return;
  const s = getState();
  if (s.momoModels?.[chatId]) return;
  const session = sessionOf(chatId);
  const pending = session.pendingSwitch;
  if (pending && pending.harness !== kind) return;
  const nid = nativeOf(chatId);
  const live =
    nid.startsWith(`acp:${harness}:`) &&
    session.acp &&
    (!session.acp.key || session.acp.key === nid) &&
    (session.acp.modes || session.acp.configOptions)
      ? session.acp
      : null;
  const overlay = pending?.harness === kind && pending.config ? pending.config : switchedConfig;
  if (!live && (!overlay || !Object.keys(overlay).length)) return;
  const prev = s.prefs.basicDefaults?.[harness] ?? {};
  const nextConfig: Record<string, unknown> = { ...(prev.config ?? {}) };
  let nextMode = prev.mode;
  if (live) {
    const auto = live.automatic ?? [];
    for (const o of live.configOptions ?? []) {
      if (o.category === 'mode') continue;
      if (automaticEligible(o) && auto.includes(o.id)) nextConfig[o.id] = null;
      else if (o.currentValue !== undefined) nextConfig[o.id] = o.currentValue;
    }
    const mode = acpModeControl(live)?.current;
    if (typeof mode === 'string' && mode) nextMode = mode;
  }
  if (overlay) {
    for (const [k, v] of Object.entries(overlay)) nextConfig[k] = v;
  }
  const next: BasicDefaults = {
    ...(nextMode !== undefined ? { mode: nextMode } : {}),
    ...(Object.keys(nextConfig).length ? { config: nextConfig } : {}),
  };
  if (JSON.stringify(next) !== JSON.stringify(prev)) {
    const all = s.prefs.basicDefaults ?? {};
    setPrefs({ basicDefaults: { ...all, [harness]: next } });
  }
}
