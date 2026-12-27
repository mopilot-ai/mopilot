export const MAX_PROFILES: number;
export const MAX_NAME: number;
export const DEFAULT_PROFILE: 'default';
export const DEFAULT_NAME: 'Default';
export function isProfileId(value: unknown): value is string;
export function partitionOf(id: string): string;
export function isProfilePartition(value: unknown): boolean;
export function profileOf(partition: unknown): string | null;
export function cleanName(
  raw: unknown,
  others?: { id: string; name: string }[],
): { name: string; error?: never } | { error: string; name?: never };
