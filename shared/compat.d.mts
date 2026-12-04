// Types of the compatibility contract (shared/compat.mjs).
export type Side = 'phone' | 'mac' | 'host';
export type Pair = 'phoneMac' | 'phoneHost' | 'macHost';
export type Floors = Partial<Record<Side, string>>;
export const ANY: string;
export const FLOORS: Readonly<Record<Pair, Readonly<Floors>>>;
export function belowFloor(version: unknown, floor: unknown): boolean;
export function readFloors(raw: unknown): Floors | undefined;
export function macAsks(floors?: Readonly<Record<Pair, Readonly<Floors>>>): Floors | undefined;
export function hostAsks(floors?: Readonly<Record<Pair, Readonly<Floors>>>): Floors | undefined;
export function updateNeed(o: {
  pair: Pair;
  mine: { side: Side; version: unknown };
  theirs: { side: Side; version: unknown; floors?: unknown };
  floors?: Readonly<Record<Pair, Readonly<Floors>>>;
}): { side: Side; at: string } | null;
export function updateLine(where: string, to?: string): string;
