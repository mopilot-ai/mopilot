// The composer's tokens under the names the copied components use (plan R6, D12): the seam onto R2's design system (`../ds`): a vendored file keeps its own `colors.textPrimary`, and the palette and the spacing, shape and press scales come from the tokens every new screen shares.
import { Appearance, useColorScheme, type ImageStyle, type TextStyle, type ViewStyle } from 'react-native';
import { monoFamily } from '../../fonts';
import { feedback, radii, spacing, tokensFor, type Theme } from '../ds';

export { feedback, radii, spacing };

type Scheme = 'light' | 'dark';
const schemeNow = (): Scheme => (Appearance.getColorScheme() === 'dark' ? 'dark' : 'light');
const themeOf = (scheme: Scheme): Theme => tokensFor(scheme);

/** The copied components' colour names, each read from the scheme the phone shows now. */
const build = (t: Theme) => ({
  bgBase: t.bg,
  bgPanel: t.surface,
  bgRaised: t.sunken,
  composerSurface: t.surface,
  composerBorder: t.line,
  composerControl: t.sunken,
  surfaceBright: t.btn,
  textPrimary: t.ink,
  textSecondary: t.ink2,
  textMuted: t.ink3,
  inputBorder: t.line,
  accentBlue: t.info,
  statusRed: t.bad,
  statusAmber: t.warn,
  statusGreen: t.ok,
  translucentFill: t.fill2,
});
type Colors = ReturnType<typeof build>;

/** `colors.x` reads the current scheme every time it is read. */
export const colors = new Proxy({} as Colors, { get: (_target, key: string) => build(themeOf(schemeNow()))[key as keyof Colors] });

export const typography = { titleSize: 18, bodySize: 14, metaSize: 12, monoFamily: monoFamily() } as const;

/** Re-renders the component when the phone changes between light and dark. */
export const useMobileColorScheme = (): Scheme => (useColorScheme() === 'dark' ? 'dark' : 'light');

type Named = Record<string, ViewStyle | TextStyle | ImageStyle>;
/** A module-scope style sheet that reads `colors`: built once per scheme, every key reads the current scheme's copy. */
export function themedStyleSheet<T extends Named>(create: () => T): T {
  const built = new Map<Scheme, T>();
  const current = (): T => {
    const scheme = schemeNow();
    let styles = built.get(scheme);
    if (!styles) {
      styles = create();
      built.set(scheme, styles);
    }
    return styles;
  };
  const live = { ...current() };
  for (const key of Object.keys(live)) Object.defineProperty(live, key, { enumerable: true, get: () => current()[key] });
  return live;
}
