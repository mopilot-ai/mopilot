// The chat list of a connected computer with no chat yet: what is true, and the next step (start a task there).
import { Text, View } from 'react-native';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { Button } from './ui';

export function EmptyChats({ computer, newChat }: { computer?: string; newChat?: () => void }) {
  const theme = useTheme();
  return (
    <View style={{ paddingHorizontal: 24, paddingTop: 28, paddingBottom: 8, gap: 6, alignItems: 'center' }}>
      <Text accessibilityRole="header" style={{ ...typo.calloutSemibold, color: theme.ink, textAlign: 'center' }}>
        Nothing running yet.
      </Text>
      <Text style={{ ...typo.subhead, color: theme.ink2, textAlign: 'center' }}>{`Start a task on ${computer || 'your computer'}.`}</Text>
      {newChat && (
        <View style={{ alignSelf: 'stretch', paddingTop: 8 }}>
          <Button title="New chat" onPress={newChat} />
        </View>
      )}
    </View>
  );
}
