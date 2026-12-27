export const MASK: string;
export function looksLikeKeyName(name: string): boolean;
export function looksLikeKeyValue(value: string): boolean;
export function addressOf(url: string): string;
export function keyInAddress(url: string): { param: string; value: string } | null;
export function withoutParam(url: string, param: string): string;
export function hideKeysInArgs(args: string[]): string[];
export function maskedLine(launch: { command: string; args: string[] }): string;
export function hideKeysInText(line: string): string;
