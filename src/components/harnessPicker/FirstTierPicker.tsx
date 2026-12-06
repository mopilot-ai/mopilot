// The one composer model picker for every harness: model, effort and speed selection with cross-harness handoff state.
import { ownsComposerCommand } from '../../lib/shortcutFocus';
import { useEffect, useRef, useState } from 'react';
import { useStore, toast } from '../../store/core';
import { defaultHarness, pickNewChatHarness, chatFamily, newChatHarness } from '../../store/chats';
import { navigate } from '../../store/panes';
import { useSession, useSessionField } from '../../store/session/useSession';
import { setUltracode } from '../../store/send';
import { useChatCaps } from '../../store/session/useCaps';
import { modelHeader } from '../../harness/modelHeader';
import { COPY } from '../../harness/copy';
import { effortLabel } from '../../lib/format';
import { effortOnChip } from '../../harness/basicEffort';
import { chatUltracode, firstTierBar, ULTRACODE_NAME, ultracodeOnChip } from '../../harness/effortBar';
import { useEnabledHarnesses } from '../../lib/flags';
import { HARNESS_LABEL, type HarnessId, type HarnessModel, type PendingSwitch } from '../../harness/types';
import { firstTierOf } from '../../harness/family';
import { SwitchSheet } from './SwitchSheet';
import {
  canPinChats,
  composerSelect,
  selectionFor,
  setSelection,
  useEffectiveSelection,
  useHarnessAccounts,
  useHarnessModels,
  useHarnessStatus,
} from '../../session/harness/select';
import { fastBillingNote, type Account } from '../../harness/accounts';
import { Popover, Tooltip, useAnchor } from '../ui/Popover';
import { MenuList, MenuRow, useFlyoutHide } from '../ui/MenuList';
import { Check, ChevronDown, Sparkles, Zap } from '../ui/icons';
import { AUTO_GLOBAL_HEAD, AUTO_GLOBAL_NOTE, AUTO_GLOBAL_ROW, AUTO_HARNESS_NOTE, EffortPanel } from './EffortPanel';
import { PARTS } from '../harness/parts';
import { BasicHarnessIcon, HarnessIcon } from './badges';
import { BasicEffortPanel, BasicSwitch, useBasicView } from './BasicPanel';
import { BasicFlyout, BasicHarnessRows, onIt, type BasicKind, type BasicModelPick } from './BasicHarnessRows';
import { chooseBasicAutomatic, chooseBasicConfig } from '../../session/acpControls';
import { isFirstTier, type HarnessKind } from '../../harness/adapter';
import { HarnessRow, AccountList, ModelList } from './rows';
import { clearPendingSwitch } from './SwitchChip';
import { applySwitch, switchModel } from './applySwitch';
import { AccountRow } from './AccountRow';
import { RouteMark } from './RouteMark';
import { headerProvider, useHarnessRoute } from '../../harness/routes';
import {
  AUTO_MODEL_ID,
  autoButtonLabel,
  autoModelRow,
  setAutoMode,
  useAutoDecision,
  useAutoMode,
  useAutoRunsOnPlan,
} from '../../session/harness/autoRoute';

/** The account a pending switch to `target` will use: null is Automatic, undefined none chosen. */
function pendingAccountOf(pending: PendingSwitch | null | undefined, target: HarnessId) {
  return pending?.harness === target ? (pending.automaticAccount ? null : (pending.account ?? undefined)) : undefined;
}

/**
 * The picker for the chat (or its pending switch): `basic` is the basic harness it is on or going to, else `h` the first-tier
 * one. Either way the button opens the effort view, whose title row opens the harness list with a flyout per harness.
 * With a basic harness `h` only stands in for the hooks of the first-tier side (any harness will do).
 */
