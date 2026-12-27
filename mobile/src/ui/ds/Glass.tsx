// The design system's glass: real Liquid Glass on iOS 26 and later, a solid fill with a 1 pt line elsewhere and under Reduce Transparency or Increase Contrast; the disc, capsule and group buttons built on it.
import type { ReactNode } from 'react';
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { withAlpha } from '../../presentation/wordFade';
import { useTheme, type Theme } from '../../theme';
import { Tap } from './Tap';
import { MIN_TARGET } from './tokens';
import { useSurface } from './useSurface';

export { withAlpha };

export type GlassShape = 'disc' | 'capsule' | 'card';

/** The height of a header disc and capsule, as measured on Claude's own (the design gate, G1). */
export const GLASS_SIZE = 44;
/** The width of one button inside a group capsule. */
export const GROUP_ITEM_WIDTH = 44;
/** The diameter of the dot on a button's upper right. */
export const BADGE_SIZE = 8;
/** The radius of a card of glass when the caller names none. */
export const CARD_RADIUS = 28;

/** Whether this device has the system's glass material at all (iOS 26 and later); the user's accessibility settings are a separate question (useSurface). */
export const glassAvailable = (): boolean => Platform.OS === 'ios' && isLiquidGlassAvailable();

/** The line round a solid surface: the quiet edge, or ink at half strength when Increase Contrast asks for 3:1 on boundaries. */
export const solidEdge = (theme: Theme, strong: boolean): string => (strong ? withAlpha(theme.ink, 0.5) : theme.glassEdge);

/** The look of the material without real glass: one solid fill and a 1 pt line, never a blur or a shadow. */
export const solidStyle = (theme: Theme, strong: boolean): ViewStyle => ({
  backgroundColor: theme.group,
  borderWidth: 1,
  borderColor: solidEdge(theme, strong),
});

/** The box of a shape: a disc is square and round, a capsule is as high as a disc with round ends, a card has the radius it is given. */
export function glassBox(shape: GlassShape, size: number, radius?: number): ViewStyle {
  if (shape === 'disc') return { width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center' };
  if (shape === 'capsule') return { minHeight: size, borderRadius: size / 2, flexDirection: 'row', alignItems: 'center' };
  return { borderRadius: radius ?? CARD_RADIUS };
}

/** How far a control of a given size reaches past its edge so that its target is at least 44 points. */
export const hitSlopFor = (size: number): number => Math.max(0, (MIN_TARGET - size) / 2);

/**
 * One piece of glass that draws only the material. On iOS 26 it is one native view (the children are plain React Native children), without shadow or
 * border. Never fade it in with the opacity of a parent: UIKit skips the effect under a parent that is not opaque when it first lays out, and never
 * installs it again, so an entrance moves or scales it (or animates its own style) instead. `text` is the denser glass that carries words.
 */
export function Glass({
  shape = 'disc',
  radius,
  size = GLASS_SIZE,
  text = false,
  interactive = false,
  style,
  children,
}: {
  shape?: GlassShape;
  radius?: number;
  size?: number;
  text?: boolean;
  /** the system's own press response of the glass (real glass only) */
  interactive?: boolean;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}) {
  const theme = useTheme();
  const { solid, strong } = useSurface();
  const box = glassBox(shape, size, radius);
  if (solid || !glassAvailable()) return <View style={[box, solidStyle(theme, strong), style]}>{children}</View>;
  return (
    // a fill of its own under the effect: the denser glass so a line of text scrolled beneath a capsule does not read through it, the icon glass so a disc is lifted off the page in light; one quiet ring in both
    <GlassView
      glassEffectStyle="regular"
      isInteractive={interactive}
      style={[
        box,
        { backgroundColor: text ? theme.glassText : theme.glassFill, borderWidth: StyleSheet.hairlineWidth, borderColor: theme.glassEdge },
        style,
      ]}
    >
      {children}
    </GlassView>
  );
}

/** Whether a control on this surface shows the glass's own press response (else the control dims). */
export const useNativePress = (): boolean => {
  const { solid } = useSurface();
  return !solid && glassAvailable();
};

function Badge({ colour }: { colour: string }) {
  // centred on the disc's rim at the upper right; it only repeats what the label says, so a screen reader skips it
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no"
      pointerEvents="none"
      style={{
        position: 'absolute',
        // inside the rim at the upper right, so the dot does not hang off the disc
        top: 5,
        right: 5,
        width: BADGE_SIZE,
        height: BADGE_SIZE,
        borderRadius: BADGE_SIZE / 2,
        backgroundColor: colour,
      }}
    />
  );
}

/** A round glass button with one glyph (20 to 22 pt, centred by the disc): Back, menu, search. `badge` adds the accent dot at its upper right. */
export function GlassButton({
  label,
  value,
  onPress,
  badge = false,
  size = GLASS_SIZE,
  disabled = false,
  children,
}: {
  label: string;
  /** what a screen reader says after the label: what the badge means */
  value?: string;
  onPress: () => void;
  badge?: boolean;
  size?: number;
  disabled?: boolean;
  children: ReactNode;
}) {
  const theme = useTheme();
  const native = useNativePress();
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityValue={value ? { text: value } : undefined}
      accessibilityState={{ disabled }}
      disabled={disabled}
      feel={native ? 'none' : 'dim'}
      hitSlop={hitSlopFor(size)}
      onPress={onPress}
      style={{ width: size, height: size, opacity: disabled ? 0.45 : 1 }}
    >
      <Glass shape="disc" size={size} interactive>
        {children}
      </Glass>
      {badge && <Badge colour={theme.accent} />}
    </Tap>
  );
}

export type GlassGroupItem = { key: string; label: string; onPress: () => void; glyph: ReactNode; width?: number };

/** One 44 pt capsule holding several glyph buttons side by side (the header's right group); each button is its own target. */
export function GlassGroup({ items }: { items: GlassGroupItem[] }) {
  const native = useNativePress();
  return (
    <Glass shape="capsule" interactive>
      {items.map((item) => (
        <Tap
          key={item.key}
          accessibilityRole="button"
          accessibilityLabel={item.label}
          feel={native ? 'none' : 'dim'}
          onPress={item.onPress}
          style={{ width: item.width ?? GROUP_ITEM_WIDTH, height: GLASS_SIZE, alignItems: 'center', justifyContent: 'center' }}
        >
          {item.glyph}
        </Tap>
      ))}
    </Glass>
  );
}
