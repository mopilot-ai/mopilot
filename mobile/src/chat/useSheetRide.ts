// The padding a sheet or overlay with a field keeps under itself: the keyboard's lift where the app frame lifts nothing (a chat on the native surface is in front, or a page of its own), else none.
import { useContext } from 'react';
import { useAnimatedStyle } from 'react-native-reanimated';
import { useKeyboardLift } from '../useKeyboardLift';
import { OutsideFrame, useChatHasLift } from './keyboardOwner';

/** One rule in one place: a sheet that holds a field lifts itself whenever the frame does not, so no caller has to know. */
export function useSheetRide() {
  const own = useKeyboardLift();
  const chat = useChatHasLift();
  const outside = useContext(OutsideFrame);
  const lifts = chat || outside;
  return useAnimatedStyle(() => ({ paddingBottom: lifts ? own.value : 0 }));
}
