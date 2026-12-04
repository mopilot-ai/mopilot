// Tells the app's frame how much taller than at rest the composer is now (#5686): lines, files, a quote, a skill or the voice note all leave it on a send.
import { useEffect, useRef } from 'react';
import type { LayoutChangeEvent } from 'react-native';
import { useComposerGrowth } from '../../remote/frameLift';

/** `atRest`: an empty field and nothing else in the composer, whose height is then the resting one. */
export function useGrowthReport(atRest: boolean): (event: LayoutChangeEvent) => void {
  const growth = useComposerGrowth();
  const rest = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (growth) growth.extra = 0;
    },
    [growth],
  );
  return (event) => {
    const height = event.nativeEvent.layout.height;
    if (atRest) rest.current = height;
    if (growth) growth.extra = rest.current === null ? 0 : Math.max(0, height - rest.current);
  };
}
