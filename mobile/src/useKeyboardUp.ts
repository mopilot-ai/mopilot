// Whether the keyboard is up, for what steps aside while someone types. iOS says it as the keyboard starts to move, Android once it has moved.
import { useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';

export function useKeyboardUp(): boolean {
  const [up, setUp] = useState(() => Keyboard.isVisible());
  useEffect(() => {
    const when = Platform.OS === 'ios' ? 'Will' : 'Did';
    const shown = Keyboard.addListener(`keyboard${when}Show`, () => setUp(true));
    const hidden = Keyboard.addListener(`keyboard${when}Hide`, () => setUp(false));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  return up;
}
