// The sound of a notification (prefs.notifySounds): the three kinds that have one, and reading a saved choice.

export const SOUND_KINDS = ['needs', 'done', 'failed'];
/** The largest sound file a person may pick. */
export const MAX_SOUND_BYTES = 10 * 1024 * 1024;

/** The files each OS can play with what it ships (electron/app/notifySounds.cjs). */
const EXTENSIONS = { darwin: ['aiff', 'aif', 'wav', 'mp3', 'm4a', 'caf'], win32: ['wav'] };
export const soundExtensions = (platform) => EXTENSIONS[platform] ?? ['wav', 'oga', 'ogg'];

/**
 * A saved choice as one of {kind: 'default' | 'none' | 'system' | 'file'}; anything unknown is the default.
 * @param {unknown} choice
 */
export function soundOf(choice) {
  if (choice === 'none') return { kind: 'none' };
  if (typeof choice === 'string' && choice.startsWith('system:')) return { kind: 'system', name: choice.slice(7) };
  if (typeof choice?.file === 'string') return { kind: 'file', file: choice.file, name: String(choice.name ?? choice.file) };
  return { kind: 'default' };
}
