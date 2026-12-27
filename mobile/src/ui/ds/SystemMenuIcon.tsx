// The icon of a button that opens a system menu. SwiftUI answers only where the label is drawn (three dots are 22 by 8 points), so the icon is given the whole square a finger expects.
import { Image } from '@expo/ui/swift-ui';
import { contentShape, frame, shapes } from '@expo/ui/swift-ui/modifiers';
import type { SFSymbol } from 'expo-symbols';
import { useTheme } from '../../theme';
import { GLASS_SIZE } from './Glass';

const square = [frame({ width: GLASS_SIZE, height: GLASS_SIZE }), contentShape(shapes.rectangle())];

export function SystemMenuIcon({ name, size = 20 }: { name: SFSymbol; size?: number }) {
  return <Image systemName={name} size={size} color={useTheme().ink} modifiers={square} />;
}
