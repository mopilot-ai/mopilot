// The Codex/Claude picker's admitted basic harnesses: rows like the first-tier ones, each with a flyout of its own models and account.
// @plain-copy: user text here names no ACP, CLI, endpoint, Basic or billing type (tests/userCopyJargon.invariant.test.ts)
import { UpdateAvailable } from '../harness/UpdateAvailable';
import { useStore } from '../../store/core';
import { chatBasicHarness } from '../../store/chats';
import { acpModelName, basicLabel, useFreshBasics } from '../../session/harness/acp';
import { useBasicSelection, type BasicSelection } from '../../session/acpControls';
import { OWN_DEFAULT, basicAccountView } from '../../harness/accountView';
import { MenuList, MenuRow } from '../ui/MenuList';
import { BasicBadge, BasicHarnessIcon } from './badges';
import { OptionValues } from './BasicPicker';
import { AccountChoiceRow, HarnessRowView } from './pickerViews';

export type BasicKind = `acp:${string}`;

/** A model picked in a basic harness's flyout: the selection it came from, its config option and value. */
export interface BasicModelPick {
  sel: BasicSelection;
  configId: string;
  value: unknown;
}

export { OWN_DEFAULT };

/**
 * What it says in a chat on another harness. A model can't be chosen ahead there: a chat returning to the harness resumes
 * its earlier session on the settings that session recorded, so a choice made here would not reach it.
 */
export const AFTER_SWITCH = 'Choose its model after switching';

/** Whether `threadId` is a chat on the basic harness `id`. */
export const onIt = (threadId: string | null, id: string) => !!threadId && chatBasicHarness(threadId) === id;

/** Whether a model picked for `id` here is the one used: a new chat's start, or the chat on it. */
const choosable = (threadId: string | null, id: string) => !threadId || onIt(threadId, id);

/** The admitted basic harnesses as harness rows: a chevron, the model each starts on, and its flyout opened by `onOpen`. */
export function BasicHarnessRows({
  threadId,
  hovered,
  onOpen,
  onPick,
  rowRef,
}: {
  threadId: string | null;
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
  hovered,
  onOpen,
  onPick,
  rowRef,
}: {
  id: string;
  threadId: string | null;
  hovered: boolean;
  onOpen: (kind: BasicKind, el: HTMLElement, byKey: boolean) => void;
  onPick: (id: string) => void;
  rowRef: (kind: BasicKind, el: HTMLElement | null) => void;
}) {
  const kind: BasicKind = `acp:${id}`;
  // the model a chat on it runs, else the one new chats on it start with; MoPilot can't see its usage
  const model = acpModelName(useBasicSelection(threadId, id).options);
  return (
    <HarnessRowView
      harnessId={id}
      icon={<BasicHarnessIcon id={id} size={18} />}
      title={basicLabel(id)}
      titleBadge={<BasicBadge id={id} />}
      usage={choosable(threadId, id) ? model || OWN_DEFAULT : AFTER_SWITCH}
      usageKey={kind}
      trailing={<UpdateAvailable kind={kind} />}
      disabled={false}
      current={false}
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
  autoFocus: boolean;
  onBack: () => void;
  /** null: the harness on its own default model */
  onPick: (model: BasicModelPick | null) => void;
  onAuto: () => void;
}) {
  const sel = useBasicSelection(threadId, id);
  const b = useStore((s) => s.basicHarnesses.find((h) => h.id === id));
  // its row left the list (uninstalled, turned off): so does its flyout
  if (b?.state !== 'admitted') return null;
  const label = basicLabel(id);
  const view = basicAccountView({ id, label: b.label ?? label, state: b.state });
  const own = onIt(threadId, id);
  const here = choosable(threadId, id);
  // checked: the model the chat on it runs, else the one a new chat starts on (what a click on its row picks)
  const shown = here ? sel.options.find((o) => o.category === 'model' && o.type !== 'boolean') : undefined;
  return (
    <MenuList style={{ width: 280 }} label={label} autoFocus={autoFocus} onBack={onBack}>
      <div className="hp-head">Account</div>
      <AccountChoiceRow rowKey={`acp:${id}`} name={view.managedBy} desc={view.detail} tone={view.tone} checked={false} />
      <div className="menu-sep" role="separator" />
      <div className="hp-head">Models</div>
      {shown ? (
        <>
          <OptionValues
            o={shown}
            onPick={(value) => onPick({ sel, configId: shown.id, value })}
            auto={allowAutomatic ? { on: autoOn, pick: onAuto } : undefined}
          />
          <div className="menu-desc hp-note">
            {own ? 'Applies from the next message' : `New ${label} chats start with the model picked`}
          </div>
        </>
      ) : (
        <MenuRow className="has-desc" role="menuitem" onClick={() => onPick(null)}>
          <span className="menu-label">
            <span className="menu-title">{own ? `Stay on ${label}` : threadId ? `Switch to ${label}` : `Use ${label}`}</span>
            <span className="menu-desc">{here ? OWN_DEFAULT : AFTER_SWITCH}</span>
          </span>
        </MenuRow>
      )}
    </MenuList>
  );
}
