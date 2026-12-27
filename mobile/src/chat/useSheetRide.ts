// The padding a sheet or overlay with a field keeps under itself: the keyboard's lift when a chat on the native surface is in front (the app frame lifts nothing then), else none.
import { useAnimatedStyle } from 'react-native-reanimated';
import { useKeyboardLift } from '../useKeyboardLift';
import { useChatHasLift } from './keyboardOwner';

/** One rule in one place: a sheet that holds a field and stands over a chat lifts itself whenever the chat owns the keyboard, so no caller has to know. */
export function useSheetRide() {
  const own = useKeyboardLift();
  const lifts = useChatHasLift();
  return useAnimatedStyle(() => ({ paddingBottom: lifts ? own.value : 0 }));
}
