export const LOW_DISK_BYTES: number;
export function lowKinds(health: { freeDisk?: number | null; memoryCritical?: boolean } | null | undefined): ('disk' | 'memory')[];
