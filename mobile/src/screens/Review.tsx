// Read-only review of a chat's work on the Mac: the changed files by scope, a word-marked diff of one, and a viewer for any file.
import { useMemo, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Tap } from '../ui/ds/Tap';
import type { MobileRuntime } from '../contracts';
import { Button, Card, ErrorLine, useStyles } from '../components/ui';
import { ScreenHeader } from '../components/ChatHeader';
import { BackDisc } from '../components/BackDisc';
import { PageHeader } from '../components/PageHeader';
import { Glass } from '../ui/ds/Glass';
import { Segmented } from '../components/Segmented';
import { monoFamily } from '../fonts';
import { useTheme } from '../theme';
import { Loadable } from '../components/Loadable';
import { Followed } from '../components/Followed';
import { DiffView } from '../components/DiffView';
import { FileView } from '../components/FileView';
import { capabilities, explain, type Capabilities } from '../remote/client';
import { useOwnedRequest } from '../remote/useOwnedRequest';
import { useFollowedAgain } from '../remote/relinked';
import { useReviewEvents } from '../remote/useReviewEvents';
import {
  keepNotes,
  keptNotes,
  listChanges,
  notesMessage,
  readDiff,
  readFile,
  type Change,
  type Changes,
  type Note,
  type Scope,
} from '../remote/review';
import { useHardwareBack } from '../useHardwareBack';
import { useKeyboardUp } from '../useKeyboardUp';
import { typo } from '../typography';

/** `at`: the change count when the page was loaded, to tell when the Mac has changed it since. */
type Page = { kind: 'list' } | { kind: 'diff'; change: Change; at: number } | { kind: 'file'; path: string; at: number };

const SCOPES: { id: Scope; label: string }[] = [
  { id: 'uncommitted', label: 'All changes' },
  { id: 'turn', label: 'This turn' },
  { id: 'branch', label: 'Branch' },
];
type Target = { kind: 'diff'; change: Change } | { kind: 'file'; path: string };

const counts = (c: Change) => [c.added ? `+${c.added}` : '', c.removed ? `−${c.removed}` : ''].filter(Boolean).join(' ');

/** A path as a name and the folder it is in. */
const split = (path: string) => {
  const slash = path.lastIndexOf('/');
  return { name: path.slice(slash + 1), dir: slash < 0 ? '' : path.slice(0, slash + 1) };
};

function Counts({ change }: { change: Change }) {
  const theme = useTheme();
  const mono = { fontFamily: monoFamily(), ...typo.caption } as const;
  return (
    <Text style={mono}>
      {!!change.added && <Text style={{ color: theme.ink }}>{`+${change.added}`}</Text>}
      {!!change.added && !!change.removed && ' '}
      {!!change.removed && <Text style={{ color: theme.bad }}>{`−${change.removed}`}</Text>}
    </Text>
  );
}

function List({ changes, scope, open }: { changes: Changes; scope: Scope; open: (target: Target) => void }) {
  const styles = useStyles();
  const theme = useTheme();
  // files that are all hidden or outside the folder are still changes: the line under the list counts them
  if (!changes.files.length && !changes.omitted)
    return (
      <Text style={styles.muted}>
        {scope === 'turn' ? 'No changes in this turn' : 'No changes here yet. Files this chat edits on your computer appear here.'}
      </Text>
    );
  return (
    <>
      <View>
        {changes.files.map((c, i) => {
          const { name, dir } = split(c.path);
          // the counts say a new file is new; a word beside them would only repeat it
          const status = c.status === 'added' && c.added ? '' : c.status !== 'modified' ? c.status : c.binary ? 'binary' : '';
          return (
            <Tap
              key={c.path}
              accessibilityRole="button"
              accessibilityLabel={`View diff ${c.path}`}
              accessibilityValue={{
                text: [c.status, c.binary && c.status !== 'binary' ? 'binary' : '', c.oldPath ? `from ${c.oldPath}` : '', counts(c)]
                  .filter(Boolean)
                  .join(', '),
              }}
              onPress={() => open({ kind: 'diff', change: c })}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
                minHeight: 56,
                paddingVertical: 6,
                borderTopWidth: i === 0 ? 0 : 1,
                borderTopColor: theme.line,
              }}
            >
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={{ ...typo.body, color: theme.ink }}>
                  {name}
                </Text>
                <Text numberOfLines={1} ellipsizeMode="head" style={{ ...typo.caption, color: theme.ink3 }}>
                  {dir || ' '}
                </Text>
                {!!c.oldPath && (
                  <Text numberOfLines={1} ellipsizeMode="head" style={{ ...typo.caption, color: theme.ink3 }}>
                    {`from ${c.oldPath}`}
                  </Text>
                )}
              </View>
              {!!status && <Text style={{ ...typo.caption, color: theme.ink3 }}>{status}</Text>}
              <Counts change={c} />
              <Text style={{ color: theme.ink3 }}>›</Text>
            </Tap>
          );
        })}
      </View>
      {(changes.truncated || changes.omitted > 0) && (
        <Text style={styles.muted}>
          Showing {changes.files.length} of {changes.total + changes.omitted} changed files. See the rest on your computer.
        </Text>
      )}
    </>
  );
}

