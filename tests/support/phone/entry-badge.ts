// Native badge boundary for the production app bootstrap test.
export function createProductionBadge() {
  const g = globalThis as any;
  return {
    load: async () => {
      g.__phoneBadgeLoads = (g.__phoneBadgeLoads ?? 0) + 1;
    },
    follow: () => {
      g.__phoneBadgeFollows = (g.__phoneBadgeFollows ?? 0) + 1;
      return () => {};
    },
  };
}
