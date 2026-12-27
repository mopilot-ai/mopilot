// The network state for the test-only web preview: always reachable, and it never changes.
const state = { type: 'wifi', isConnected: true, isInternetReachable: true, details: null };
export default {
  configure: () => undefined,
  fetch: async () => state,
  addEventListener: (listener: (now: typeof state) => void) => {
    listener(state);
    return () => undefined;
  },
};
