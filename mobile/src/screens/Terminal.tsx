// A shell on the Mac in the chat's folder: its output (pinch to resize, long-press to select), a line of input and a few keys, sized to the phone; closed when the screen is left.
import { useMemo, useState } from 'react';
import { ScrollView, Share, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { MobileRuntime } from '../contracts';
import { monoFamily } from '../fonts';
import { useMacLink } from '../macLink';
import { useTheme } from '../theme';
import { Followed } from '../components/Followed';
import { MirrorGate } from '../components/MirrorGate';
import { TerminalInput } from '../components/TerminalInput';
import { usePinchSize } from '../components/usePinchSize';
import { ScreenHeader } from '../components/ChatHeader';
import { Button, ErrorLine, useStyles } from '../components/ui';
import { display } from '../remote/mirror';
import { useTerminal } from '../remote/useTerminal';
import { typo } from '../typography';

function TerminalBody({ runtime, chatId }: { runtime: MobileRuntime; chatId: string }) {
  const { size: fontSize, settled, handlers: pinch } = usePinchSize();
  // the terminal is as wide as the phone's monospace text: a column is 0.6 of the font size (7.2 points at 12)
  const cols = Math.max(20, Math.min(200, Math.floor((useWindowDimensions().width - 40) / (settled * 0.6))));
  const { text, exit, phase, waiting, error, note, open, write, idle } = useTerminal(runtime, chatId, cols);
  const shown = useMemo(() => display(text), [text]);
  // while text is selected the output holds still: a redraw would drop the selection
  const [held, setHeld] = useState<string | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const theme = useTheme();
  // the shell runs on while the computer cannot be reached; what is typed then would run at a moment nobody chose
  const away = !useMacLink().online;
  const muted = { color: theme.termMuted, ...typo.footnote } as const;
  // the pushed screen keeps clear of the home indicator; the terminal runs under it and keeps its own controls clear, so no light strip shows below the dark block
  const { bottom } = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: theme.termBar, marginBottom: -bottom }}>
      <View style={{ flex: 1, backgroundColor: theme.termBg }}>
        {held !== null && (
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', padding: 10, backgroundColor: theme.termBar }}>
            <Text style={{ ...muted, flex: 1 }}>
              {held === shown ? 'Output is paused. Select text, or copy it all.' : 'Output is paused; there is newer output.'}
            </Text>
            <Button
              secondary
              title="Copy all"
              onPress={() => {
                setCopyFailed(false);
                Share.share({ message: held }).then(
                  () => undefined,
                  () => setCopyFailed(true),
                );
              }}
            />
            <Button
              secondary
              title="Done"
              onPress={() => {
                setHeld(null);
                setCopyFailed(false);
              }}
            />
          </View>
        )}
        {copyFailed && <ErrorLine text="The output could not be copied." />}
        <View style={{ flex: 1 }} {...pinch}>
          <ScrollView contentContainerStyle={{ padding: 14, gap: 8 }}>
            <Text style={muted}>A shell in this chat's folder on your computer.</Text>
            {away && <Text style={muted}>The terminal goes on when the connection is back.</Text>}
            {waiting && !away && <Text style={muted}>Opening… If your computer asks to allow the terminal, approve it there.</Text>}
            <ErrorLine text={away ? null : error} />
            {phase === 'failed' && !away && <Button secondary title="Retry" onPress={() => open()} />}
            {note && <Text style={muted}>{note}</Text>}
            {phase === 'open' && !shown && !exit && <Text style={muted}>No output yet.</Text>}
            {!!shown && (
              <Text
                selectable={held !== null}
                accessibilityHint="Long press to hold the output for selecting"
                // while held, a long press belongs to the selection, not to a new snapshot
                onLongPress={held === null ? () => setHeld(shown) : undefined}
                style={{ color: theme.termInk, fontFamily: monoFamily(), fontSize, lineHeight: Math.round((fontSize * 17) / 12) }}
              >
                {held ?? shown}
              </Text>
            )}
            {exit && <Text style={muted}>{exit}</Text>}
          </ScrollView>
        </View>
      </View>
      {phase === 'open' && !exit && <TerminalInput write={write} idle={idle} away={away} />}
      <View style={{ height: bottom }} />
    </View>
  );
}

/** The Mac refuses this to a device that does not follow the chat or has the switch off, so the screen follows the chat and asks first; Back is always there. */
export function Terminal(props: { runtime: MobileRuntime; chatId: string; back: () => void; title?: string; subtitle?: string }) {
  const styles = useStyles();
  return (
    <View style={styles.page}>
      <ScreenHeader title="Terminal" subtitle={props.title ?? props.subtitle} back={props.back} />
      <Followed runtime={props.runtime} chatId={props.chatId}>
        <MirrorGate runtime={props.runtime}>
          <TerminalBody runtime={props.runtime} chatId={props.chatId} />
        </MirrorGate>
      </Followed>
    </View>
  );
}
