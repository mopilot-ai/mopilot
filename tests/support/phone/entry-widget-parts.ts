// The native boundaries of the widgets' production wiring: the app config, the device's crypto (Node's here) and the phone's title keys.
import { createNodePrimitives } from '../../../shared/remote/nodePrimitives.mjs';

export const world = {
  extra: undefined as unknown,
  prim: createNodePrimitives(),
  key: new Uint8Array(32).fill(9) as Uint8Array | null,
};

export default {
  get expoConfig() {
    return { extra: world.extra };
  },
};
export const phonePrimitives = () => world.prim;
export const phoneTitleKeys = () => ({ of: async () => world.key });
