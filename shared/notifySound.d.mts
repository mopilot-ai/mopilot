// Types of shared/notifySound.mjs.

export type SoundKind = 'needs' | 'done' | 'failed';
/** The system's default (unset), none, one of the Mac's own by name, or a file the person picked, kept in the app's data folder. */
export type SoundChoice = 'none' | `system:${string}` | { file: string; name: string };
export type NotifySounds = Partial<Record<SoundKind, SoundChoice>>;

export const SOUND_KINDS: readonly SoundKind[];
export const MAX_SOUND_BYTES: number;
export function soundExtensions(platform: string): string[];
export function soundOf(
  choice: unknown,
): { kind: 'default' } | { kind: 'none' } | { kind: 'system'; name: string } | { kind: 'file'; file: string; name: string };
