// "Other folder…" for a new chat on the Mac: a path to paste, the folders picked lately, and the Mac's folders one level at a time from home. The Mac decides which it may open and says why not.
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { explain, type Owned } from '../remote/client';
import { type Folders, loadMacFolders } from '../remote/folders';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { TextInput } from '../ui/ds/TextInput';
import { size } from '../ui/ds/tokens';
import { BottomSheet } from './BottomSheet';
import { BESIDE_FIELD, ComposerDisc } from './ComposerParts';
import { Group, GroupItem } from './Grouped';
import { Icon } from './Icon';
import { ErrorLine } from './ui';

/** A line to type in with its round button beside it, as Rename's. */
function FieldRow({
  placeholder,
  value,
  onChangeText,
  go,
  ready,
  act,
  icon,
}: {
  placeholder: string;
  value: string;
  onChangeText: (text: string) => void;
  /** The button's name: what a press of it, or of the keyboard's return key, does. */
  go: string;
  ready: boolean;
  act: () => void;
  icon: (colour: string) => ReactNode;
}) {
  const theme = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 4, marginBottom: 12 }}>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={theme.ink3}
        accessibilityLabel={placeholder}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="go"
        onSubmitEditing={() => ready && act()}
        style={{
          flex: 1,
          minHeight: size.sheetField,
          borderRadius: size.sheetField / 2,
          paddingHorizontal: 16,
          ...typo.body,
          color: theme.ink,
          backgroundColor: theme.surface,
        }}
      />
      <ComposerDisc label={go} tone="ink" box={BESIDE_FIELD} disabled={!ready} icon={icon} onPress={act} />
    </View>
  );
}

export function OtherFolderSheet({
  open,
  close,
  request,
  recent,
  pick,
}: {
  open: boolean;
  close: () => void;
  request: Owned;
  recent: string[];
  pick: (path: string) => void;
}) {
  const theme = useTheme();
  // the folder shown (null: home) and the name its listing is narrowed to; another folder starts unnarrowed
  const [{ at, query }, setShown] = useState<{ at: string | null; query: string }>({ at: null, query: '' });
  const [needle, setNeedle] = useState('');
  // A later gesture or a retired sheet must never commit a pasted folder, even on the same connection.
  const intention = useRef(0);
  const accepting = useRef(false);
  const setAt = (next: string | null) => {
    intention.current++;
    setNeedle('');
    setShown({ at: next, query: '' });
  };
  const [list, setList] = useState<(Folders & { total: number }) | null>(null);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    accepting.current = true;
    let alive = true;
    setList(null);
    setError(null);
    loadMacFolders(request, at, query).then(
      (f) => alive && setList(f),
      (e: unknown) => alive && setError(explain(e)),
    );
    return () => {
      alive = false;
      accepting.current = false;
      intention.current++;
    };
  }, [open, request, at, query]);
  const narrow = () => {
    intention.current++;
    setShown({ at, query: needle.trim() });
  };
  const dismiss = () => {
    accepting.current = false;
    intention.current++;
    close();
  };
  const choose = (path: string) => {
    if (!accepting.current) return;
    pick(path);
    dismiss();
  };
  // a pasted path is asked of the Mac first, which refuses one it may not open, in its own words
  const openPasted = () => {
    if (!accepting.current) return;
    const mine = ++intention.current;
    setError(null);
    loadMacFolders(request, typed.trim()).then(
      (f) => {
        if (mine !== intention.current) return;
        if (!f.path) return setError("Couldn't verify this folder on your Mac.");
        if (f.roots.some((root) => root.path === f.path))
          return setError('Pick a folder inside your home folder, not the home folder itself.');
        choose(f.path);
      },
      (e: unknown) => {
        if (mine === intention.current) setError(explain(e));
      },
    );
  };
  const folder = (path: string, name: string) => (
    <GroupItem
      key={path}
      title={name}
      detail={name === path ? undefined : path}
      icon={<Icon name="folder" glyph="▸" size={15} color={theme.ink2} />}
      end="chevron"
      onPress={() => setAt(path)}
    />
  );
  return (
    <BottomSheet open={open} title="Folder" onClose={dismiss} onBack={at ? () => setAt(null) : undefined}>
      <FieldRow
        placeholder="Paste a path"
        value={typed}
        onChangeText={(text) => {
          intention.current++;
          setError(null);
          setTyped(text);
        }}
        go="Use this path"
        ready={!!typed.trim()}
        act={openPasted}
        icon={(colour) => <Icon name="checkmark" glyph="✓" size={18} color={colour} />}
      />
      {!!error && (
        <View style={{ paddingHorizontal: 4, marginBottom: 12 }}>
          <ErrorLine text={error} />
        </View>
      )}
      {!at && recent.length > 0 && (
        <Group>
          {recent.map((path) => (
            <GroupItem
              key={path}
              title={path}
              icon={<Icon name="clock" glyph="◷" size={15} color={theme.ink2} />}
              onPress={() => choose(path)}
            />
          ))}
        </Group>
      )}
      {/* only for a folder too crowded to show whole: the Mac narrows it by name */}
      {(list?.more || !!query) && (
        <FieldRow
          placeholder="Find a folder here"
          value={needle}
          onChangeText={setNeedle}
          go="Find"
          ready={needle.trim() !== query}
          act={narrow}
          icon={(colour) => <Icon name="magnifyingglass" glyph="⌕" size={18} color={colour} />}
        />
      )}
      {!list && !error && <Text style={{ ...typo.subhead, color: theme.ink2, paddingHorizontal: 4 }}>Loading folders…</Text>}
      {list && (
        <>
          {!!at && !!list.path && (
            <Group>
              <GroupItem key="use" title="Use this folder" detail={list.path} tone="link" onPress={() => choose(list.path!)} />
            </Group>
          )}
          <Group>{list.entries.map((e) => folder(e.path, e.name))}</Group>
          {list.more && (
            <Text style={{ ...typo.footnote, color: theme.ink2, paddingHorizontal: 16 }}>
              {`Showing ${list.entries.length} of ${list.total}. Find one by name.`}
            </Text>
          )}
        </>
      )}
    </BottomSheet>
  );
}
