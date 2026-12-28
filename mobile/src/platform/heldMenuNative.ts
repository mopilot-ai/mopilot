// Puts the native menu of something held (mopilot-chat-surface) in place at launch; a build without it keeps the action sheet.
import { requireNativeModule } from 'expo';
import { findNodeHandle } from 'react-native';
import { setHeldMenu, type Finger, type HeldItem } from './heldMenu';

type Native = { openMenu?: (tag: number, finger: Finger, floor: number, title: string, items: HeldItem[]) => Promise<number> };

try {
  const module = requireNativeModule('MoPilotChatSurface') as Native;
  // by its tag, so that the native part reads where the view stands: a place measured here may be from before the list's own last move
  if (typeof module.openMenu === 'function') setHeldMenu((view, ...rest) => module.openMenu!((view && findNodeHandle(view)) ?? 0, ...rest));
} catch {
  // no such module in this build
}
