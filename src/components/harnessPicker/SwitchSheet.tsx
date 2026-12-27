// Confirm a harness switch: one sheet, the same words and options for every pair of harnesses. An option the target lacks (effort, a goal to
// continue, multiple agents) is absent, never explained. Nothing happens until the next message is sent; the lines come from src/harness/switchPlan.ts.
import { useId, useState } from 'react';
import { useStore } from '../../store/core';
import { useSession } from '../../store/session/useSession';
import { HARNESS_LABEL, type HarnessId, type HarnessModel, type PendingSwitch } from '../../harness/types';
import { isFirstTier, type HarnessKind } from '../../harness/adapter';
import { firstTierOf } from '../../harness/family';
import { chatFamily } from '../../store/chats';
import { basicLabel } from '../../session/harness/acp';
import { harnessInfo } from '../../harness/registry';
import { switchAccountLabel, useChatAccount, useEffectiveSelection, useHarnessAccounts } from '../../session/harness/select';
import { canCarryMultiAgent, defaultContinueGoal, multiAgentIsOn, sheetPlan, userQueued } from '../../harness/switchPlan';
import { useControllerChanges } from '../../harness/controllerChanges';
import { HarnessIcon } from './HarnessPicker';
import { useQuickSwitch } from './quickSwitch';
import { useSwitchAccess } from '../../session/switchAccess';

/** What the user chose in the sheet. */
export interface SwitchChoices {
  mode: PendingSwitch['mode'];
  /** the goal's condition to set again on the new segment, or null */
  goal: string | null;
  multiAgent: boolean;
  queued: 'send' | 'leave';
  /** the effort the target model starts at (the mapping the Changes column shows) */
  effort: string | null;
  /** the choice tapped when the switch would leave the chat with more access than it has (shared/switchAccess.mjs); none keeps the chat where it is */
  access?: string;
}

export const MODES: { id: PendingSwitch['mode']; label: string; desc: string }[] = [
  {
    id: 'auto',
    label: 'Automatic (recommended)',
    desc: 'Sends the recent conversation in full and shortens older turns to fit. Your next agent can read the rest.',
  },
  {
    id: 'summary',
    label: 'Summary',
    desc: 'The current harness writes a handoff note from its full context, in a fork. Takes about half a minute.',
  },
  { id: 'workspace', label: 'Workspace only', desc: 'No conversation, just the folder, branch and git changes. For a fresh look.' },
];

export const switchTargetLabel = (kind: HarnessKind) => (isFirstTier(kind) ? HARNESS_LABEL[kind] : basicLabel(kind.slice(4)));

interface SheetProps {
  threadId: string;
  target: HarnessKind;
  /**
   * Opened from an account row: the account picked for the chat on the target, or null for Automatic (clears the
   * chat's pin there). Undefined: opened from a model, the chat's own there applies.
   */
  account?: string | null;
  /** show the sheet even with nothing at risk (the switch chip's Options) */
  ask?: boolean;
  onCancel: () => void;
  onConfirm: (c: SwitchChoices) => void;
}

/** What only a switch between Codex and Claude Code can carry: its lines and choices, read where both ends have them. */
interface TierExtras {
  accountLine: string | null;
  effortLine: string | null;
  effort: string | null;
  permissionLine: string | null;
  goal: string | null;
  /** the goal's checkbox starts ticked (the harness stays and only the provider changes) */
  goalDefault: boolean;
  multiAgentOn: boolean;
  carryMultiAgent: boolean;
}

