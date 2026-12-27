import type { LinkVariantStyle } from './types/MarkdownStyle.js';
type LinkPatternEntry<T> = [pattern: string, value: T];
/**
 * Orders URL patterns the way native tries them: longest first, so the most
 * specific pattern wins. Patterns that are not valid regexes are dropped.
 * `owner` names the prop in warnings.
 */
export declare function normalizeLinkPatternEntries<T>(entries: Record<string, T> | undefined, owner: string): LinkPatternEntry<T>[];
export declare function normalizeLinkVariantEntries(linkVariants?: Record<string, LinkVariantStyle>): LinkPatternEntry<LinkVariantStyle>[];
/** Native pill geometry is finite and nonnegative before crossing codegen. */
export declare function normalizeLinkPillStyle(style: LinkVariantStyle): {
    enabled: boolean;
    borderColor: string;
    label: string;
    iconUri: string;
    iconTintColor: string | undefined;
    borderRadius: number;
    paddingHorizontal: number;
    paddingVertical: number;
    lineHeight: number;
    borderWidth: number;
    maxWidth: number;
};
/** A pill wins over an inline icon, so a variant never asks for both. */
export declare function normalizeLinkInlineIcon(style: LinkVariantStyle, pattern: string): {
    iconUri: string;
    iconTintColor: string | undefined;
};
export {};
//# sourceMappingURL=linkVariantUtils.d.ts.map