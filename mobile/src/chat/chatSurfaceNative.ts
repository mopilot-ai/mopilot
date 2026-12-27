// Finds the chat surface's native views (surface, keyboard dock, mark) once, and none when the build has no such module (Android, tests).
import { requireNativeModule, requireNativeView } from 'expo';
import type { ComponentType, Ref } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';

/** What the surface tells JavaScript, only when it changes. */
/** The surface's own mode comes with it, so the page mirrors it and guesses nothing. */
export type ChatState = { following: boolean; away: boolean; mode: 'following' | 'pinned' | 'free' };

/** The surface's functions, on its ref. `pin` may come before the row's mark is mounted: native waits for it (a second at most). */
export type SurfaceHandle = {
  pin: (id: string) => Promise<void>;
  toEnd: () => Promise<void>;
  /** A jump from outside (Find, a quote, MoMo's card focus), `y` in the list's own coordinates: leaves following in the same call. */
  scrollTo: (y: number) => Promise<void>;
};

export type SurfaceProps = {
  chat: string;
  topInset: number;
  gap?: number;
  streaming: boolean;
  enabled?: boolean;
  onState?: (event: { nativeEvent: ChatState }) => void;
  onSettled?: () => void;
  style?: StyleProp<ViewStyle>;
  ref?: Ref<SurfaceHandle>;
  children?: React.ReactNode;
};
export type DockProps = {
  /** `focus` (default): lifts only for a field inside the surface or the dock; `always`: for any keyboard that covers it (a sheet's bar whose field is elsewhere). */
  scope?: 'focus' | 'always';
  /** The dock floats: a touch on none of what it holds is the list's. */
  pointerEvents?: 'box-none';
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
};
export type MarkProps = { markId: string };

export type NativeChatSurface = {
  Surface: ComponentType<SurfaceProps>;
  Dock: ComponentType<DockProps>;
  Mark: ComponentType<MarkProps>;
};

const MODULE = 'MoPilotChatSurface';
let found: NativeChatSurface | null | undefined;

function load(): NativeChatSurface | null {
  try {
    requireNativeModule(MODULE);
    return {
      Surface: requireNativeView(MODULE, 'ChatSurfaceView') as ComponentType<SurfaceProps>,
      Dock: requireNativeView(MODULE, 'KeyboardDockView') as ComponentType<DockProps>,
      Mark: requireNativeView(MODULE, 'ChatMarkView') as ComponentType<MarkProps>,
    };
  } catch {
    return null;
  }
}

/** The native views, or null when this build has none (looked for on first use). */
export function nativeChatSurface(): NativeChatSurface | null {
  if (found === undefined) found = load();
  return found;
}

/** For tests and previews: put these views in place of the real ones (null: none). */
export function setNativeChatSurface(value: NativeChatSurface | null | undefined): void {
  found = value;
}
