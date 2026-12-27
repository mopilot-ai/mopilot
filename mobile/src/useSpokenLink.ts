// Says a connection that is lost, and back, once to a screen reader: the words and the moments are the runtime's (calmStatus.ts), never a page's.
import { useEffect, useRef } from 'react';
import { AccessibilityInfo } from 'react-native';
import type { MobileSnapshot } from './contracts';

export function useSpokenLink(state: MobileSnapshot) {
  const announce = state.calm?.announce ?? null;
  // what was said before this screen came up is not said again
  const said = useRef(announce?.n ?? 0);
  useEffect(() => {
    if (!announce || announce.n === said.current) return;
    said.current = announce.n;
    AccessibilityInfo.announceForAccessibility(announce.text);
  }, [announce]);
}
