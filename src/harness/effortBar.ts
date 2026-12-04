// The effort bar's stops on Claude Code and Codex: a model's levels, and the several-agents choice kept apart after them
// (Codex's 'ultra' effort, Claude Code's session-level ultracode). Pure; the composer's picker and its / menu read it.
import { effortLabel } from '../lib/format';
import type { HarnessId } from './types';

/** Codex's several-agents effort: a model lists it among its efforts, but it is no level. */
export const ULTRA = 'ultra';
export const ULTRACODE_NAME = 'Ultracode';

/** Claude Code's ultracode as its session reports it (shared/model/session.d.ts). */
export interface UltracodeState {
  on: boolean;
  available: boolean;
  probe: 'ok' | 'missing' | 'failed';
}

/** A choice on the bar that is no level: what the effort panel draws as a zone (EffortPanel's EffortZone). */
export interface BarZone {
  label: string;
  on: boolean;
  onPick: () => void;
  disabled?: string;
}

/** Why ultracode can't be switched now; none: it can. */
export const ultracodeBlocked = (u: Pick<UltracodeState, 'available' | 'probe'>): string | undefined =>
  u.probe !== 'ok'
    ? 'This Claude Code version changed how ultracode works · Update MoPilot'
    : u.available
      ? undefined
      : "This model can't run ultracode";

/** Claude Code's ultracode belongs to a chat already on it, whose own session reports it; a switch target or another harness has none. */
export const chatUltracode = (
  h: HarnessId,
  onHarness: HarnessId | null,
  threadId: string | null,
  ultracode: UltracodeState | null,
): UltracodeState | null => (threadId && h === 'claude' && onHarness === 'claude' ? ultracode : null);

/** Whether the composer's button names ultracode after the level: Claude Code's switch is on, in a chat on it, not Auto or a basic harness. */
export const ultracodeOnChip = (h: HarnessId, autoMode: boolean, basic: string | null, on: boolean): boolean =>
  !autoMode && !basic && h === 'claude' && on;

/** The levels a model's bar shows: its efforts without the several-agents one. */
export const effortLevels = (efforts: string[]): string[] => efforts.filter((e) => e !== ULTRA);

/** The stops the bar shows: the model's levels without what the visible-stops setting hides, but never Codex's Ultra (several
 *  agents is not one of the setting's stops) nor the level in effect, so the bar never says Not set while a turn sends one. */
export const barEfforts = (h: HarnessId, efforts: string[], chosen: string | null, visible: string[] | null | undefined): string[] =>
  efforts.filter((e) => h !== 'codex' || e === ULTRA || e === chosen || !visible || visible.includes(e));

/** Codex's Ultra as the zone after the levels, for a model that lists it; picking it is picking that effort. */
export const ultraZone = (efforts: string[], effort: string | null, pick: (effort: string) => void): BarZone | undefined =>
  efforts.includes(ULTRA) ? { label: effortLabel(ULTRA), on: effort === ULTRA, onPick: () => pick(ULTRA) } : undefined;

/**
 * The bar for a model on `h`: its levels, the several-agents zone after them where there is one, and what picking a level does.
 * Codex's Ultra takes the level's place, so a level picked replaces it. Claude Code's ultracode runs on top of a level and
 * rests on the bar's end, so a level picked from the bar turns it off first.
 */
export function firstTierBar(o: {
  h: HarnessId;
  efforts: string[];
  effort: string | null;
  /** the chat's own Claude Code session's ultracode; null: no such session yet (a new chat, another harness, a switch waiting) */
  ultracode: UltracodeState | null;
  select: (effort: string) => void;
  setUltracode: (on: boolean) => void;
}): { levels: string[]; after?: BarZone; onEffort: (effort: string) => void } {
  const levels = effortLevels(o.efforts);
  if (o.h === 'codex') return { levels, after: ultraZone(o.efforts, o.effort, o.select), onEffort: o.select };
  const u = o.ultracode;
  if (!u) return { levels, onEffort: o.select };
  return {
    levels,
    after: { label: ULTRACODE_NAME, on: u.on, onPick: () => o.setUltracode(true), disabled: u.on ? undefined : ultracodeBlocked(u) },
    onEffort: (effort) => {
      if (u.on) o.setUltracode(false);
      o.select(effort);
    },
  };
}
