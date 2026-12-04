// The few icons the copied composer files draw, under the names they import, drawn as SF Symbols with a text glyph where the platform has none (plan R6, D12).
import { Icon } from '../../components/Icon';

type IconProps = { size?: number; color?: string; strokeWidth?: number; style?: unknown };
const symbol =
  (name: Parameters<typeof Icon>[0]['name'], glyph: string) =>
  ({ size = 18, color }: IconProps) => <Icon name={name} glyph={glyph} size={size} color={color} />;

export const ArrowUp = symbol('arrow.up', '↑');
export const Square = symbol('stop.fill', '■');
export const FileText = symbol('doc.text', '▤');
export const Package = symbol('shippingbox', '▣');
export const Terminal = symbol('terminal', '>_');
export const Plus = symbol('plus', '+');
export const Mic = symbol('mic', '🎤');
export const X = symbol('xmark', '×');
export const Pencil = symbol('pencil', '✎');
export const Trash = symbol('trash', '🗑');
export const Camera = symbol('camera', '📷');
export const Image = symbol('photo', '🖼');
export const Check = symbol('checkmark', '✓');
export const Chevron = symbol('chevron.right', '›');
export const Chat = symbol('bubble.left', '💬');
export const Clock = symbol('clock', '◷');
export const Alert = symbol('exclamationmark.circle', '!');
