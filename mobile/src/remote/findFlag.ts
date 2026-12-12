// Whether this build offers Find in a chat (#6151 G6): off unless the build says so, and when off no menu item, bar or marker is drawn.
export const findInChatOn = (): boolean => process.env.EXPO_PUBLIC_MOPILOT_FIND_IN_CHAT === '1';
