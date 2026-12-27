// The design system's edge blur: where a list slides under the header discs or the composer it is blurred and faded by the system (iOS 26), else by a plain gradient of the page colour.
import { useEffect, useState, type ComponentType, type ReactNode, type RefObject } from 'react';
import * as ReactNative from 'react-native';
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '../../theme';
import { withAlpha } from './Glass';
import { useSurface } from './useSurface';

export type FadeEdge = 'top' | 'bottom';

/** How far below the discs the fade ends, on Claude's own header (the design gate, G5). */
export const FADE_BELOW_CONTROLS = 28;
/** The page colour's opacity at the very edge of the plain gradient. */
export const FADE_PEAK = 0.7;
/** The gradient's steps from the edge inward as [position, share of the peak]: it holds near the peak under the controls, then falls eased, so no line is cut off by a hard step. */
export const FADE_STEPS = [
  [0, 1],
  [0.3, 0.97],
  [0.5, 0.8],
  [0.7, 0.45],
  [0.88, 0.14],
  [1, 0],
] as const;

/** The plain gradient as a style string: the page colour at `peak` (70 % unless given) at the edge to clear, drawn by the platform with no view per band. */
export function fadeGradient(page: string, edge: FadeEdge, peak = FADE_PEAK): string {
  const stops = FADE_STEPS.map(([at, share]) => `${withAlpha(page, Math.round(peak * share * 1000) / 1000)} ${at * 100}%`);
  return `linear-gradient(${edge === 'top' ? 'to bottom' : 'to top'}, ${stops.join(', ')})`;
}

/** The gradient alone: it never takes a touch. */
export function FadeGradient({
  edge,
  size,
  peak,
  style,
  testID,
}: {
  edge: FadeEdge;
  size: number;
  /** How much of the page's colour stands at the very edge (0.7 unless given). */
  peak?: number;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const theme = useTheme();
  return (
    <View
      testID={testID}
      pointerEvents="none"
      style={[
        {
          position: 'absolute',
          left: 0,
          right: 0,
          [edge]: 0,
          height: size,
          backgroundImage: fadeGradient(theme.bg, edge, peak),
        } as ViewStyle,
        style,
      ]}
    />
  );
}

export type NativeEdgeProps = { scrollTag: number; edge: FadeEdge; style?: StyleProp<ViewStyle>; children?: ReactNode };
let nativeEdge: ComponentType<NativeEdgeProps> | null = null;
/** Registers the native edge view at launch (a build without the module keeps none, and the gradient is drawn). */
export const setNativeEdge = (view: ComponentType<NativeEdgeProps> | null): void => {
  nativeEdge = view;
};

/** The native tag of the scroll view a ref points at: a ScrollView, or a list that hands out its own (FlashList's getNativeScrollRef). */
export function scrollTagOf(ref: RefObject<unknown> | undefined): number | null {
  const node = ref?.current as { getNativeScrollRef?: () => unknown } | null | undefined;
  if (!node) return null;
  const host = typeof node.getNativeScrollRef === 'function' ? node.getNativeScrollRef() : node;
  const find = (ReactNative as { findNodeHandle?: (node: unknown) => number | null }).findNodeHandle;
  return (host ? (find?.(host) ?? null) : null) || null;
}

/** Whether the system's edge effect can be asked for here: iOS 26 or later, a native build that has the view, and the surface not solid. */
export const systemEdgeAvailable = (solid: boolean): boolean =>
  !solid && Platform.OS === 'ios' && Number(Platform.Version) >= 26 && nativeEdge !== null;

/**
 * The blur and fade at a screen edge. `size` is the height from the edge to where it has faded out: the header's measured bottom plus 28 (never a
 * constant), so a header that grows grows the effect. With `scroller` (the list's ref) on iOS 26 the system draws it behind the glass and controls
 * held in `children` (the system takes the shape of the effect from them, so the discs and the composer capsule go inside, positioned from this
 * edge); without it, on older iOS and on a solid surface, a plain gradient is drawn behind the children. The frame takes no touch of its own.
 */
export function EdgeBlur({
  edge,
  size,
  scroller,
  children,
}: {
  edge: FadeEdge;
  size: number;
  scroller?: RefObject<unknown>;
  children?: ReactNode;
}) {
  const { solid } = useSurface();
  const [tag, setTag] = useState<number | null>(null);
  // the list's native view can appear after this one and can be replaced: read it again after every render, change state only when it differs
  useEffect(() => {
    const next = scrollTagOf(scroller);
    setTag((prev) => (prev === next ? prev : next));
  });
  const Native = nativeEdge;
  const system = Native !== null && tag !== null && systemEdgeAvailable(solid);
  const frame = { position: 'absolute', left: 0, right: 0, [edge]: 0, height: size } as ViewStyle;
  if (!system || !Native)
    return (
      <View pointerEvents="box-none" style={frame}>
        <FadeGradient edge={edge} size={size} testID="edge-blur-gradient" />
        {children}
      </View>
    );
  return (
    <View testID="edge-blur-system" pointerEvents="box-none" style={frame}>
      <Native scrollTag={tag} edge={edge} style={StyleSheet.absoluteFill}>
        {children}
      </Native>
    </View>
  );
}
