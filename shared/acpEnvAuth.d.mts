// Types of shared/acpEnvAuth.mjs.
export type EnvAuthVar = { name: string; label: string; secret: boolean; optional: boolean };
export function envVarsOf(method: unknown): { vars: EnvAuthVar[]; link: string | null; needs?: string[] } | null;
export function isCredential(name: string): boolean;
