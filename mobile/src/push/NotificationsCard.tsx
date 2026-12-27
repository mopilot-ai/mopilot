// The card that asks before the phone does: what a notification is for, that it never shows a chat's words, and the two honest choices.
import { Text, View } from 'react-native';
import { OpenSettings } from '../components/OpenSettings';
import { Button, Card, useStyles, Heading } from '../components/ui';
import type { PushController } from './controller';
import type { PermissionStep } from './permission';

export function NotificationsCard({ push, step, busy }: { push: PushController; step: PermissionStep; busy: boolean }) {
  const styles = useStyles();
  if (step !== 'explain' && step !== 'blocked') return null;
  return (
    <Card>
      <Heading>Know when a chat needs you</Heading>
      {step === 'explain' ? (
        <>
          <Text style={styles.muted}>
            Get a notification when a chat needs an answer or finishes. It says only that, never what a chat wrote.
          </Text>
          {/* side by side, the main one at the right; where the two do not fit (large text) each has its own line, the main one first */}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap-reverse', gap: 8 }}>
            <View style={{ flexGrow: 1 }}>
              <Button secondary title="Not now" disabled={busy} onPress={() => void push.later()} />
            </View>
            <View style={{ flexGrow: 1 }}>
              <Button title={busy ? 'Asking…' : 'Turn on notifications'} disabled={busy} onPress={() => void push.accept()} />
            </View>
          </View>
        </>
      ) : (
        <>
          <Text style={styles.muted}>
            Notifications are off. Turn them on for MoPilot in your phone's settings to be told when a chat needs you.
          </Text>
          <OpenSettings />
        </>
      )}
    </Card>
  );
}
