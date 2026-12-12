// Whether this build names the Host on its own approval cards (a Mac sends the action's target when its flag is on).
export const cardTargetOn = (): boolean => process.env.EXPO_PUBLIC_MOPILOT_CARD_TARGET === '1';
