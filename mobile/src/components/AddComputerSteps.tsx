// Add a computer: a Mac by the code it shows, or, for an account with Host, a machine the phone pairs with itself.
import { useState } from 'react';
import { Text, View } from 'react-native';
import { radii } from '../ui/ds/tokens';
import { PageButton } from './FirstRunParts';
import { useTheme } from '../theme';
import { Icon } from './Icon';
import { Segmented } from './Segmented';
import { typo } from '../typography';
import type { DirectHosts } from '../remote/directHosts';
import { StandaloneHostPair } from './StandaloneHostPair';

const MAC_STEPS = (account: string | null | undefined) => [
  account ? `Open MoPilot on your Mac, signed in as ${account}.` : 'Open MoPilot on your Mac, signed in with this account.',
  'Click Connect your phone in the sidebar, or open Settings › Connections › Control this Mac and click Add.',
  'Scan the code it shows.',
];

/** The steps in a white card with hairlines between them, as Claude's. */
function StepsCard({ steps }: { steps: string[] }) {
  const theme = useTheme();
  return (
    <View style={{ borderRadius: radii.group, backgroundColor: theme.surface, overflow: 'hidden' }}>
      {steps.map((step, i) => (
        <View
          key={step}
          style={{
            flexDirection: 'row',
            gap: 16,
            paddingHorizontal: 18,
            paddingVertical: 15,
            borderTopWidth: i ? 0.5 : 0,
            borderTopColor: theme.line,
            marginLeft: i ? 18 : 0,
            paddingLeft: i ? 0 : 18,
          }}
        >
          <Text style={{ ...typo.body, color: theme.ink2, minWidth: 14 }}>{i + 1}</Text>
          <Text style={{ flex: 1, ...typo.body, color: theme.ink }}>{step}</Text>
        </View>
      ))}
    </View>
  );
}

export function AddComputerSteps({
  account,
  host,
  lookForMac,
  done,
  direct,
}: {
  account?: string | null;
  /** The account can run chats on its own machines: the Host tab is offered, once the phone can pair with one. */
  host: boolean;
  /** The Mac tab's button: the camera opens, to scan the Mac's code. */
  lookForMac: () => void;
  done: () => void;
  direct?: DirectHosts | null;
}) {
  const theme = useTheme();
  const [tab, setTab] = useState<'mac' | 'host'>('mac');
  const machines = host && direct ? direct : null;
  return (
    <View style={{ flex: 1, gap: 22 }}>
      <View style={{ alignItems: 'center', gap: 6, paddingTop: 12 }}>
        <Icon name="laptopcomputer" glyph="▭" size={44} color={theme.ink} />
        <Text accessibilityRole="header" style={{ ...typo.title3Semibold, color: theme.ink, marginTop: 10 }}>
          Add a computer
        </Text>
        <Text style={{ ...typo.subhead, color: theme.ink2, textAlign: 'center' }}>Do this at the computer you want to add.</Text>
      </View>
      {machines && (
        <Segmented
          selected={tab}
          items={[
            { key: 'mac', label: 'Mac', onPress: () => setTab('mac') },
            { key: 'host', label: 'Host', name: 'Host, connect directly', onPress: () => setTab('host') },
          ]}
        />
      )}
      {machines && tab === 'host' ? (
        <StandaloneHostPair direct={machines} done={done} />
      ) : (
        <>
          <StepsCard steps={MAC_STEPS(account)} />
          <View style={{ flex: 1 }} />
          <PageButton title="Look for my computer" onPress={lookForMac} />
        </>
      )}
    </View>
  );
}
