export function cloneSource(text: unknown): { url: string; name: string } | { error: string };
export function cloneFolder(last: string | undefined): string;
export function bothAddresses(url: string): { web: string; ssh: string } | null;
export function noWayIn(said: string): boolean;
export function askedToSignIn(said: string): boolean;
export function cloneReason(said: string): string;
export function cloneFailure(said: string, where: 'This Mac' | 'This machine'): string;
