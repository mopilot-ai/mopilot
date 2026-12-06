// The build flag of the chat's update notice (docs/compatibility.md): off unless the build sets EXPO_PUBLIC_MOPILOT_UPDATE_CARD=1.
export const updateCardOn = (): boolean => process.env.EXPO_PUBLIC_MOPILOT_UPDATE_CARD === '1';
