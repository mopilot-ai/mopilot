// The line under a tainted turn's action (approvalRisk.ts): the short warning in amber and, unless the row is a quiet one, the text that tried to instruct the agent.
import { Text, View } from 'react-native';
import type { ApprovalRisk } from '../presentation/approvalRisk';
import { useTheme } from '../theme';
import { typo } from '../typography';

/** Nothing when the action carries no reason; `quiet` (an answered row) keeps it to the one warning line. */
export function RiskNote({ risk, quiet = false, indent = 0 }: { risk: ApprovalRisk; quiet?: boolean; indent?: number }) {
  const theme = useTheme();
  if (!risk.warning) return null;
  return (
    <View style={{ gap: 2, paddingLeft: indent }}>
      <Text numberOfLines={quiet ? 1 : undefined} style={{ ...typo.footnote, color: theme.warn }}>
        {risk.warning}
      </Text>
      {!quiet && !!risk.quote && (
        <Text selectable numberOfLines={2} style={{ ...typo.footnote, color: theme.ink2 }}>
          {risk.quote}
        </Text>
      )}
    </View>
  );
}
