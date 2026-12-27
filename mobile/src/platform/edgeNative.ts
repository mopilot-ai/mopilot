// Registers the native edge view at launch (imported once by the app's entry).
import { requireNativeView } from 'expo';
import type { ComponentType } from 'react';
import { type NativeEdgeProps, setNativeEdge } from '../ui/ds/Fade';

/** The view, or none in a build whose native shell has no such module. */
export function nativeEdgeView(): ComponentType<NativeEdgeProps> | null {
  try {
    return requireNativeView('MoPilotEdge') as ComponentType<NativeEdgeProps>;
  } catch {
    return null;
  }
}

setNativeEdge(nativeEdgeView());
