// Types for the hidden-character detector and its one-line notice.
export type HiddenKind = 'tag' | 'zero-width' | 'direction' | 'variation-selector' | 'control' | 'other';
export interface HiddenRemoval {
  count: number;
  kinds: HiddenKind[];
}
export function stripHiddenCharacters(raw: string): { text: string; removed: HiddenRemoval | null };
export function hiddenCharactersNotice(removed: HiddenRemoval): string;
export function mergeRemovals(a: HiddenRemoval | null, b: HiddenRemoval | null): HiddenRemoval | null;
