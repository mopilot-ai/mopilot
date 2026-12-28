// The Material Symbol drawn for each SF Symbol the phone uses, on a platform without SF Symbols (Android, the web preview).
import type { AndroidSymbol, SFSymbol } from 'expo-symbols';

/**
 * A symbol missing here keeps its text glyph: the small state dots and the stop square (`GLYPH_ONLY`) are filled shapes, and
 * the Material Symbols face the app ships is the outlined one. tests/phoneMaterialSymbols.test.ts fails for a symbol the
 * app draws that is in neither list.
 */
export const MATERIAL_SYMBOL: Partial<Record<SFSymbol, AndroidSymbol>> = {
  'apple.terminal': 'terminal',
  archivebox: 'inventory_2',
  'arrow.clockwise': 'refresh',
  'arrow.down': 'arrow_downward',
  'arrow.left.arrow.right': 'swap_horiz',
  'arrowshape.turn.up.left': 'reply',
  'arrow.triangle.branch': 'fork_right',
  'arrow.up': 'arrow_upward',
  bell: 'notifications',
  'bubble.left': 'chat_bubble',
  'bubble.left.and.bubble.right': 'forum',
  calendar: 'calendar_today',
  camera: 'photo_camera',
  'character.cursor.ibeam': 'text_select_start',
  checklist: 'checklist',
  checkmark: 'check',
  'checkmark.shield': 'verified_user',
  'chevron.down': 'keyboard_arrow_down',
  'chevron.left': 'chevron_left',
  'chevron.left.forwardslash.chevron.right': 'code',
  'chevron.right': 'chevron_right',
  'chevron.up': 'keyboard_arrow_up',
  'circle.dotted': 'progress_activity',
  clock: 'schedule',
  cpu: 'memory',
  desktopcomputer: 'desktop_windows',
  doc: 'draft',
  'doc.badge.plus': 'note_add',
  'doc.on.doc': 'content_copy',
  'doc.text': 'description',
  ellipsis: 'more_horiz',
  'ellipsis.circle': 'pending',
  envelope: 'mail',
  'exclamationmark.circle': 'error',
  'exclamationmark.shield': 'gpp_maybe',
  'exclamationmark.triangle': 'warning',
  folder: 'folder',
  globe: 'language',
  'hand.raised': 'front_hand',
  'info.circle': 'info',
  'iphone.radiowaves.left.and.right': 'phonelink_ring',
  'keyboard.chevron.compact.down': 'keyboard_hide',
  laptopcomputer: 'laptop_mac',
  'laptopcomputer.slash': 'phonelink_off',
  'line.3.horizontal': 'menu',
  link: 'link',
  lock: 'lock',
  magnifyingglass: 'search',
  mic: 'mic',
  'pause.circle': 'pause_circle',
  paperclip: 'attach_file',
  pencil: 'edit',
  'person.2': 'group',
  photo: 'image',
  'photo.on.rectangle': 'photo_library',
  pin: 'keep',
  'pin.slash': 'keep_off',
  plus: 'add',
  'plus.forwardslash.minus': 'difference',
  'quote.opening': 'format_quote',
  safari: 'open_in_browser',
  'server.rack': 'dns',
  shippingbox: 'package_2',
  sparkles: 'auto_awesome',
  'slider.horizontal.3': 'tune',
  'square.and.pencil': 'edit_square',
  'sun.max': 'light_mode',
  tablecells: 'table',
  terminal: 'terminal',
  'text.document': 'article',
  'text.quote': 'format_quote',
  trash: 'delete',
  video: 'videocam',
  'wrench.and.screwdriver': 'build',
  xmark: 'close',
};

/** Symbols that stay a text glyph off iOS on purpose: small filled shapes the outlined face has no match for. */
export const GLYPH_ONLY: readonly SFSymbol[] = ['circle', 'circle.fill', 'stop.fill'];

/** What `SymbolView` takes as its name: the SF Symbol for iOS, and its Material Symbol for Android and the web when there is one. */
export function symbolName(name: SFSymbol): SFSymbol | { ios: SFSymbol; android: AndroidSymbol; web: AndroidSymbol } {
  const material = MATERIAL_SYMBOL[name];
  return material ? { ios: name, android: material, web: material } : name;
}
