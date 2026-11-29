// Types for local Host identities used by machine producers and remote-only controls.
export const LOCAL_HOST_ID: 'this-mac-host';
export function isLocalHostId(id: string): boolean;
export function localAddressOf(user: string): string;
