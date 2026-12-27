// The machine health wire method (host/src/methods/machineHealth.mjs): a paired client reads this machine's free disk and whether its memory is critical; an older Host has none and is asked nothing.
export const MACHINE_HEALTH_FEATURE = 'machineHealth';
export const MACHINE_HEALTH_METHOD = 'host.health';

export default () => ({
  features: [MACHINE_HEALTH_FEATURE],
  methods: {
    [MACHINE_HEALTH_METHOD]: { access: 'paired', requires: [MACHINE_HEALTH_FEATURE], parse: () => ({}) },
  },
});
