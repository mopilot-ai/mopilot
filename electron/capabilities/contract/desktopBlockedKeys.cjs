// The shortcuts computer use refuses by default (quit, log out, lock, force quit, empty Trash, power), per platform.
//
// The table and its matching are ported from Orca's computer-blocked-key-combos.ts (github.com/stablyai/orca at
// 175cc6785d, MIT, copyright (c) 2026 Lovecast Inc.; notice in ./desktopBlockedKeys.NOTICE), whose design comes from
// vercel-labs/agent-desktop's per-platform blocked_combo lists (Apache-2.0). Adapted: modifier names are read as
// MoPilot's helpers read them (on Windows `cmd` is Ctrl), Sky's side-specific names (Super_L) count, and the error
// text is the caller's.

/** @typedef {{ modifiers: string[], keys: string[], effect: string }} BlockedCombo */
/**
 * @typedef {{ modifierAliases: Record<string, string>, keyAliases: Record<string, string>,
 *   canonicalKey?: (key: string) => string, blocked: BlockedCombo[] }} PlatformRules  `blocked`: most specific first
 */

/**
 * Modifier names to the physical key each means, with the side-specific X11 names (super_l) folded in.
 * @param {Record<string, string[]>} meanings
 */
function aliases(meanings) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const [key, names] of Object.entries(meanings)) for (const n of names) for (const side of ['', 'l', 'r']) out[n + side] = key;
  return out;
}
const SHARED_MODIFIERS = {
  ctrl: ['ctrl', 'control'],
  alt: ['alt', 'option', 'opt'],
  shift: ['shift'],
};
const SHARED_KEYS = { esc: 'escape' };
const FKEYS = Array.from({ length: 12 }, (_, i) => `f${i + 1}`);
const NUMERIC_KEYSYM = 'numeric keysym';

/** @type {PlatformRules} */
const MACOS = {
  modifierAliases: aliases({
    ...SHARED_MODIFIERS,
    cmd: ['cmd', 'command', 'meta', 'super', 'win', 'cmdorctrl', 'commandorcontrol'],
  }),
  // the Mac helper sends delete and backspace as the same key
  keyAliases: { ...SHARED_KEYS, backspace: 'delete' },
  blocked: [
    { modifiers: ['cmd', 'ctrl'], keys: ['q'], effect: 'lock the screen' },
    { modifiers: ['cmd', 'shift'], keys: ['q'], effect: 'log out' },
    {
      modifiers: ['cmd', 'alt'],
      keys: ['escape'],
      effect: 'force quit an app',
    },
    {
      modifiers: ['cmd', 'shift'],
      keys: ['delete'],
      effect: 'empty the Trash',
    },
    { modifiers: ['cmd'], keys: ['q'], effect: 'quit the app' },
  ],
};

/** @type {PlatformRules} */
const WINDOWS = {
  // native/windows-helper/src/Core/Keys.cs: cmd is Ctrl, win/super/meta the Windows key
  modifierAliases: aliases({
    ...SHARED_MODIFIERS,
    ctrl: [...SHARED_MODIFIERS.ctrl, 'cmd', 'command', 'cmdorctrl', 'commandorcontrol'],
    win: ['win', 'super', 'meta'],
  }),
  keyAliases: SHARED_KEYS,
  // ctrl+alt+delete is absent: Windows never honors a synthesized secure attention sequence
  blocked: [
    { modifiers: ['alt'], keys: ['f4'], effect: 'close the app' },
    { modifiers: ['win'], keys: ['l'], effect: 'lock Windows' },
    {
      modifiers: ['ctrl', 'shift'],
      keys: ['escape'],
      effect: 'open Task Manager',
    },
  ],
};

/** @type {PlatformRules} */
const LINUX = {
  modifierAliases: aliases({
    ...SHARED_MODIFIERS,
    ctrl: [...SHARED_MODIFIERS.ctrl, 'cmdorctrl', 'commandorcontrol'],
    // xdotool sends Meta_L, which default XKB layouts put on the Alt modifier
    alt: [...SHARED_MODIFIERS.alt, 'meta'],
    super: ['super', 'win', 'cmd', 'command'],
  }),
  // X11 names F11 and F12 L1 and L2 too
  keyAliases: { ...SHARED_KEYS, l1: 'f11', l2: 'f12', forwarddelete: 'delete' },
  // Xlib and GDK resolve 0x/U hex keysyms and drop an optional XF86 prefix; xdotool reads any other token starting
  // with a digit as a raw keycode
  canonicalKey: (key) => (/^(\d[\s\S]+|u[0-9a-f]+)$/.test(key) ? NUMERIC_KEYSYM : key.replace(/^xf86_?/, '')),
  blocked: [
    {
      modifiers: [],
      keys: [NUMERIC_KEYSYM],
      effect: 'send a raw keycode that computer use cannot check',
    },
    {
      modifiers: [],
      keys: ['poweroff', 'powerdown', 'logoff', 'sleep', 'suspend', 'hibernate', 'standby'],
      effect: 'power off, suspend or log out',
    },
    { modifiers: [], keys: ['screensaver'], effect: 'lock the screen' },
    {
      modifiers: [],
      keys: FKEYS.map((_, i) => `switch_vt_${i + 1}`),
      effect: 'switch to another virtual terminal',
    },
    { modifiers: [], keys: ['terminate_server'], effect: 'end the X session' },
    {
      modifiers: ['ctrl', 'alt'],
      keys: ['delete'],
      effect: 'open the log out dialog',
    },
    {
      modifiers: ['ctrl', 'alt'],
      keys: ['backspace'],
      effect: 'end the X session',
    },
    {
      modifiers: ['ctrl', 'alt'],
      keys: FKEYS,
      effect: 'switch to another virtual terminal',
    },
    { modifiers: ['ctrl', 'alt'], keys: ['l'], effect: 'lock the screen' },
    { modifiers: ['super'], keys: ['l'], effect: 'lock the screen' },
    { modifiers: ['alt'], keys: ['f4'], effect: 'close the window' },
    { modifiers: ['ctrl'], keys: ['q'], effect: 'quit the app' },
  ],
};

