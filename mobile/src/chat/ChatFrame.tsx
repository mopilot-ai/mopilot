// Draws the chat page's tree for either scroll path: the native surface with the list full height and everything that rides on the keyboard in its dock, or today's column on platforms without it.
import { type ReactNode, useRef, useSyncExternalStore } from 'react';
import { ScrollView, type ScrollViewProps, View } from 'react-native';
import { COMPOSER_FOOT } from '../components/Composer';
import { DockOverlays, FollowOverlays } from '../components/FollowOverlays';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FADE_BELOW_CONTROLS, FadeGradient } from '../ui/ds/Fade';
import { ChatSurface, KeyboardDock } from './ChatSurface';
import { ChatTop, useTopInset } from './ChatTop';
import type { ChatScroll } from './useChatScroll';
import { useFieldInSight } from './useFieldInSight';
import { SURFACE_GAP } from './useSurfaceScroll';

/** The composer's foot above the screen's edge at rest: over the home indicator, or this far up where there is none (as Chats' own capsule stands). */
const FOOT = 14;

/** The list's anchoring mode: the surface decides when it changes, and only the list is drawn again. */
export function useMvcp(scroll: ChatScroll): boolean {
  return useSyncExternalStore(scroll.mvcp.subscribe, scroll.mvcp.get);
}

/** Whether older rows may join above the reader: not while a sent message is pinned (they would push it down), and again once the reader leaves it. */
export function useHolds(scroll: ChatScroll): boolean {
  const pinned = useSyncExternalStore(scroll.pinned.subscribe, scroll.pinned.get);
  return scroll.holds && !pinned;
}

export function ChatFrame({
  scroll,
  chat,
  streaming,
  ready,
  header,
  top,
  list,
  dock,
  findOpen,
}: {
  scroll: ChatScroll;
  chat: string;
  streaming: boolean;
  /** The chat has rows: the jump disc may show. */
  ready: boolean;
  /** The header, or the Find bar in its place. */
  header: ReactNode;
  /** What the chat has to say under the header: an error, what it waits for. */
  top: ReactNode;
  /** The ScrollView. */
  list: ReactNode;
  /** The running line, the update card and the docked composer. */
  dock: ReactNode;
  /** The Find bar is open: its field's keyboard lifts the dock too. */
  findOpen: boolean;
}) {
  const insets = useSafeAreaInsets();
  // what stays free under the dock, whose composer keeps its own 8 pt: over the keyboard those are all there is
  const rise = Math.max(insets.bottom, FOOT - COMPOSER_FOOT);
  const size = useTopInset();
  const controller = scroll.controller;
  const docked = useRef(0);
  const typing = useFieldInSight(controller ? scroll.ref : null, size.inset, docked, scroll.holdsPin);
  if (!controller) {
    return (
      <>
        <View style={{ paddingTop: insets.top }}>{header}</View>
        {top}
        <View style={{ flex: 1 }}>
          {list}
          <FollowOverlays scroller={scroll.scroller as never} away={scroll.awayStore} ready={ready} jump={scroll.jump} />
        </View>
        <View style={{ paddingBottom: rise }}>{dock}</View>
      </>
    );
  }
  return (
    // the header is in front of the list only: without a group of its own its zIndex put it in front of the page's sheets too
    <View style={{ flex: 1, isolation: 'isolate' }}>
      {/* before the list, so VoiceOver reads the header first; it is drawn over it */}
      <ChatTop size={size} scroller={scroll.ref} header={header}>
        {top}
      </ChatTop>
      <ChatSurface
        controller={controller}
        chat={chat}
        topInset={size.inset}
        gap={SURFACE_GAP + rise}
        streaming={streaming}
        style={{ flex: 1 }}
      >
        {list}
        <KeyboardDock scope={findOpen ? 'always' : 'focus'} style={{ position: 'absolute', left: 0, right: 0, bottom: rise }}>
          {/* the text starts to go a little above what stands here, is all but gone behind it and gone under it, as on Claude's own chat; over the keyboard it goes on behind the keys */}
          <FadeGradient edge="bottom" size={0} peak={1} style={{ top: -FADE_BELOW_CONTROLS, bottom: -rise, height: 'auto' }} />
          <DockOverlays away={scroll.awayStore} ready={ready && !typing} jump={scroll.jump} />
          {/* the whole dock is what the surface reads natively and the page logic reads here */}
          <View
            pointerEvents="box-none"
            onLayout={(event) => {
              docked.current = event.nativeEvent.layout.height;
              scroll.setDock(docked.current + rise);
            }}
          >
            {dock}
          </View>
        </KeyboardDock>
      </ChatSurface>
    </View>
  );
}

/** The chat's list: React Native's own ScrollView with the scroll path's props; its anchoring mode is the one thing drawn again when the mode changes. */
export function ChatList({ scroll, children, ...props }: { scroll: ChatScroll; children?: ReactNode } & ScrollViewProps) {
  const anchored = useMvcp(scroll);
  return (
    <ScrollView
      ref={scroll.ref}
      {...scroll.scrollProps}
      {...props}
      // a page joined above keeps the row being read where it is; the control above the rows (with its error) is the first child. Off is null and never
      // left out (patches/react-native): left out, the touch that turns it on, the first one after a message was sent, would press nothing
      maintainVisibleContentPosition={(anchored ? { minIndexForVisible: 1 } : null) as never}
    >
      {children}
    </ScrollView>
  );
}
