// Settings as a pushed page: the account, the computers with their state words (Add a computer opens pairing), the app's rows, About and Join the community, then Sign out and Delete account.
import { useEffect, useState } from 'react';
import { Linking } from 'react-native';
import { COMMUNITY_URL } from '../../../shared/community.mjs';
import type { FirstMessage, MobileRuntime, MobileSnapshot } from '../contracts';
import type { ChatListItem } from '../components/ChatRow';
import { Group, GroupItem, GroupLabel } from '../components/Grouped';
import { SettingsFrame } from '../components/SettingsFrame';
import { ErrorLine } from '../components/ui';
import { APPEARANCE_WORD, type AppearanceControl } from '../appearance';
import type { HapticsControl } from '../haptics';
import { macState, macWord, useMachines } from '../macLink';
import { useListedMachines } from '../remote/knownMachines';
import type { SettingsStart } from '../remote/useSettingsRoute';
import { Switch } from '../ui/ds/Switch';
import { Tap } from '../ui/ds/Tap';
import { Text, View } from 'react-native';
import { LIVE_ACTIVITY_AVAILABLE } from '../push/liveActivity';
import type { PushController, PushUi } from '../push/controller';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { stateWord } from './settingsWords';
import { SettingsComputer } from './SettingsComputer';
import { SettingsNewChat } from './SettingsNewChat';
import { SettingsMachine } from './SettingsMachine';
import { ConnectionLogScreen, supportInput, TroubleshootScreen } from '../ui/support/screens';
import { SettingsUsage } from './SettingsUsage';
import {
  AboutPage,
  AccountPage,
  accountTitle,
  AppearancePage,
  Avatar,
  NotificationsPage,
  PrivacyPage,
  useAppearance,
} from './SettingsPages';

export type Page =
  | 'usage'
  | 'main'
  | 'account'
  | 'notifications'
  | 'appearance'
  | 'privacy'
  | 'about'
  | `computer:${string}`
  | `machine:${string}`
  | `newchat:${string}`
  | `troubleshoot:${string}`
  | `check:${string}`
  | `hostlog:${string}`
  | `log:${string}`;

const summary = (pushUi: PushUi, liveActivity: boolean) =>
  pushUi.step !== 'granted'
    ? 'Off'
    : (pushUi.prefs.enabled ? 'On' : 'Off') + (liveActivity ? ` · Live Activity ${pushUi.prefs.liveActivity ? 'on' : 'off'}` : '');

/** The Haptic feedback switch: the saved choice once read; a refused save puts the old one back. */
function HapticsSwitch({ haptics }: { haptics: HapticsControl }) {
  const [on, setOn] = useState(true);
  useEffect(() => {
    let live = true;
    void haptics.read().then((value) => live && setOn(value));
    return () => {
      live = false;
    };
  }, [haptics]);
  return (
    <Switch
      accessibilityLabel="Haptic feedback"
      value={on}
      onValueChange={(next) => {
        setOn(next);
        haptics.set(next).catch(() => setOn(!next));
      }}
    />
  );
}

/** Stands in for a build without the Appearance control, whose row is not drawn. */
export const NO_APPEARANCE: AppearanceControl = { read: async () => 'system', set: async () => undefined };

