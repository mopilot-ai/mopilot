// The note under a tainted turn's action (approvalRisk.ts): a small warn icon, the short warning in ink and, unless the row is a quiet one, the text that tried to instruct the agent.
import { Text, View } from 'react-native';
import type { ApprovalRisk } from '../presentation/approvalRisk';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { Icon } from './Icon';

/** Nothing when the action carries no reason; `quiet` (an answered row) keeps it to the one warning line in grey. */
export function RiskNote({ risk, quiet = false, indent = 0 }: { risk: ApprovalRisk; quiet?: boolean; indent?: number }) {
  const theme = useTheme();
  if (!risk.warning) return null;
  return (
    <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start', paddingLeft: indent }}>
      {/* the icon is the one place the warn colour appears; the words are ink, so they read at 4.5:1 */}
      {!quiet && (
        <View style={{ marginTop: 1 }}>
          <Icon name="exclamationmark.triangle" glyph="⚠" size={18} color={theme.warn} />
        </View>
      )}
      <View style={{ flex: 1, gap: 2 }}>
        <Text
          numberOfLines={quiet ? 1 : undefined}
          style={{ ...(quiet ? typo.footnote : typo.subhead), color: quiet ? theme.ink2 : theme.ink }}
        >
          {risk.warning}
        </Text>
        {!quiet && !!risk.quote && (
          <Text selectable numberOfLines={2} style={{ ...typo.footnote, color: theme.ink2 }}>
            {risk.quote}
          </Text>
        )}
      </View>
    </View>
  );
}
