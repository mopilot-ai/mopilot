// A text file of the chat's folder, a page at a time from the Mac.
import { ScrollView, Text, View } from 'react-native';
import type { Capabilities, Owned } from '../remote/client';
import { usePaged } from '../remote/usePaged';
import { readFile, type FilePage } from '../remote/review';
import { Button, ErrorLine, useStyles } from './ui';
import { monoFamily } from '../fonts';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { Loadable } from './Loadable';

function Pages({ first, more }: { first: FilePage; more: (offset: number) => Promise<FilePage> }) {
  const styles = useStyles();
  const theme = useTheme();
  const paged = usePaged<string>(
    { items: first.text, next: first.next },
    async (offset) => {
      const page = await more(offset);
      return { items: page.text, next: page.next };
    },
    (all, page) => all + page,
  );
  const { items: text, next, error, busy } = paged;
  const code = { fontFamily: monoFamily(), ...typo.caption } as const;
  if (!text && next === null) return <Text style={styles.muted}>This file is empty.</Text>;
  return (
    <>
      {/* code keeps its lines: numbers beside it, and sideways scroll instead of wrapping */}
      <View style={{ flexDirection: 'row' }}>
        <Text style={{ ...code, color: theme.ink3, textAlign: 'right', paddingRight: 10 }}>
          {text
            .replace(/\n$/, '')
            .split('\n')
            .map((_, i) => i + 1)
            .join('\n')}
        </Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <Text selectable style={{ ...code, color: theme.ink }}>
            {text}
          </Text>
        </ScrollView>
      </View>
      <ErrorLine text={error} />
      {next !== null && (
        <Button
          secondary
          title={busy ? 'Loading…' : error ? 'Retry' : `Load more (${Math.ceil(next / 1024)} of ${Math.ceil(first.size / 1024)} KB)`}
          disabled={busy}
          onPress={() => {
            void paged.load();
          }}
        />
      )}
      {error && (
        <Button
          secondary
          title="Start over"
          disabled={busy}
          onPress={() => {
            void paged.reload();
          }}
        />
      )}
    </>
  );
}

export function FileView({
  request,
  chatId,
  path,
  caps,
  onRead,
}: {
  request: Owned;
  chatId: string;
  path: string;
  caps: Promise<Capabilities | null>;
  /** The first page as it was read, by which the screen tells whether the file changed since. */
  onRead?: (first: FilePage) => void;
}) {
  const page = async (offset: number) => readFile(request, chatId, path, offset, await caps);
  const start = async () => {
    const first = await page(0);
    onRead?.(first);
    return first;
  };
  return (
    <Loadable what="file" load={start}>
      {(first) => <Pages first={first} more={page} />}
    </Loadable>
  );
}