function useTierExtras(
  threadId: string,
  from: HarnessId,
  target: HarnessId,
  model: HarnessModel,
  account: string | null | undefined,
): TierExtras {
  const session = useSession(threadId);
  const permission = useStore((s) => s.prefs.permission);
  // MoMo's brain names its effort: no Automatic to carry (FirstTierPicker allowAutomatic)
  const momo = useStore((s) => !!s.momoModels?.[threadId]);
  const source = useEffectiveSelection(from, threadId);
  const ownThere = useChatAccount(target, threadId);
  const targetAccounts = useHarnessAccounts(target);
  const accountName = switchAccountLabel(account, ownThere, targetAccounts, account === null);
  // the account is named when an account was picked, or the chat has its own there
  const ownAccount = account !== undefined || !!ownThere?.pinned;
  const multiAgentOn = multiAgentIsOn(from, source.effort, !!session.ultracode?.on);
  const plan = sheetPlan({
    from,
    to: target,
    fromLabel: HARNESS_LABEL[from],
    toLabel: HARNESS_LABEL[target],
    vendor: harnessInfo(target)?.vendor ?? HARNESS_LABEL[target],
    // no account known at all (signed out there): the harness is named
    account: accountName ?? HARNESS_LABEL[target],
    goal: session.goal ? { objective: session.goal.objective, status: session.goal.status } : null,
    effortFrom: source.effort === 'ultra' ? null : source.effort,
    effortAutomatic: source.effortAutomatic && !momo,
    targetEfforts: model.efforts,
    targetDefaultEffort: model.defaultEffort,
    permission,
    targetAutoMode: model.autoMode,
    multiAgentOn,
    queued: 0,
  });
  return {
    accountLine: ownAccount ? plan.account : null,
    // Automatic carries as Automatic: `to` is null there, so the level the target would run names the line
    effortLine: plan.effort.shown ? plan.effort.text : null,
    effort: plan.effort.to,
    permissionLine: plan.permission.to !== permission ? plan.permission.text : null,
    goal: plan.goal && session.goal ? session.goal.objective : null,
    goalDefault: defaultContinueGoal(from, target),
    multiAgentOn,
    carryMultiAgent: canCarryMultiAgent(target, model.efforts),
  };
}

/** The sheet for every switch: Codex and Claude Code pairs read their extra lines from {@link useTierExtras}; a pair with a basic harness has none. */
export function SwitchSheet(props: SheetProps & { model?: HarnessModel }) {
  const from = firstTierOf(chatFamily(props.threadId));
  const { target, model } = props;
  if (from && isFirstTier(target) && model) return <TierSheet {...props} from={from} target={target} model={model} />;
  return <Sheet {...props} extras={null} summary={!!from} modelLabel={model?.label} />;
}

function TierSheet({ from, target, model, account, ...rest }: SheetProps & { from: HarnessId; target: HarnessId; model: HarnessModel }) {
  const extras = useTierExtras(rest.threadId, from, target, model, account);
  return <Sheet {...rest} target={target} account={account} extras={extras} summary modelLabel={model.label} />;
}