export function Review({
  runtime,
  chatId,
  back,
  title,
  subtitle,
}: {
  runtime: MobileRuntime;
  chatId: string;
  back: () => void;
  /** The chat's title and where it runs, for the bar. */
  title?: string;
  subtitle?: string;
}) {
  const styles = useStyles();
  const request = useOwnedRequest(runtime);
  const [page, setPage] = useState<Page>({ kind: 'list' });
  // a diff or file goes back to the changes list, as its own Back does; the list itself goes back to the chat through its header
  useHardwareBack(() => setPage({ kind: 'list' }), page.kind !== 'list');
  const [scope, setScope] = useState<Scope>('uncommitted');
  const events = useReviewEvents(runtime, chatId);
  // the Mac's method list is asked once per screen; a Mac that does not answer is treated as unknown and requests are tried
  const caps = useMemo<Promise<Capabilities | null>>(() => capabilities(request).catch(() => null), [request]);
  // a change made while the connection was away came with no event: the list is read again, and of an open diff or file the first page, which tells whether to say that it changed
  const [missed, setMissed] = useState(0);
  const version = events + missed;
  const read = useRef<string | null>(null);
  const onRead = (first: unknown) => {
    read.current = JSON.stringify(first);
  };
  useFollowedAgain(runtime, chatId, () => {
    const count = () => setMissed((n) => n + 1);
    if (page.kind === 'list') return count();
    const before = read.current;
    void (async () => {
      const now =
        page.kind === 'diff'
          ? await readDiff(request, chatId, page.change, scope, 0, await caps)
          : await readFile(request, chatId, page.path, 0, await caps);
      if (before !== null && before === read.current && before !== JSON.stringify(now)) count();
    })().catch(() => undefined); // the next change says it
  });
  const theme = useTheme();
  // notes on diff lines wait here, and in memory, until sent as one message
  const [held, setHeld] = useState({ chatId, notes: keptNotes(runtime, chatId) });
  const notes = held.chatId === chatId ? held.notes : keptNotes(runtime, chatId);
  const [sendError, setSendError] = useState<string | null>(null);
  // a note being written is not among the notes yet, so Send waits for it; Discard asks twice
  const [drafting, setDrafting] = useState(false);
  // while it is typed the bar at the bottom steps aside: on a small phone it lay over the field's own Save note and Cancel
  const aside = useKeyboardUp() && drafting;
  const [sure, setSure] = useState(false);
  const changeNotes = (next: Note[]) => {
    keepNotes(runtime, chatId, next);
    setHeld({ chatId, notes: next });
    setSendError(null);
    setSure(false);
  };
  function sendNotes() {
    try {
      runtime.send(chatId, notesMessage(notes));
    } catch (e: unknown) {
      setSendError(explain(e));
      return;
    }
    changeNotes([]);
    // the message is in the chat's queue: go where it shows
    back();
  }
  const file = page.kind === 'diff' ? split(page.change.path) : page.kind === 'file' ? split(page.path) : null;
  return (
    <View style={styles.page}>
      {page.kind === 'list' ? (
        <ScreenHeader title="Changes" subtitle={title ?? subtitle} back={back} />
      ) : (
        <PageHeader
          title={file?.name}
          subtitle={file?.dir || undefined}
          left={<BackDisc label="Back to changes" onPress={() => setPage({ kind: 'list' })} />}
          right={
            page.kind === 'diff' && page.change.status !== 'deleted' && !page.change.binary ? (
              <Tap
                accessibilityRole="button"
                accessibilityLabel="Open file"
                onPress={() => setPage({ kind: 'file', path: page.change.path, at: version })}
                style={{ minHeight: 44, justifyContent: 'center' }}
              >
                <Glass shape="capsule" size={44} text interactive style={{ paddingHorizontal: 16 }}>
                  <Text style={{ ...typo.callout, color: theme.ink }}>Open</Text>
                </Glass>
              </Tap>
            ) : undefined
          }
        />
      )}
      <ScrollView contentContainerStyle={[styles.body, { padding: 16, gap: 10 }]}>
        <Followed runtime={runtime} chatId={chatId}>
          {page.kind === 'list' && (
            <>
              <Segmented items={SCOPES.map((s) => ({ key: s.id, label: s.label, onPress: () => setScope(s.id) }))} selected={scope} />
              <Loadable key={scope} again={version} what="changes" load={async () => listChanges(request, chatId, scope, await caps)}>
                {(changes) => <List changes={changes} scope={scope} open={(target) => setPage({ ...target, at: version })} />}
              </Loadable>
            </>
          )}
          {page.kind !== 'list' && page.at !== version && (
            <Card>
              <Text style={styles.muted}>This changed on your computer.</Text>
              <Button secondary title="Reload" onPress={() => setPage({ ...page, at: version })} />
            </Card>
          )}
          {page.kind === 'diff' && (
            <DiffView
              key={page.at}
              request={request}
              chatId={chatId}
              change={page.change}
              scope={scope}
              caps={caps}
              open={() => setPage({ kind: 'file', path: page.change.path, at: version })}
              notes={notes}
              onNotes={changeNotes}
              onDrafting={setDrafting}
              onRead={onRead}
            />
          )}
          {page.kind === 'file' && (
            <FileView key={page.at} request={request} chatId={chatId} path={page.path} caps={caps} onRead={onRead} />
          )}
        </Followed>
      </ScrollView>
      {!!notes.length && !aside && (
        <View style={{ gap: 8, padding: 12, borderTopWidth: 1, borderTopColor: theme.line, backgroundColor: theme.surface }}>
          <ErrorLine text={sendError} />
          {drafting && <Text style={styles.muted}>Save or cancel the open note first.</Text>}
          <Button
            title={`Send ${notes.length} ${notes.length === 1 ? 'note' : 'notes'} to this chat`}
            disabled={drafting}
            onPress={sendNotes}
          />
          <Button
            secondary
            title={sure ? 'Tap again to discard' : 'Discard notes'}
            onPress={() => (sure ? changeNotes([]) : setSure(true))}
          />
        </View>
      )}
    </View>
  );
}
