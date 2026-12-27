import type { LinkPillContentInternal } from './EnrichedMarkdownNativeComponent.js';
import type { LinkPillContent } from './types/linkPill.js';
/** Flattens `linkPillContent` for native; sorted so equal maps produce the same array. */
export declare function normalizeLinkPillContent(content: Record<string, LinkPillContent> | undefined): LinkPillContentInternal[] | undefined;
type NativeLinkPillContent = ReturnType<typeof normalizeLinkPillContent>;
/** Whether two flattened `linkPillContent` arrays hold the same entries. */
export declare function isLinkPillContentEqual(a: NativeLinkPillContent, b: NativeLinkPillContent): boolean;
export {};
//# sourceMappingURL=linkPillContent.d.ts.map