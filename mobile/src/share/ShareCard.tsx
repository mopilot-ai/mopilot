// What the home says about shared items that have not gone out: where each waits, how far its files are, and Retry, Connect, Start chat or Discard.
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import type { MobileRuntime, MobileSnapshot } from '../contracts';
import { Button, Card, ErrorLine, Heading, useStyles } from '../components/ui';
import { handOff, isShareSelection, nextShareSelection } from './handoff';
import { forgetShareStart, shareStartMessage } from './startReceipt';
import { ShareContext } from './context';
import type { ShareEntry } from './queue';
import type { Share } from './controller';

/** What an item is, in one line: its first words, else how many files it has. */
export const entryTitle = (entry: Pick<ShareEntry, 'text' | 'files'>) =>
  entry.text.trim().split('\n')[0] || (entry.files.length === 1 ? entry.files[0] : `${entry.files.length} files`);

export function entryLine(entry: ShareEntry, state: Pick<MobileSnapshot, 'pairs'>) {
  if (entry.status === 'failed') return entry.error ?? 'Not sent.';
  if (entry.status === 'newChat') return 'For a new chat';
  if (entry.status === 'uploading') return `Uploading ${Math.round(entry.progress * 100)}%`;
  if (entry.status === 'sending') return 'Sending…';
  return `Waiting for ${state.pairs.find((p) => p.pairId === entry.pairId)?.name ?? 'your computer'}`;
}

function Items({ share, state, runtime, newChat }: { share: Share; state: MobileSnapshot; runtime: MobileRuntime; newChat?: () => void }) {
  const styles = useStyles();
  const [entries, setEntries] = useState(share.entries);
  const [error, setError] = useState<string | null>(null);
  const current = useRef<{ share: Share; state: MobileSnapshot; newChat?: () => void } | null>(null);
  useLayoutEffect(() => {
    current.current = { share, state, newChat };
    return () => void (current.current = null);
  }, [share, state, newChat]);
  useEffect(() => {
    setEntries(share.entries());
    return share.subscribe(() => setEntries(share.entries()));
  }, [share]);
  const discard = async (owner: string, id: string) => {
    try {
      await share.discard(id);
      forgetShareStart(owner, id);
    } catch {
      if (current.current?.share === share && runtime.snapshot().user?.id === owner)
        setError("Couldn't remove this shared item. Try Discard again.");
    }
  };
  const start = async (owner: string, id: string) => {
    const mine = nextShareSelection();
    const target = () => {
      const now = current.current;
      const live = runtime.snapshot();
      return isShareSelection(mine) &&
        now?.share === share &&
        now.state.user?.id === owner &&
        now.state.selectedPair === state.selectedPair &&
        now.state.generation === state.generation &&
        live.user?.id === owner &&
        live.selectedPair === state.selectedPair &&
        live.generation === state.generation
        ? now.newChat
        : undefined;
    };
    const before = shareStartMessage(owner, id);
    if (before) return setError(before);
    setError(null);
    const read = await share.readNewChat(id).catch(() => {
      if (target()) setError("Couldn't read this shared item. Try again.");
      return null;
    });
    const open = target();
    if (read && open) {
      const after = shareStartMessage(owner, id);
      if (after) return setError(after);
      handOff({ owner, itemId: id, ...read, sent: () => void discard(owner, id) });
      open();
    }
  };
  const owner = state.user?.id;
  if (!owner || !entries.length) return null;
  return (
    <Card>
      <Heading>Shared to MoPilot</Heading>
      <ErrorLine text={error} />
      {entries.map((entry) => (
        <View key={entry.id} style={{ gap: 6 }}>
          <Text numberOfLines={1} style={styles.text}>
            {entryTitle(entry)}
          </Text>
          <Text style={styles.muted}>{entryLine(entry, state)}</Text>
          {entry.status === 'newChat' && newChat && <Button title="Start chat" onPress={() => void start(owner, entry.id)} />}
          {entry.status === 'failed' && !entry.final && <Button title="Retry" onPress={() => void share.retry(entry.id)} />}
          {entry.status === 'waiting' && state.phase === 'online' && state.selectedPair === entry.pairId && (
            <Button title="Send now" onPress={() => void share.drain()} />
          )}
          {entry.status === 'waiting' && state.phase !== 'online' && entry.pairId && (
            <Button secondary title="Connect" onPress={() => void runtime.connect(entry.pairId!).catch(() => undefined)} />
          )}
          <Button secondary title="Discard" onPress={() => void discard(owner, entry.id)} />
        </View>
      ))}
    </Card>
  );
}

/** `newChat` opens New chat; absent while no chat can be started from here. */
export function ShareCard(props: { state: MobileSnapshot; runtime: MobileRuntime; newChat?: () => void }) {
  const share = useContext(ShareContext);
  return share ? <Items share={share} {...props} /> : null;
}
