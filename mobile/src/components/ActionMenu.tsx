// A short menu of actions on something held (a message's Copy and Select Text, a link's Open and Copy link): the system's own menu, beside it, on iOS (the action sheet on an iOS or in a build without), a sheet of rows at the bottom elsewhere.
import { useSyncExternalStore } from 'react';
import { ActionSheetIOS, Modal, Platform, Text, useColorScheme, View, type ViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Tap } from '../ui/ds/Tap';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { MENU_SCRIM, radii } from '../ui/ds/tokens';
import { Group, GroupItem } from './Grouped';
import { useReducedMotionEnabled } from '../ui/ds/useReducedMotion';
import { touchedAt } from '../lastTouch';
import { haptic } from '../motion';
import { CANNOT, openHeldMenu } from '../platform/heldMenu';

/** `icon` is an SF Symbol; the action sheet and the rows elsewhere show the words alone. */
export type MenuAction = { label: string; icon: string; run: () => void };
export type ActionMenuOptions = {
  /** a grey line above the actions: what they act on (a link's address) */
  title?: string;
  actions: MenuAction[];
  /** the word for leaving without a choice */
  cancel: string;
  /** what is held, for the menu to stand beside; without it the menu stands where the finger is */
  held?: ViewInstance | null;
};

let shown: ActionMenuOptions | null = null;
const listeners = new Set<() => void>();
const set = (next: ActionMenuOptions | null) => {
  shown = next;
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

const showSheet = (options: ActionMenuOptions) =>
  ActionSheetIOS.showActionSheetWithOptions(
    { title: options.title, options: [...options.actions.map((a) => a.label), options.cancel], cancelButtonIndex: options.actions.length },
    (index) => options.actions[index]?.run(),
  );

/** Asks which action to take. One menu at a time: a second call replaces the first. */
export function showActionMenu(options: ActionMenuOptions) {
  if (Platform.OS !== 'ios') return set(options);
  const finger = touchedAt();
  const opened =
    finger &&
    openHeldMenu(
      options.held ?? null,
      finger,
      options.title ?? '',
      options.actions.map(({ label, icon }) => ({ title: label, icon })),
    );
  if (!opened) return showSheet(options);
  haptic.menu();
  opened.then(
    (place) => (place === CANNOT ? showSheet(options) : options.actions[place]?.run()),
    () => showSheet(options),
  );
}

/** The menu waiting off iOS, or null: what the host draws. */
export const shownActionMenu = (): ActionMenuOptions | null => shown;
/** Leaves the open menu without a choice. */
export const closeActionMenu = () => set(null);

/** Where the menu is drawn off iOS; mounted once, over every screen. The scrim, Cancel and the hardware back leave it. */
export function ActionMenuHost() {
  const theme = useTheme();
  const dark = useColorScheme() === 'dark';
  const reduce = useReducedMotionEnabled();
  const { bottom } = useSafeAreaInsets();
  const menu = useSyncExternalStore(subscribe, () => shown);
  if (!menu) return null;
  const close = closeActionMenu;
  return (
    <Modal visible transparent statusBarTranslucent animationType={reduce ? 'none' : 'fade'} onRequestClose={close}>
      <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: MENU_SCRIM[dark ? 'dark' : 'light'] }}>
        <Tap
          feel="none"
          accessibilityRole="button"
          accessibilityLabel={menu.cancel}
          onPress={close}
          style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
        />
        <View
          accessibilityViewIsModal
          style={{
            marginHorizontal: 8,
            marginBottom: 8 + bottom,
            borderRadius: radii.popover,
            backgroundColor: theme.bg,
            paddingHorizontal: 16,
            paddingTop: 16,
          }}
        >
          {!!menu.title && (
            <Text numberOfLines={2} style={{ ...typo.footnote, color: theme.ink2, paddingHorizontal: 16, paddingBottom: 12 }}>
              {menu.title}
            </Text>
          )}
          <Group>
            {menu.actions.map((action) => (
              <GroupItem
                key={action.label}
                title={action.label}
                onPress={() => {
                  // closed first: an action that opens its own sheet (Select Text) is not drawn under this one
                  close();
                  action.run();
                }}
              />
            ))}
          </Group>
        </View>
      </View>
    </Modal>
  );
}
