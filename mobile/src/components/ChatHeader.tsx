// A chat's header: the round glass Back, the title with one line under it (the agent, the computer, the folder, or what is wrong), and one piece of glass with the ⋯ menu, and the usage ring once it matters.
import { useCallback, useContext, useState } from 'react';
import { View } from 'react-native';
import { useMacLine, useMacLink, useMachines } from '../macLink';
import { explain, type Owned } from '../remote/client';
import { useKnownMachines } from '../remote/knownMachines';
import { MoveSheet } from './MoveSheet';
import { hostOfflineLine } from '../remote/machines';
import { archiveChat, pinChat, renameChat, setPermission, UPDATE, type ChatControls } from '../remote/controls';
import { useTheme } from '../theme';
import { useHardwareBack } from '../useHardwareBack';
import { BackDisc } from './BackDisc';
import { BottomSheet } from './BottomSheet';
import { ChatMenu, type ChatMenuItem, type ChatMenuSection } from './ChatMenu';
import { ChatLinkContext } from '../chatLinks';
import { ComputerSheet } from './ComputerSheet';
import type { SettingsStart } from '../remote/useSettingsRoute';
import { RING_FROM_USED } from '../remote/usageGlance';
import { Glass } from '../ui/ds/Glass';
import { SubsessionsContext } from '../presentation/subchats';
import { Group, GroupItem, GroupLabel } from './Grouped';
import { HeadLine } from './HeadLine';
import { Icon } from './Icon';
import { PageHeader } from './PageHeader';
import { SubchatsSheet } from './SubchatsSheet';
import { ErrorLine } from './ui';
import { BESIDE_FIELD, ComposerDisc } from './ComposerParts';
import { typo } from '../typography';
import { usePerfRender } from '../perfLog';
import { SUB_SESSION } from '../useChatTrail';
import { useUsageRing } from './useUsageRing';
import { OnFirstOpen } from './OnFirstOpen';
import type { Known, RingMemory } from '../remote/lastKnown';
import { TextInput } from '../ui/ds/TextInput';

type Sheet = 'permissions' | 'rename' | 'move' | 'subchats' | 'computer' | null;

/** Under the title while the messages shown are the ones the phone keeps. */
const SAVED_LINE = 'Saved on this phone';

/** "+4 −2"; "2 files" when the files changed no lines (renamed, binary); "None yet"; nothing before the counts are read. */
export function changesValue(lines: { added: number; removed: number; files: number } | null | undefined) {
  if (!lines) return null;
  if (lines.added || lines.removed) return `+${lines.added} −${lines.removed}`;
  return lines.files ? `${lines.files} ${lines.files === 1 ? 'file' : 'files'}` : 'None yet';
}

/** A screen pushed over a chat (Changes, Terminal): the glass Back, its name and the line under it. */
export function ScreenHeader({
  title,
  subtitle,
  back,
  backLabel = 'Back to chat',
}: {
  title: string;
  subtitle?: string;
  back: () => void;
  /** what Back is read as: the chat it returns to by default */
  backLabel?: string;
}) {
  useHardwareBack(back);
  const line = useMacLine();
  return <PageHeader title={title} subtitle={line ?? subtitle} left={<BackDisc label={backLabel} onPress={back} />} />;
}

