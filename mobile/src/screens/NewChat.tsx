// Starts a chat on the paired computer: a close disc, one hero and headline, one chip for agent, computer and project (its setup sheet holds the choices), and the composer; it opens the chat like any chat.
import type { DraftHandle } from '../presentation/drafts';
import { useDraft } from '../presentation/useDraft';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useReturned } from '../remote/relinked';
import { useOwnedRequest } from '../remote/useOwnedRequest';
import { Keyboard, Text, View } from 'react-native';
import { useTranslation } from '../ui/i18n';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { tapAway } from '../chat/tapAway';
import type { MobileRuntime } from '../contracts';
import type { Media } from '../platform/media';
import { Button, ErrorLine, useStyles } from '../components/ui';
import { IMAGE_UPDATE } from '../remote/messageIdentity';
import { messagePictures, startReady } from '../presentation/messagePictures';
import { modelName } from '../presentation/modelName';
import type { FirstMessage } from '../presentation/sentMessages';
import { AttachmentStrip } from '../components/AttachmentStrip';
import type { ChatListItem } from '../components/ChatRow';
import { AddMenu } from '../components/AddMenu';
import { Hero, HeroGlyph, PageBack } from '../components/FirstRunParts';
import { SetupChip, SetupSheet, computerState, setupLine, type SetupRow } from '../components/NewChatSetup';
import { Composer } from '../components/Composer';
import { ComposerMenu, SkillChips } from '../components/ComposerMenu';
import { ComposerNotes, hasNotes } from '../components/ComposerNotes';
import { ComposerPills } from '../components/ComposerPills';
import { usualPermission } from '../presentation/composerPills';
import { useComposerVoice } from '../remote/useComposerVoice';
import { usePicking } from '../remote/usePicking';
import type { Rect } from '../ui/ds/popoverPlace';
import { useComposerMenu } from '../remote/useComposerMenu';
import { popupAt } from '../remote/composerMenu';
import { Notice } from '../components/Notice';
import { PageHeader } from '../components/PageHeader';
import { AccountSheet, AgentSheet, ComputerSheet, ModelSheet } from '../components/NewChatSheets';
import { CredentialNote, CredentialSheet } from '../components/CredentialSheet';
import { useCredentialPick } from '../remote/useCredentialPick';
import { FolderSheet, MachineSheet } from '../components/MachineSheets';
import { folderChip } from '../remote/folders';
import { useMacFolder } from '../remote/useMacFolder';
import { MacProjectSheets, projectChip } from '../components/MacProjectSheets';
import { useMachinePick } from '../remote/useMachinePick';
import { awayLine, newChatStatus } from '../presentation/newChatStatus';
import { useMacLine, useMacLink } from '../macLink';
import { explain, loadOptions, loadStart, type Capabilities, type Harness, type Options, type Project } from '../remote/client';
import { startPicks } from '../remote/startPicks';
import { useShareHandoff } from '../share/useShareHandoff';
import { randomId } from '../platform/randomId';
import { lostInFlight, unconfirmedNotice } from '../remote/unconfirmed';
import { startMemory } from '../remote/startMemory';
import { useLastPicks } from '../remote/useLastPicks';
import { startHarness } from '../remote/startHarness';
import { kindOfAgent, type StartPrefs } from '../../../shared/harnessStart.mjs';
import { useHardwareBack } from '../useHardwareBack';
import { useKeyboardLift } from '../useKeyboardLift';
import { sourceWords } from '../remote/credentialLine';

type Sheet = 'setup' | 'agent' | 'computer' | 'project' | 'folder' | 'model' | 'account' | 'signin' | null;
/** The composer keeps 8 pt under itself; where there is no home indicator it stands this much higher still. */
const REST = 6;

