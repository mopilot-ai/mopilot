// The / and @ menus above the composer pill and the skills the next message carries, as the copied rows card draws them (plan R6); same props and screen-reader labels as the classic ComposerMenu.
import { useMemo } from 'react';
import { Text, View } from 'react-native';
import type { Command, Mention } from '../../remote/composerMenu';
import type { Menu } from '../../remote/useComposerMenu';
import { Enter } from '../../components/Motion';
import { ComposerMenu } from '../../../vendor/orca/composer/menus/ComposerMenu';
import { type ComposerMenuRow, type ComposerPickerItem, boundedMenuItems } from '../../../vendor/orca/composer/menus/composer-menu-rows';
import { copy, useCopyLanguage } from './copy';
import { colors, radii, spacing, themedStyleSheet, typography, useMobileColorScheme } from './theme';
import { Tap } from '../ds/Tap';

/** A row as the card draws it, and the classic row a pick hands back. */
export type MenuRows = { rows: ComposerMenuRow[]; original: Map<string, Command | Mention> };

const commandRow = (c: Command): ComposerPickerItem => {
  const description = c.description || undefined;
  const label = `${c.skill ? 'Skill' : 'Command'} /${c.name}${description ? `, ${description}` : ''}`;
  const base = { id: `command:${c.name}`, name: c.name, token: `/${c.name}`, argumentHint: c.hint || undefined, label };
  return c.skill ? { ...base, kind: 'skill', description: description ?? null } : { ...base, kind: 'command', description };
};

/** The card's rows for the open menu: commands, then skills (each group under one heading, at most MENU_ROWS_PER_GROUP), or chats, then files. */
export function menuRows(menu: Menu | null): MenuRows {
  const original = new Map<string, Command | Mention>();
  const rows: ComposerMenuRow[] = [];
  if (menu?.kind === 'slash') {
    const items = menu.rows.map((c) => {
      const row = commandRow(c);
      original.set(row.id, c);
      return row;
    });
    rows.push(...boundedMenuItems([...items.filter((i) => i.kind === 'command'), ...items.filter((i) => i.kind === 'skill')]));
  } else if (menu) {
    const chats = menu.rows.flatMap((m) => (m.kind === 'chat' ? [m] : []));
    const files = menu.rows.flatMap((m) => (m.kind === 'file' ? [m] : []));
    for (const m of chats) {
      original.set(`chat:${m.id}`, m);
      rows.push({ kind: 'chat', id: `chat:${m.id}`, title: m.title, label: `Chat ${m.title}` });
    }
    for (const m of files) {
      original.set(`file:${m.path}`, m);
      rows.push({
        kind: 'file',
        id: `file:${m.path}`,
        path: m.directory ? `${m.path}/` : m.path,
        label: `${m.directory ? 'Folder' : 'File'} ${m.path}`,
      });
    }
  }
  return { rows, original };
}

export function Menus({
  menu,
  skills,
  pick,
  removeSkill,
}: {
  menu: Menu | null;
  skills: string[];
  pick: (row: Command | Mention) => void;
  removeSkill: (name: string) => void;
}) {
  useCopyLanguage();
  useMobileColorScheme();
  const { rows, original } = useMemo(() => menuRows(menu), [menu]);
  const slash = menu?.kind === 'slash';
  return (
    <View style={styles.stack}>
      {skills.length > 0 && (
        <View style={styles.chips}>
          {skills.map((name) => (
            <Tap
              key={name}
              accessibilityRole="button"
              accessibilityLabel={copy('composer.removeSkill', { name })}
              hitSlop={6}
              onPress={() => removeSkill(name)}
              dimTo={0.7}
              style={styles.chip}
            >
              <Text style={styles.chipText}>{`/${name} ×`}</Text>
            </Tap>
          ))}
        </View>
      )}
      {menu && (
        <Enter style={styles.shrink}>
          <View
            accessibilityRole="menu"
            accessibilityLabel={slash ? copy('composer.slash.title') : copy('composer.mention.label')}
            style={styles.stack}
          >
            {menu.error ? (
              <Text accessibilityRole="alert" style={styles.error}>
                {menu.error}
              </Text>
            ) : null}
            {menu.status !== 'error' && !rows.length && (
              <Text accessibilityLiveRegion="polite" style={styles.muted}>
                {copy(
                  menu.status === 'loading'
                    ? slash
                      ? 'composer.slash.loading'
                      : 'composer.mention.loading'
                    : slash
                      ? 'composer.slash.empty'
                      : 'composer.mention.empty',
                )}
              </Text>
            )}
            {rows.length > 0 && (
              <ComposerMenu
                rows={rows}
                loading={menu.status === 'loading'}
                onPick={(row) => {
                  const picked = original.get(row.id);
                  if (picked) pick(picked);
                }}
              />
            )}
          </View>
        </Enter>
      )}
    </View>
  );
}

const styles = themedStyleSheet(() => ({
  stack: { gap: spacing.sm, flexShrink: 1, minHeight: 0 },
  shrink: { flexShrink: 1, minHeight: 0 },
  chips: { flexShrink: 0, flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: {
    minHeight: 32,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: colors.composerControl,
  },
  chipText: { color: colors.textPrimary, fontSize: typography.bodySize },
  muted: { color: colors.textMuted, fontSize: typography.bodySize, paddingHorizontal: spacing.sm },
  error: { color: colors.statusRed, fontSize: typography.bodySize, paddingHorizontal: spacing.sm },
}));
