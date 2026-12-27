// The composer's usage ring: the plan's tightest window outside and, once both are known, the chat's context inside, a low window named beside it, a tooltip row per figure, and one popover with the chat's context and the plan limits of the harness (for Codex and Claude Code, the login; on a machine, the login there) its next message uses.
import { useId, useRef, useState } from 'react';
import { autoModeFor } from '../../../shared/autoRoute.mjs';
import { identityKey } from '../../../shared/identityKey.mjs';
import type { HarnessKind } from '../../harness/adapter';
import { tightestWindow } from '../../harness/usageWindows';
import { contextLevel, contextShare, contextTokens } from '../../lib/contextFormat';
import { useStore } from '../../store/core';
import { contextPercent, contextTip, type ContextReading } from '../../store/contextUsage';
import { useNewChatContext } from '../../store/prewarm';
import { withKeys } from '../../lib/listKeys';
import { type ComposerPlanUsage, refreshComposerUsage, useComposerPlan, useMachinePlan } from '../../session/harness/composerPlan';
import { useChatContext } from '../../session/useChatContext';
import { useComposerLocation } from '../../session/useComposerLocation';
import { useContextOwner, useContextSnapshot } from '../../session/useContextSnapshot';
import { Popover, Tooltip, useAnchor } from '../ui/Popover';
import { useFocusWhileOpen } from '../ui/MenuList';
import { LazyContextPanel } from '../context/LazyContextPanel';
import { ContextSummary } from '../context/ContextSummary';
import { peekSpend, SpendToday, warmSpend } from './SpendToday';
import type { SpendSource } from '../../lib/costView';
import { ComposerPlanLimits, planWindowName, windowUsed, limitLevel } from './ComposerPlanLimits';
import { planOutHint, planTipRows, ringAlert } from './usageRingText';

const R = 6;
const CIRCUMFERENCE = 2 * Math.PI * R;
/** the context's arc inside the plan's, once both are known */
const R_INNER = 2.75;
const CIRCUMFERENCE_INNER = 2 * Math.PI * R_INNER;

export function ContextRing({
  threadId,
  selection,
  momo = false,
}: {
  threadId: string | null;
  selection: HarnessKind | null;
  momo?: boolean;
}) {
  const chatContext = useChatContext(threadId, "read a chat's context use for the composer");
  const auto = useContextSnapshot(threadId, "read a chat's context use for the composer")?.autoCompact;
  const owner = useContextOwner(threadId)?.owner ?? null;
  const { machineId, pending: locating } = useComposerLocation(threadId);
  // Global Auto picks the harness on each send across all available harnesses, so no single harness's plan or warmed
  // session speaks for the next message
  const globalAuto = useStore((s) => autoModeFor(threadId, s) === 'global');
  // a new chat shows what its warmed session holds before any message, as Claude Code does: only while the composer
  // would still start that session on this Mac (useNewChatContext), never another machine's chat's, Momo's or Global Auto's
  const warmed = useNewChatContext(!threadId && !momo && !machineId && !locating && !globalAuto);
  const context = threadId ? chatContext : warmed;
  const autoThreshold = threadId ? (auto?.enabled ? auto.threshold : null) : (warmed?.autoCompactAt ?? null);
  const local = useComposerPlan(threadId, selection, !momo && !machineId && !locating && !globalAuto);
  // a chat on a machine spends the plan of the login there, as its Host reports it
  const remote = useMachinePlan(threadId, momo || locating ? null : (machineId ?? null));
  const { plan, owner: planOwner } = machineId ? remote : local;
  // (a chat on a machine has none of its own: the local plan is not read for it)
  const spend = local.spend;
  // a draft with no reading (a harness that reports none before its first turn) draws no ring: its panel would only say so
  if (!context && !plan?.windows.length && !plan?.login && (!threadId || momo)) return null;
  return (
    <UsageRing
      key={identityKey(owner, machineId ?? null, selection, planOwner)}
      threadId={threadId}
      context={context}
      autoThreshold={autoThreshold}
      plan={plan}
      spend={spend}
    />
  );
}

