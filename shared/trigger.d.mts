/** A trigger as a task carries it (shared/trigger.mjs). */
export interface Trigger {
  kind: string;
  repo?: string;
  label?: string;
  team?: string;
  state?: string;
  mine?: boolean;
}
export interface TriggerEvent {
  key: string;
  source: 'github' | 'linear';
  what: string;
  title: string;
  url: string;
  body: string;
  at?: number;
}
export const TRIGGER_KINDS: Record<string, { source: 'github' | 'linear'; label: string; need: string[]; may: string[] }>;
export function hasTrigger(a: unknown): boolean;
export function triggerProblem(t: unknown): string | null;
export function triggerOf(a: unknown): Trigger | null;
export function sourceOf(t: { kind: string }): 'github' | 'linear';
export function describeTrigger(t: Trigger): string;
export function watchOf(a: unknown): string;
export function eventPrompt(a: unknown, e: TriggerEvent): string;
