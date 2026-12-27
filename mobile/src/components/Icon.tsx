// A system symbol (SF Symbols on iOS, its Material Symbol on Android) with a text glyph where neither has one, and the round button that holds one.
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { Tap } from '../ui/ds/Tap';
import { radii } from '../ui/ds/tokens';
import { SymbolView, type SFSymbol, type SymbolWeight } from 'expo-symbols';
import { useTheme } from '../theme';
import { symbolName } from './materialSymbols';

/** `weight` is the symbol's stroke: Claude's glyphs are thin, about 1.75 pt at 20 to 22 pt, which is `regular` at this size. */
export function Icon({
  name,
  glyph,
  size = 22,
  color,
  weight = 'regular',
}: {
  name: SFSymbol;
  glyph: string;
  size?: number;
  color?: string;
  weight?: SymbolWeight;
}) {
  const theme = useTheme();
  const tint = color ?? theme.ink;
  return (
    <SymbolView
      name={symbolName(name)}
      size={size}
      weight={weight}
      tintColor={tint}
      fallback={
        <Text allowFontScaling={false} style={{ fontSize: size, color: tint }}>
          {glyph}
        </Text>
      }
    />
  );
}

/** An icon button for a bar: a 38 pt box with 6 pt of reach on every side, so the target is 50 (never under 44), dimmed while held, as in the references' bars. */
export function IconButton({ label, children, onPress }: { label: string; children: ReactNode; onPress: () => void }) {
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      onPress={onPress}
      style={[{ minWidth: 38, minHeight: 38, alignItems: 'center', justifyContent: 'center' }]}
    >
      {children}
    </Tap>
  );
}

/** The drawer's glyph: two bars, the second shorter, in the stroke of the symbols beside it. */
export function MenuGlyph({ color }: { color?: string }) {
  const theme = useTheme();
  const bar = { height: 1.75, borderRadius: radii.pill, backgroundColor: color ?? theme.ink };
  return (
    <View style={{ width: 20, gap: 5.5 }}>
      <View style={[bar, { width: 20 }]} />
      <View style={[bar, { width: 13 }]} />
    </View>
  );
}

/** The back chevron of a glass disc: about 13 pt tall like Claude's, nudged 1 pt right so its optical centre is the disc's (a chevron's mass sits at its left). */
export function BackGlyph({ color }: { color?: string }) {
  return (
    <View style={{ paddingLeft: 2 }}>
      <Icon name="chevron.left" glyph="‹" size={15} weight="medium" color={color} />
    </View>
  );
}

/** The X of a glass disc (a sheet's close): 13 pt, with the stroke of the chevron. */
export function CloseGlyph({ color }: { color?: string }) {
  return <Icon name="xmark" glyph="×" size={13} weight="medium" color={color} />;
}
