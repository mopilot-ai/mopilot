// Shows the screen stack natively: iOS push and pop, the edge swipe back, and page sheets pulled down to close.
import type { ReactNode } from 'react';
import { useRef } from 'react';
import { Platform } from 'react-native';
import { ScreenStack, ScreenStackItem } from 'react-native-screens';
import { OutsideFrame, useFrontChat } from '../chat/keyboardOwner';
import { useCovering } from '../frontPage';
import { useTheme } from '../theme';
import { useScreenInsets } from './ui';
import type { Route } from '../stack';
import { beginTransition, endTransition } from '../transition';

/**
 * `popped` runs when the system took a screen away (a swipe back, a sheet pulled down), so the app's state follows.
 * It runs only for a route that is still the one on screen: a dismissal reported after the app already moved on (a
 * screen it closed itself, then another opened) must not close what is open now.
 */
/** New chat, its Starting page and adding a computer are full pages of the first-run frames, not cards over the list. */
const FULL_PAGES = new Set<Route['kind']>(['newChat', 'pairing']);
/** These keep clear of the status bar and home indicator themselves: New chat's sheets need the whole screen under their scrim, and a chat's text passes under its header and its composer to the screen's edges. */
const OWN_INSETS = new Set<Route['kind']>(['newChat', 'chat']);

export function NativeStack({
  routes,
  render,
  popped,
}: {
  routes: Route[];
  render: (route: Route) => ReactNode;
  popped: (route: Route) => void;
}) {
  useFrontChat(routes.at(-1));
  useCovering(routes.length > 1);
  const colors = useTheme();
  const insets = useScreenInsets();
  const current = useRef(routes);
  // said while rendering, so it is known before the new screen's own effects ask whether to wait
  if (routes.length > current.current.length) beginTransition();
  current.current = routes;
  const dismissed = (route: Route) => {
    if (current.current.some((open) => open.key === route.key)) popped(route);
  };
  return (
    <ScreenStack style={{ flex: 1 }}>
      {routes.map((route) => (
        <ScreenStackItem
          key={route.key}
          screenId={route.key}
          // every screen draws its own bar for now; the system still animates the push and the swipe back
          headerConfig={{ hidden: true }}
          // a sheet is iOS's page sheet (a card over the list, pulled down to close). Not formSheet: that lays its content
          // out with no height of its own, and on iOS 27 New chat's scroll view then covered the sheet's Cancel and title
          stackPresentation={FULL_PAGES.has(route.kind) ? 'fullScreenModal' : route.sheet ? 'modal' : 'push'}
          // a pushed screen keeps clear of the status bar and home indicator; Chats draws under them for its drawer and keeps
          // clear itself, and an iOS page sheet starts below the status bar already, a full page does not (Android shows a sheet full screen)
          contentStyle={[
            { flex: 1, backgroundColor: colors.bg },
            route.kind !== 'home' &&
              !OWN_INSETS.has(route.kind) &&
              (!route.sheet || Platform.OS === 'android' || FULL_PAGES.has(route.kind)) &&
              insets,
          ]}
          onDismissed={() => dismissed(route)}
          onAppear={endTransition}
        >
          <OutsideFrame.Provider value={!!route.sheet}>{render(route)}</OutsideFrame.Provider>
        </ScreenStackItem>
      ))}
    </ScreenStack>
  );
}
