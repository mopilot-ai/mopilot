// The app goes to the background: no touch is held any more, whatever the events said before it. The list's timers end with the list. It serves the platforms without the native chat surface (Android, the web preview, the older-path switch).
import { type MutableRefObject, useEffect, useRef } from 'react';
import { AppState } from 'react-native';

type Timer = MutableRefObject<ReturnType<typeof setTimeout> | null>;

export function useBackgroundGone(gone: MutableRefObject<() => void>, timers: Timer[]) {
  const list = useRef(timers);
  list.current = timers;
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') gone.current();
    });
    return () => {
      sub.remove();
      for (const timer of list.current) if (timer.current) clearTimeout(timer.current);
    };
  }, [gone]);
}
