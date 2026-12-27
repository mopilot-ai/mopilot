// What a / or an @ offers, on glass above the composer: one line for each command, chat or file, five in sight; and the skills the next message carries, as chips in the composer.
import { FlatList, Text, useWindowDimensions, View } from 'react-native';
import Animated, { cubicBezier, useReducedMotion } from 'react-native-reanimated';
import { dur, ease } from '../motion';
import type { Command, Mention } from '../remote/composerMenu';
import type { Menu } from '../remote/useComposerMenu';
import { useTheme } from '../theme';
import { typo, typoScale } from '../typography';
import { Glass } from '../ui/ds/Glass';
import { Tap } from '../ui/ds/Tap';
import { MIN_TARGET } from '../ui/ds/tokens';
import { t } from '../ui/i18n';
import { Icon } from './Icon';

type Row = Command | Mention;
const PAD = 6;
/** A skill's chip is this high. */
const CHIP = 32;
/** Rows in sight at once; the rest is a scroll away. */
const ROWS = 5;

/** It comes up out of the composer. The glass itself is never faded in: iOS does not install the material under a view that is not opaque yet. */
const rise = {
  animationName: { from: { transform: [{ translateY: 10 }] }, to: { transform: [{ translateY: 0 }] } },
  animationDuration: dur.base,
  animationTimingFunction: cubicBezier(...ease.enter),
};

/** What a screen reader says for a row, which the visible name and detail alone do not. */
const labelOf = (row: Row) =>
  'as' in row
    ? `${row.skill ? 'Skill' : 'Command'} /${row.name}${row.description ? `, ${row.description}` : ''}`
    : row.kind === 'chat'
      ? `Chat ${row.title}`
      : `${row.directory ? 'Folder' : 'File'} ${row.path}`;
const keyOf = (row: Row) => ('as' in row ? `command:${row.name}` : row.kind === 'chat' ? `chat:${row.id}` : `file:${row.path}`);

/** The row's name and the quieter words after it. */
const wordsOf = (row: Row): [string, string] =>
  'as' in row
    ? [`/${row.name}${row.hint ? ` ${row.hint}` : ''}`, row.description]
    : row.kind === 'chat'
      ? [row.title, t('composer.chat')]
      : [row.directory ? `${row.name}/` : row.name, row.path === row.name ? '' : row.path];

export function ComposerMenu({ menu, pick }: { menu: Menu; pick: (row: Row) => void }) {
  const theme = useTheme();
  const still = useReducedMotion();
  const window = useWindowDimensions();
  const rows: Row[] = menu.rows;
  const loading = menu.status === 'loading';
  const row = Math.max(MIN_TARGET, typoScale.subhead.lineHeight * window.fontScale + 16);
  return (
    <Animated.View style={still ? null : (rise as object)}>
      <Glass shape="card" radius={24} text style={{ overflow: 'hidden' }}>
        <View accessibilityRole="menu" accessibilityLabel={t(menu.kind === 'slash' ? 'composer.commands' : 'composer.mentions')}>
          {rows.length ? (
            <FlatList
              data={rows}
              // half a row less where the keyboard leaves little: the cut row says that there is more
              style={{ maxHeight: Math.min(ROWS * row + 2 * PAD, window.height * 0.28), flexGrow: 0 }}
              contentContainerStyle={{ paddingVertical: PAD }}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={rows.length > ROWS}
              keyExtractor={keyOf}
              renderItem={({ item }) => {
                const [name, more] = wordsOf(item);
                return (
                  <Tap
                    accessibilityRole="menuitem"
                    accessibilityLabel={labelOf(item)}
                    accessibilityState={{ disabled: loading }}
                    disabled={loading}
                    feel="row"
                    rowColor={theme.fill}
                    onPress={() => pick(item)}
                    style={{ minHeight: row, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 18 }}
                  >
                    <Text numberOfLines={1} style={{ ...typo.subhead, color: theme.ink, flexShrink: more ? 0 : 1, maxWidth: '65%' }}>
                      {name}
                    </Text>
                    {!!more && (
                      <Text
                        numberOfLines={1}
                        // a path is told by its end, a sentence by its start
                        ellipsizeMode={'as' in item ? 'tail' : 'head'}
                        style={{ ...typo.footnote, color: theme.ink2, flex: 1 }}
                      >
                        {more}
                      </Text>
                    )}
                  </Tap>
                );
              }}
            />
          ) : (
            <Text
              accessibilityLiveRegion="polite"
              style={{ ...typo.subhead, color: menu.error ? theme.bad : theme.ink2, paddingHorizontal: 18, paddingVertical: 14 }}
            >
              {menu.error ?? t(loading ? 'composer.loading' : 'composer.noMatches')}
            </Text>
          )}
        </View>
      </Glass>
    </Animated.View>
  );
}

/** The skills the next message carries; a tap takes one out. */
export function SkillChips({ skills, remove }: { skills: string[]; remove: (name: string) => void }) {
  const theme = useTheme();
  if (!skills.length) return null;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
      {skills.map((name) => (
        <Tap
          key={name}
          accessibilityRole="button"
          accessibilityLabel={t('composer.removeSkill', { name })}
          hitSlop={6}
          onPress={() => remove(name)}
          style={{
            minHeight: CHIP,
            maxWidth: '100%',
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            paddingLeft: 12,
            paddingRight: 10,
            borderRadius: CHIP / 2,
            backgroundColor: theme.fill,
          }}
        >
          <Text numberOfLines={1} style={{ ...typo.subhead, color: theme.ink, flexShrink: 1 }}>{`/${name}`}</Text>
          <Icon name="xmark" glyph="×" size={11} color={theme.ink2} />
        </Tap>
      ))}
    </View>
  );
}
