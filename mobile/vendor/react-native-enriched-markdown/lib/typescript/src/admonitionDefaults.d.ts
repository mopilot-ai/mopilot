import type { ColorNormalizer } from './styleUtils.js';
import type { AdmonitionsStyle } from './types/MarkdownStyle.js';
import type { AdmonitionTitles, AdmonitionType } from './types/admonitionTitles.js';
export type { AdmonitionType };
export declare const ADMONITION_TYPES: readonly ["note", "tip", "important", "warning", "caution"];
export declare const DEFAULT_ADMONITION_TITLES: Readonly<Record<AdmonitionType, string>>;
export interface ResolvedAdmonitionColors<Color = string> {
    color: Color;
    backgroundColor: Color;
}
export type ResolvedAdmonitions<Color = string> = Record<AdmonitionType, ResolvedAdmonitionColors<Color>>;
export declare function resolveAdmonitionColors<Color>(user: AdmonitionsStyle | undefined, normalizeColor: ColorNormalizer<Color>): ResolvedAdmonitions<Color>;
export type ResolvedAdmonitionTitles = Readonly<Record<AdmonitionType, string>>;
export declare function useAdmonitionTitles(titles: AdmonitionTitles | undefined): ResolvedAdmonitionTitles;
//# sourceMappingURL=admonitionDefaults.d.ts.map