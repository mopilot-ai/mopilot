// The app's default palette per mode (Claude Desktop's: background, foreground, clay and blue accents): the one copy the
// renderer's surfaces, the terminal and code themes and the main process's window colors all read.

/**
 * Claude Desktop 2.42304.2's CDS v2 colors: the chat canvas (surface-1), primary text, the brand fill
 * (clay-emphasized) and the interactive accent that colors toggles and focus rings (blue-450).
 * @typedef {{ bg: string, fg: string, accent: string, interactive: string, selection: string }} DefaultPalette
 */

/** @type {Readonly<{ dark: Readonly<DefaultPalette>, light: Readonly<DefaultPalette> }>} */
export const DEFAULT_PALETTE = Object.freeze({
  dark: Object.freeze({ bg: '#151515', fg: '#f0efec', accent: '#c6613f', interactive: '#2a78d6', selection: '#5a4136' }),
  light: Object.freeze({ bg: '#fcfcfb', fg: '#0b0b0b', accent: '#c6613f', interactive: '#2a78d6', selection: '#f2d5c8' }),
});

/** The palette for a mode. @param {boolean} dark @returns {Readonly<DefaultPalette>} */
export function defaultPalette(dark) {
  return dark ? DEFAULT_PALETTE.dark : DEFAULT_PALETTE.light;
}
