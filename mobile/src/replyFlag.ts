// Whether this build offers Reply on a whole message and lets a quote jump to what it quotes: off unless the build says so.
export const replyOn = (): boolean => process.env.EXPO_PUBLIC_MOPILOT_REPLY === '1';
