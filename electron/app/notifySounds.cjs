// Notification sounds: the Mac's own by name, a file the person picked (copied into the app's data folder, gone when the setting changes), and how a notification and the play button sound.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const { createHash } = require('node:crypto');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { noteIgnored } = require('../ignored.cjs');
const { mkdirPrivate } = require('../platform/privateFiles.cjs');
const { soundOf, soundExtensions, SOUND_KINDS, MAX_SOUND_BYTES } = require('../../shared/notifySound.mjs');

const SYSTEM_DIR = '/System/Library/Sounds';

/** The command that plays one file on this OS. @returns {[string, string[]]} */
function playerOf(platform, file) {
  if (platform === 'darwin') return ['/usr/bin/afplay', [file]];
  if (platform !== 'win32') return ['paplay', [file]];
  // the path goes in a single-quoted PowerShell string, where a quote is doubled
  const quoted = file.replace(/'/g, "''");
  return ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(New-Object Media.SoundPlayer '${quoted}').PlaySync()`]];
}

/**
 * @param {object} o
 * @param {string} o.dir where picked files are kept
 * @param {() => any} o.prefs the saved preferences, read at each notification
 * @param {string} [o.platform]
 * @param {(command: string, args: string[], done: (error: unknown) => void) => unknown} [o.run]
 * @param {() => void} [o.beep] said when a picked file cannot be played
 * @param {string} [o.systemDir]
 * @param {() => number} [o.now]
 * @param {string} [o.libraryDir] the Mac's folder of a user's own sounds, where a banner looks a sound up by name
 */
function createNotifySounds({
  dir,
  prefs,
  platform = process.platform,
  run = (command, args, done) => execFile(command, args, { timeout: 30_000 }, done),
  beep = () => undefined,
  systemDir = SYSTEM_DIR,
  now = Date.now,
  libraryDir = path.join(os.homedir(), 'Library', 'Sounds'),
}) {
  // two instances (another data folder) share ~/Library/Sounds: each keeps and removes only its own
  const prefix = `mopilot-${createHash('sha1').update(dir).digest('hex').slice(0, 8)}-`;
  /**
   * The name a Mac's banner plays a choice by: a copy among the user's own sounds, the one place it looks besides the
   * app itself. The system's sounds are not found by their bare name, so they need one too. Null for a choice without.
   */
  function ringOf(/** @type {unknown} */ choice) {
    const sound = soundOf(choice);
    if (platform !== 'darwin') return null;
    if (sound.kind === 'file') return `${prefix}${path.parse(sound.file).name}.aiff`;
    return sound.kind === 'system' ? `${prefix}${path.basename(sound.name)}.aiff` : null;
  }

  /** Removes the files of `folder` that `gone` names. */
  function clear(/** @type {string} */ folder, /** @type {(file: string) => boolean} */ gone) {
    try {
      for (const file of fs.readdirSync(folder)) if (gone(file)) fs.rmSync(path.join(folder, file), { force: true });
    } catch (error) {
      if (/** @type {any} */ (error).code !== 'ENOENT') noteIgnored('remove a sound no longer chosen', error);
    }
  }
  /** The Mac's own sounds by name; none elsewhere. */
  function system() {
    if (platform !== 'darwin') return [];
    try {
      return fs
        .readdirSync(systemDir)
        .filter((f) => f.endsWith('.aiff'))
        .map((f) => f.slice(0, -'.aiff'.length))
        .sort();
    } catch (error) {
      noteIgnored("list the Mac's sounds", error);
      return [];
    }
  }

  /** The file a choice plays, or null for none, the default, or one that is gone. */
  function fileOf(choice) {
    const sound = soundOf(choice);
    /** @type {string | null} */
    let file = null;
    if (sound.kind === 'file') file = path.join(dir, path.basename(sound.file));
    else if (sound.kind === 'system' && platform === 'darwin') file = path.join(systemDir, `${path.basename(sound.name)}.aiff`);
    return file && fs.existsSync(file) ? file : null;
  }

  /** Makes the banner's copy of a choice, in a format it plays. */
  async function copyForBanner(choice, ring) {
    fs.mkdirSync(libraryDir, { recursive: true, mode: 0o700 });
    const args = ['-f', 'AIFF', '-d', 'BEI16', /** @type {string} */ (fileOf(choice)), path.join(libraryDir, ring)];
    await new Promise((resolve, reject) => run('/usr/bin/afconvert', args, (error) => (error ? reject(error) : resolve(undefined))));
  }

  function play(file) {
    const [command, args] = playerOf(platform, file);
    run(command, args, (error) => {
      if (!error) return;
      noteIgnored('play a notification sound', error);
      beep();
    });
  }

  return {
    system,
    /**
     * How a notification of this kind sounds: what to set on it, and what to play once it shows. Never both a sound of
     * its own and one played.
     * @param {string} kind 'needs', 'done' or 'failed'
     * @returns {{ silent: boolean, sound?: string, play?: () => void }}
     */
    of(kind) {
      try {
        const choice = prefs()?.notifySounds?.[kind];
        if (soundOf(choice).kind === 'none') return { silent: true };
        const file = fileOf(choice);
        if (!file) return { silent: false };
        // on the Mac every sound goes with the banner itself, so Focus and the app's sound switch keep it quiet with it
        const ring = ringOf(choice);
        if (ring) return fs.existsSync(path.join(libraryDir, ring)) ? { silent: false, sound: ring } : { silent: false };
        return { silent: true, play: () => play(file) };
      } catch (error) {
        noteIgnored("read a notification's sound", error);
        return { silent: false };
      }
    },
    /** The play button: the choice as it would sound. The default has no file of its own, so it is the system's beep. */
    preview(choice) {
      if (soundOf(choice).kind === 'none') return;
      const file = fileOf(choice);
      if (file) play(file);
      else beep();
    },
    /**
     * Copies a picked file in for one kind.
     * @param {import('../../shared/notifySound.d.mts').SoundKind} kind
     * @param {string} from
     * @returns {{ file: string, name: string }}
     */
    keep(kind, from) {
      if (!SOUND_KINDS.includes(kind)) throw new Error('Unknown notification kind');
      const ext = path.extname(from).slice(1).toLowerCase();
      if (!soundExtensions(platform).includes(ext)) throw new Error('That sound format can’t be played here');
      const stat = fs.statSync(from);
      if (!stat.isFile()) throw new Error('Choose a sound file');
      if (stat.size > MAX_SOUND_BYTES) throw new Error('Sound files can be up to 10 MB');
      mkdirPrivate(dir);
      const file = `${kind}-${now()}.${ext}`;
      fs.copyFileSync(from, path.join(dir, file));
      fs.chmodSync(path.join(dir, file), 0o600);
      return { file, name: path.basename(from) };
    },
    /**
     * Puts a kept file where the Mac's banner finds it; elsewhere the app plays it itself.
     * @param {{ file: string }} choice
     */
    async install(choice) {
      const ring = ringOf(choice);
      if (!ring) return;
      await copyForBanner(choice, ring).catch((error) => {
        noteIgnored('convert a picked sound', error);
        throw new Error('That sound file couldn’t be used');
      });
    },
    /** Keeps the copies as the choices are: what no kind names any more goes, and a banner's copy that is missing is made. */
    settle(saved) {
      const choices = SOUND_KINDS.map((kind) => saved?.notifySounds?.[kind]);
      const files = choices.map((choice) => /** @type {any} */ (soundOf(choice)).file);
      const rings = choices.map(ringOf);
      clear(dir, (file) => !files.includes(file));
      clear(libraryDir, (file) => file.startsWith(prefix) && !rings.includes(file));
      choices.forEach((choice, i) => {
        const ring = rings[i];
        if (!ring || !fileOf(choice) || fs.existsSync(path.join(libraryDir, ring))) return;
        copyForBanner(choice, ring).catch((error) => noteIgnored("copy a chosen sound for the Mac's banners", error));
      });
    },
  };
}

module.exports = { createNotifySounds, playerOf };
