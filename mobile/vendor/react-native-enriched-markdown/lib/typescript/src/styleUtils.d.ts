import type { MarkdownStyle } from './types/MarkdownStyle.js';
/**
 * Turns a user color string into the value the renderer takes (a processed
 * native color, or a CSS string on web); undefined when missing or invalid.
 */
export type ColorNormalizer<Color = unknown> = (color: string | undefined) => Color | undefined;
/** Web colors are CSS strings, used as written. */
export declare const passthroughColor: ColorNormalizer<string>;
export declare function mergeSubStyle<T extends Record<string, unknown>>(defaultStyle: T, userStyle: Partial<T> | undefined, normalizeColor: ColorNormalizer): T;
export declare function isStyleEqual(a: MarkdownStyle, b: MarkdownStyle, referenceKeys: readonly string[]): boolean;
//# sourceMappingURL=styleUtils.d.ts.map