function UsageRing({
  threadId,
  context,
  autoThreshold,
  plan,
  spend,
}: {
  threadId: string | null;
  context: ContextReading | null;
  autoThreshold: number | null;
  plan: ComposerPlanUsage | null;
  spend?: SpendSource | null;
}) {
  const { ref, anchor, open, close, toggle } = useAnchor<HTMLButtonElement>();
  const panel = useRef<HTMLDivElement>(null);
  const panelId = useId();
  useFocusWhileOpen(panel, open);
  // windows that meter only some of a harness's models stay in the tooltip and panel: no arc, alert or wait hint
  const metered = plan?.ring ? plan : null;
  const planWindow = metered && tightestWindow(metered.windows);
  const planUsed = planWindow && windowUsed(planWindow);
  const planLabel =
    metered &&
    (metered.windows.length || metered.login) &&
    (planWindow && planUsed !== null
      ? `Plan usage: ${planWindowName(metered.harness, planWindow.label)}, ${planUsed}% used`
      : 'Plan usage');
  const contextUsed = context ? contextPercent(context) : 0;
  const shown = Math.min(100, planUsed ?? contextUsed);
  const tip = context && contextTip(context, autoThreshold);
  const contextLabel =
    context &&
    `Context: ${contextShare(context.used, context.window)} used, ${contextTokens(context.used)} of ${contextTokens(context.window)} tokens`;
  const readingLabel = [contextLabel, planLabel].filter(Boolean).join('. ');
  const label = readingLabel || 'Usage details';
  const contextTone = contextLevel(contextUsed);
  const level = planUsed === null ? contextTone : limitLevel(planUsed);
  // with both known, the plan keeps the outer arc and the context gets the inner one, each in its own tone
  const inner = planUsed !== null && !!context;
  const alert = ringAlert(planWindow, planUsed);
  const planRows = plan ? planTipRows(plan.harness, plan.windows) : [];
  // what to do next: wait once a window is out (no turn runs until it resets, compacting included), else the context's hint
  const hint = (metered && planOutHint(metered.harness, metered.windows)) ?? tip?.hint ?? null;
  const ring = (
    <button
      ref={ref}
      type="button"
      className="composer-icon-btn context-ring"
      data-level={level}
      aria-label={label}
      data-usage={planUsed === null ? undefined : 'plan'}
      data-empty={planUsed === null && !context ? '' : undefined}
      data-alert={alert ? '' : undefined}
      aria-haspopup="dialog"
      aria-controls={open ? panelId : undefined}
      aria-expanded={open}
      // spend today is read before the panel opens, so the panel does not grow once it is shown
      onPointerEnter={() => spend && void warmSpend(spend)}
      onFocus={() => spend && void warmSpend(spend)}
      onClick={() => {
        if (spend) void warmSpend(spend);
        // a machine's login is read by its Host, which reports it again on its own
        if (!open && plan && !plan.machine) refreshComposerUsage(plan.harness, 'surface');
        toggle();
      }}
    >
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <circle className="context-ring-track" cx="8" cy="8" r={R} />
        {shown > 0 && (
          <circle
            className="context-ring-fill"
            cx="8"
            cy="8"
            r={R}
            strokeDasharray={CIRCUMFERENCE}
            strokeDashoffset={CIRCUMFERENCE * (1 - shown / 100)}
            transform="rotate(-90 8 8)"
          />
        )}
        {inner && (
          <>
            <circle className="context-ring-inner-track" cx="8" cy="8" r={R_INNER} />
            {contextUsed > 0 && (
              <circle
                className="context-ring-inner"
                data-level={contextTone}
                cx="8"
                cy="8"
                r={R_INNER}
                strokeDasharray={CIRCUMFERENCE_INNER}
                strokeDashoffset={CIRCUMFERENCE_INNER * (1 - Math.min(100, contextUsed) / 100)}
                transform="rotate(-90 8 8)"
              />
            )}
          </>
        )}
      </svg>
      {alert && <span className="context-ring-alert">{alert}</span>}
    </button>
  );
  return (
    <>
      {/* no tooltip while the panel is open: it would cover the panel the ring just opened */}
      <Tooltip
        disabled={open}
        placement="top"
        label={
          <span className="context-tip" data-level={contextTone}>
            {tip && (
              <span>
                {/* named only beside the plan's rows, which it could be read as */}
                {planRows.length > 0 && <span className="context-tip-name">Context </span>}
                <span className="context-tip-used">{tip.used}</span>
                <span className="context-tip-sub"> · {tip.tokens}</span>
              </span>
            )}
            {planRows.length
              ? withKeys(planRows, (row) => row.name).map(({ key, item: row }) => (
                  <span key={key}>
                    <span className="context-tip-name">{row.name} </span>
                    <span className="context-tip-plan" data-level={row.level ?? undefined}>
                      {row.used}
                    </span>
                    {row.reset && <span className="context-tip-sub"> · {row.reset}</span>}
                  </span>
                ))
              : planLabel && <span>{planLabel}</span>}
            {hint && <span className="context-tip-sub">{hint}</span>}
            {!readingLabel && <span>{label}</span>}
          </span>
        }
      >
        {ring}
      </Tooltip>
      <Popover anchor={anchor} open={open} onClose={close} placement="top-end" className="ctx-popover">
        {open && (
          <div id={panelId} ref={panel} tabIndex={-1} role="dialog" aria-label="Usage">
            <UsagePanel threadId={threadId} context={context} plan={plan} spend={spend} onDone={close} />
          </div>
        )}
      </Popover>
    </>
  );
}

function UsagePanel({
  threadId,
  context,
  plan,
  spend,
  onDone,
}: {
  threadId: string | null;
  /** with no chat yet: what its warmed session holds before any message (useNewChatContext), or null */
  context: ContextReading | null;
  plan: ComposerPlanUsage | null;
  /** a harness that bills per use: its spend today shows with, or in place of, the limits */
  spend?: SpendSource | null;
  onDone: () => void;
}) {
  // fixed when the panel opens: a reading that comes later waits for the next opening
  const [spent] = useState(() => (spend ? (peekSpend(spend)?.spend ?? null) : null));
  const limits = (plan || spent) && (
    <>
      {plan && <ComposerPlanLimits usage={plan} threadId={threadId} onDone={onDone} />}
      {spent && <SpendToday read={spent} />}
    </>
  );
  if (threadId) return <LazyContextPanel threadId={threadId} onDone={onDone} compact planLimits={limits} />;
  if (!context && limits) return limits;
  return (
    <div className="ctx-panel">
      <ContextSummary used={context?.used ?? null} window={context?.window ?? null} state={context ? 'ready' : 'none'} />
      {limits}
    </div>
  );
}
