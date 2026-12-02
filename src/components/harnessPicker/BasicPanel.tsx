// A basic harness inside the one model picker: its button text, effort panel (like Claude's and Codex's) and confirmed switch.
// @plain-copy: user text here names no ACP, CLI, endpoint, Basic or billing type (tests/userCopyJargon.invariant.test.ts)
import type { AcpConfigOption } from '../../lib/native';
import { useStore } from '../../store/core';
import { setSession, useSession } from '../../store/session/useSession';
import { acpModelName, basicLabel, optionValues } from '../../session/harness/acp';
import { automaticEligible, chooseBasicAutomatic, chooseBasicConfig, useBasicSelection } from '../../session/acpControls';
import { switchTargetOf } from '../../session/switchTarget';
import { basicAccountView } from '../../harness/accountView';
import { modelText } from '../../harness/modelLabel';
import { basicIdOf } from '../../harness/defaultHarness';
import { effortLabel } from '../../lib/format';
import { basicEffortLevels } from '../../harness/basicEffort';
import { Popover } from '../ui/Popover';
import { MenuRow } from '../ui/MenuList';
import { Check } from '../ui/icons';
import { OptionValues } from './BasicRows';
import { EffortPanel } from './EffortPanel';
import { AccountLine } from './AccountRow';
import { AccountAvatar } from '../accounts/presentation';
import { BasicHarnessIcon } from './badges';
import { SwitchSheet } from './SwitchSheet';
import { applySwitch, switchModel, type SwitchConfig } from './applySwitch';
import { switchConfigOf, type BasicModelPick } from './BasicHarnessRows';
import type { ComponentProps, Ref } from 'react';

/** What the picker's button and effort panel say about basic harness `id` (a chat on it, a pending switch to it, or a new chat's). */
export function useBasicView(threadId: string | null, id: string) {
  // '': the picker is on a first-tier harness, and this view goes unused
  const label = id ? basicLabel(id) : '';
  const sel = useBasicSelection(threadId, id);
  const session = useSession(threadId);
  const pending = session.pendingSwitch;
  // a switch waiting for the next message, or one main is settling, shows what it chose; the session's own options
  // aren't read until then (src/session/switchTarget.ts). Only a waiting one takes new choices (set, below).
  const target = switchTargetOf(session);
  const waiting = target && basicIdOf(target.harness) === id ? target : null;
  const effortOpt = sel.options.find((o) => o.category === 'thought_level' && o.type !== 'boolean');
  const values = effortOpt ? basicEffortLevels(optionValues(effortOpt)) : [];
  const current = effortOpt ? (waiting?.config?.[effortOpt.id] ?? effortOpt.currentValue) : undefined;
  // a switch still waiting keeps it for the session it opens; a chat on it, or a new chat, applies it to the harness
  const set = (configId: string, value: unknown) => {
    // a switch main is settling has left the composer: a choice now would land on the default or a session not yet open
    if (target && !pending) return;
    if (waiting && pending && threadId)
      void setSession(threadId, { pendingSwitch: { ...pending, config: { ...pending.config, [configId]: value } } });
    else void chooseBasicConfig(threadId, id, sel, configId, value);
  };
  // a null value is Automatic: the harness keeps its own choice from its next session
  const setAutomatic = (configId: string) => {
    // a switch main is settling has left the composer: a choice now would land on the default or a session not yet open
    if (target && !pending) return;
    if (waiting && pending && threadId)
      void setSession(threadId, { pendingSwitch: { ...pending, config: { ...pending.config, [configId]: null } } });
    else void chooseBasicAutomatic(threadId, id, sel, configId);
  };
  const modelOpt = sel.options.find((o) => o.category === 'model');
  // a switch still waiting keeps its own choice: an explicit null there is Automatic before its session opens
  const automaticChoice = (o: AcpConfigOption) =>
    waiting?.config && o.id in waiting.config ? waiting.config[o.id] === null : sel.automatic.includes(o.id);
  const automaticModel = !!modelOpt && automaticEligible(modelOpt) && automaticChoice(modelOpt);
  const automaticEffort = !!effortOpt && automaticEligible(effortOpt) && automaticChoice(effortOpt);
  const rawName = waiting?.modelLabel || acpModelName(sel.options);
  const name = waiting?.modelLabel || modelText(acpModelName(sel.options), label);
  return {
    label,
    sel,
    waiting,
    /** the model's name on the button: its own name without the harness's prefix, else the harness's name */
    name: name?.split('/').pop()?.trim() || name || label,
    /** the harness and the full name the agent gave, for the tooltip */
    full: rawName ? `${label} · ${rawName}${automaticModel ? ' · Automatic' : ''}` : label,
    /** the model is left Automatic: the harness keeps its own choice */
    automaticModel,
    /** the effort is left Automatic: the model's own default, followed */
    automaticEffort,
    /** whether the harness has said what it offers (nothing yet: its models are loading) */
    known: sel.known,
    efforts: values.map((v) => String(v.value)),
    effort: current == null ? null : String(current),
    effortName: (e: string) => values.find((v) => String(v.value) === e)?.name ?? effortLabel(e),
    // only the slider calls this, with a level of the effort option it was drawn from
    setEffort: (e: string) => set(effortOpt!.id, values.find((v) => String(v.value) === e)!.value),
    /** leave the effort Automatic, or pick a level again through setEffort */
    setEffortAutomatic: () => setAutomatic(effortOpt!.id),
    /** the harness's other options (a switch, a setting): not the model, which the flyout picks, nor the effort */
    others: sel.options.filter((o) => o.category !== 'model' && o.id !== effortOpt?.id),
    set,
  };
}

