// The machine composer's model picker: This Mac's two-level picker (chip, effort panel, harness list, models beside it) fed by that machine's report and chat-scoped choices.
import { Fragment, useEffect, useRef, useState } from 'react';
import { useHostAgentChoice } from '../../session/useHostAgentChoice';
import { useHostMachines } from '../../lib/hostMachines';
import { HostUpdateAction } from '../host/HostUpdateAction';
import { NoModelsNote } from './NoModelsNote';
import { useStore, set, toast } from '../../store/core';
import { native } from '../../lib/native';
import { startSignin } from '../../lib/hostSignin';
import { userError } from '../../../shared/userError.mjs';
import { chatBasicHarness } from '../../store/chats';
import { setChatConfig } from '../../store/projects';
import { navigate } from '../../store/panes';
import { hostFamilyOfHarness } from '../../../shared/host/chatIds.mjs';
import { machineChatAgent } from '../../../shared/host/permissions.mjs';
import { currentFamily, firstTierOf } from '../../harness/family';
import { agentLabel } from '../../../shared/host/agentReadiness.mjs';
import { basicMachineModel, DEFAULT_NAME, effortOnChip, isBasicDefault, levelName } from '../../../shared/host/basicEffort.mjs';
import { hostModelSelection, modelDefaultEffort, type HostModelPick } from '../../../shared/host/models.mjs';
import { newChatEffortOf } from '../../harness/newChatEffort';
import { effortLabel } from '../../lib/format';
import { effortLevels, ULTRA, ultraZone } from '../../harness/effortBar';
import { needsSignin, shownWithWanted } from '../../lib/machineAgents';
import {
  accountLine,
  accountSigninAction,
  activeLogin,
  agentRow,
  effortWord,
  loginRows,
  machineChoices,
  type MachineChoice,
} from '../../harness/machinePicker';
import { dropMachineSwitch, switchMachineChat } from '../../store/machineChatSwitch';
import { setSession, useSessionField } from '../../store/session/useSession';
import { Popover, useAnchor } from '../ui/Popover';
import { MenuList, MenuRow, useFlyoutHide } from '../ui/MenuList';
import { ChevronDown, ChevronRight } from '../ui/icons';
import { EffortPanel } from '../harnessPicker/EffortPanel';
import { BasicHarnessIcon, HarnessIcon } from '../harnessPicker/badges';
import { HostMissingFix } from './HostMissingFix';
import { useComposerCommandOpen } from '../ui/useComposerCommandOpen';
import { useEffortKeys } from '../ui/useEffortKeys';
import { AccountChoiceRow, HarnessRowView, ModelRowsView } from '../harnessPicker/pickerViews';
import { AccountLine } from '../harnessPicker/AccountLine';
import { AccountAvatar } from '../accounts/presentation';
import type { MachineModel } from '../../../shared/host/models.mjs';
import { ModelSearch, type AgentNote, type PickerModel } from '../harnessPicker/ModelSearch';
import { HostPickerSignin, useHostPickerSignin } from './HostPickerSignin';

/** An agent's mark: Claude Code's and Codex's own, any other agent's logo or initial. */
function AgentIcon({ id, size }: { id: string; size: number }) {
  // the agents the app runs itself have their own marks: the id the app names a machine chat's agent by says which
  const own = hostFamilyOfHarness(`host-${id}`);
  return own ? <HarnessIcon h={own} size={size} /> : <BasicHarnessIcon id={id} size={size} />;
}

/** An agent the app runs itself (Claude Code, Codex) names its efforts as it always has; any other agent's levels read as the local picker's do (Thinking off, the model's own, with Default its own stop before them). */
const isBasic = (id: string) => !!id && !hostFamilyOfHarness(`host-${id}`);
const modelsOf = (id: string, models: MachineModel[] | undefined) => (isBasic(id) ? (models ?? []).map(basicMachineModel) : (models ?? []));

type PickerOwner = { threadId: string | null; hostId: string };

export function HostModelPicker(props: PickerOwner) {
  return <MachinePicker key={JSON.stringify([props.threadId, props.hostId])} {...props} />;
}

