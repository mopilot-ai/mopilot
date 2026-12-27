// Types for the pasted-text chip rules.
export const PASTE_FILE_BYTES: number;
export const PASTE_MAX_BYTES: number;
export function utf8Bytes(text: string): number;
export function pasteDisposition(text: string): 'inline' | 'attach' | 'too-big';
export function pastedTextName(taken: string[]): string;
export function pastedTextLabel(a: { kind: string; name: string; bytes?: number }, missing?: boolean): string | null;
export const PLAIN_PASTE_MAX_BYTES: number;
export const MANY_LINES: number;
export function plainPasteTooLong(text: string): boolean;
export function hasManyLines(text: string): boolean;
export function tooLongToPasteMessage(text: string, attach: boolean, key: string): string;
