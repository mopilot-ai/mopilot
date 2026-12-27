// The message composer: text and attachments, mentions and slash commands, the harness, model and mode
// pickers, and sending. Its slash commands, menus and bars are in the Composer*.tsx modules beside it.

import { useComposerText } from './useComposerText';
import { useDraftRestore } from './useDraftRestore';
import { useTryNowInserts } from './useTryNowInserts';
import { useComposerStash } from './useComposerStash';
import { useSendAndGo } from './useSendAndGo';
import { ComposerStash } from './ComposerStash';
import { pressSendQueued, queuedSendable } from './queueSend';
import { QueuedList } from './QueuedList';
import { useCallback, useContext, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { composerSlashItems, hasSlashCommandToken, mentionToken, slashCommandPresentation } from '../../lib/composerSkills';
import { useStore, setDraft, toast, toastFailure, threadTitle } from '../../store/core';
import { sendMessage, giveBackToComposer, loadCloudTasks } from '../../store/send';
import { navigate } from '../../store/panes';
import { chatRoute } from '../../lib/botChatRoute';
import { sessionToken } from '../../lib/sessionMentions';
import { useComposerReferences } from './useComposerReferences';
import { withChatReferences } from '../../../shared/chatReferences.mjs';
import { acpRegistry, acpTyped, basicLabel } from '../../session/harness/acp';
import { whyText } from '../../harness/caps';
import { ModelPicker } from '../harnessPicker/HarnessPicker';
import { ContextRing } from './ContextRing';
import { RoutingChip } from './RoutingChip';
import { parseGoalCommand } from '../../lib/codexGoals';
import { composerFamily } from '../../session/harness/select';
import { useComposerHarness } from '../../session/useComposerHarness';
import { useMachineMenu } from './machineSlashItems';
import { activityUx } from '../../session/activityUx';
import { StartingChat, type StartingChatProps } from '../thread/StartingChat';
import { useClaudeCommands, useCommandProvider } from '../../session/harness/claude';
import { composeCommands, resolveTyped } from '../../harness/commands';
import { useCap } from '../../store/session/useCaps';
import { useComposerCaps } from './useComposerCaps';
import { copy } from '../../harness/copy';
import { parseBang } from '../../harness/polyfills/shell';
import { native } from '../../lib/native';
import { useComposerPlan, planCommandOff, sendAsPlan } from './useComposerPlan';
import { makeGiveBack } from './composerGiveBack';
import { errorText, ignoring } from '../../lib/ignored';
import { useComposerAttachments } from './useComposerAttachments';
import { ComposerDictation } from '../momo/ComposerDictation';
import { ComposerVoice } from './ComposerVoice';
import { prepareAudioSubmission } from '../../session/audioSubmission';
import { ComposerAttachments } from './ComposerAttachments';
import { useSelectionAttachments } from './useSelectionAttachments';
import { useComposerDrop } from './useComposerDrop';
import { useComposerDraft } from './useComposerDraft';
import { useComposerSecrets } from './useComposerSecrets';
import { isExactNative } from './exactNative';
import { SecretChips } from './SecretChips';
import { openAddSecret } from '../../store/secretChips';
import { useComposerSpeech } from './useComposerSpeech';
import { composerGoalMessage, TYPED } from '../../harness/composerGoalMessage';
import { expandPageAnnotations } from '../../lib/pageAnnotations';
import type { Attachment, Thread } from '../../store/types';
import { ComposerInput, type ComposerInputElement } from './ComposerInput';
import { useSendMorph } from '../../lib/sendMorph';
import { MentionPopup, SlashPopup, useComposerPopup, type SlashItem } from './ComposerPopups';
import { Tooltip } from '../ui/Popover';
import { Square, Spinner } from '../ui/icons';
import { SendButton } from './SendButton';
import { useSendBlock } from '../../session/useHostSigninNeed';
import { StatusStrip } from '../thread/StatusStrip';
import { useNextStep } from './useNextStep';
import { NextStepHint } from './NextStepHint';
import { acceptsNextStep } from '../../lib/nextStep';
import { recordPrompt } from '../../lib/promptHistory';
import { useComposerHistory } from './useComposerHistory';
import { composerQueuedHint, composerSendHint, composerSendIntent, composerSendShortcuts } from '../../lib/composerSendKeys';
import { useComposerSteers } from './useComposerSteers';
import { imeComposing } from '../../lib/focus';
import { ComposerStrips } from './ComposerStrips';
import type { BrowserTabOption } from './BrowserTabMentions';
import { tabRowText } from '../../store/chromePick';
import { NextMessageChip } from './NextMessageChip';
import { useSessionField } from '../../store/session/useSession';
import { composerFields } from './ComposerCommands';
import { isRunningTask } from '../../lib/tasks';
import { useComposerStop } from './useComposerStop';
import { useSlashPick } from './useSlashPick';
import { blocked, type SlashCommand, SLASH_COMMANDS, runBang, remoteOffWhy, useSlashItems, useChatFolderHere } from './ComposerSlash';
import { usePluginSlashItems } from '../../session/harness/pluginSkills';
import { AttachMenu } from './ComposerMenus';
import { ComposerModeChips, GOAL_PLACEHOLDER } from './ComposerModeChips';
import { MomoModel, MomoPlaceholder, useMomoChat } from '../momo/useMomoChat';
import { momoMenu, momoNames, momoTypedAsText } from '../../../shared/momoCommands.mjs';
import { ContextBar, FullAccessBanner, VoiceBar } from './ComposerBars';
import { sayChanged, useComposerBusy } from './useBusyRelease';

export { permissionIcon } from './ComposerMenus';

/** `text`, `plan`: send this text as a plan turn (/plan <text>); `onSent`: called once the message went out (Send and go on). */
type SubmitOptions = { raw?: boolean; steer?: boolean; text?: string; plan?: boolean; onSent?: () => void };

/* Composer */
export function Composer({ threadId, variant, inPane = false }: { threadId: string | null; variant: 'home' | 'thread'; inPane?: boolean }) {
  const draftKey = threadId ?? 'home';
  const draft = useStore((s) => s.drafts[draftKey]);
  const running = useStore((s) => (threadId ? !!s.runtime[threadId]?.activeTurnId : false));
  const prefs = useStore((s) => s.prefs);
  // plan mode and a pending switch are the chat's (main's SessionState): an approval card or a second window keeps them
  const session = useSessionField(threadId, composerFields);
  const { harness, basic, hint, acpCommands } = useComposerHarness(threadId);
  // a MoMo chat's composer has none of the coding side's chrome (#2279): no mode or access picker, project or goal; MoMo's own control in the model picker's slot
  const [momo, momoPlaceholder] = [useMomoChat(threadId), useContext(MomoPlaceholder)];
  const [slashNote, setSlashNote] = useState<{ note: string; text: string } | null>(null);
  const cloudCap = useCap(threadId, 'cloud', hint).state === 'native';
  const { chatCaps, capsLoaded, goalOffWhy, capsToSend } = useComposerCaps(threadId, hint);
  const [text, setRawText] = useState(draft?.text ?? '');
  const [goalMode, setGoalMode] = useState(draft?.goal ?? false);
  const [attachments, setRawAttachments] = useState<Attachment[]>(draft?.attachments ?? []);
  // every write to text or attachments outside history bumps this counter synchronously, retiring any in-flight recall before React commits
  const historyStep = useRef(0);
  const setText: Dispatch<SetStateAction<string>> = useCallback((v) => {
    historyStep.current++;
    setRawText(v);
  }, []);
  const setAttachments: Dispatch<SetStateAction<Attachment[]>> = useCallback((v) => {
    historyStep.current++;
    setRawAttachments(v);
  }, []);
  const { planMode, setPlanMode, planOffWhy } = useComposerPlan(threadId, session.plan, { harness, basic });
  const taRef = useRef<ComposerInputElement>(null);
  const currentDraftKey = useRef(draftKey);
  currentDraftKey.current = draftKey;
  const currentDraftOptions = useRef({ attachments, goalMode, planMode });
  currentDraftOptions.current = { attachments, goalMode, planMode };
  const boxRef = useRef<HTMLDivElement>(null);
  const { addFiles, pickFiles, addSketch, onPaste, setIncoming, admit, attachmentOff, canAttachText } = useComposerAttachments({
    draftKey,
    currentDraftKey,
    taRef,
    setAttachments,
    attachments,
    threadId,
  });
  const secrets = useComposerSecrets(draftKey, threadId);
  const speech = useComposerSpeech(threadId, draftKey, boxRef, taRef, setText);
  const { preparingReferences, prepareReferences } = useComposerReferences(
    { threadId, text, attachments, goalMode, planMode, kind: hint?.kind ?? null, cloudCap, capsLoaded },
    taRef,
  );
  const { voiceHere, voiceOn, dictationControl, ownerKey } = speech;
  const [submission, setSubmission] = useState<(StartingChatProps & { draftKey: string }) | null>(null);
  const submissionRef = useRef(submission);
  const starting = submission?.draftKey === draftKey ? submission : null;
  const { popup, setPopup, popupIndex, setPopupIndex, updatePopup, markApplied } = useComposerPopup();
  const history = useComposerHistory(threadId, setRawText, setRawAttachments, admit, historyStep);
  const chatCwd = useChatFolderHere(threadId);
  const nativeCmds = useClaudeCommands(threadId, chatCwd);
  const provider = useCommandProvider(threadId, chatCwd);
  const hiddenCommands = nativeCmds ? composeCommands(nativeCmds, chatCaps as never).hidden.length > 0 : false;
  const liveTasks = session.tasks.filter((t) => !t.ambient && isRunningTask(t));
  const { confirmStopAll, setConfirmStopAll, stopTurn, onStopKey } = useComposerStop(threadId, running, liveTasks.length, taRef);

  const { main, takesFocus } = useComposerText(threadId, inPane, setText, setAttachments, taRef);
  useDraftRestore(draftKey, taRef, takesFocus, setText, setGoalMode, setAttachments, setPopup);

  useComposerDraft(draftKey, text, attachments, setDraft, goalMode);

  useSelectionAttachments(threadId, setIncoming, taRef, admit);

  // another app is running a turn on this chat: nothing can be sent until it finishes
  const lockedOut = !!threadId && session.runningElsewhere;
  const { busy, busyWhy, busyNote, sayBlocked } = useComposerBusy(lockedOut, preparingReferences, !!starting);
  // the chat's PeerMessages opens its compose dialog, with the recipient preselected ('' lets the user choose)
  const peerCompose = threadId
    ? (targetChatId: string) =>
        window.dispatchEvent(new CustomEvent('mopilot:peer-compose', { detail: { sourceChatId: threadId, targetChatId } }))
    : undefined;
  const suggestedFollowUp = useNextStep(threadId);
  const nextStep = busyNote || attachments.length ? null : suggestedFollowUp;
  const takeNextStep = (step: string) => (setText(step), taRef.current?.setCaretAfter(step, step.length));
  const sendKeys = composerSendShortcuts(prefs.sendWith);
  const steers = useComposerSteers(threadId, capsLoaded ? chatCaps.steer : null, basic);
  const queuesFollowUps = !steers || prefs.followUp === 'queue';
  const sendHint = queuedSendable(threadId, session.queue, attachments.length > 0)
    ? composerQueuedHint(prefs.sendWith)
    : composerSendHint(prefs.sendWith, prefs.followUp, steers);
  const lastSendAt = useRef(0);
  const sendBlock = useSendBlock(threadId, harness ?? basic);
  const canSend =
    !lockedOut &&
    !preparingReferences &&
    !starting &&
    (goalMode ? text.trim().length > 0 : text.trim().length > 0 || attachments.length > 0 || secrets.count > 0);
  // the round button morphs between send, stop and voice as the Codex composer's does (composer.css)
  const voiceChat = !momo && chatCaps.voiceChat?.state === 'native'; // else the empty composer keeps a disabled Send
  const { morph, onAnimationEnd: morphEnd } = useSendMorph(running && !canSend ? 'stop' : canSend || !voiceChat ? 'send' : 'voice');
  const selectGoal = () => {
    if (blocked(threadId, 'goal')) return;
    setGoalMode(true);
    setPopup(null);
    requestAnimationFrame(() => taRef.current?.focus());
  };

  const giveBack = makeGiveBack({ draftKey, currentDraftKey, taRef, currentDraftOptions, setText, setAttachments, setGoalMode });

  // A completed local command that takes text uses or drops its attachments, one that takes none leaves them with the
  // text; a failed or refused one (it resolves false: a send main didn't take, which already said why) retains its draft.
  const runIntercepted = async (cmd: SlashCommand, args: string) => {
    // a command that takes no text (/plan, /model) uses its line alone: what was typed after it stays in the box
    const rest = cmd.takesText ? '' : args.trim();
    if (rest) {
      setPopup(null);
      setText(rest);
      setDraft(draftKey, { text: rest, attachments });
      return runPopupCommand(() => cmd.run({ threadId, args: '' }), rest);
    }
    setText('');
    setPopup(null);
    setAttachments([]);
    setDraft(draftKey, { text: '', attachments: [] });
    try {
      if ((await cmd.run({ threadId, args })) === false) giveBack(text, attachments);
    } catch (e) {
      toast(errorText(e), 'error');
      giveBack(text, attachments);
    }
  };

  // /plan typed is the composer's own mode switch, the / menu's Plan mode entry; a MoMo chat runs MoMo's commands alone
  const commandNamed = (typed: string[], names = momoNames(momo, typed)): SlashCommand | undefined =>
    names.includes('plan')
      ? { name: 'plan', takesText: true, run: ({ args }) => (args.trim() ? planSend(args.trim()) : setPlanMode(!planMode)) }
      : SLASH_COMMANDS.find((c) => names.includes(c.name));
  // "/plan <text>": Plan mode on, and the text goes now as a plan turn (a refused Plan mode keeps the typed line)
  const planSend = (rest: string) => sendAsPlan(setPlanMode, submit, rest);

  const { runPopupCommand, pick, insertSkill } = useSlashPick({
    draftKey,
    text,
    attachments,
    setText,
    setIncoming,
    closePopup: () => setPopup(null),
    input: taRef,
    currentKey: currentDraftKey,
    currentOptions: currentDraftOptions,
  });

  const submit = async (o?: SubmitOptions) => {
    const value = o?.text ?? text;
    if (!canSend || sendBlock) return sayBlocked(sendBlock, text, attachments.length);
    if (goalMode && goalOffWhy) return toast(goalOffWhy, 'error');
    if (goalMode && blocked(threadId, 'goal')) return;
    const asked = capsToSend(value, goalMode, taRef.current);
    const caps = asked instanceof Promise ? await asked : asked;
    if (!caps) return;
    setSlashNote(null);
    const raw = o?.raw === true || (momo && momoTypedAsText(value));
    if (basic && !raw && !goalMode) {
      const r = acpTyped(value, basic, acpCommands, momo ? undefined : caps.plan);
      if (r.kind === 'blocked') return toast(`/${r.name} isn't sent. Close the chat instead.`);
      // the harness pushed a command list and this isn't on it
      if (r.kind === 'unknown') return setSlashNote({ note: r.note.replace(/\s*·[^·]*$/, ''), text: value });
      if (r.kind === 'disabled' || r.kind === 'hidden')
        return toast(whyText(r.why, { label: basicLabel(basic), semantic: r.command.semantic }));
      if (r.kind === 'ui' || r.kind === 'rpc' || r.kind === 'polyfill') {
        const names = [r.command.name, ...(r.command.aliases ?? [])];
        const cmd = commandNamed(names);
        if (cmd?.needsThread && !threadId) return toast(`/${cmd.name} needs an open chat`);
        if (cmd) await runIntercepted(cmd, r.args);
        return;
      }
    }
    const sm = basic || goalMode ? null : /^\/([\w-]+)(?:\s+([\s\S]*))?$/.exec(value.trim());
    // Native commands pass through; goals, init and compaction keep their shared action handling.
    const typed = provider && sm ? resolveTyped(value, composeCommands(provider)) : null;
    if (typed && !raw) {
      if (attachmentOff && 'command' in typed && typed.command?.source === 'skill') return toast(attachmentOff);
      if (typed.kind === 'blocked') return toast(`/${typed.name} isn't sent. Close the chat instead.`);
      if (typed.kind === 'unknown') return setSlashNote({ note: typed.note.replace(/\s*·[^·]*$/, ''), text: value });
      if (typed.kind === 'disabled' || typed.kind === 'hidden')
        return toast(whyText(typed.why, { label: provider!.label, semantic: typed.command.semantic }));
    }
    const passthrough = typed?.kind === 'passthrough' && !!typed.command && typed.command.name !== 'goal' && typed.command.name !== 'init';
    if (sm && !passthrough && !raw) {
      // an alias (/clear) runs its command's handler
      const name = typed && (typed.kind === 'ui' || typed.kind === 'rpc' || typed.kind === 'polyfill') ? typed.command.name : sm[1];
      const cmd = commandNamed([name]);
      if (cmd) {
        if (cmd.needsThread && !threadId) {
          toast(`/${cmd.name} needs an open chat`);
          return;
        }
        // the typed text stays in the box
        if (cmd.name === 'goal' && goalOffWhy && parseGoalCommand(sm[2] ?? '').kind === 'set') return toast(goalOffWhy, 'error');
        await runIntercepted(cmd, sm[2] ?? '');
        return;
      }
    }
    // !cmd runs on this Mac through MoPilot where the harness has no shell of its own
    const bang = caps.shell.state === 'sage' && !basic && !momo && !raw && !goalMode ? parseBang(value) : null;
    if (bang) {
      recordPrompt(threadId, value);
      setText('');
      setAttachments([]);
      setDraft(draftKey, { text: '', attachments: [] });
      setPopup(null);
      // the command line goes back when its output didn't go out
      if ((await runBang(threadId, bang.cmd)) === false) giveBack(value, attachments);
      else o?.onSent?.();
      return;
    }
    const prepared = await prepareReferences(o?.text === undefined ? undefined : { text: o.text });
    if (!prepared?.isCurrent()) return void (prepared && sayChanged(taRef.current, value, prepared.isLatest()));
    const { refs, cloudEnv } = prepared;
    // Two Enter events can prepare references before React paints the disabled composer.
    if (submissionRef.current?.draftKey === draftKey) return;
    const sealed = await secrets.seal(!goalMode && !cloudEnv, !!attachmentOff);
    if (!sealed || !prepared.isCurrent()) return sealed?.restore();
    recordPrompt(threadId, value, attachments);
    // a browser page-annotation chip goes out as its image plus its text, which every harness takes
    const atts = expandPageAnnotations([...attachments.filter((a) => a.kind !== 'session'), ...refs]);
    let goal: ReturnType<typeof composerGoalMessage> | null = null;
    // a goal this chat can't send as written (a text-only goal with files): say why, and keep everything as typed
    if (goalMode)
      try {
        goal = composerGoalMessage(caps.goal, value, atts);
      } catch (e) {
        return toast(errorText(e), 'error');
      }
    const attempt =
      (!threadId && !cloudEnv) || atts.some((a) => a.kind === 'audio')
        ? { draftKey, text: value, attachments, ux: activityUx(composerFamily(threadId)), cwd: chatCwd }
        : null;
    if (attempt) {
      submissionRef.current = attempt;
      setSubmission(attempt);
    }
    let audioTransfer: string | null | undefined;
    const giveUp = () => {
      sealed.restore();
      submissionRef.current = null;
      setSubmission(null);
    };
    try {
      if (atts.some((a) => a.kind === 'audio'))
        audioTransfer = await prepareAudioSubmission(draftKey, value, atts, threadId, hint, prepared.isCurrent);
    } catch (e) {
      giveUp();
      return toastFailure("Couldn't retain audio message")(e);
    }
    if (audioTransfer === null) return giveUp();
    setText('');
    setAttachments([]);
    setGoalMode(false);
    setDraft(draftKey, { text: '', attachments: [] });
    setPopup(null);
    const sentAttachments = attachments;
    try {
      if (goal) {
        if (
          (await sendMessage(threadId, goal.text, goal.attachments, { ...goal.options, ...(audioTransfer ? { audioTransfer } : {}) })) ===
          false
        )
          giveBack(value, sentAttachments, true);
        else o?.onSent?.();
        return;
      }
      if (!threadId && cloudEnv) {
        toast(`Starting cloud task in ${cloudEnv.label}…`);
        const r = await prepared.launchCloud(cloudEnv.id, withChatReferences(value, refs));
        if (!r.ok || !r.id) {
          giveBack(value, sentAttachments, false);
          return toast(r.output.split('\n').pop() || 'Could not start cloud task', 'error');
        }
        // cannot reject: loadCloudTasks records a list it couldn't read and keeps the last one
        void loadCloudTasks();
        navigate({ name: 'cloud', id: r.id });
        return o?.onSent?.();
      }
      if (
        (await sendMessage(threadId, sealed.text(value), atts, {
          plan: planMode || o?.plan === true,
          ...TYPED,
          ...(o?.steer !== undefined ? { steer: o.steer } : {}),
          ...(audioTransfer ? { audioTransfer } : {}),
        })) === false
      )
        sealed.restore(), giveBack(value, sentAttachments, false);
      else o?.onSent?.();
    } catch (e) {
      sealed.restore();
      toastFailure("Couldn't send")(e);
      giveBack(value, sentAttachments, !!goal);
    } finally {
      if (audioTransfer) void native.speech.finishTransfer(audioTransfer, true).catch(ignoring('retire a prepared audio transfer'));
      if (attempt) {
        submissionRef.current = null;
        setSubmission(null);
      }
    }
  };

  const send = (o?: SubmitOptions) => {
    if (text || attachments.length || secrets.count) lastSendAt.current = Date.now();
    submit(o).catch(toastFailure("Couldn't send"));
  };

  useSendAndGo(boxRef, threadId, send);
  const stash = useComposerStash({
    threadId,
    text,
    attachments,
    goalMode,
    goalOffWhy,
    draftKey,
    anchor: boxRef,
    input: taRef,
    setText,
    setAttachments,
    setGoalMode,
  });

  const exactNative = () => isExactNative(nativeCmds, popup, text);

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    // keys while an input method is composing (Japanese, Chinese…) are the IME's: Enter confirms a candidate
    if (imeComposing(e)) return;
    if (popup) {
      if (e.key === 'Escape') {
        e.preventDefault();
        setPopup(null);
        return;
      }
      if (
        e.key === 'ArrowDown' ||
        e.key === 'ArrowUp' ||
        e.key === 'Tab' ||
        (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && !exactNative())
      ) {
        const ev = new CustomEvent('composer-popup-key', {
          detail: { key: e.key === 'Tab' ? 'Enter' : e.key, owner: boxRef.current },
          cancelable: true,
        });
        window.dispatchEvent(ev);
        if (ev.defaultPrevented) {
          e.preventDefault();
          return;
        }
      }
    }
    if (acceptsNextStep(e, text, nextStep)) return e.preventDefault(), takeNextStep(nextStep);
    if (onStopKey(e)) return;
    const intent = composerSendIntent(e, prefs.sendWith, prefs.followUp);
    if (intent) {
      e.preventDefault();
      // nothing typed and messages waiting: the send key sends the first of them now
      if (!text && !attachments.length && !busy && pressSendQueued(threadId, session.queue, e, lastSendAt.current)) return;
      send(running && !goalMode ? { steer: intent === 'steer' } : undefined);
      return;
    }
    // a recalled prompt brings its own attachments, so the box is empty only with nothing attached either
    history.onKey(e, !text && !attachments.length);
  };

  useTryNowInserts({ threadId, harness, attachmentOff, setIncoming, insertSkill, input: taRef });
  const slashItems = useSlashItems(threadId, planMode, setPlanMode, selectGoal, {
    goalOffWhy,
    planOffWhy,
    attachmentOff,
    remoteOffWhy: remoteOffWhy(chatCaps),
    cloudCap,
  });
  // a basic harness's / menu: Sage's UI commands, then the commands the harness listed
  const basicSlashItems: SlashItem[] = basic
    ? acpRegistry(basic, acpCommands, momo ? undefined : chatCaps.plan).menu.map((c) => {
        const cmd = c.dispatch === 'passthrough' ? null : commandNamed([c.name]);
        const run = c.name === 'goal' ? selectGoal : cmd && (() => cmd.run({ threadId, args: '' }));
        return {
          id: `acp:${c.name}`,
          title: `/${c.name}`,
          desc: c.description,
          aliases: c.aliases,
          disabled: c.name === 'goal' ? (goalOffWhy ?? undefined) : planCommandOff(c, planOffWhy),
          scope: c.dispatch === 'passthrough' ? basicLabel(basic) : undefined,
          ...(run ? { run } : { completion: { text: `/${c.name}`, hint: c.hint } }),
        };
      })
    : [];
  basicSlashItems.push(...usePluginSlashItems(!attachmentOff && basic ? 'acp' : null));
  const wantsCommands = popup?.kind === 'slash' || (!momo && !goalMode && hasSlashCommandToken(text) && 'draft');
  const menu = useMachineMenu(threadId, wantsCommands, basic ? basicSlashItems : slashItems, !!basic, attachmentOff);
  const commandPresentation = goalMode || momo ? undefined : slashCommandPresentation(text, menu);
  // the mention list only shows (and picks) while its popup is open, so `popup` is set here
  const applyMention = (path: string, isDir: boolean) => {
    const token = `${mentionToken(path, isDir)} `;
    markApplied(token);
    taRef.current!.replaceRange(popup!.start, taRef.current!.selectionStart, token);
    setPopup(null);
  };
  const applyChatMention = (thread: Thread) => {
    const token = sessionToken(thread.id, threadTitle(thread)) + ' ';
    taRef.current!.replaceRange(popup!.start, taRef.current!.selectionStart, token);
    setPopup(null);
  };
  // a browser tab from the @ menu: a chip each harness adapter serializes on send (shared/tabMentions.mjs)
  const applyTabMention = (start: number, tab: BrowserTabOption) => {
    taRef.current!.replaceRange(start, taRef.current!.selectionStart, tabRowText(tab, threadId));
    setPopup(null);
  };

  const { dragOver, drop } = useComposerDrop({ threadId, busy, input: taRef, addFiles });

  return (
    <div className={`composer-wrap v-${variant}`} data-composer-chat={threadId ?? ''} data-composer-main={main}>
      {starting && <StartingChat {...starting} />}
      {variant === 'home' && <ContextBar />}
      <ComposerStrips threadId={threadId} agent={harness ?? basic} draft={momo ? null : { has: canSend, send }} />
      {threadId && <StatusStrip threadId={threadId} approval={false} confirm={confirmStopAll} setConfirm={setConfirmStopAll} />}
      {variant === 'thread' && !momo && <FullAccessBanner threadId={threadId} harness={harness} basic={basic} />}
      {threadId && <QueuedList threadId={threadId} onEdit={(q) => giveBackToComposer(threadId, q.text, q.attachments, true)} />}
      <div
        ref={boxRef}
        className={`composer ${dragOver ? 'drag-over' : ''}`}
        {...drop}
        onMouseDown={(e) => {
          if ((e.target as HTMLElement).closest('button, a, .attachment, textarea, input, [contenteditable], .selection-pop')) return;
          e.preventDefault();
          taRef.current?.focus();
        }}
      >
        <ComposerAttachments {...{ threadId, attachments }} onChange={setAttachments} onFocus={() => taRef.current?.focus()} />
        <SecretChips draftKey={draftKey} box={taRef} />
        <NextMessageChip threadId={threadId} />
        {!threadId && <RoutingChip />}
        {slashNote && slashNote.text === text && (
          <div className="slash-note" role="status">
            <span>{slashNote.note}</span>
            <button className="btn-pill" onClick={() => send({ raw: true })}>
              Send as plain text
            </button>
          </div>
        )}
        {history.position && (
          <div className="composer-history" role="status">
            History {history.position.n}/{history.position.total}
          </div>
        )}
        {voiceHere && <VoiceBar />}
        <NextStepHint step={text || voiceOn ? null : nextStep} onTake={takeNextStep} />
        <ComposerInput
          ref={taRef}
          onSessionOpen={(id) => navigate(chatRoute(id))}
          onSessionSend={peerCompose}
          value={text}
          commandPresentation={commandPresentation}
          attachments={attachments}
          hidden={voiceOn}
          placeholder={busyNote ?? nextStep ?? (goalMode ? GOAL_PLACEHOLDER : running ? sendHint : momo ? momoPlaceholder : 'Do anything')}
          disabled={busy}
          busyWhy={busyWhy}
          onChange={(value, nextAttachments, caret) => {
            setText(value);
            setAttachments(nextAttachments);
            setSlashNote(null);
            updatePopup(value, caret);
          }}
          onKeyDown={onKeyDown}
          onPaste={(e) => onPaste(e, !momo)}
          canAttach={canAttachText}
          onSelect={updatePopup}
        />
        <div className="composer-footer">
          <div className="composer-left">
            <AttachMenu
              composerEl={boxRef.current}
              harness={harness}
              attachmentOff={attachmentOff}
              onSketch={addSketch}
              onPickFiles={pickFiles}
              onMention={(name, path) => setIncoming((a) => [...a, { kind: 'file', name, path }])}
              goalOff={goalOffWhy}
              onGoal={selectGoal}
              planMode={planMode}
              planOff={planOffWhy}
              setPlanMode={setPlanMode}
              onMessageChat={peerCompose && (() => peerCompose(''))}
              historyCap={chatCaps.computerHistory}
              onAttach={(att) => setIncoming((a) => [...a.filter((x) => x.kind !== att.kind), att])}
              threadId={threadId}
              momo={momo}
              onSecret={attachmentOff || momo ? undefined : () => openAddSecret(draftKey)}
              onAudioMessage={chatCaps.audioInput?.state === 'native' ? () => void dictationControl.current?.audio() : undefined}
            />
            <ComposerStash open={stash.open} setOpen={stash.setOpen} composer={boxRef.current} restore={stash.restore} />
            <ComposerModeChips
              {...{ threadId, basic, harness, goalMode, planMode }}
              onClearGoal={() => {
                setGoalMode(false);
                taRef.current?.focus();
              }}
              onClearPlan={() => setPlanMode(false)}
            />
          </div>
          <div className="composer-right">
            {momo ? <MomoModel /> : <ModelPicker threadId={threadId} />}
            <ContextRing selection={hint?.kind ?? null} threadId={threadId} momo={momo} />
            <ComposerDictation
              key={ownerKey}
              threadId={threadId}
              hint={hint}
              {...speech.dictation}
              onAudio={(a) => setIncoming((x) => [...x, a])}
            />
            <ComposerVoice
              speech={speech}
              available={voiceChat}
              pending={!!starting}
              compact={!!starting || running || canSend}
              morph={morph ?? undefined}
              onAnimationEnd={morphEnd}
            />
            {starting ? (
              <button className="send-btn" disabled aria-label="Starting chat">
                <Spinner size={16} />
              </button>
            ) : running && !canSend ? (
              <Tooltip
                label={
                  liveTasks.length
                    ? 'Stop this turn and pause the goal · Background tasks keep running (press Esc again to stop all)'
                    : 'Stop'
                }
                shortcut="Esc"
              >
                <button
                  className="send-btn stop"
                  data-morph={morph ?? undefined}
                  onAnimationEnd={morphEnd}
                  onClick={stopTurn}
                  aria-label="Stop"
                >
                  <Square size={11} fill="currentColor" strokeWidth={0} />
                </button>
              </Tooltip>
            ) : canSend ? (
              <SendButton
                label={running ? (queuesFollowUps ? 'Queue message' : 'Steer') : 'Send'}
                shortcut={sendKeys.submit}
                block={sendBlock}
                morph={morph}
                onAnimationEnd={morphEnd}
                onSend={() => {
                  send();
                  // a clicked button keeps the focus and the stop button replaces it: Esc and the next message go to the editor (#1658)
                  taRef.current?.focus();
                }}
              />
            ) : null}
          </div>
        </div>
        {popup?.kind === 'slash' && (
          <SlashPopup
            key={popup.skillsOnly ? 'skills' : 'commands'}
            anchor={boxRef.current}
            query={popup.query}
            index={popupIndex}
            setIndex={setPopupIndex}
            items={composerSlashItems(momoMenu(momo, menu), popup)}
            footer={!popup.skillsOnly && hiddenCommands ? copy('commands', 'someHidden') : undefined}
            onDone={(item) => pick(popup, item)}
            onClose={() => setPopup(null)}
          />
        )}
        {popup?.kind === 'mention' && (
          <MentionPopup
            anchor={boxRef.current}
            threadId={threadId}
            query={popup.query}
            index={popupIndex}
            setIndex={setPopupIndex}
            onPick={applyMention}
            onPickChat={applyChatMention}
            onPickTab={(tab) => applyTabMention(popup.start, tab)}
            onClose={() => setPopup(null)}
          />
        )}
      </div>
    </div>
  );
}
