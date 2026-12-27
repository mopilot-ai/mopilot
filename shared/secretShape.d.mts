export function detectSecret(paste: string): { name: string; value: string } | null;
export function secretName(name: string): string;
export function canHide(value: string): boolean;
export function secretNote(saved: { name: string; path: string }[]): string;
export function handedOver<T>(v: T): T;
/** The names a message gave its agent with secretNote, and the message without those lines; null when it gave none. */
export function givenSecrets(text: string): { names: string[]; text: string } | null;
export declare const wholeSecret: (text: string) => string;
