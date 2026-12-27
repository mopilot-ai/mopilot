// A global hotkey (an Electron accelerator such as Control+Shift+K, as Settings records it) written in the shortcut glyphs the app shows.

/** "Control+Alt+Shift+Command+K" as "⌃⌥⇧⌘K"; the modifiers come in that order, whichever the accelerator named first. */
export function hotkeyGlyphs(accelerator: string): string {
  const cut = accelerator.lastIndexOf('+');
  const parts = accelerator.slice(0, Math.max(cut, 0)).split('+');
  const key = accelerator.slice(cut + 1);
  const mods = [
    ['Control', '⌃'],
    ['Alt', '⌥'],
    ['Shift', '⇧'],
    ['Command', '⌘'],
  ] as const;
  return (
    mods
      .filter(([name]) => parts.includes(name))
      .map(([, glyph]) => glyph)
      .join('') + key
  );
}
