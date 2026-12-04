import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { Tap } from '../../../../src/ui/ds/Tap'
import { copy } from '../../../../src/ui/composer/copy'
import { Chat, FileText, Package, Terminal } from '../../../../src/ui/composer/icons'
import {
  colors,
  radii,
  spacing,
  themedStyleSheet,
  typography,
  useMobileColorScheme
} from '../../../../src/ui/composer/theme'
import { COMPOSER_MENU_MAX_HEIGHT } from './composer-menu-size'
import type { ComposerMenuRow } from './composer-menu-rows'

export type { ComposerMenuRow } from './composer-menu-rows'

const headingOf = (kind: ComposerMenuRow['kind']): string => copy(`composer.heading.${kind}`)

export function ComposerMenu({
  rows,
  onPick,
  nestedScrollEnabled,
  loading = false
}: {
  rows: readonly ComposerMenuRow[]
  onPick: (row: ComposerMenuRow) => void
  nestedScrollEnabled?: boolean
  /** The rows are still on their way: they cannot be picked yet. */
  loading?: boolean
}): React.JSX.Element {
  useMobileColorScheme()
  return (
    <View testID="composer-menu-card" style={styles.card}>
      <ScrollView
        keyboardShouldPersistTaps="always"
        nestedScrollEnabled={nestedScrollEnabled}
        style={styles.scroll}
      >
        {rows.map((row, index) => (
          <View key={row.id}>
            {rows[index - 1]?.kind !== row.kind ? (
              <Text accessibilityRole="header" style={styles.heading}>
                {headingOf(row.kind)}
              </Text>
            ) : null}
            <MenuRow row={row} selected={index === 0} loading={loading} onPick={onPick} />
          </View>
        ))}
      </ScrollView>
    </View>
  )
}

const ICONS = { command: Terminal, skill: Package, file: FileText, chat: Chat } as const

const nameOf = (row: ComposerMenuRow): string =>
  row.kind === 'file' ? row.path : row.kind === 'chat' ? row.title : row.token

function MenuRow({
  row,
  selected,
  loading,
  onPick
}: {
  row: ComposerMenuRow
  /** The first row is the one a return key would take. */
  selected: boolean
  loading: boolean
  onPick: (row: ComposerMenuRow) => void
}): React.JSX.Element {
  useMobileColorScheme()
  const Icon = ICONS[row.kind]
  const description = row.kind === 'file' || row.kind === 'chat' ? null : row.description
  return (
    <Tap
      accessibilityRole="menuitem"
      accessibilityLabel={row.label}
      accessibilityState={{ disabled: loading, selected }}
      disabled={loading}
      feel="row"
      rowColor={colors.bgRaised}
      style={styles.row}
      onPress={() => onPick(row)}
    >
      <Icon size={16} color={colors.textSecondary} strokeWidth={2} />
      <View style={styles.body}>
        <View style={styles.nameLine}>
          <Text style={styles.name} numberOfLines={1}>
            {nameOf(row)}
          </Text>
          {(row.kind === 'command' || row.kind === 'skill') && row.argumentHint ? (
            <Text style={styles.hint} numberOfLines={1}>
              {row.argumentHint}
            </Text>
          ) : null}
        </View>
        {description ? (
          <Text style={styles.description} numberOfLines={2}>
            {description}
          </Text>
        ) : null}
        {row.kind === 'skill' && row.location ? (
          <Text style={styles.description}>{row.location}</Text>
        ) : null}
      </View>
    </Tap>
  )
}

const styles = themedStyleSheet(() => ({
  card: {
    flexShrink: 1,
    marginHorizontal: 10,
    marginBottom: spacing.sm,
    paddingVertical: 6,
    borderRadius: radii.floating,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.composerBorder,
    backgroundColor: colors.bgPanel,
    overflow: 'hidden'
  },
  scroll: {
    maxHeight: COMPOSER_MENU_MAX_HEIGHT
  },
  heading: {
    color: colors.textMuted,
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs
  },
  row: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    minHeight: 44
  },
  body: {
    flex: 1,
    minWidth: 0,
    gap: 2
  },
  nameLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6
  },
  name: {
    flexShrink: 1,
    color: colors.textPrimary,
    fontFamily: typography.monoFamily,
    fontSize: 13.5
  },
  hint: {
    flexShrink: 1,
    color: colors.textMuted,
    fontFamily: typography.monoFamily,
    fontSize: typography.metaSize
  },
  description: {
    color: colors.textMuted,
    fontSize: 12.5,
    lineHeight: 17
  }
}))
