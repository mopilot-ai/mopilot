// Phone app colour tokens (light, dark and their Increase Contrast sets) from design-v2 section 2; the one place a colour is written.
import { useColorScheme } from 'react-native';
import { useSurface } from './ui/ds/useSurface';

export type Theme = {
  /** the page */
  bg: string;
  /** grouped lists in sheets and cards; the same colour as `group` */
  surface: string;
  /** a recessed track or well; the same colour as `fill` */
  sunken: string;
  /** the selected segment of a segmented control, raised on the sunken track (Claude's white pill; a lighter grey in dark) */
  segment: string;
  ink: string;
  ink2: string;
  /** placeholder only: it passes 4.5:1 on bg, fill and glass, never on bubble, group or sheet */
  ink3: string;
  /** the 0.5 hairline: 9 % ink (9 % white in dark), a translucent colour so it works on every surface */
  line: string;
  accent: string;
  accentInk: string;
  accentSoft: string;
  btn: string;
  btnInk: string;
  /** NON-TEXT: the one risk icon in an approval card (3:1 needed, text never uses it) */
  warn: string;
  /** @deprecated P11 removes the last user (warn tint rows in the shipped components) */
  warnSoft: string;
  /** @deprecated P11 removes the last user (green text and dots in the shipped components) */
  ok: string;
  /** @deprecated P11 removes the last user */
  okSoft: string;
  bad: string;
  badSoft: string;
  /** @deprecated P11 removes the last user (blue info chips; the accent does that job now) */
  info: string;
  /** @deprecated P11 removes the last user */
  infoSoft: string;
  /** @deprecated P11 removes the last user (agent colours in the shipped rows) */
  claude: string;
  /** @deprecated P11 removes the last user */
  claudeSoft: string;
  /** @deprecated P11 removes the last user */
  codex: string;
  /** @deprecated P11 removes the last user */
  codexSoft: string;
  /** the diff pair: the tint behind an added and a removed line (the sign says it too, never colour alone) */
  addBg: string;
  delBg: string;
  termBg: string;
  termInk: string;
  termBar: string;
  termKey: string;
  termMuted: string;
  /** the sheet and the drawer behind the page; the same colour as `sheet` */
  drawer: string;
  /** a pressed row, the step above `fill` */
  fill2: string;
  /** @deprecated P11 removes the last user (the 1 pt border on the old glass; `glassEdge` replaces it) */
  glassLine: string;
  /** @deprecated P11 removes the last user (Claude's spark: the design has no orange) */
  orange: string;
  /** @deprecated P11 removes the last user (the waiting hand: the design has no amber) */
  amber: string;
  /** a card, code block, pill or chip */
  fill: string;
  /** your message */
  bubble: string;
  /** a grouped list inside a sheet */
  group: string;
  /** a sheet or the drawer */
  sheet: string;
  /** glass that carries icons only (translucent: the blur sits behind it) */
  glass: string;
  /** the denser glass that carries text: the composer, a card, pills over content */
  glassText: string;
  /** a fill laid under real glass that carries icons: in light a near-opaque white so a disc reads as lifted off the cream page, in dark none (the material alone is 31 levels above the page) */
  glassFill: string;
  /** the thin edge of glass: 8 % ink in light; with Increase Contrast the 1 pt line colour */
  glassEdge: string;
  /** the dim behind a sheet or dialog */
  scrim: string;
};

