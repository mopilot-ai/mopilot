// The models starred in the model picker: one list for every chat, kept in the saved prefs.
import { useStore } from './core';

const NONE: string[] = [];
/** The starred models' keys (src/harness/modelSearch.ts favoriteKey). */
export const useModelFavorites = () => useStore((s) => s.prefs?.modelFavorites ?? NONE);

/** Stars `key` (first), or removes its star. */
export function toggleModelFavorite(key: string) {
  useStore.setState((s) => {
    const now = s.prefs.modelFavorites ?? NONE;
    return { prefs: { ...s.prefs, modelFavorites: now.includes(key) ? now.filter((k) => k !== key) : [key, ...now] } };
  });
}
