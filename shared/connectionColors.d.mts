// Types for connectionColors.mjs: the colour a person gives a connection.
export type ConnectionColor = 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple' | 'pink' | 'gray';
export const CONNECTION_COLORS: readonly ConnectionColor[];
export function connectionColorOf(prefs: { connectionColors?: unknown } | null | undefined, machineId: string): ConnectionColor | null;
export function withConnectionColor(
  map: Record<string, string> | undefined,
  machineId: string,
  color: ConnectionColor | null,
): Record<string, string>;
