// Whether this build teaches the next step on an empty chat list: off unless the build says so.
export const emptyStateOn = (): boolean => process.env.EXPO_PUBLIC_MOPILOT_EMPTY_STATE === '1';
