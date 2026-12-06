// The Codex/Claude picker's admitted basic harnesses: rows like the first-tier ones, each with a flyout of its own models and account.
// @plain-copy: user text here names no ACP, CLI, endpoint, Basic or billing type (tests/userCopyJargon.invariant.test.ts)
import { UpdateAvailable } from '../harness/UpdateAvailable';
import { useStore } from '../../store/core';
import { chatBasicHarness } from '../../store/chats';
import { acpModelName, basicLabel, optionValues, useFreshBasics } from '../../session/harness/acp';
import type { SwitchConfig } from './applySwitch';
import { automaticEligible, useBasicSelection, type BasicSelection } from '../../session/acpControls';
import { OWN_DEFAULT, basicAccountView } from '../../harness/accountView';
import { useBasicUsage } from '../../session/harness/basicUsage';
import { MenuList, MenuRow } from '../ui/MenuList';
import { BasicHarnessIcon } from './badges';
import { modelText } from '../../harness/modelLabel';
import { usageTooltip } from '../../harness/usageWindows';
import { OptionValues } from './BasicRows';
import { AccountChoiceRow, HarnessRowView } from './pickerViews';

export type BasicKind = `acp:${string}`;

/** A model picked in a basic harness's flyout: the selection it came from, its config option and value (null: Automatic). */
export interface BasicModelPick {
  sel: BasicSelection;
  configId: string;
  value: unknown;
}

export { OWN_DEFAULT };

/** Whether `threadId` is a chat on the basic harness `id`. */
export const onIt = (threadId: string | null, id: string) => !!threadId && chatBasicHarness(threadId) === id;

/** Whether a pick for `id` here is the new chat's or the chat on it (Automatic is offered there); another chat switches to it with the pick. */
const choosable = (threadId: string | null, id: string) => !threadId || onIt(threadId, id);

/** A model picked for a switch to its harness: the value the switch sets on the session it opens, and the model's name the switch chip says. */
export function switchConfigOf(m: BasicModelPick, harness: string): SwitchConfig {
  const o = m.sel.options.find((x) => x.id === m.configId);
  const name = o ? optionValues(o).find((v) => v.value === m.value)?.name : undefined;
  return { values: { [m.configId]: m.value }, label: modelText(name ?? String(m.value), harness) };
}

/** The admitted basic harnesses as harness rows: a chevron, the model each starts on, and its flyout opened by `onOpen`. */
export function BasicHarnessRows({
  threadId,
  currentId = null,
  hovered,
  onOpen,
  onPick,
  rowRef,
}: {
  threadId: string | null;
  /** the basic harness (its id) the picker is on: the one row with a check */
  currentId?: string | null;
  /** the basic harness (its id) whose flyout is open */
  hovered: string | null;
  onOpen: (kind: BasicKind, el: HTMLElement, byKey: boolean) => void;
  /** a pointer click on its row: the harness on the model it remembers */
  onPick: (id: string) => void;
  rowRef: (kind: BasicKind, el: HTMLElement | null) => void;
}) {
  // one installed since the app last looked shows up when the menu opens
  useFreshBasics();
  const all = useStore((s) => s.basicHarnesses);
  return (
    <>
      {all
        .filter((h) => h.state === 'admitted')
        .map((h) => (
          <BasicHarnessRow
            key={h.id}
            id={h.id}
            threadId={threadId}
            current={currentId === h.id}
            hovered={hovered === h.id}
            onOpen={onOpen}
            onPick={onPick}
            rowRef={rowRef}
          />
        ))}
    </>
  );
}

function BasicHarnessRow({
  id,
  threadId,
  current,
  hovered,
  onOpen,
  onPick,
  rowRef,
}: {
  id: string;
  threadId: string | null;
  current: boolean;
  hovered: boolean;
  onOpen: (kind: BasicKind, el: HTMLElement, byKey: boolean) => void;
  onPick: (id: string) => void;
  rowRef: (kind: BasicKind, el: HTMLElement | null) => void;
}) {
  const kind: BasicKind = `acp:${id}`;
  // what its plan has left when MoPilot reads that (docs/acp-usage.md), like the Codex and Claude Code rows; only
  // without it, the model a chat on it runs, else the one new chats on it start with (its flyout checks the model)
  const model = modelText(acpModelName(useBasicSelection(threadId, id).options), basicLabel(id));
  const usage = useBasicUsage(id);
  const left = usage?.short;
  return (
    <HarnessRowView
      harnessId={id}
      icon={<BasicHarnessIcon id={id} size={18} />}
      title={basicLabel(id)}
      usage={left || model || OWN_DEFAULT}
      // every limit and when it resets, behind the figure, as on the Codex and Claude Code rows
      usageTitle={(left && usageTooltip(usage.windows)) || undefined}
      usageKey={kind}
      trailing={<UpdateAvailable kind={kind} />}
      disabled={false}
      current={current}
      hovered={hovered}
      onOpen={(el, byKey) => onOpen(kind, el, byKey)}
      onPick={() => onPick(id)}
      rowRef={(el) => rowRef(kind, el)}
    />
  );
}

