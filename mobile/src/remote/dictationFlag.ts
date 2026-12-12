// Whether this build dictates on the phone itself (#6151 G5): off unless the build says so, and when off the mic opens the voice note the computer transcribes, as before.
export const onDeviceDictationOn = (): boolean => process.env.EXPO_PUBLIC_MOPILOT_DICTATION === '1';
