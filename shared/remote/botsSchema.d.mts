// Types for shared/remote/botsSchema.mjs.
export declare const BOTS_TEXT_MAX: number;
export function botsParsers(h: { bad: (message: string) => Error }): Record<string, (p: Record<string, unknown>) => unknown>;
