// The chat's capabilities as a composer test sets them (composer-setup.ts `fx`): what the window has read, and main's own answer to a send.
export const composerCaps = (fx: () => any, events: any[][], speech: () => object) => ({
  useOffers: () => true,
  // asked for a send made before the window has read them (`fx.capsLoaded` false)
  capsOf: (id: any, hint?: { kind?: string }) => (events.push(['capsOf', id, hint?.kind]), fx().capsAnswer()),
  useCap: (_id: any, sem: string, hint?: { kind?: string }) => (fx().capHints.push(hint?.kind), { state: fx().caps[sem] ?? 'none' }),
  // the voice button and audio message read the chat's capabilities, Send its steer once main answered (`fx.capsLoaded`); all offer rewind and fork
  useChatCaps: (_id: any, hint?: { kind?: string }) => {
    fx().capHints.push(hint?.kind);
    return {
      caps: { ...speech(), shell: { state: fx().caps.shell ?? 'none' }, ...fx().chatCaps },
      loaded: fx().capsLoaded !== false,
    };
  },
});
