// The wire declaration of updating a Host over its session (features `selfUpdate` and `selfUpdateIf`, ../selfUpdate.mjs): for paired clients only; which kinds of client may ask is held by host/src/controllerRefusals.mjs.
import { SELF_UPDATE_FEATURE, SELF_UPDATE_IF_FEATURE, SELF_UPDATE_METHODS, selfUpdateParsers } from '../selfUpdate.mjs';

/** @param {{ bad: (message: string) => Error }} kit */
export default ({ bad }) => {
  const parsers = selfUpdateParsers(bad);
  return {
    features: [SELF_UPDATE_FEATURE, SELF_UPDATE_IF_FEATURE],
    methods: Object.fromEntries(
      SELF_UPDATE_METHODS.map((m) => [
        m,
        {
          access: /** @type {const} */ ('paired'),
          requires: [SELF_UPDATE_FEATURE],
          parse: /** @type {Record<string, (p: any) => any>} */ (parsers)[m],
        },
      ]),
    ),
  };
};