export function Settings({
  runtime,
  state,
  push,
  pushUi,
  appearance,
  haptics,
  developer,
  liveActivityAvailable = LIVE_ACTIVITY_AVAILABLE,
  busy,
  error,
  version,
  devEndpoints,
  home,
  pair,
  connect,
  remove,
  signOut,
  deleteAccount,
  uninvited = false,
  start,
  machineChats,
}: {
  runtime: MobileRuntime;
  state: MobileSnapshot;
  push?: PushController;
  pushUi: PushUi;
  appearance?: AppearanceControl;
  haptics?: HapticsControl;
  developer?: boolean;
  /** Whether this build has the Live Activity: its switch and its summary are drawn only then. */
  liveActivityAvailable?: boolean;
  busy: boolean;
  error: string | null;
  version?: string;
  devEndpoints?: { relayUrl: string; accountOrigin: string };
  /** Closes the sheet: its ✕ and the hardware back button. */
  home: () => void;
  pair: () => void;
  connect: (pairId: string) => void;
  remove: (pairId: string) => void;
  signOut: () => void;
  deleteAccount: (confirm: string) => Promise<void>;
  /** The account service says this account has no Mobile Remote. */
  uninvited?: boolean;
  /** The page to open on: a Host's own page from its card on the home; the list otherwise. */
  start?: SettingsStart;
  /** The Mac's chat list and how a chat opens, for a machine page's Chats. */
  machineChats?: { list: ChatListItem[] | null; open: (chatId: string, sent?: FirstMessage) => void };
}) {
  const theme = useTheme();
  const [page, setPage] = useState<Page>(start ?? 'main');
  const [signingOut, setSigningOut] = useState(false);
  const machines = useMachines();
  const listed = useListedMachines();
  const [mode, choose] = useAppearance(appearance ?? NO_APPEARANCE);
  const main = () => setPage('main');
  // a page opened from the drawer or a card goes back to the home, not to a list the person never opened
  const leave = start ? home : main;
  // the list closes the sheet; each page answers the hardware back itself, returning to the list
  if (page === 'usage')
    return <SettingsUsage key={JSON.stringify([state.selectedPair, state.generation])} runtime={runtime} state={state} back={leave} />;
  if (page === 'account') return <AccountPage state={state} busy={busy} back={main} deleteAccount={deleteAccount} signOut={signOut} />;
  if (page === 'notifications' && push)
    return (
      <NotificationsPage
        runtime={runtime}
        state={state}
        push={push}
        pushUi={pushUi}
        liveActivityAvailable={liveActivityAvailable}
        back={main}
      />
    );
  if (page === 'appearance') return <AppearancePage mode={mode} choose={choose} back={main} />;
  if (page === 'privacy') return <PrivacyPage back={main} />;
  if (page === 'about')
    return (
      <AboutPage
        version={version}
        devEndpoints={devEndpoints}
        developer={developer}
        machineChats={runtime.direct ? { on: runtime.direct.chat.enabled(), why: runtime.direct.chat.why() } : undefined}
        back={main}
      />
    );
  // the Mac's Hosts, in the Mac's own words, and offline while it is away: an open page of one stays; none without Host access
  const hosts = listed?.filter((item) => item.id !== 'local') ?? [];
  const host = hosts.find((item) => `machine:${item.id}` === page);
  const newChatHost = hosts.find((item) => `newchat:${item.id}` === page);
  if (newChatHost && machineChats)
    return (
      <SettingsNewChat
        machine={newChatHost}
        runtime={runtime}
        back={() => setPage(`machine:${newChatHost.id}`)}
        opened={machineChats.open}
      />
    );
  if (host)
    return (
      <SettingsMachine
        machine={host}
        back={leave}
        runtime={runtime}
        chats={machineChats}
        newChat={() => setPage(`newchat:${host.id}`)}
        troubleshoot={() => setPage(`check:${host.id}`)}
        log={() => setPage(`hostlog:${host.id}`)}
      />
    );
  const checkedHost = hosts.find((item) => `check:${item.id}` === page);
  if (checkedHost)
    return (
      <TroubleshootScreen
        read={() => supportInput(state, state.phase === 'online', checkedHost)}
        back={() => setPage(`machine:${checkedHost.id}`)}
        openLog={() => setPage(`hostlog:${checkedHost.id}`)}
      />
    );
  const loggedHost = hosts.find((item) => `hostlog:${item.id}` === page);
  if (loggedHost) return <ConnectionLogScreen back={() => setPage(`machine:${loggedHost.id}`)} />;
  const computer = state.pairs.find((item) => `computer:${item.pairId}` === page);
  if (computer)
    return (
      <SettingsComputer
        state={state}
        pairId={computer.pairId}
        pushUi={push ? pushUi : null}
        local={state.selectedPair === computer.pairId ? machines?.find((item) => item.id === 'local') : undefined}
        version={version}
        busy={busy}
        error={error}
        back={leave}
        connect={() => connect(computer.pairId)}
        remove={() => {
          leave();
          remove(computer.pairId);
        }}
        troubleshoot={() => setPage(`troubleshoot:${computer.pairId}`)}
        log={() => setPage(`log:${computer.pairId}`)}
      />
    );
  const checking = state.pairs.find((item) => `troubleshoot:${item.pairId}` === page);
  if (checking)
    return (
      <TroubleshootScreen
        read={() => supportInput(state, state.phase === 'online')}
        back={start === page ? home : () => setPage(`computer:${checking.pairId}`)}
        openLog={() => setPage(`log:${checking.pairId}`)}
      />
    );
  const logged = state.pairs.find((item) => `log:${item.pairId}` === page);
  if (logged) {
    // opened from the checks (or on its own) it goes back there, else to the computer's page
    const before = start === page ? home : () => setPage(start === `troubleshoot:${logged.pairId}` ? start : `computer:${logged.pairId}`);
    return <ConnectionLogScreen back={before} />;
  }
  const user = state.user;
  const row = (title: string, value: string | undefined, to: Page) => (
    <GroupItem key={to} title={title} value={value} end="chevron" onPress={() => setPage(to)} />
  );
  return (
    <SettingsFrame title="Settings" back={home}>
      <ErrorLine text={error} />
      <Group>
        <Tap
          key="account"
          accessibilityRole="button"
          accessibilityLabel={`${user?.name?.trim() || accountTitle(user)}, account`}
          onPress={() => setPage('account')}
          feel="row"
          rowColor={theme.fill}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingHorizontal: 16, paddingVertical: 8 }}
        >
          <Avatar user={user} size={44} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ ...typo.body, color: theme.ink }}>
              {user?.name?.trim() || accountTitle(user)}
            </Text>
            {!!user?.name?.trim() && !!user.email && (
              <Text numberOfLines={1} style={{ ...typo.footnote, color: theme.ink2 }}>
                {user.email}
              </Text>
            )}
          </View>
        </Tap>
      </Group>
      <GroupLabel>Computers</GroupLabel>
      <Group>
        {state.pairs.map((item) => {
          const mac = macState(state, item.pairId);
          return (
            <GroupItem
              key={item.pairId}
              title={item.name?.trim() || 'Computer'}
              // the Mac has stopped serving this account, which reads as nothing but offline otherwise
              value={uninvited && mac === 'offline' ? 'Not available for this account' : macWord(state, item.pairId)}
              end="chevron"
              onPress={() => setPage(`computer:${item.pairId}`)}
            />
          );
        })}
        {hosts.map((item) => (
          <GroupItem
            key={`machine:${item.id}`}
            title={item.name}
            value={stateWord(item.line)}
            end="chevron"
            onPress={() => setPage(`machine:${item.id}`)}
          />
        ))}
        <GroupItem key="add" title="Add a computer" tone="link" onPress={pair} />
      </Group>
      <GroupLabel>App</GroupLabel>
      <Group>
        {push && row('Notifications', summary(pushUi, liveActivityAvailable), 'notifications')}
        {row('Usage', undefined, 'usage')}
        {appearance && row('Appearance', APPEARANCE_WORD[mode], 'appearance')}
        {haptics && <GroupItem key="haptics" title="Haptic feedback" trailing={<HapticsSwitch haptics={haptics} />} />}
        {row('Privacy', undefined, 'privacy')}
      </Group>
      <Group>
        {row('About', version, 'about')}
        {/* the community's one link, opened in the system browser; the site redirects it to the current invite, so no invite is in the app */}
        <GroupItem
          key="community"
          title="Join the community"
          end="chevron"
          onPress={() => void Linking.openURL(COMMUNITY_URL).catch(() => undefined)}
        />
      </Group>
      {/* asked once more, as removing a computer is: signing out clears this phone's pairs, so the next use signs in and pairs again */}
      {signingOut ? (
        <Group>
          <GroupItem key="confirm" title="Confirm sign out" tone="danger" onPress={busy ? undefined : signOut} />
          <GroupItem key="cancel" title="Cancel" onPress={() => setSigningOut(false)} />
        </Group>
      ) : (
        <Group>
          <GroupItem key="ask" title="Sign out" tone="danger" onPress={busy ? undefined : () => setSigningOut(true)} />
          {/* typing the email to confirm happens on the Account page */}
          <GroupItem key="delete" title="Delete account" tone="danger" onPress={() => setPage('account')} />
        </Group>
      )}
    </SettingsFrame>
  );
}
