// A chat's ⋯ for the header's glass: on iOS the system menu anchored to it (icons, sections, a red Archive, entries the Mac cannot do greyed), a small list under it elsewhere, over the page (MenuPopover).
import { Platform, Text, View } from 'react-native';
import { GLASS_SIZE } from '../ui/ds/Glass';
import { Tap } from '../ui/ds/Tap';
import type { SFSymbol } from 'expo-symbols';
import { Button as Entry, Host, Image, Menu, Section, Text as Words } from '@expo/ui/swift-ui';
import { accessibilityLabel, disabled as off } from '@expo/ui/swift-ui/modifiers';
import { SystemMenuIcon } from '../ui/ds/SystemMenuIcon';
import { useTheme } from '../theme';
import { Icon } from './Icon';
import { typo } from '../typography';
import { MENU_SHADOW } from '../ui/ds/tokens';
import { MenuPopover, useMenuPopover } from './MenuPopover';

export type ChatMenuItem = {
  label: string;
  /** What stands now (the permission, how much changed): a second line. */
  detail?: string;
  icon: SFSymbol;
  onPress: () => void;
  /** greyed out: the Mac cannot do it */
  disabled?: boolean;
  /** red, as Archive is */
  destructive?: boolean;
};

/** One group of entries; `title` is the small grey line above it (what the entries under it need). */
export type ChatMenuSection = { title?: string; items: ChatMenuItem[] };

/** The menu in sections (a rule between them), as the baseline's ⋯ groups Changes and Terminal, then the chat's settings, then Archive. */
export function ChatMenu({ sections }: { sections: ChatMenuSection[] }) {
  const theme = useTheme();
  const menu = useMenuPopover();
  if (Platform.OS === 'ios')
    return (
      // the SwiftUI content centred in its box (a host anchors it top-leading by default)
      <Host alignment="center" style={{ width: GLASS_SIZE, height: GLASS_SIZE }}>
        <Menu label={<SystemMenuIcon name="ellipsis" />} modifiers={[accessibilityLabel('Chat menu')]}>
          {sections.map((section) => (
            <Section key={section.items.map((item) => item.label).join()} title={section.title}>
              {section.items.map((item) => (
                <Entry
                  key={item.label}
                  role={item.destructive ? 'destructive' : 'default'}
                  modifiers={item.disabled ? [off(true)] : undefined}
                  onPress={item.onPress}
                >
                  <>
                    <Words>{item.label}</Words>
                    {!!item.detail && <Words>{item.detail}</Words>}
                    <Image systemName={item.icon} />
                  </>
                </Entry>
              ))}
            </Section>
          ))}
        </Menu>
      </Host>
    );
  return (
    <View ref={menu.anchor} collapsable={false}>
      <Tap
        accessibilityRole="button"
        accessibilityLabel="Chat menu"
        accessibilityState={{ expanded: !!menu.place }}
        onPress={menu.toggle}
        style={{ width: GLASS_SIZE, height: GLASS_SIZE, alignItems: 'center', justifyContent: 'center' }}
      >
        <Icon name="ellipsis" glyph="⋯" size={20} />
      </Tap>
      <MenuPopover
        place={menu.place}
        close={menu.close}
        style={{
          minWidth: 240,
          borderRadius: 24,
          backgroundColor: theme.surface,
          borderWidth: 1,
          borderColor: theme.glassLine,
          overflow: 'hidden',
          boxShadow: MENU_SHADOW,
        }}
      >
        {sections.map((section, i) => (
          <View
            key={section.items.map((item) => item.label).join()}
            style={i > 0 ? { borderTopWidth: 8, borderTopColor: theme.sunken } : undefined}
          >
            {!!section.title && (
              <Text style={{ ...typo.footnote, color: theme.ink2, paddingHorizontal: 16, paddingTop: 10 }}>{section.title}</Text>
            )}
            {section.items.map((item) => (
              <Tap
                key={item.label}
                accessibilityRole="menuitem"
                accessibilityLabel={[item.label, item.detail].filter(Boolean).join(', ')}
                accessibilityState={{ disabled: !!item.disabled }}
                disabled={item.disabled}
                onPress={() => {
                  menu.close();
                  item.onPress();
                }}
                style={[
                  { minHeight: 46, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16 },
                  item.disabled && { opacity: 0.4 },
                ]}
              >
                <View style={{ flex: 1 }}>
                  <Text style={{ ...typo.body, color: item.destructive ? theme.bad : theme.ink }}>{item.label}</Text>
                  {!!item.detail && <Text style={{ ...typo.footnote, color: theme.ink2 }}>{item.detail}</Text>}
                </View>
                <Icon name={item.icon} glyph="" size={18} color={item.destructive ? theme.bad : theme.ink} />
              </Tap>
            ))}
          </View>
        ))}
      </MenuPopover>
    </View>
  );
}
