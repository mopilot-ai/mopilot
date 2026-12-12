export type FileMentionSpan = { start: number; end: number; token: string; path: string; label?: string };
export function defaultKnown(path: string): boolean;
export function fileMentionPath(path: string, known?: (path: string) => boolean): boolean;
export function scanFileMentions(text: string, o?: { known?: (path: string) => boolean; links?: boolean }): FileMentionSpan[];
export function mentionToken(path: string, isDir?: boolean): string;
export function mentionLabel(path: string): string;
export function fileLink(label: string, path: string): string;
export function withFileLinks(text: string): { text: string; files: { label: string; path: string }[] };
