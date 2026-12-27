// Types for the approval card's target line (shared/runsOn.mjs).
export function runsInFolder(method: unknown, params: unknown): boolean;
export function requestFolder(params: unknown): string;
export function shortFolder(folder: string, home: string): string;
export function plainFolder(folder: string): string;
export function runsOnLine(at: { computer?: unknown; folder?: unknown; params?: unknown }): string;
/** Control, format and line characters (global: use it with replace, never test). */
export const HIDDEN: RegExp;