// design-v2 section 2: warm neutrals, one blue accent, ink buttons. Text tokens reach 4.5:1 on every surface they may sit on (tests/mobileContrast.invariant.test.ts reads this file).
export const light: Theme = {
  bg: '#FAF9F7',
  surface: '#FFFFFF',
  sunken: '#F0EEE9',
  segment: '#ffffff',
  ink: '#1A1A18',
  ink2: '#5C5B55',
  ink3: '#6C6B64',
  line: 'rgba(26,26,24,0.09)',
  accent: '#1A62D6',
  accentInk: '#ffffff',
  accentSoft: '#e7effc',
  btn: '#1A1A18',
  btnInk: '#FAF9F7',
  warn: '#B45F06',
  warnSoft: '#f7ecd6',
  ok: '#1a7a3b',
  okSoft: '#e3f1e7',
  bad: '#C22F28',
  badSoft: '#f9e3e1',
  info: '#1864df',
  infoSoft: '#e7effc',
  claude: '#ac4a2a',
  claudeSoft: '#f8e7df',
  codex: '#3a3a36',
  codexSoft: '#ecebe6',
  addBg: '#ebf4ee',
  delBg: '#fbefed',
  termBg: '#1c1c1b',
  termInk: '#e9e7df',
  termBar: '#232322',
  termKey: '#2e2e2c',
  termMuted: '#9c9a93',
  drawer: '#F2F0EC',
  fill2: '#E6E3DC',
  glassLine: '#e3e2dc',
  orange: '#d97757',
  amber: '#c08a2d',
  fill: '#F0EEE9',
  bubble: '#E4EAF2',
  group: '#FFFFFF',
  sheet: '#F2F0EC',
  glass: 'rgba(255,255,255,0.62)',
  glassText: 'rgba(255,255,255,0.97)',
  glassFill: 'rgba(255,255,255,0.94)',
  glassEdge: 'rgba(26,26,24,0.08)',
  scrim: 'rgba(0,0,0,0.4)',
};

export const dark: Theme = {
  bg: '#191919',
  surface: '#262626',
  sunken: '#242424',
  segment: '#4a4a47',
  ink: '#EFEFEF',
  ink2: '#A3A3A3',
  ink3: '#9A9A9A',
  line: 'rgba(255,255,255,0.09)',
  accent: '#5AA2FF',
  accentInk: '#0b0b0b',
  accentSoft: '#1b2a40',
  btn: '#EFEFEF',
  btnInk: '#191919',
  warn: '#F0A030',
  warnSoft: '#352a17',
  ok: '#5bb57a',
  okSoft: '#1c2f22',
  bad: '#FF7A70',
  badSoft: '#3a1f1d',
  info: '#4e91f9',
  infoSoft: '#1b2a40',
  claude: '#e58c6c',
  claudeSoft: '#3a251d',
  codex: '#d2d0c9',
  codexSoft: '#2e2e2c',
  addBg: '#13261b',
  delBg: '#2c1c1b',
  termBg: '#0b0b0b',
  termInk: '#e9e7df',
  termBar: '#161616',
  termKey: '#262625',
  termMuted: '#9c9a93',
  drawer: '#1E1E1E',
  fill2: '#2E2E2E',
  glassLine: '#343432',
  orange: '#d97757',
  amber: '#d9a24a',
  fill: '#242424',
  bubble: '#1A2531',
  group: '#262626',
  sheet: '#1E1E1E',
  glass: 'rgba(58,58,58,0.6)',
  glassText: 'rgba(38,38,38,0.8)',
  glassFill: 'rgba(58,58,58,0)',
  glassEdge: 'rgba(255,255,255,0.08)',
  scrim: 'rgba(0,0,0,0.4)',
};

// Increase Contrast: text reaches 7:1, ink3 is ink2 (a placeholder is as strong as a fact), the line becomes the 1 pt boundary at 3:1 or more.
export const lightContrast: Theme = {
  ...light,
  ink2: '#4D4C47',
  ink3: '#4D4C47',
  accent: '#13489E',
  bad: '#8D241F',
  line: 'rgba(26,26,24,0.5)',
  glassEdge: 'rgba(26,26,24,0.5)',
};

export const darkContrast: Theme = {
  ...dark,
  ink2: '#B3B3B3',
  ink3: '#B3B3B3',
  accent: '#6AB8FF',
  bad: '#FF968B',
  line: 'rgba(255,255,255,0.4)',
  glassEdge: 'rgba(255,255,255,0.4)',
};

/** Both palettes by scheme name, for a check that text on a tinted row stays readable. */
export const themes = { light, dark };

/** The Increase Contrast palettes by scheme name. */
export const contrastThemes = { light: lightContrast, dark: darkContrast };

/** The palette for the device's current colour scheme and contrast setting; Increase Contrast swaps in the 7:1 set for the whole app. */
export const useTheme = (): Theme => {
  const dim = useColorScheme() === 'dark';
  const { strong } = useSurface();
  if (strong) return dim ? darkContrast : lightContrast;
  return dim ? dark : light;
};