export function FirstTierPicker({ threadId, h, basic = null }: { threadId: string | null; h: HarnessId; basic?: string | null }) {
  const enabledHarnesses = useEnabledHarnesses();
  useStore((s) => newChatHarness(s));
  const pending = useSession(threadId).pendingSwitch;
  useStore((s) => (threadId ? s.segments[threadId] : null));
  const busy = useStore((s) => (threadId ? !!s.runtime[threadId]?.activeTurnId || s.pending.some((p) => p.threadId === threadId) : false));
  // the first-tier harness this chat is actually on (h may be a pending switch target, and the chat may be on a basic harness: null)
  const onHarness = threadId ? firstTierOf(chatFamily(threadId)) : h;
  // account: picked in another harness's Accounts list, for this chat only (never the harness's default)
  // auto: the harness's Auto model was picked, so the switch turns Auto on there instead of saving a model
  const [sheet, setSheet] = useState<{ target: HarnessId; model: HarnessModel; account?: string | null; auto?: boolean } | null>(null);
  // ACP uses the same chat, with its native settings supplied when the session opens, and the model picked in its flyout set on it
  const [basicSheet, setBasicSheet] = useState<{ id: string; model: BasicModelPick | null; auto?: boolean } | null>(null);
  const bv = useBasicView(threadId, basic ?? '');
  const { modelId, model, efforts, effort, effortAutomatic, fast, tiers, tier, fastUnavailable, fastHidden } = useEffectiveSelection(
    h,
    threadId,
  );
  // a new chat's draft keeps what is picked here over Settings' fixed default (session/newChatStart.ts)
  const select = (patch: Parameters<typeof composerSelect>[1]) => composerSelect(h, patch, threadId);
  // Claude Code's ultracode is its session's: it has a place on the bar once the chat's own session says it has one
  const ultracode = useSessionField(threadId, (s) => s.ultracode);
  const bar = firstTierBar({
    h,
    efforts,
    effort,
    ultracode: chatUltracode(h, onHarness, threadId, ultracode),
    select: (e) => select({ effort: e }),
    setUltracode: (on) => void setUltracode(threadId!, on),
  });
  const allowAutomatic = useStore((s) => !threadId || !s.momoModels?.[threadId]);
  // Auto (src/harness/autoRoute.ts): main picks each message's model and effort, or also its harness ('global')
  const autoMode = useAutoMode(threadId);
  const autoDecision = useAutoDecision(threadId);
  const harnessModels = useHarnessModels(h);
  // a harness picked by hand ends Auto (all harnesses); a model picked by hand ends either Auto (choose)
  const endGlobal = () => autoMode === 'global' && setAutoMode(threadId, null);
  const hStatus = useHarnessStatus(h);
  // an Auto chat that runs on a signed-in subscription rather than the key drops the API chip, unless turned off in Settings
  const onPlan = useAutoRunsOnPlan(h, !!autoMode);
  const a = useAnchor();
  const l1 = useAnchor<HTMLButtonElement>();
  const [hover, setHover] = useState<{ h: HarnessKind; el: HTMLElement; byKey?: boolean } | null>(null);
  // the flyout open beside a first-tier row, or beside a basic harness's (its id)
  const hoverFirst = hover && isFirstTier(hover.h) ? hover.h : null;
  const hoverBasic = hover && !isFirstTier(hover.h) ? hover.h.slice(4) : null;
  // the pointer on Auto (all harnesses), Manage harnesses… or the back row closes the flyout beside another row
  const flyoutHide = useFlyoutHide(hover && !hover.byKey ? () => setHover(null) : null);
  // a basic harness that leaves the list (uninstalled, turned off) takes its flyout with it, rather than leaving it
  // anchored to a row that is gone
  const basics = useStore((s) => s.basicHarnesses);
  useEffect(() => {
    if (hoverBasic && !basics.some((b) => b.id === hoverBasic && b.state === 'admitted')) setHover(null);
  }, [hoverBasic, basics]);
  const rows = useRef<Record<string, HTMLElement | null>>({});
  useEffect(() => {
    const open = (event: Event) => {
      if (!ownsComposerCommand(event, a.anchor)) return;
      a.setOpen(true);
      if ((event as CustomEvent<{ harness?: boolean }>).detail?.harness) l1.setOpen(true);
    };
    window.addEventListener('open-model-picker', open);
    return () => window.removeEventListener('open-model-picker', open);
  }, [a, l1]);
  useEffect(() => {
    if (!a.open) l1.close();
  }, [a.open, l1]);
  useEffect(() => {
    if (!l1.open) setHover(null);
    else {
      const kind = basic ? (`acp:${basic}` as const) : h;
      if (rows.current[kind]) setHover({ h: kind, el: rows.current[kind]! });
    }
  }, [l1.open, h, basic]);
  // Once the harness list has shown, the effort panel coming back is a change of view, not a fresh open: its
  // sections slide in (popovers.css, .picker-view) instead of the whole picker popping open again.
  const [viewed, setViewed] = useState(false);
  useEffect(() => {
    if (l1.open) setViewed(true);
    else if (!a.open) setViewed(false);
  }, [l1.open, a.open]);

  const choose = (target: HarnessId, m: HarnessModel, mapped?: string | null) => {
    // on another harness its own choice decides: its pinned level, or Automatic
    const there = target === h ? null : selectionFor(target);
    const cur = there ? there.effort : effort;
    // Automatic effort stays Automatic on the model picked (null: its own default), as an Automatic model stays unpinned
    const keepAutomatic = allowAutomatic && (there ? !there.effort : effortAutomatic);
    const eff = mapped !== undefined ? mapped : keepAutomatic ? null : cur && m.efforts.includes(cur) ? cur : m.defaultEffort;
    // Fast (or a tier) stays only where the new model offers it
    const keepTier = target === h && tier ? !!m.tiers?.some((t) => t.id === tier) : m.fast;
    const patch = { model: m.id || null, effort: eff, ...(keepTier ? {} : { fast: false }) };
    // a model picked by hand ends Auto
    if (autoMode) setAutoMode(threadId, null);
    // a switch confirmed in an existing chat is no new chat's pick, even when it names no chat
    if (!threadId) composerSelect(target, patch, null);
    else setSelection(target, patch, target === onHarness ? threadId : null);
  };
  const pick = (target: HarnessId, m: HarnessModel) => {
    l1.close();
    if (m.id === AUTO_MODEL_ID) {
      a.close();
      if (threadId && target !== onHarness) {
        // another harness's Auto in an existing chat: confirm the handoff, on the model it starts on until Auto picks (its
        // row is listed only once the harness's models are, so there is one)
        // unpinned (null), even where that harness has a model saved: Auto picks, and a turn it can't route runs on the default
        setSheet({ target, model: switchModel(target, null)!, account: pendingAccountOf(pending, target), auto: true });
        return;
      }
      if (threadId && pending) clearPendingSwitch(threadId);
      if (!threadId && target !== defaultHarness().kind) pickNewChatHarness(target);
      setAutoMode(threadId, 'harness');
      return;
    }
    if (threadId && target !== onHarness) {
      // another harness in an existing chat: confirm the handoff first (design §05)
      a.close();
      const account = pendingAccountOf(pending, target);
      setSheet({ target, model: m, account });
      return;
    }
    if (threadId && pending) clearPendingSwitch(threadId);
    // another harness in a new chat is this draft's: the saved default changes only in Settings → New chats use
    if (!threadId && target !== defaultHarness().kind) pickNewChatHarness(target);
    choose(target, m);
  };
  /**
   * Another harness's account picked in an existing chat: a switch to that harness on that account, confirmed
   * in the sheet like a model pick (design-v2 conflicts[15]), on the model the harness would use.
   */
  const pickAccount = (target: HarnessId, acct: Account | null) => {
    const m = switchModel(target);
    if (!m) return toast(`${HARNESS_LABEL[target]} is still loading its models`);
    l1.close();
    a.close();
    // without per-chat accounts there the chat runs on the one in use, which the sheet names
    setSheet({ target, model: m, account: canPinChats(target) ? (acct?.id ?? null) : undefined });
  };
  // a model picked by hand ends Auto
  const endAuto = () => autoMode && setAutoMode(threadId, null);
  /**
   * A basic harness picked from its row or flyout, on `model` or (null) the one it remembers. The chat on it keeps it, with
   * the model applied from its next message; a new chat starts on it; another chat confirms the switch first, which sets
   * the model picked on the session it opens (pendingSwitch.config), leaving the default new chats start with alone.
   */
  const pickBasic = (b: string, model: BasicModelPick | null) => {
    l1.close();
    a.close();
    if (threadId && !onIt(threadId, b)) return setBasicSheet({ id: b, model });
    if (model) {
      endAuto();
      // a null value is Automatic: the harness keeps its own model (offered only where the pick is this chat's or the new chat's)
      if (model.value === null) void chooseBasicAutomatic(threadId, b, model.sel, model.configId);
      else void chooseBasicConfig(threadId, b, model.sel, model.configId, model.value);
    } else if (!threadId) endGlobal();
    if (threadId) clearPendingSwitch(threadId);
    else pickNewChatHarness(`acp:${b}`);
  };
  // Auto on a basic harness's own model; another chat confirms the switch to it first
  const autoBasic = (b: string) => {
    l1.close();
    a.close();
    if (threadId && !onIt(threadId, b)) return setBasicSheet({ id: b, model: null, auto: true });
    if (threadId && pending) clearPendingSwitch(threadId);
    if (!threadId) pickNewChatHarness(`acp:${b}`);
    setAutoMode(threadId, 'harness');
  };
  const fastNote = fastBillingNote(h, useHarnessAccounts(h).active);
  const fastTip =
    fastUnavailable ?? [PARTS[h].fastTip ?? (fast ? 'Disable fast mode' : 'Enable fast mode'), fastNote].filter(Boolean).join(' · ');
  const own = basic ? bv.name : ((model?.id === modelId ? model?.label : null) ?? modelId ?? 'Model');
  const label = autoMode ? autoButtonLabel(autoDecision, basic ? [] : harnessModels) : own;
  const shownEffort = autoMode
    ? autoDecision?.fallback
      ? null
      : (autoDecision?.effort ?? null)
    : basic
      ? effortOnChip(bv.effort) && bv.effortName(bv.effort)
      : effort;
  // Auto (all harnesses) is not on any harness: its own mark, and no row or model is checked
  const global = autoMode === 'global';
  const caps = useChatCaps(threadId && h === onHarness ? threadId : null, { kind: h, model: modelId ?? undefined });
  // a provider MoPilot chose for the chat is its route; otherwise the harness's own config may set one
  const route = useHarnessRoute(h);
  const header = modelHeader({ harness: HARNESS_LABEL[h], provider: headerProvider(caps.provider, route), model: label });

  return (
    <>
      <button
        ref={a.ref}
        title={basic && !autoMode ? bv.full : undefined}
        className={`model-btn ${basic ? 'acp-model-trigger ' : ''}${a.open ? 'active' : ''}`}
        onClick={a.toggle}
        aria-label="Select model"
      >
        {global ? <Sparkles size={14} /> : basic ? <BasicHarnessIcon id={basic} size={14} /> : <HarnessIcon h={h} size={14} />}
        {fast && !basic && <Zap size={13} className="fast-icon" fill="currentColor" />}
        <span className="model-name">{label}</span>
        {/* the harness's own model (Automatic) is marked as such: the effort chip would only crowd it */}
        {basic && !autoMode && bv.automaticModel ? (
          <span className="model-effort">Automatic</span>
        ) : (
          shownEffort && <span className="model-effort">{basic ? shownEffort : effortLabel(shownEffort)}</span>
        )}
        {/* Claude Code's ultracode runs on top of the level, so the button names both */}
        {ultracodeOnChip(h, !!autoMode, basic, !!bar.after?.on) && <span className="model-effort">{ULTRACODE_NAME}</span>}
        <RouteMark harness={h} label={HARNESS_LABEL[h]} hidden={!!basic || (!!caps.provider && !caps.provider.firstParty)} />
        <ChevronDown size={13} strokeWidth={2} className="model-chevron" />
      </button>
      {!basic && hStatus.state === 'apikey' && !onPlan && (
        <Tooltip label={`Billed per token to your API key. Switch back in Settings → ${HARNESS_LABEL[h]}.`}>
          <span className="api-chip">API</span>
        </Tooltip>
      )}
      <Popover
        anchor={a.anchor}
        open={a.open && !l1.open}
        onClose={a.close}
        placement="top-end"
        className={viewed ? 'picker picker-view' : 'picker'}
      >
        {basic ? (
          <BasicEffortPanel
            open={a.open && !l1.open}
            id={basic}
            view={bv}
            auto={!!autoMode}
            global={global}
            onBack={l1.toggle}
            titleRef={l1.ref}
            titleExpanded={l1.open}
          />
        ) : (
          <EffortPanel
            open={a.open && !l1.open}
            auto={!!autoMode}
            efforts={autoMode ? [] : bar.levels}
            effort={autoMode ? null : effort}
            noEffort={autoMode ? (global ? AUTO_GLOBAL_NOTE : AUTO_HARNESS_NOTE) : ''}
            onEffort={bar.onEffort}
            after={autoMode ? undefined : bar.after}
            automatic={!autoMode && allowAutomatic && effortAutomatic}
            onAutomatic={autoMode || !allowAutomatic ? undefined : () => select({ effort: null })}
            // the title row leads to the harness list, with each harness's models beside it
            onBack={l1.toggle}
            titleRef={l1.ref}
            titleExpanded={l1.open}
            // in Auto the head names where it runs, not "Auto" again under a button that already says it
            model={
              global ? (
                <>
                  <Sparkles size={12} /> {AUTO_GLOBAL_HEAD}
                </>
              ) : (
                <>
                  <HarnessIcon h={h} size={12} /> {autoMode ? HARNESS_LABEL[h] : header}
                </>
              )
            }
            lead={
              fastHidden ? undefined : (
                <Tooltip label={fastTip}>
                  <button
                    className={`effort-icon-btn ${fast ? 'on' : ''}`}
                    disabled={!!fastUnavailable}
                    onClick={() => select(tiers.length ? { tier: fast ? null : tiers[0].id } : { fast: !fast })}
                    aria-label="Toggle fast mode"
                  >
                    <Zap size={16} strokeWidth={1.7} fill={fast ? 'currentColor' : 'none'} />
                  </button>
                </Tooltip>
              )
            }
          >
            {tiers.length > 1 && !fastUnavailable && (
              <div className="hp-tiers" role="radiogroup" aria-label={COPY.fast.speed}>
                {[{ id: null as string | null, name: COPY.fast.standard, description: COPY.fast.standardNote }, ...tiers].map((t) => (
                  <button
                    type="button"
                    key={t.id ?? 'standard'}
                    className="menu-item has-desc"
                    role="radio"
                    aria-checked={tier === t.id}
                    onClick={() => select({ tier: t.id })}
                  >
                    <span className="menu-label">
                      <span className="menu-title">{t.name}</span>
                      {t.description && <span className="menu-desc">{t.description}</span>}
                    </span>
                    <span className="menu-check">{tier === t.id ? <Check size={15} strokeWidth={2} /> : null}</span>
                  </button>
                ))}
              </div>
            )}
            {/* the account is named here, never on the model button */}
            <AccountRow h={h} chatId={threadId} onOpen={l1.toggle} />
          </EffortPanel>
        )}
      </Popover>
      {/* Replaces the effort popover (never shown together); the Models flyout opens beside it. */}
      <Popover anchor={a.anchor} open={l1.open && a.open} onClose={a.close} placement="top-end" className="picker picker-view">
        <MenuList className="menu hp-harnesses" style={{ width: 300 }} label="Harness" onBack={l1.close} {...flyoutHide}>
          <MenuRow bare className="hp-head hp-back" onClick={l1.close}>
            ‹ Harness
          </MenuRow>
          {allowAutomatic && (
            <MenuRow
              role="menuitemradio"
              aria-checked={autoMode === 'global'}
              onClick={() => {
                a.close();
                if (threadId && pending) clearPendingSwitch(threadId);
                setAutoMode(threadId, 'global');
              }}
            >
              {/* an icon and a line like the harness rows below, so it reads as Auto across harnesses, not a harness's own Auto */}
              <span className="menu-icon hp-icon">
                <Sparkles size={18} />
              </span>
              <span className="menu-label">
                <span className="menu-title">Auto</span>
                <span className="menu-desc">{AUTO_GLOBAL_ROW}</span>
              </span>
              <span className="menu-check">{autoMode === 'global' ? <Check size={15} strokeWidth={2} /> : null}</span>
            </MenuRow>
          )}
          {enabledHarnesses.map((id) => (
            <HarnessRow
              key={id}
              h={id}
              chatId={threadId && id === onHarness ? threadId : null}
              current={!basic && !global && id === h}
              hovered={hover?.h === id}
              onHover={(hh, el, byKey) => setHover({ h: hh, el, byKey })}
              rowRef={(el) => (rows.current[id] = el)}
            />
          ))}
          <BasicHarnessRows
            threadId={threadId}
            currentId={global ? null : basic}
            hovered={hoverBasic}
            onOpen={(kind: BasicKind, el, byKey) => setHover({ h: kind, el, byKey })}
            onPick={(b) => pickBasic(b, null)}
            rowRef={(kind, el) => (rows.current[kind] = el)}
          />
          <div className="menu-sep" role="separator" />
          <MenuRow
            onClick={() => {
              a.close();
              navigate({ name: 'settings', section: 'harnesses' });
            }}
          >
            <span className="menu-label">
              <span className="menu-title hp-more">Manage harnesses…</span>
            </span>
          </MenuRow>
        </MenuList>
      </Popover>
      <Popover
        anchor={hover?.el ?? null}
        open={!!hover && l1.open && a.open}
        onClose={() => setHover(null)}
        placement="right-start"
        offset={8}
      >
        {hover && hoverFirst && (
          <MenuList style={{ width: 280 }} label={HARNESS_LABEL[hoverFirst]} autoFocus={!!hover.byKey} onBack={() => setHover(null)}>
            <AccountList
              h={hoverFirst}
              chatId={threadId}
              busy={busy}
              onSwitch={threadId && hoverFirst !== onHarness ? (acct) => pickAccount(hoverFirst, acct) : undefined}
              pendingAccount={pendingAccountOf(pending, hoverFirst)}
              // choosing this chat's own harness while a switch away from it waits cancels that switch, as a model pick does
              onKept={threadId && pending && hoverFirst === onHarness ? () => clearPendingSwitch(threadId) : undefined}
            />
            <div className="hp-head">Models</div>
            <ModelList
              h={hoverFirst}
              chatId={threadId}
              currentModel={!basic && !global && hoverFirst === h ? modelId : null}
              offerAuto={allowAutomatic}
              autoOn={!basic && hoverFirst === h && autoMode === 'harness'}
              onPick={(m) => pick(hoverFirst, m)}
            />
          </MenuList>
        )}
        {hover && hoverBasic && (
          <BasicFlyout
            key={hoverBasic}
            id={hoverBasic}
            threadId={threadId}
            allowAutomatic={allowAutomatic}
            // checked on the harness the next message runs on (a pending switch's target), as `h` is for the first tier
            autoOn={hoverBasic === basic && autoMode === 'harness'}
            quiet={global}
            autoFocus={!!hover.byKey}
            onBack={() => setHover(null)}
            onPick={(model) => pickBasic(hoverBasic, model)}
            onAuto={() => autoBasic(hoverBasic)}
          />
        )}
      </Popover>
      {threadId && basicSheet && (
        <BasicSwitch
          threadId={threadId}
          anchor={a.anchor}
          sheet={basicSheet}
          onClose={() => setBasicSheet(null)}
          onApplied={(picked) => (basicSheet.auto ? setAutoMode(threadId, 'harness') : picked ? endAuto() : endGlobal())}
        />
      )}
      {threadId && sheet && (
        <Popover anchor={a.anchor} open={!!sheet} onClose={() => setSheet(null)} placement="top-end" className="picker">
          <SwitchSheet
            threadId={threadId}
            target={sheet.target}
            model={sheet.model}
            account={sheet.account}
            onCancel={() => setSheet(null)}
            onConfirm={(c) => {
              const picked = sheet;
              setSheet(null);
              // Auto picked there: the switch chip names it, and Auto (not a model) is what the chat keeps
              void applySwitch(threadId, picked.auto ? { ...picked, label: autoModelRow().label } : picked, c, (effort) =>
                picked.auto ? setAutoMode(threadId, 'harness') : choose(picked.target, picked.model, effort),
              );
            }}
          />
        </Popover>
      )}
    </>
  );
}