type BasicView = ReturnType<typeof useBasicView>;

/** The picker's first view on a basic harness: its effort slider (where the agent has one) and its account line. */
export function BasicEffortPanel({
  open,
  id,
  view,
  auto,
  onBack,
  titleRef,
  titleExpanded,
}: {
  open: boolean;
  id: string;
  view: BasicView;
  /** Auto picks the effort for each message */
  auto: boolean;
  onBack: () => void;
  titleRef: Ref<HTMLButtonElement>;
  titleExpanded: boolean;
}) {
  const b = useStore((s) => s.basicHarnesses.find((h) => h.id === id));
  const account = b && basicAccountView({ ...b, id, label: b.label ?? view.label });
  const efforts = auto ? [] : view.efforts;
  return (
    <EffortPanel
      open={open}
      auto={auto}
      efforts={efforts}
      effort={auto ? null : view.effort}
      labelOf={view.effortName}
      noEffort={auto ? 'Auto picks the effort for each message' : view.known ? '' : 'Loading models…'}
      onEffort={view.setEffort}
      automatic={!auto && view.automaticEffort}
      onAutomatic={auto || !view.efforts.length ? undefined : view.setEffortAutomatic}
      onBack={onBack}
      titleRef={titleRef}
      titleExpanded={titleExpanded}
      model={
        <>
          <BasicHarnessIcon id={id} size={12} /> {view.label} · {view.name}
        </>
      }
      modelTitle={view.full}
    >
      {view.others.map((o) => (
        <div key={o.id} role="group" aria-label={o.name}>
          <div className="hp-head">{o.name}</div>
          {o.type === 'boolean' ? (
            <MenuRow role="menuitemcheckbox" aria-checked={!!o.currentValue} onClick={() => view.set(o.id, !o.currentValue)}>
              <span className="menu-label">
                <span className="menu-title">{o.description ?? o.name}</span>
              </span>
              <span className="menu-check">{o.currentValue ? <Check size={15} strokeWidth={2} /> : null}</span>
            </MenuRow>
          ) : (
            <OptionValues o={o} harness={view.label} harnessId={id} onPick={(v) => view.set(o.id, v)} />
          )}
        </div>
      ))}
      {/* the account is named here, never on the model button: its email, else its plan; nothing known, no row */}
      {account && (account.email || account.plan) && (
        <AccountLine
          avatar={account.email ? <AccountAvatar account={{ email: account.email }} size={18} /> : <BasicHarnessIcon id={id} size={18} />}
          name={account.email ?? account.plan!}
          note={account.email ? account.plan : null}
          label={account.email ?? account.plan!}
          onOpen={onBack}
        />
      )}
    </EffortPanel>
  );
}

/** The switch sheet for a chat's switch to basic harness `sheet.id` (on the model picked in its flyout, else the one it remembers). */
export function BasicSwitch({
  threadId,
  anchor,
  sheet,
  onClose,
  onApplied,
}: {
  threadId: string;
  anchor: ComponentProps<typeof Popover>['anchor'];
  sheet: { id: string; model: BasicModelPick | null };
  onClose: () => void;
  /** a model picked by hand ends Auto, which would otherwise pick over it; none picked: only Auto (all harnesses) ends */
  onApplied: (picked: boolean) => void;
}) {
  const target = `acp:${sheet.id}` as const;
  // with no model picked, the switch chip names the one the harness starts on
  const remembered = modelText(acpModelName(useBasicSelection(threadId, sheet.id).options), basicLabel(sheet.id)) ?? '';
  return (
    <Popover anchor={anchor} open onClose={onClose} placement="top-end" className="picker">
      <SwitchSheet
        threadId={threadId}
        target={target}
        onCancel={onClose}
        onConfirm={(choices) => {
          const config: SwitchConfig | null = sheet.model && switchConfigOf(sheet.model, basicLabel(sheet.id));
          onClose();
          void applySwitch(threadId, { target, model: switchModel(target)!, config, label: remembered }, choices, () =>
            onApplied(!!config),
          );
        }}
      />
    </Popover>
  );
}