export function NewChat({
  runtime,
  media,
  open,
  created,
  sending,
  back,
  drafts,
  focus = false,
}: {
  runtime: MobileRuntime;
  media: Media;
  /** The chat is started: open it, with what was sent (shown at once as your message) and the Mac's warning, if it gave one. */
  open: (chatId: string, sent: FirstMessage) => void;
  /** An accepted start remains in Chats even if the person dismissed the composer before it answered. */
  created?: (row: ChatListItem) => void;
  /** Start was tapped (the text) or the Mac refused or lost it (null): the app shows the chat's page over this one, which keeps its text, files and picks for a refusal. */
  sending: (text: string | null, startId?: string, pictures?: string[]) => void;
  back: () => void;
  /** The first message's draft, kept outside this screen for the app's lifetime, so a dropped connection that unmounts this screen does not lose it. */
  drafts: DraftHandle;
  /** The page opens with the keyboard up: a computer was just paired, and the first message is next. */
  focus?: boolean;
}) {
  const styles = useStyles();
  const { t } = useTranslation();
  const mac = useMacLink();
  const macLine = useMacLine();
  const [sheet, showSheet] = useState<Sheet>(null);
  // a picker opened from the setup sheet returns to it; any other way a sheet closes forgets that
  const [backToSetup, setBackToSetup] = useState(false);
  const setSheet = (next: Sheet) => {
    if (next === null || next === 'setup') setBackToSetup(false);
    showSheet(next);
  };
  // Start was pressed on a Host with no folder: the Folder sheet opens, and the folder picked sends what was typed
  const [afterFolder, setAfterFolder] = useState(false);
  const lift = useKeyboardLift();
  // the page keeps clear of the home indicator itself, which the keyboard covers when it is up
  const { top, bottom: home } = useSafeAreaInsets();
  const ride = useAnimatedStyle(() => ({ paddingBottom: Math.max(home, REST, lift.value) }));
  const leave = () => {
    // leaving is looking: a start whose answer was lost is not offered again
    startMemory.clear(runtime);
    back();
  };
  // a sheet answers the back button itself; the page's own back is for when none is open
  useHardwareBack(leave, sheet === null);
  const request = useOwnedRequest(runtime);
  const [start, setStart] = useState<{
    harnesses: Harness[];
    projects: Project[];
    caps: Capabilities;
    start: StartPrefs | null;
  } | null>(null);
  const [options, setOptions] = useState<Options | null>(null);
  // '' until the Mac has listed an agent
  const [harness, setHarness] = useState('');
  // the agent picked on this screen (a kind: 'codex', 'acp:kimi'), kept when the computer changes, as the app's draft keeps its pick
  const [agentPick, setAgentPick] = useState<string | null>(null);
  const [project, setProject] = useState<string | null>(null);
  const [model, setModel] = useState<string | null>(null);
  const [effort, setEffort] = useState<string | null>(null);
  const [permission, setPermission] = useState<string | null>(null);
  const [text, setText] = useDraft(drafts);
  const [account, setAccount] = useState<string | null>(null);
  const [worktree, setWorktree] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [optionsError, setOptionsError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // the chat may have been started as the connection went: starting again is safe (the same start id), but the list is looked at first
  const [unconfirmed, setUnconfirmed] = useState(() => startMemory.lost(runtime));
  const loads = useRef(0);
  const alive = useRef(true);
  const { files, start: startChat, acknowledgeShare } = useShareHandoff(runtime, request);
  // what + offers, where its menu stands (the composer's box), and the voice
  const picking = usePicking(media, files);
  const [adding, setAdding] = useState<Rect | null>(null);
  const voice = useComposerVoice({ media, request, caps: start?.caps ?? null, draft: text, setDraft: setText });
  const macFolder = useMacFolder(start?.caps ?? null, request.pair ?? null, setProject, setWorktree);
  // where the chat runs: this Mac, or a Host the Mac lists (then its agents and a folder there)
  const where = useMachinePick(start?.harnesses ?? []);
  // the / and @ menus read this Mac's agent and project; a chat on another machine has no files or skills of this Mac's, so no menu there
  const menuOn = !!harness && !where.remote;
  // a chat on a machine: what it will use, and the person's pick of another source
  const { agent: machineAgent, machineName, using, choices, source, setSource } = useCredentialPick(where, harness);
  const menu = useComposerMenu(request, { harness, projectId: project }, menuOn ? text : '', setText);
  const memory = useLastPicks(mac.pairId, where, { start, harness, options }, { setModel, setEffort });
  // the agent the chat starts on, by the app's own rule (startHarness.ts): what can't run on the picked computer gives way as it does there
  useEffect(() => {
    if (!start) return;
    const pick = { listed: where.harnesses, remote: where.remote, host: where.host, pick: agentPick };
    setHarness(startHarness({ ...pick, remembered: memory.harness(), start: start.start }));
  }, [start, where.harnesses, where.remote, where.host, agentPick, memory.harness]);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  const begin = useCallback(() => {
    const mine = ++loads.current;
    setStart(null);
    setError(null);
    loadStart(request)
      .then((loaded) => {
        if (mine !== loads.current) return;
        setStart(loaded);
      })
      .catch((e) => {
        if (mine === loads.current) setError(explain(e));
      });
  }, [request]);
  useEffect(() => {
    begin();
    return () => {
      ++loads.current;
    };
  }, [begin]);
  // what was read stays through an outage; only what the outage kept from being read is read when the computer is back
  const [again, setAgain] = useState(0);
  useReturned(runtime, () => (start ? !options && setAgain((n) => n + 1) : begin()));
  useEffect(() => {
    if (!start || !harness) return;
    void again;
    let active = true;
    setOptions(null);
    setOptionsError(null);
    loadOptions(request, harness, start.caps.ceiling)
      .then((loaded) => {
        if (!active) return;
        setOptions(loaded);
        memory.apply(harness, loaded);
        // a Mac whose current permission the phone may not set leaves none picked: the most careful one it may use stands in, never the Mac's own
        setPermission(loaded.permission ?? loaded.permissions.find((p) => !p.disabled)?.id ?? null);
        setAccount(null);
      })
      .catch((e) => active && setOptionsError(explain(e)));
    return () => {
      active = false;
    };
  }, [request, start, harness, memory, again]);
  async function submit() {
    // the Start button is off while busy, so a start in flight is never asked for again
    if (!startReady(text, files.items, where.remote)) return;
    const pictures = messagePictures(files.items);
    if (where.remote && !where.folder) {
      setAfterFolder(true);
      setSheet('folder');
      return;
    }
    setBusy(true);
    setError(null);
    setUnconfirmed(false);
    let startId: string | undefined;
    try {
      const picks = startPicks({
        harness,
        text,
        model,
        effort,
        permission,
        account,
        project,
        worktree,
        attachments: files.ids,
        skills: menu.skills,
        where,
        macFolder,
        source,
      });
      // the same picks keep the same start id, so a retry after a lost answer (even after the screen was left and opened again) starts one chat; changed picks get a new one
      startId = startMemory.idFor(runtime, JSON.stringify([runtime.snapshot().user?.id, runtime.snapshot().selectedPair, picks]), randomId);
      const nativeId = pictures.length ? runtime.messageIdentity?.('chat.start', null, startId) : undefined;
      if (pictures.length && !nativeId) throw new Error(IMAGE_UPDATE);
      startMemory.retrying(runtime);
      Keyboard.dismiss();
      sending(text, startId, pictures.length ? pictures : undefined);
      const { chatId, warning } = await startChat({
        ...picks,
        startId,
      });
      startMemory.clear(runtime, startId);
      acknowledgeShare();
      memory.remember({ harness, model, effort }, where.folder);
      created?.({
        id: chatId,
        title: text.trim().split('\n')[0].slice(0, 100) || 'New chat',
        at: Date.now(),
        harness,
        projectId: picks.projectId,
        project: start?.projects.find((p) => p.id === picks.projectId)?.label,
        hostId: where.remote ? where.host : undefined,
      });
      if (!alive.current) return;
      drafts.set('');
      open(chatId, { text, id: startId, ...(pictures.length ? { pictures, nativeId } : {}), ...(warning ? { warning } : {}) });
    } catch (e) {
      // back to this page, which still holds the text, files and picks
      if (alive.current) sending(null);
      // the connection going unmounts this screen: what it learned is kept for the next one
      const lost = lostInFlight(e);
      if (lost) startMemory.markLost(runtime, startId);
      if (alive.current) {
        if (lost) setUnconfirmed(true);
        else setError(explain(e));
        setBusy(false);
      }
    }
  }
  const ready =
    !!start &&
    !!harness &&
    !!options &&
    (options.permissions.length === 0 || !!permission) &&
    startReady(text, files.items, where.remote) &&
    mac.online &&
    !files.sending &&
    !busy;
  // the folder picked after Start was pressed starts the chat (with what this render holds); closing the sheet with none gives it up
  const submitNow = useRef(submit);
  submitNow.current = submit;
  useEffect(() => {
    if (!afterFolder) return;
    if (where.folder) {
      setAfterFolder(false);
      void submitNow.current();
    } else if (sheet !== 'folder') setAfterFolder(false);
  }, [afterFolder, where.folder, sheet]);
  const picked = options?.models.find((m) => m.id === model);
  const effortLabel = picked?.efforts.find((e) => e.id === effort)?.label;
  const named = options && modelName(options.models, model);
  const allowed = options?.permissions.find((p) => p.id === permission);
  const away = mac.online ? null : awayLine({ name: mac.name, line: macLine });
  const status = away ?? newChatStatus({ start, error, where, busy, uploading: files.sending, harness, options, optionsError, permission });
  // the agent picked, from the Mac's list (none until the Mac lists one)
  const agent = where.harnesses.find((h) => h.id === harness);
  // the one chip names where the chat will run; its sheet holds the choices, and a picker opened from it returns to it
  const here = macFolder.folder
    ? folderChip(macFolder.folder)
    : projectChip(
        start?.projects.find((p) => p.id === project),
        worktree,
      );
  const place = where.remote ? (where.folder ? folderChip(where.folder) : null) : here;
  const line = setupLine({
    agent: agent?.label,
    computer: where.machine?.name ?? mac.name,
    place: start && (where.remote || start.projects.length > 0 || macFolder.offered) ? place : null,
    state: computerState(where.machine, mac),
    needsFolder: where.remote && !where.folder,
  });
  const openPicker = (next: Sheet) => {
    showSheet(next);
    setBackToSetup(true);
  };
  const closePicker = () => setSheet(backToSetup ? 'setup' : null);
  const rows: SetupRow[] = [];
  if (agent) rows.push({ key: 'agent', title: t('firstRun.newChat.agent'), value: agent.label, open: () => openPicker('agent') });
  rows.push({
    key: 'computer',
    title: t('firstRun.newChat.computer'),
    value: where.machine?.name ?? mac.name,
    open: () => openPicker('computer'),
  });
  if (where.remote)
    rows.push({ key: 'project', title: t('firstRun.newChat.folder'), value: folderChip(where.folder), open: () => openPicker('folder') });
  else if (start && (start.projects.length > 0 || macFolder.offered))
    rows.push({ key: 'project', title: t('firstRun.newChat.project'), value: here, open: () => openPicker('project') });
  if (choices.length > 0)
    rows.push({
      key: 'account',
      title: t('firstRun.newChat.account'),
      value: source ? sourceWords(source, machineName) : t('firstRun.newChat.automatic'),
      open: () => openPicker('signin'),
    });
  else if (!where.remote && options && options.accounts.length > 1)
    rows.push({
      key: 'account',
      title: t('firstRun.newChat.account'),
      value: options.accounts.find((a) => a.id === account)?.label ?? t('firstRun.newChat.automatic'),
      open: () => openPicker('account'),
    });
  return (
    // New chat is a native full page, outside the app frame's keyboard avoidance: it lifts its own composer above the keyboard
    <View style={styles.page}>
      <Animated.View style={[{ flex: 1, paddingTop: top }, ride]}>
        <PageHeader left={<PageBack close onPress={leave} />} />
        <View
          onTouchEnd={tapAway}
          style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: 48, paddingHorizontal: 16 }}
        >
          <Hero glyph={<HeroGlyph name="square.and.pencil" glyph="✎" />} title={t('firstRun.newChat.headline')} line={status}>
            <ErrorLine text={away ? null : (error ?? optionsError)} />
            {!away && (start ? !!optionsError : !!error) && (
              <Button secondary title={t('firstRun.newChat.retry')} onPress={start ? () => setAgain((n) => n + 1) : begin} />
            )}
            {unconfirmed && <Notice {...unconfirmedNotice('start')} />}
          </Hero>
        </View>
        {!!start && (
          <View style={{ alignItems: 'center', paddingHorizontal: 16, paddingBottom: 12 }}>
            <SetupChip
              lead={line.lead}
              tail={line.tail && { text: t(`firstRun.newChat.${line.tail.key}`), ask: line.tail.ask }}
              onPress={() => setSheet('setup')}
            />
          </View>
        )}
        {where.remote && (
          <View style={{ paddingHorizontal: 24, paddingBottom: 8, gap: 4 }}>
            <CredentialNote agent={machineAgent} source={source} using={using} machineName={machineName} />
            {!!text && !!popupAt(text, text.length, []) && <Text style={styles.muted}>File references and skills stay on this Mac.</Text>}
          </View>
        )}
        <Composer
          draft={busy ? '' : text}
          setDraft={setText}
          placeholder={t('firstRun.newChat.placeholder')}
          autoFocus={focus}
          voice={voice}
          onAttach={setAdding}
          carries={files.items.length > 0 || menu.skills.length > 0}
          tray={
            files.items.length || menu.skills.length || hasNotes(voice, picking) ? (
              <>
                <AttachmentStrip items={files.items} retry={files.retry} remove={files.remove} />
                <SkillChips skills={menu.skills} remove={menu.removeSkill} />
                <ComposerNotes voice={voice} picking={picking} />
              </>
            ) : null
          }
          suggest={menu.menu ? <ComposerMenu menu={menu.menu} pick={menu.pick} /> : null}
          fieldProps={
            menuOn ? { onChangeText: menu.onChangeText, selection: menu.selection, onSelectionChange: menu.onSelectionChange } : undefined
          }
          pills={
            named ? (
              <ComposerPills
                words={{ model: named, detail: effortLabel }}
                permission={allowed && !usualPermission(allowed.id) ? allowed : null}
                openModel={() => setSheet('model')}
                openPermission={() => setSheet('model')}
              />
            ) : null
          }
          disabled={!ready}
          sendLabel="Start chat"
          send={() => void submit()}
        />
      </Animated.View>
      {start && (
        <>
          <SetupSheet open={sheet === 'setup'} close={() => setSheet(null)} rows={rows} />
          <AgentSheet
            open={sheet === 'agent'}
            close={closePicker}
            harnesses={where.harnesses}
            harness={harness}
            pick={(id) => setAgentPick(kindOfAgent(id))}
          />
          {where.machines ? (
            <MachineSheet open={sheet === 'computer'} close={closePicker} machines={where.machines} picked={where.host} pick={where.pick} />
          ) : (
            <ComputerSheet open={sheet === 'computer'} close={closePicker} name={mac.name} online={mac.online} />
          )}
          {where.remote && (
            <FolderSheet open={sheet === 'folder'} close={closePicker} request={request} machine={where.host} pick={where.setFolder} />
          )}
          <MacProjectSheets
            {...{ sheet, request, project, worktree, setWorktree, macFolder }}
            open={setSheet}
            dismissSheet={closePicker}
            here={!where.remote}
            pairId={request.pair ?? null}
            projects={start.projects}
          />
          <CredentialSheet open={sheet === 'signin'} close={closePicker} choices={choices} source={source} using={using} pick={setSource} />
          {options && (
            <AccountSheet open={sheet === 'account'} close={closePicker} accounts={options.accounts} account={account} pick={setAccount} />
          )}
          {options && (
            <ModelSheet
              open={sheet === 'model'}
              close={closePicker}
              // an account is this Mac's: not offered for a chat on a Host
              options={where.remote ? { ...options, accounts: [] } : options}
              model={model}
              effort={effort}
              permission={permission}
              account={account}
              pickModel={(id) => {
                setModel(id);
                // an effort the new model does not list is replaced by its own default
                const next = options.models.find((m) => m.id === id);
                if (!next?.efforts.some((e) => e.id === effort)) setEffort(next?.defaultEffort ?? null);
              }}
              pickEffort={setEffort}
              pickPermission={setPermission}
              pickAccount={setAccount}
            />
          )}
        </>
      )}
      {picking && (
        <AddMenu
          anchor={adding}
          onClose={() => setAdding(null)}
          picking={picking}
          full={files.full}
          model={named ? { value: named, open: () => setSheet('model') } : undefined}
          permission={options?.permissions.length ? { value: allowed?.label, open: () => setSheet('model') } : undefined}
          computer={start ? { value: where.machine?.name ?? mac.name, open: () => setSheet('computer') } : undefined}
        />
      )}
    </View>
  );
}
