// Types for prices.mjs: the shipped list prices, the check of an owner's table and the cost arithmetic.
export type Price = { input: number; output: number; cacheRead?: number; cacheWrite?: number };
export const LIST_PRICES: Readonly<Record<string, Price>>;
export function isPrice(v: unknown): v is number;
export function isPriceKey(model: string): boolean;
export function parsePrices(raw: unknown, bad: (m: string) => Error): Record<string, Price>;
export function idsOf(model: string): string[];
export function priceFor(model: string | null | undefined, owner?: Record<string, Price> | null): Price | null;
export function costOf(
  usage: { inputTokens?: number; outputTokens?: number; cachedReadTokens?: number; cachedWriteTokens?: number },
  price: Price | null,
): number | null;
