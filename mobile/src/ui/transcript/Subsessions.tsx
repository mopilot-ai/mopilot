// The chats this chat started, as a card at the end of the new transcript (plan R4): each by name with its state, one that needs you in amber; a tap opens it over its parent.
import { createContext } from 'react';
import { View } from 'react-native';
import { useTranslation } from '../i18n';
import { MIN_TARGET, Text, radii, spacing, useTokens } from '../ds';
import { v2Id } from '../flag';
import { Tap } from '../ds/Tap';

export type SubsessionRow = { id: string; title: string; state: string; waiting: boolean };

/** The open chat's sub-sessions, as the chat route knows them from the list; none where it says nothing. */
export const SubsessionsContext = createContext<readonly SubsessionRow[]>([]);

export function Subsessions({ rows, open }: { rows: readonly SubsessionRow[]; open?: (id: string) => void }) {
  const tk = useTokens();
  const { t } = useTranslation();
  if (!rows.length) return null;
  return (
    <View testID={v2Id('subsessions')} style={{ gap: spacing.xs, paddingBottom: spacing.sm }}>
      <Text variant="footnote" tone="ink2">
        {t('chat.subsessions', { count: rows.length })}
      </Text>
      <View style={{ borderWidth: 1, borderColor: tk.line, borderRadius: radii.surface, backgroundColor: tk.surface }}>
        {rows.map((row, index) => (
          <Tap
            key={row.id}
            accessibilityRole="button"
            accessibilityLabel={[row.title, row.state].filter(Boolean).join(', ')}
            accessibilityState={{ disabled: !open }}
            disabled={!open}
            onPress={() => open?.(row.id)}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: spacing.sm,
              minHeight: MIN_TARGET,
              paddingHorizontal: spacing.md,
              borderTopWidth: index ? 1 : 0,
              borderTopColor: tk.line,
            }}
          >
            <Text variant="subhead" numberOfLines={1} style={{ flex: 1 }}>
              {row.title}
            </Text>
            {!!row.state && (
              <Text variant="footnote" tone={row.waiting ? 'warn' : 'ink3'}>
                {row.state}
              </Text>
            )}
          </Tap>
        ))}
      </View>
    </View>
  );
}
