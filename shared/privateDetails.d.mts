// Types of shared/privateDetails.mjs.
export function isAccountName(name: string): boolean;
export function findPrivate(text: string, names?: readonly string[], cuts?: readonly number[]): [number, number][];
export const MASK: string;
export function maskPrivate(text: string, names?: readonly string[]): string;
