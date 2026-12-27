// The chat's native surface for React Native: the list stays React Native's own, full height; the surface, the keyboard dock and the row mark are native, and a build without them draws plain views.
import { Fragment } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { nativeChatSurface } from './chatSurfaceNative';
import type { ChatSurfaceController } from './useChatSurface';

type SurfaceProps = {
  /** From `useChatSurface`. */
  controller: ChatSurfaceController;
  chat: string;
  /** The height of the header the content passes under. */
  topInset: number;
  /** The space between the last row and the dock (16 by default). */
  gap?: number;
  /** A turn is running: growth glides. */
  streaming: boolean;
  enabled?: boolean;
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
};

/** Holds the chat's list (as its child) and owns its insets and offset when the native surface exists; a plain view when it does not. */
export function ChatSurface({ controller, chat, topInset, gap, streaming, enabled = true, style, children }: SurfaceProps) {
  const native = nativeChatSurface();
  if (!native) return <View style={style}>{children}</View>;
  const { Surface } = native;
  return (
    <Surface
      ref={controller.surface.ref}
      chat={chat}
      topInset={topInset}
      gap={gap}
      streaming={streaming}
      enabled={enabled}
      onState={controller.surface.onState}
      onSettled={controller.surface.onSettled}
      style={style}
    >
      {children}
    </Surface>
  );
}

/** Everything that rides on the keyboard (composer, running line, jump disc): lifted natively, in the keyboard's own animation. It floats over the list, so a touch beside what it draws is the list's. Plain without the module. */
export function KeyboardDock({
  scope,
  style,
  children,
}: {
  scope?: 'focus' | 'always';
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
}) {
  const native = nativeChatSurface();
  if (!native)
    return (
      <View pointerEvents="box-none" style={style}>
        {children}
      </View>
    );
  const { Dock } = native;
  return (
    <Dock scope={scope} pointerEvents="box-none" style={style}>
      {children}
    </Dock>
  );
}

/** "This row is message `id`": zero size, put inside the row. The same id may come in several bubbles in turn (outbox, pending, record). */
export function ChatMark({ id }: { id: string }) {
  const native = nativeChatSurface();
  if (!native) return <Fragment />;
  const { Mark } = native;
  return <Mark markId={id} />;
}
