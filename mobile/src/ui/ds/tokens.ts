// The design tokens every new screen shares: MoPilot's two palettes and type scale, Orca's spacing and shape scale, and the rules for a touch target and a switch.
import { useWindowDimensions } from 'react-native';
import { themes, useTheme, type Theme } from '../../theme';
export { spacing, radii, concentricRadius, feedback } from '../../../vendor/orca/ds/metrics';
export { typo, typoEyebrow, typoScale, typoWeight } from '../../typography';
export { useLargeText, LARGE_TEXT } from '../../useLargeText';
export type { Theme };

export type Scheme = 'light' | 'dark';

/** The smallest touch target on the phone, in points (Apple's 44 pt). */
export const MIN_TARGET = 44;

/** Control sizes in points (design-v2 section 4 and gate G): a hit target is never smaller than MIN_TARGET. */
export const size = {
  /** a glass circle in a header, and every round header or floating button */
  disc: 44,
  /** a disc inside the composer capsule or a row */
  innerDisc: 36,
  /** the composer capsule at rest */
  composer: 56,
  /** a primary button */
  button: 44,
  /** a button on a full page, and every full-width button */
  pageButton: 48,
  smallButton: 36,
  /** a row in a popover or menu */
  menuRow: 52,
  /** a row in a sheet; the second is a row with a subtitle */
  sheetRow: 52,
  sheetRowSub: 68,
  /** a line to type in on a sheet, round at both ends */
  sheetField: 48,
} as const;

/** The page edge in points. */
export const PAGE_MARGIN = 16;

/** The dim behind the action menu off iOS, by colour scheme, and the shadow that lifts a "⋯" list off the page. */
export const MENU_SCRIM = { light: 'rgba(0,0,0,0.28)', dark: 'rgba(0,0,0,0.5)' } as const;
export const MENU_SHADOW = '0px 8px 28px rgba(0, 0, 0, 0.14)';

/** The header's side margin follows the system's: 16 on phones up to 402 pt wide, 20 from 414. */
export const headerMargin = (width: number): number => (width >= 414 ? 20 : 16);

/** `headerMargin` for the current window width. */
export const useHeaderMargin = (): number => headerMargin(useWindowDimensions().width);

/** The palette of a scheme; both palettes come from the one source in `src/theme.ts`. */
export const tokensFor = (scheme: Scheme): Theme => themes[scheme];

/** The palette of the device's current scheme; a change of the system setting repaints the caller without a restart. */
export const useTokens = (): Theme => useTheme();