const rulesFor = (platform) => (platform === 'darwin' ? MACOS : platform === 'win32' ? WINDOWS : LINUX);

function match(rules, combo) {
  const parts = combo === '+' ? ['+'] : combo.split('+');
  const modifiers = new Set();
  let key = '';
  for (const part of parts) {
    const name = part.trim().toLowerCase();
    const flat = name.replace(/[\s_-]/g, '');
    if (Object.hasOwn(rules.modifierAliases, flat)) modifiers.add(rules.modifierAliases[flat]);
    else {
      const aliased = Object.hasOwn(rules.keyAliases, name) ? rules.keyAliases[name] : name;
      key = rules.canonicalKey ? rules.canonicalKey(aliased) : aliased;
    }
  }
  // extra modifiers still match: cmd+alt+shift+q logs out just like cmd+shift+q
  return rules.blocked.find((c) => c.keys.includes(key) && c.modifiers.every((m) => modifiers.has(m))) ?? null;
}

/**
 * What one combination would do when computer use refuses it by default, or null. The platform's own rules are read
 * first, then the Mac's, whose names the tools and models use on every system.
 * @param {unknown} combo "cmd+q", "Super_L+l"
 * @param {string} [platform]
 * @returns {{ combo: string, effect: string } | null}
 */
function blockedCombo(combo, platform = process.platform) {
  const text = String(combo ?? '');
  const hit = match(rulesFor(platform), text) ?? (platform === 'darwin' ? null : match(MACOS, text));
  return hit ? { combo: text.trim(), effect: hit.effect } : null;
}

/**
 * Whether a key text holds anything but printable ASCII and plain white space. Every key name is ASCII, and a helper
 * may trim what this module reads as part of a name (the Mac's trims a zero-width space: "cmd\u200b+q" is Cmd+Q),
 * so such a text is refused whole rather than judged.
 * @param {unknown} text
 */
const unreadableKeys = (text) => /[^\t\n\r\x20-\x7e]/.test(String(text ?? ''));
const UNREADABLE_KEYS = 'Key names are plain ASCII, e.g. "cmd+a" or "Return"; this one holds other or invisible characters.';

/** Menu items that do what a blocked shortcut does, by their English titles; `appleOnly`: only in the Apple menu. */
const MENU_ITEMS = [
  { title: /^force quit\b/i, effect: 'force quit an app' },
  { title: /^quit\b/i, effect: 'quit the app' },
  { title: /^log out\b/i, effect: 'log out', appleOnly: true },
  { title: /^lock screen\b/i, effect: 'lock the screen' },
  { title: /^(shut down|restart)\b/i, effect: 'shut down or restart the Mac', appleOnly: true },
];

/**
 * A title read at least as loosely as the helper matches it (normalizeMenuTitle in HelperCore/AppScoped.swift trims
 * invisible characters and lowercases Unicode), so a look-alike spelling can't slip past.
 * @param {unknown} title
 */
const menuTitle = (title) =>
  String(title ?? '')
    .normalize('NFKC')
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .trim()
    .toLowerCase();

/**
 * What a menu item (its path of titles) would do when computer use refuses it by default, or null.
 * @param {string[]} path
 * @returns {string | null}
 */
function blockedMenuItem(path) {
  const title = menuTitle(path.at(-1));
  const apple = /^(apple|\uf8ff)$/i.test(menuTitle(path[0]));
  return MENU_ITEMS.find((i) => i.title.test(title) && (!i.appleOnly || apple))?.effect ?? null;
}

/** The combinations a key text names, as written ("cmd + q  Return" -> ["cmd+q", "Return"]). */
const writtenCombos = (text) =>
  String(text ?? '')
    .replace(/\s*\+\s*/g, '+')
    .split(/\s+/)
    .filter(Boolean);

/** The first combination of a key text that is refused by default, or null. */
function blockedInText(text, platform = process.platform) {
  for (const combo of writtenCombos(text)) {
    const hit = blockedCombo(combo, platform);
    if (hit) return hit;
  }
  return null;
}

module.exports = { blockedCombo, blockedInText, writtenCombos, blockedMenuItem, unreadableKeys, UNREADABLE_KEYS };