/**
 * A basic harness's flyout beside its row: its account (its own, which MoPilot can't see into), then its models. Picking
 * one, or the harness on its default model when it lists none, goes to `onPick`; Auto, where offered, to `onAuto`.
 */
export function BasicFlyout({
  id,
  threadId,
  allowAutomatic,
  autoOn,
  quiet = false,
  autoFocus,
  onBack,
  onPick,
  onAuto,
}: {
  id: string;
  threadId: string | null;
  allowAutomatic: boolean;
  /** Auto on this harness's model is on for the chat */
  autoOn: boolean;
  /** Auto (all harnesses) is on: its row is the one check, so no model here is checked */
  quiet?: boolean;
  autoFocus: boolean;
  onBack: () => void;
  /** null: the harness on its own default model */
  onPick: (model: BasicModelPick | null) => void;
  onAuto: () => void;
}) {
  const sel = useBasicSelection(threadId, id);
  const b = useStore((s) => s.basicHarnesses.find((h) => h.id === id));
  const usage = useBasicUsage(id);
  // its row left the list (uninstalled, turned off): so does its flyout
  if (b?.state !== 'admitted') return null;
  const label = basicLabel(id);
  const view = basicAccountView({ ...b, label: b.label ?? label });
  // what its plan has left, or why that isn't shown, when MoPilot reads it
  const extra = usage?.short ?? (usage?.readable ? usage.status?.text : null);
  const own = onIt(threadId, id);
  const here = choosable(threadId, id);
  // the models it offers, as Codex's and Claude Code's flyouts list theirs: a chat on another harness switches to it on the one picked
  const shown = sel.options.find((o) => o.category === 'model' && o.type !== 'boolean');
  return (
    <MenuList style={{ width: 280 }} label={label} autoFocus={autoFocus} onBack={onBack}>
      {/* signed in: that, and its plan when it names one; nothing else is known of its account */}
      {view.signedIn && (
        <>
          <div className="hp-head">Account</div>
          <AccountChoiceRow
            rowKey={`acp:${id}`}
            name={view.line}
            desc={extra ?? ''}
            tone={usage?.status?.tone === 'warn' ? 'warn' : view.tone}
            checked={false}
          />
          <div className="menu-sep" role="separator" />
        </>
      )}
      <div className="hp-head">Models</div>
      {shown ? (
        <>
          <OptionValues
            // checked: the model the chat on it runs, else the one a new chat starts on; nothing is this other chat's choice yet
            o={here && !quiet ? shown : { ...shown, currentValue: undefined }}
            harness={label}
            harnessId={id}
            onPick={(value) => onPick({ sel, configId: shown.id, value })}
            // Auto on every harness: another chat switches to it with Auto on (FirstTierPicker's autoBasic)
            auto={allowAutomatic ? { on: autoOn, pick: onAuto } : undefined}
            automatic={
              allowAutomatic && here && automaticEligible(shown)
                ? { on: !autoOn && sel.automatic.includes(shown.id), pick: () => onPick({ sel, configId: shown.id, value: null }) }
                : undefined
            }
          />
          <div className="menu-desc hp-note">
            {own
              ? 'Applies from the next message'
              : here
                ? `New ${label} chats start with the model picked`
                : `Switches this chat to ${label} on the model picked`}
          </div>
        </>
      ) : (
        <MenuRow className="has-desc" role="menuitem" onClick={() => onPick(null)}>
          <span className="menu-label">
            <span className="menu-title">{own ? `Stay on ${label}` : threadId ? `Switch to ${label}` : `Use ${label}`}</span>
            <span className="menu-desc">{OWN_DEFAULT}</span>
          </span>
        </MenuRow>
      )}
    </MenuList>
  );
}
