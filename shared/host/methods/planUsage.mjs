// The plan usage wire method (host/src/planUsage.mjs): a paired computer reads how much of each login's plan this machine has left; an older Host has none, so an app without the feature is refused, never served half.
export const PLAN_USAGE_FEATURE = 'planUsage';
export const PLAN_USAGE_METHOD = 'host.usage';

export default () => ({
  features: [PLAN_USAGE_FEATURE],
  methods: {
    [PLAN_USAGE_METHOD]: {
      access: 'paired',
      requires: [PLAN_USAGE_FEATURE],
      parse: (/** @type {any} */ p) => ({ refresh: p.refresh === true }),
    },
  },
});
