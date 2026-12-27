// The view menu of the Chats header: a system menu from a glyph in the header capsule, with By project and By state and, with two or more computers, the computer filter; the chosen items show a check mark.
import { Platform } from 'react-native';
import { Host, Menu, Section, Toggle } from '@expo/ui/swift-ui';
import { accessibilityLabel } from '@expo/ui/swift-ui/modifiers';
import { GLASS_SIZE } from '../ui/ds/Glass';
import { useTranslation } from '../ui/i18n';
import { Tap } from '../ui/ds/Tap';
import { SystemMenuIcon } from '../ui/ds/SystemMenuIcon';
import { useTheme } from '../theme';
import { HOME_LAYOUTS, type HomeLayout } from '../homeLayout';
import { Icon } from './Icon';

/** What the menu shows and does; the home keeps the choices (the layout on the phone, the filter for the session). */
export type HomeView = {
  layout: HomeLayout;
  chooseLayout: (next: HomeLayout) => void;
  /** Present with two or more computers. */
  computers?: { id: string; name: string }[];
  computer: string | null;
  chooseComputer: (id: string | null) => void;
};

const LAYOUT_KEY: Record<HomeLayout, string> = { project: 'homeList.byProject', state: 'homeList.byState' };

export function ViewMenu({ view }: { view: HomeView }) {
  const theme = useTheme();
  const { t } = useTranslation();
  const label = t('homeList.view');
  if (Platform.OS !== 'ios')
    // no system menu here: a tap changes the layout
    return (
      <Tap
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => view.chooseLayout(view.layout === 'project' ? 'state' : 'project')}
        style={{ width: GLASS_SIZE, height: GLASS_SIZE, alignItems: 'center', justifyContent: 'center' }}
      >
        <Icon name="slider.horizontal.3" glyph="≡" size={20} color={theme.ink} />
      </Tap>
    );
  return (
    <Host alignment="center" style={{ width: GLASS_SIZE, height: GLASS_SIZE }}>
      <Menu label={<SystemMenuIcon name="slider.horizontal.3" />} modifiers={[accessibilityLabel(label)]}>
        <Section>
          {HOME_LAYOUTS.map((layout) => (
            // a toggle is a menu entry with the system's check mark, whose column every entry keeps
            <Toggle
              key={layout}
              label={t(LAYOUT_KEY[layout])}
              isOn={view.layout === layout}
              onIsOnChange={() => view.chooseLayout(layout)}
            />
          ))}
        </Section>
        {view.computers && (
          <Section>
            <Toggle label={t('homeList.allComputers')} isOn={view.computer === null} onIsOnChange={() => view.chooseComputer(null)} />
            {view.computers.map((computer) => (
              <Toggle
                key={computer.id}
                label={computer.name}
                isOn={view.computer === computer.id}
                onIsOnChange={() => view.chooseComputer(computer.id)}
              />
            ))}
          </Section>
        )}
      </Menu>
    </Host>
  );
}
