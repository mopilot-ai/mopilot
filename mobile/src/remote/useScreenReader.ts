// Whether VoiceOver is on, read when the list mounts and again whenever it changes: it cannot move to a row the list has detached, so a list it reads keeps every row attached.
import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

export function useScreenReader(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isScreenReaderEnabled()
      .then((value) => alive && setOn(value))
      .catch(() => undefined);
    const changes = AccessibilityInfo.addEventListener('screenReaderChanged', setOn);
    return () => {
      alive = false;
      changes.remove();
    };
  }, []);
  return on;
}