function MachinePicker({ threadId, hostId }: PickerOwner) {
  const draft = useHostAgentChoice();
  const { machines } = useHostMachines();
  const machine = machines.find((m) => m.id === hostId);
  const renewal = useHostPickerSignin(hostId, machine);
  const saved = useStore((s) => (threadId ? s.chatConfig[threadId]?.hostSelection : s.newChatHost?.selection));
  // a chat the Host moved to another agent: the one it said, else the one the chat's id names
  const harness =
    useStore((s) =>
      threadId
        ? machineChatAgent({
            hostAgent: s.chatConfig[threadId]?.hostAgent,
            ownBasic: chatBasicHarness(threadId, s),
            harness: s.segments?.[threadId]?.length ? firstTierOf(currentFamily(s.segments[threadId], threadId)) : null,
          })
        : null,
    ) ?? (threadId ? '' : (draft?.choice?.harness ?? draft?.want ?? ''));
  const pending = useSessionField(threadId, (x) => x.pendingSwitch);
  const [refused, setRefused] = useState<string | null>(null);
  const name = machine?.name ?? draft?.pick.name ?? hostId;
  // a chat on a machine can move to any other agent there: the Host holds the choice until the next message (D13). Ready ones first.
  // the agent the chat is on (or a new chat wants) is listed even when the machine lacks it, with its fix
  const wanted = threadId ? harness : (draft?.want ?? '');
  // a missing agent is listed only when it is Claude Code or Codex or the chat wants it, with its Install when the Host can install
  // it; every other agent the Host could install (one added on This Mac included) is offered in Settings > My machines > Install an agent
  const agents = shownWithWanted(machine?.agents ?? [], wanted ? { id: wanted, label: agentLabel(wanted) } : null).sort(
    (x, y) => Number(y.state === 'ready') - Number(x.state === 'ready'),
  );
  const agent = machine?.agents.find((a) => a.id === harness);
  const models = modelsOf(harness, agent?.models);
  const acp = isBasic(harness);
  const levelLabel = acp ? (e: string) => levelName(e) : effortLabel;
  // a new chat starts on the effort a new local chat of that harness shows (the one resolver the local picker uses: the remembered pick, then Codex's config file) when this machine's model offers it; a started chat keeps its own pick
  const remembered = useStore((s) => (threadId ? null : newChatEffortOf(harness, s)));
  // a new chat also starts on the model and effort the last chat started on this machine used, while it is the same agent
  const last = useStore((s) => (threadId ? null : s.prefs?.hostPicks?.[hostId]));
  const selected = hostModelSelection(models, saved, hostId, harness, remembered, last?.agent === harness ? last : null);
  const names = machineChoices(models, name);
  const chipLabel = selected.unavailable
    ? selected.model
      ? 'Effort unavailable'
      : 'Model unavailable'
    : (names.labelOf(selected.model?.id) ?? agentLabel(harness));
  const effort = selected.unavailable ? null : effortWord(acp && !effortOnChip(selected.effort) ? null : selected.effort, levelLabel);
  const login = agent ? activeLogin(agent) : null;
  const account = accountLine(agent?.loginAccount);
  const a = useAnchor();
  const [list, setList] = useState(false);
  // once the harness list has shown, the effort panel coming back is a change of view, not a fresh open (popovers.css, .picker-view)
  const [viewed, setViewed] = useState(false);
  useEffect(() => {
    if (list) setViewed(true);
    else if (!a.open) setViewed(false);
  }, [list, a.open]);
  // the model-picker shortcut opens this picker as a click on its chip does
  const listFirst = !selected.model || selected.unavailable;
  useComposerCommandOpen('open-model-picker', {
    anchor: a.anchor,
    setOpen: (open) => {
      setList(listFirst);
      a.setOpen(open);
    },
  });
  const [hover, setHover] = useState<{ id: string; el: HTMLElement; byKey?: boolean } | null>(null);
  // the search field has text: its results stand where the agent rows were, so no flyout hangs off one
  const [searching, setSearching] = useState(false);
  // text typed on the first view: it opens the harness list with the search field already holding it
  const [seed, setSeed] = useState('');
  const typeToSearch = (text: string) => {
    setSeed(text);
    setList(true);
  };
  // the pointer on Manage harnesses… or the back row closes the flyout beside another row
  const flyoutHide = useFlyoutHide(hover && !hover.byKey ? () => setHover(null) : null);
  const rows = useRef<Record<string, HTMLElement | null>>({});
  useEffect(() => {
    if (!list) {
      setHover(null);
      setSeed('');
    } else if (agent?.state === 'ready' && rows.current[harness]) setHover({ id: harness, el: rows.current[harness]! });
  }, [list, harness, agent?.state]);
  const save = (pick: HostModelPick) => {
    if (threadId) setChatConfig(threadId, { hostSelection: pick });
    else set((s) => (s.newChatHost?.id === hostId ? { newChatHost: { ...s.newChatHost, agent: pick.harness, selection: pick } } : {}));
  };
  const pickEffort = (effort: string) => selected.model && save({ hostId, harness, model: selected.model.id, effort });
  // the effort keys: the model's own levels, nothing while it is unavailable
  useEffortKeys({
    anchor: a.anchor,
    open: () => (setList(false), a.setOpen(true)),
    levels: selected.unavailable ? [] : effortLevels(selected.model?.efforts ?? []),
    current: selected.effort ?? null,
    beyond: selected.effort === ULTRA,
    pick: pickEffort,
  });
  // a basic harness that offers its own default: the bar's first stop, kept apart from the levels (its model's own effort)
  const ownDefault = acp && selected.model?.defaultEffort != null && isBasicDefault(selected.model.defaultEffort);
  // A new chat whose model or effort is not the Host's own default (the machine's last one, the remembered effort, or the shared rule for a Host that reports none): keep it as the pick, so the Host runs what the chip says.
  const hostDefault = models.find((m) => m.default) ?? models[0];
  const fallback =
    selected.model && !saved && (selected.model.id !== hostDefault?.id || selected.effort !== selected.model.defaultEffort)
      ? { model: selected.model.id, effort: selected.effort }
      : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: save only writes the new-chat pick, and the ids stand for the pick
  useEffect(() => {
    if (!threadId && fallback && agent?.state === 'ready') save({ hostId, harness, model: fallback.model, effort: fallback.effort });
  }, [threadId, fallback?.model, fallback?.effort, agent?.state, hostId, harness]);
  /** Another agent for this chat: the Host agrees first, and the chip above the composer shows the choice. `pick` names no model for an agent the machine reports none for (its own default). */
  const moveTo = (chatId: string, pick: Parameters<typeof switchMachineChat>[1]) =>
    void switchMachineChat(chatId, pick, name).then((line) => {
      setRefused(line);
      if (!line) setList(false);
    });
  /** An installed agent that is signed out: the Host signs it in from here (the page opens on this Mac); a new chat follows it so its sign-in card shows the progress. */
  /** Ask every machine again now: the Host re-reads an agent it could not check. */
  const recheck = async () => {
    try {
      await native.host.check();
    } catch (e) {
      toast(userError(e), 'error');
    }
  };
  const signIn = (id: string, label: string) => {
    if (!threadId) set((s) => (s.newChatHost?.id === hostId ? { newChatHost: { ...s.newChatHost, agent: id, selection: undefined } } : {}));
    // a started chat has no card that follows the agent, so the closing list would show nothing: say what began
    else toast(`Signing in to ${label}…`);
    void startSignin(hostId, id).catch((e) => toast(userError(e), 'error'));
    a.close();
  };
  const choose = (id: string, c: MachineChoice) => {
    const m = c.model;
    const effort = id === harness && selected.effort && m.efforts.includes(selected.effort) ? selected.effort : modelDefaultEffort(m);
    if (threadId && id !== harness) {
      moveTo(threadId, { agent: id, model: m.id, modelLabel: c.label, effort: effort ?? undefined });
      return;
    }
    // the chat's own agent again takes back a choice made earlier
    if (threadId && pending) {
      void setSession(threadId, { pendingSwitch: null });
      void dropMachineSwitch(threadId, harness);
    }
    setRefused(null);
    save({ hostId, harness: id, model: m.id, effort });
    setList(false);
  };
  // the search lists every ready agent's models, and the signed-out ones as a row with their sign-in
  const searchable: PickerModel[] = agents.flatMap((x) => {
    if (x.state !== 'ready') return [];
    const names = machineChoices(modelsOf(x.id, x.models), name);
    return names.choices.map((c) => ({
      agent: x.id,
      agentLabel: x.label,
      id: c.id,
      label: c.label,
      more: c.more,
      icon: <AgentIcon id={x.id} size={16} />,
      current: x.id === harness && names.currentOf(selected.model?.id) === c.id,
      pick: () => choose(x.id, c),
    }));
  });
  // what the search cannot list yet, said for the machine or the agent ("No models found" waits until every one has answered)
  const notes: AgentNote[] = [
    ...(machine?.connecting
      ? [{ key: 'machine', text: `Connecting to ${name}` }]
      : machine?.status === 'offline'
        ? [{ key: 'machine', text: `${name} is offline` }]
        : []),
    ...agents.flatMap((x): AgentNote[] => {
      if (x.unsure)
        return [
          { key: x.id, text: `Couldn't load ${x.label} models`, retry: { label: `Check ${x.label} again`, run: () => void recheck() } },
        ];
      const checking = x.state === 'signin' && /^Checking/.test(x.reason);
      const empty = x.state === 'ready' && !machineChoices(modelsOf(x.id, x.models), name).choices.length;
      return checking || empty ? [{ key: x.id, text: `Loading ${x.label} models` }] : [];
    }),
  ];
  const signedOut = agents
    .filter((x) => needsSignin(x))
    .map((x) => ({
      agent: x.id,
      label: x.label,
      icon: <AgentIcon id={x.id} size={16} />,
      signInLabel: 'Sign in',
      signIn: () => signIn(x.id, x.label),
    }));
  const flyout = hover ? agents.find((x) => x.id === hover.id && x.state === 'ready') : undefined;
  const flyoutNames = flyout ? machineChoices(modelsOf(flyout.id, flyout.models), name) : null;
  const accounts = flyout ? loginRows(flyout) : [];
  const signin = flyout && machine?.status !== 'offline' ? accountSigninAction(flyout) : null;
  const head = `${agentLabel(harness)} · ${chipLabel}`;
  return (
    <>
      <button
        ref={a.ref}
        className={`model-btn ${a.open ? 'active' : ''}`}
        aria-label="Select model"
        title={`${head}${login ? ` · ${login.label}` : ''} on ${name}`}
        onClick={() => {
          setList(listFirst);
          a.toggle();
        }}
      >
        <AgentIcon id={harness} size={14} />
        <span className="model-name">{chipLabel}</span>
        {effort && <span className="model-effort">{effort}</span>}
        <ChevronDown size={13} strokeWidth={2} className="model-chevron" />
      </button>
      <Popover
        anchor={a.anchor}
        open={a.open && !list}
        onClose={a.close}
        placement="top-end"
        className={viewed ? 'picker picker-view' : 'picker'}
      >
        <EffortPanel
          open={a.open && !list}
          efforts={effortLevels(selected.model?.efforts ?? [])}
          effort={selected.effort}
          labelOf={levelLabel}
          model={
            <>
              <AgentIcon id={harness} size={12} /> {head}
            </>
          }
          modelTitle={head}
          onBack={() => setList(true)}
          onType={typeToSearch}
          onEffort={pickEffort}
          before={
            // the agent's own value (not a constant): the turn's config must carry what it listed
            ownDefault
              ? { label: DEFAULT_NAME, on: isBasicDefault(selected.effort), onPick: () => pickEffort(selected.model!.defaultEffort!) }
              : undefined
          }
          after={ultraZone(selected.model?.efforts ?? [], selected.effort, pickEffort)}
        >
          {threadId && <div className="menu-desc hp-note">Applies from the next message</div>}
          {!login && account && (
            // an agent with no login list of its own (opencode, Antigravity): the account the Host says it runs on, as the local picker's row names it
            <AccountLine
              avatar={account.email ? <AccountAvatar account={{ email: account.email }} size={18} /> : <AgentIcon id={harness} size={18} />}
              name={account.name}
              note={account.note}
              label={account.name}
              onOpen={() => setList(true)}
            />
          )}
          {login && (
            <>
              <div className="menu-sep" role="separator" />
              <button
                type="button"
                className="menu-item hp-account"
                aria-haspopup="menu"
                aria-label={`Account: ${login.label}`}
                title={login.label}
                onClick={() => setList(true)}
              >
                <span className="hp-account-name">{login.label}</span>
                <span className="hp-account-note">{loginRows(agent!).find((r) => r.rowKey === login.id)?.desc}</span>
                <ChevronRight size={12} className="hp-account-chevron" />
              </button>
            </>
          )}
        </EffortPanel>
      </Popover>
      <Popover anchor={a.anchor} open={a.open && list} onClose={a.close} placement="top-end" className="picker picker-view">
        <MenuList
          className="menu hp-harnesses"
          style={{ width: 300 }}
          label="Harness"
          onBack={selected.model && !selected.unavailable ? () => setList(false) : undefined}
          {...flyoutHide}
        >
          {selected.model && !selected.unavailable && (
            <MenuRow bare className="hp-head hp-back" onClick={() => setList(false)}>
              ‹ Harness
            </MenuRow>
          )}
          {refused && (
            <div className="menu-desc hp-note" role="alert">
              {refused}
              <HostUpdateAction hostId={hostId} text={refused} />
            </div>
          )}
          <ModelSearch models={searchable} signedOut={signedOut} notes={notes} seed={seed} onSearching={setSearching}>
            {agents.map((x) => {
              const row = agentRow(x, name);
              return (
                <HarnessRowView
                  key={x.id}
                  icon={<AgentIcon id={x.id} size={18} />}
                  title={x.label}
                  badge={row.badge}
                  usage={row.usage}
                  usageTone={row.usageTone}
                  extra={
                    <>
                      {/* a missing agent's hint keeps to one line (its badge already says Not installed); the whole hint stays in its title */}
                      {row.why && (
                        <span
                          className={x.state === 'missing' ? 'menu-desc hp-why one-line' : 'menu-desc hp-why'}
                          title={x.state === 'missing' ? row.why : undefined}
                        >
                          {row.why}
                        </span>
                      )}
                      {x.state === 'missing' && machine && (
                        <HostMissingFix machine={machine} agentId={x.id} label={x.label} onTerminal={a.close} />
                      )}
                      {x.unsure && (
                        <span className="hp-actions">
                          <MenuRow
                            bare
                            className="hp-mini"
                            aria-disabled={false}
                            aria-label={`Check ${x.label} again`}
                            onClick={() => void recheck()}
                          >
                            Retry
                          </MenuRow>
                        </span>
                      )}
                      {needsSignin(x) && (
                        <span className="hp-actions">
                          <MenuRow
                            bare
                            className="hp-mini primary"
                            aria-disabled={false}
                            aria-label={`Sign in to ${x.label}`}
                            onClick={() => signIn(x.id, x.label)}
                          >
                            Sign in
                          </MenuRow>
                        </span>
                      )}
                    </>
                  }
                  disabled={row.disabled}
                  actions={x.state === 'missing' || needsSignin(x) || x.unsure === true}
                  current={x.id === harness}
                  hovered={hover?.id === x.id}
                  onOpen={(el, byKey) => setHover({ id: x.id, el, byKey })}
                  rowRef={(el) => (rows.current[x.id] = el)}
                />
              );
            })}
            {!agents.length && <NoModelsNote machine={machine} hostId={hostId} name={name} />}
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
          </ModelSearch>
        </MenuList>
      </Popover>
      <Popover
        anchor={hover?.el ?? null}
        open={!!hover && list && a.open && !searching}
        onClose={() => setHover(null)}
        placement="right-start"
        offset={8}
      >
        {hover && flyout && flyoutNames && (
          <MenuList style={{ width: 280 }} label={flyout.label} autoFocus={!!hover.byKey} onBack={() => setHover(null)}>
            {accounts.length > 0 && (
              <>
                <div className="hp-head">{accounts.length > 1 ? 'Accounts' : 'Account'}</div>
                {accounts.map((r) => (
                  <Fragment key={r.rowKey}>
                    <AccountChoiceRow {...r} />
                    {signin?.id === r.rowKey && (
                      <MenuRow
                        aria-label={`${signin.label} to ${flyout.label}`}
                        disabled={!renewal.available(flyout.id)}
                        onClick={() => {
                          a.close();
                          renewal.open(flyout.id);
                        }}
                      >
                        {signin.label}
                      </MenuRow>
                    )}
                  </Fragment>
                ))}
                <div className="menu-sep" role="separator" />
              </>
            )}
            <div className="hp-head">Models</div>
            {flyoutNames.choices.length ? (
              <ModelRowsView
                models={flyoutNames.choices}
                current={flyout.id === harness ? flyoutNames.currentOf(selected.model?.id) : null}
                onPick={(m) => choose(flyout.id, flyoutNames.choices.find((c) => c.id === m.id)!)}
              />
            ) : (
              <div>
                {!threadId && (
                  <MenuRow
                    role="menuitemradio"
                    aria-checked={harness === flyout.id}
                    onClick={() => {
                      set((s) =>
                        s.newChatHost?.id === hostId ? { newChatHost: { ...s.newChatHost, agent: flyout.id, selection: undefined } } : {},
                      );
                      a.close();
                    }}
                  >
                    Use {flyout.label} default
                  </MenuRow>
                )}
                {threadId && flyout.id !== harness && (
                  <MenuRow role="menuitem" onClick={() => moveTo(threadId, { agent: flyout.id, modelLabel: flyout.label })}>
                    Switch to {flyout.label} (its default model)
                  </MenuRow>
                )}
                <NoModelsNote machine={machine} hostId={hostId} name={name} what={flyout.label} />
              </div>
            )}
          </MenuList>
        )}
      </Popover>
      {renewal.dialog && <HostPickerSignin {...renewal.dialog} />}
    </>
  );
}