function Sheet({
  threadId,
  target,
  ask = false,
  extras,
  summary,
  modelLabel,
  onCancel,
  onConfirm,
}: SheetProps & { extras: TierExtras | null; summary: boolean; modelLabel?: string }) {
  const session = useSession(threadId);
  const segments = useStore((s) => s.segments[threadId]);
  const [mode, setMode] = useState<PendingSwitch['mode']>('auto');
  // each sheet's radios are their own groups, even with two sheets open in two chats
  const group = useId();
  const modeGroup = `${group}mode`;
  const [more, setMore] = useState(false);
  const [continueGoal, setContinueGoal] = useState(extras?.goalDefault ?? false);
  const [multiAgent, setMultiAgent] = useState(false);
  const [queued, setQueued] = useState<'send' | 'leave'>('send');
  // who controls the in-app browser, the computer and the user's Chrome after the switch, where that changes
  const controls = useControllerChanges(threadId, target);
  const label = switchTargetLabel(target);
  const nQueued = userQueued(session.queue).length;
  const goal = extras?.goal ?? null;
  const keepAgents = !!extras?.multiAgentOn && extras.carryMultiAgent;

  // a chat going back to a harness resumes its session there, so it has no handoff to choose
  const back = segments?.some((x) => x.harness === target);
  // a switch that would widen the chat's access: the default is to stay, and the looser levels are named (chat.switchKeepsAccess)
  const access = useSwitchAccess(threadId, target);
  const asks = access && (access.kind === 'ask' || access.kind === 'blocked') ? access : null;
  const [tapped, setTapped] = useState('stay');
  const confirm = () =>
    asks && tapped === 'stay'
      ? onCancel()
      : onConfirm({
          mode,
          goal: goal && continueGoal ? goal : null,
          multiAgent: keepAgents && multiAgent,
          queued,
          effort: extras?.effort ?? null,
          ...(asks ? { access: tapped } : {}),
        });
  // nothing at risk: one click switches (the chip above the composer offers Undo)
  const quiet = !asks && !goal && !nQueued && !extras?.permissionLine && !extras?.multiAgentOn && !controls.length && !extras?.accountLine;
  if (useQuickSwitch(quiet && !ask, confirm)) return null;

  return (
    <div className="menu switch-sheet">
      <h5>
        <HarnessIcon h={target} size={16} /> Continue on {label}
        {modelLabel ? ` · ${modelLabel}` : ''}
      </h5>
      <p>
        Applies to your next message.{' '}
        {mode === 'workspace'
          ? 'Only your workspace is sent.'
          : mode === 'summary'
            ? 'A summary and your workspace are sent.'
            : 'Your conversation and workspace are sent; older turns may be shortened.'}
      </p>
      {extras?.accountLine && <div className="ss-line">{extras.accountLine}</div>}
      {extras?.effortLine && <div className="ss-line">{extras.effortLine}</div>}
      {extras?.permissionLine && <div className="ss-line">{extras.permissionLine}</div>}
      {access && !asks && <div className="ss-line">{access.line}</div>}
      {asks && (
        <div className="ss-line ss-access" role="radiogroup" aria-label="Access after the switch">
          {asks.say}
          {asks.choices.map((c) => (
            <label key={c.id} className="ss-choice">
              <input type="radio" name={`${group}access`} checked={tapped === c.id} onChange={() => setTapped(c.id)} /> {c.label}
            </label>
          ))}
        </div>
      )}
      {controls.map((line) => (
        <div key={line} className="ss-line">
          {line}
        </div>
      ))}
      {goal && (
        <label className="ss-choice">
          <input type="checkbox" checked={continueGoal} onChange={(e) => setContinueGoal(e.target.checked)} /> Continue the current goal
        </label>
      )}
      {keepAgents && (
        <label className="ss-choice">
          <input type="checkbox" checked={multiAgent} onChange={(e) => setMultiAgent(e.target.checked)} /> Keep multiple agents on
        </label>
      )}
      {nQueued > 0 && (
        <div className="ss-line">
          {nQueued} queued {nQueued === 1 ? 'message' : 'messages'}
          <label className="ss-choice">
            <input type="radio" name={`${group}queued`} checked={queued === 'send'} onChange={() => setQueued('send')} /> Send after
            switching
          </label>
          <label className="ss-choice">
            <input type="radio" name={`${group}queued`} checked={queued === 'leave'} onChange={() => setQueued('leave')} /> Leave them here
          </label>
        </div>
      )}
      {!back &&
        (more ? (
          MODES.filter((o) => summary || o.id !== 'summary').map((o) => (
            <label key={o.id} className={`ss-opt ${o.id === mode ? 'on' : ''}`}>
              {/* a native radio drawn as the sheet's dot: Tab reaches the group and the arrows pick */}
              <input type="radio" className="ss-radio" name={modeGroup} checked={o.id === mode} onChange={() => setMode(o.id)} />
              <span>
                <b>{o.label}</b>
                <br />
                <span className="ss-desc">{o.desc}</span>
              </span>
            </label>
          ))
        ) : (
          <button className="ss-more" onClick={() => setMore(true)}>
            More options
          </button>
        ))}
      <div className="ss-privacy">
        {mode === 'workspace' ? 'Workspace details' : 'This conversation'} will be sent to {harnessInfo(target)?.vendor ?? label}.
      </div>
      <div className="ss-foot">
        <button className="btn ghost sm" onClick={onCancel}>
          Cancel
        </button>
        <button className="btn primary sm" onClick={confirm}>
          Switch
        </button>
      </div>
    </div>
  );
}
