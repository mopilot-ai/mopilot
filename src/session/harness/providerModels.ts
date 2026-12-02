// The models a basic harness's connected providers offer, as its own server lists them (window.native.providers): the
// real context window, price and its own free flag. A picker and the harness's page read them by the id a session lists a
// model under; a harness that lists none (or has no such server) leaves everything as its session named it.
import { useEffect, useSyncExternalStore } from 'react';
import { native } from '../../lib/native';
import type { ProviderModel } from '../../lib/native/providers';
import { useStore } from '../../store/core';
import { noteIgnored } from '../../lib/ignored';

/** How long a listing stands before a picker asks again. */
const FRESH_MS = 5 * 60_000;
const NONE: ReadonlyMap<string, ProviderModel> = new Map();

const lists = new Map<string, { at: number; models: ReadonlyMap<string, ProviderModel> }>();
const asked = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();
const emit = () => {
  for (const l of listeners) l();
};

/** Ask harness `id`'s server for its models (again when `force`, or when the last answer is old). */
export function loadProviderModels(id: string, force = false): Promise<void> {
  const have = lists.get(id);
  if (!force && have && Date.now() - have.at < FRESH_MS) return Promise.resolve();
  const pending =
    asked.get(id) ??
    native.providers
      .catalog(id)
      .then((models) => {
        lists.set(id, { at: Date.now(), models: new Map(models.map((m) => [m.id, m])) });
      })
      .catch((error) => noteIgnored(`list the models of ${id}'s providers`, error))
      .finally(() => {
        asked.delete(id);
        emit();
      });
  asked.set(id, pending);
  return pending;
}

/** The models of harness `id` by id: empty until its server answered, and always for a harness whose quirks have no such server. */
export function useProviderModels(id: string | null): ReadonlyMap<string, ProviderModel> {
  const enabled = useStore((s) => !!id && s.basicHarnesses.some((h) => h.id === id && h.providerConnect === true));
  useEffect(() => {
    if (id && enabled) void loadProviderModels(id);
  }, [id, enabled]);
  const snap = () => (id ? (lists.get(id)?.models ?? NONE) : NONE);
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
    snap,
    snap,
  );
}

/** A window in tokens as a model row says it: "200K context", "1M context". */
export function contextText(tokens: number | null): string | null {
  if (!tokens) return null;
  return `${tokens >= 1_000_000 ? `${+(tokens / 1_000_000).toFixed(1)}M` : `${Math.round(tokens / 1000)}K`} context`;
}