export function useChatHeader({
  request,
  chatId,
  title,
  subtitle,
  working,
  back,
  backLabel = 'Back to chats',
  review,
  terminal,
  lines,
  pinned = false,
  changed,
  archived,
  where,
  find,
  controls,
  reload,
  unsupported,
  hostId,
  last,
  learned,
  saved = false,
  elsewhere = false,
  gone = false,
  failed,
}: {
  request: Owned;
  chatId: string;
  title?: string;
  subtitle?: string;
  /** where the agent is working right now (a site, an app), said under the title while a turn runs */
  working?: string | null;
  back: () => void;
  /** what Back is read as: the chat list, or the parent a sub-session was opened from */
  backLabel?: string;
  /** opens Changes; absent where review is not offered */
  review?: () => void;
  /** opens the Terminal; absent where the Mac offers none */
  terminal?: () => void;
  /** the lines the chat changed, for the Changes entry */
  lines?: { added: number; removed: number; files: number } | null;
  pinned?: boolean;
  /** the chat list changed (pinned, renamed): read it again */
  changed?: () => void;
  /** the chat was archived: leave it */
  archived?: () => void;
  /** opens a page of Settings: with it the line under the title opens what is known of the computer, or the machine's own page */
  where: (page: SettingsStart) => void;
  /** opens Find in this chat; absent in a build without it */
  find?: () => void;
  /** the chat's controls as read for this screen (useChatControls); null greys the settings */
  controls: ChatControls | null;
  /** reads the controls again after a change */
  reload: () => void;
  /** why this chat has no controls on the phone (it runs on a machine that offers none yet), in the machine's name; absent when the Mac just lacks them */
  unsupported?: string | null;
  /** the Host the chat runs on; absent for a chat on the Mac itself */
  hostId?: string;
  /** what the chat's header last showed (the ring, the agent, the permission): drawn until the Mac has answered */
  last?: Known;
  /** keeps what the Mac answered for the next visit */
  learned?: (patch: Known) => void;
  /** the messages shown are the ones this phone keeps, not read from the computer now */
  saved?: boolean;
  /** another chat waits for the person: Back says so */
  elsewhere?: boolean;
  /** the computer does not have this chat: nothing in its menu could be done, so there is none */
  gone?: boolean;
  /** what went wrong with an action that has no sheet of its own (pin, archive), for the page to show; null takes it away */
  failed?: (message: string | null) => void;
}) {
  usePerfRender('Thread'); // called once per render of the chat screen that owns this header
  const theme = useTheme();
  const subchats = useContext(SubsessionsContext);
  const openChat = useContext(ChatLinkContext);
  const mac = useMacLink();
  const connection = useMacLine();
  // the live list for what can be done now (a list kept from before Host access closed offers nothing); the kept one only names a machine while the Mac is away
  const live = useMachines();
  const machines = useKnownMachines();
  // a chat on a Host runs on while the Mac is away: the line under the title says where, as the chat list's row does
  const runsOn = hostOfflineLine(machines, hostId, mac.away);
  useHardwareBack(back);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  /** An action from a sheet says what went wrong in that sheet, which stays open; one from the menu says it on the page. */
  async function act(work: () => Promise<unknown>, after?: () => void, say: (message: string | null) => void = setError) {
    setBusy(true);
    say(null);
    try {
      await work();
      after?.();
    } catch (e) {
      say(explain(e));
    } finally {
      setBusy(false);
    }
  }
  const onPage = (message: string | null) => failed?.(message);
  const show = (next: Sheet) => {
    setError(null);
    setSheet(next);
  };
  // a chat on a machine names it, where it names the Mac's link for any other
  const machineName = hostId ? machines?.find((m) => m.id === hostId)?.name : undefined;
  const methods = controls?.methods;
  const options = controls?.options;
  // the plan this chat's next message spends: read anew when its agent, model or login changes, or a pick is accepted
  const learnRing = useCallback((ring: RingMemory | null) => learned?.({ ring }), [learned]);
  const ring = useUsageRing({
    request,
    online: mac.online,
    target: { chatId },
    identity: JSON.stringify([controls?.harness?.id, options?.model, options?.account, controls?.saving]),
    macName: mac.name,
    last: last?.ring,
    learned: learnRing,
  });
  const permissionWord = options ? options.permissionLabel : last?.pill?.permission;
  const value = changesValue(lines);
  const screens: ChatMenuItem[] = [];
  if (find) screens.push({ label: 'Find', icon: 'magnifyingglass', onPress: find });
  if (review) screens.push({ label: 'Changes', detail: value ?? undefined, icon: 'plus.forwardslash.minus', onPress: review });
  if (terminal) screens.push({ label: 'Terminal', icon: 'apple.terminal', onPress: terminal });
  if (subchats.length && openChat)
    screens.push({ label: `Sub-chats  ${subchats.length}`, icon: 'bubble.left.and.bubble.right', onPress: () => show('subchats') });
  const rename: ChatMenuItem = {
    label: 'Rename',
    icon: 'pencil',
    disabled: !methods?.rename,
    onPress: () => {
      setName(title ?? '');
      show('rename');
    },
  };
  const archive: ChatMenuItem = {
    label: 'Archive',
    icon: 'archivebox',
    destructive: true,
    disabled: !methods?.archive,
    onPress: () => void act(() => archiveChat(request, chatId), archived, onPage),
  };
  const settings: ChatMenuItem[] = [
    {
      label: 'Permissions',
      detail: permissionWord ?? undefined,
      icon: 'checkmark.shield',
      disabled: !methods?.permit,
      onPress: () => show('permissions'),
    },
    {
      label: pinned ? 'Unpin' : 'Pin',
      icon: pinned ? 'pin.slash' : 'pin',
      disabled: !methods?.pin,
      onPress: () => void act(() => pinChat(request, chatId, !pinned), changed, onPage),
    },
    ...(methods?.rename ? [rename] : []),
    // only with the Mac there (it carries the chat over) and a machine to move to; a Mac with no Hosts sends none
    ...(mac.online && live && live.length > 1
      ? [{ label: 'Move to another computer', icon: 'arrow.left.arrow.right' as const, onPress: () => show('move') }]
      : []),
  ];
  // what this Mac cannot do yet is grouped under the one thing that gives it; one that is away and has not said what it can do is not called old
  const later = [rename, archive].filter((item) => item.disabled);
  const sections: ChatMenuSection[] = [
    { items: screens },
    { items: settings },
    ...(methods?.archive ? [{ items: [archive] }] : []),
    ...(later.length ? [{ title: unsupported ?? (methods || mac.online ? UPDATE.menu : undefined), items: later }] : []),
  ];
  const machineLabel = machineName ? `Runs on ${machineName}` : hostId ? `${mac.name}, ${mac.word}` : `Runs on ${mac.name}, ${mac.word}`;
  // the line: who runs the chat, the computer where there is a choice of them, and what it works on; a sub-chat names its parent instead, a machine not
  // listed is not guessed. What is wrong with the connection stands in its place, after a dot
  const child = subtitle?.startsWith(SUB_SESSION);
  const [agent, ...about] = subtitle && !child ? subtitle.split(' · ') : [controls?.harness?.label ?? last?.agent ?? undefined];
  const choice = mac.several || (machines?.length ?? 0) > 1;
  const computer = machineName ?? (hostId || !choice ? null : mac.name);
  const wrong = runsOn ? null : (connection ?? (saved ? SAVED_LINE : null));
  const parts = child && !working ? [subtitle] : runsOn ? [agent, runsOn] : [agent, computer, working ?? about.join(' · ')];
  const line = wrong ?? (parts.filter(Boolean).join(' · ') || mac.name);
  const ringed = ring.used !== null && ring.used >= RING_FROM_USED;
  const openPlace = () => (machineName && live ? where(`machine:${hostId}`) : show('computer'));
  return {
    bar: (
      <PageHeader
        title={title ?? 'Chat'}
        subtitle={<HeadLine text={line} state={!!wrong} place={machineLabel} onPress={openPlace} />}
        left={<BackDisc label={backLabel} waiting={elsewhere} onPress={back} />}
        right={
          gone ? undefined : (
            <Glass shape={ringed ? 'capsule' : 'disc'} interactive>
              {ringed && ring.button}
              <ChatMenu sections={sections.filter((section) => section.items.length > 0)} />
            </Glass>
          )
        }
      />
    ),
    /** Opens the header's own Permissions sheet: the composer's pill and + menu lead there too. */
    permissions: () => show('permissions'),
    sheets: (
      <>
        {ring.sheet}
        <ComputerSheet open={sheet === 'computer'} onClose={() => setSheet(null)} page={where} />
        <OnFirstOpen open={sheet === 'permissions'}>
          <BottomSheet open={sheet === 'permissions'} title="Permissions" onClose={() => setSheet(null)}>
            {options && (
              <>
                <Group>
                  {options.permissions.map((p) => (
                    <GroupItem
                      key={p.id}
                      title={p.label}
                      // a mode the Mac cannot use now says why instead of what it does
                      detail={p.disabled ?? (p.detail || undefined)}
                      end={p.id === options.permission ? 'check' : 'none'}
                      muted={!!p.disabled}
                      onPress={
                        p.disabled
                          ? undefined
                          : p.id === options.permission
                            ? () => setSheet(null)
                            : () =>
                                void act(
                                  () => setPermission(request, methods!.permit!, chatId, p.id),
                                  () => {
                                    setSheet(null);
                                    reload();
                                  },
                                )
                      }
                    />
                  ))}
                </Group>
                {options.macOnly.map((label) => (
                  <GroupLabel key={label}>{`${label} is only available on your Mac.`}</GroupLabel>
                ))}
                {options.permission === null && !!options.permissionLabel && (
                  <GroupLabel>{`Now: ${options.permissionLabel}, which only your Mac can set.`}</GroupLabel>
                )}
                <ErrorLine text={error} />
              </>
            )}
          </BottomSheet>
        </OnFirstOpen>
        {!!live && (
          <OnFirstOpen open={sheet === 'move'}>
            <MoveSheet
              open={sheet === 'move'}
              onClose={() => setSheet(null)}
              request={request}
              chatId={chatId}
              hostId={hostId}
              machines={live}
              agent={controls?.harness ?? null}
              moved={() => {
                changed?.();
                reload();
              }}
            />
          </OnFirstOpen>
        )}
        <OnFirstOpen open={sheet === 'rename'}>
          <BottomSheet open={sheet === 'rename'} title="Rename chat" onClose={() => setSheet(null)}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 4 }}>
              <TextInput
                autoFocus
                value={name}
                onChangeText={setName}
                placeholder="Chat name"
                placeholderTextColor={theme.ink3}
                accessibilityLabel="Chat name"
                returnKeyType="done"
                style={{
                  flex: 1,
                  minHeight: 48,
                  borderRadius: 24,
                  paddingHorizontal: 16,
                  ...typo.body,
                  color: theme.ink,
                  backgroundColor: theme.surface,
                }}
              />
              <ComposerDisc
                label="Save name"
                tone="ink"
                box={BESIDE_FIELD}
                disabled={busy || !name.trim()}
                icon={(colour) => <Icon name="checkmark" glyph="✓" size={18} color={colour} />}
                onPress={() =>
                  void act(
                    () => renameChat(request, chatId, name.trim()),
                    () => {
                      setSheet(null);
                      changed?.();
                    },
                  )
                }
              />
            </View>
            <ErrorLine text={error} />
          </BottomSheet>
        </OnFirstOpen>
        <OnFirstOpen open={sheet === 'subchats'}>
          <SubchatsSheet open={sheet === 'subchats'} rows={subchats} onClose={() => setSheet(null)} openChat={(id) => openChat?.(id)} />
        </OnFirstOpen>
      </>
    ),
  };
}

/**
 * The header with its sheets in one piece. A screen that has content after the header draws the sheets itself, last
 * (`useChatHeader`): a sheet drawn before the page body would sit under it.
 */
export function ChatHeader(props: Parameters<typeof useChatHeader>[0]) {
  const { bar, sheets } = useChatHeader(props);
  return (
    <>
      {bar}
      {sheets}
    </>
  );
}
