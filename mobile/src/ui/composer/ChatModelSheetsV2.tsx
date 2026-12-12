// The open chat's model pill and sheet in the rebuilt look: the same controls, calls and one-pick-at-a-time rule as today's, with the agents the Mac says a chat can move to and the usage line added (plan R6; #4204, #4207, #4209).
import { useEffect, useRef } from 'react';
import { harnessChip } from '../../presentation/chatChips';
import { type Harness, type Model, type Owned } from '../../remote/client';
import { setChatAccount, setModel, setPermission, type ChatControls } from '../../remote/controls';
import type { HarnessRow } from '../../remote/harnessStates';
import { switchTargets } from '../../remote/harnessStates';
import { usageLines, type UsageAccount } from '../../remote/usage';
import type { ModelSheetOpen } from '../../components/ChatModelSheet';
import { withAccount, withEffort, withModel, withPermission } from '../../remote/pickPatches';
import { usePickQueue } from '../../remote/usePickQueue';
import { copy, useCopyLanguage } from './copy';
import { ModelPill, ModelSheet, type SwitchTarget } from './ModelSheet';

/** The props of the chat's model sheets: today's, and the two reads a screen may add (the Mac's agent states and its usage). */
export type ChatModelSheetsProps = {
  sheet: ModelSheetOpen;
  setSheet: (sheet: ModelSheetOpen) => void;
  request: Owned;
  chatId: string;
  /** the chat's controls (useChatControls); null shows no pill */
  controls: ChatControls | null;
  reload: () => void;
  /** the agent the chat list says the chat runs on, so a move that waits can be called off ("Stay on …") */
  ownHarness?: string;
  /** a pick the Mac refused: its words, shown by the chat */
  failed: (message: string) => void;
  /** Takes back the line a pick set when the next one works, if it is still the one showing. */
  clear?: (message: string) => void;
  /** `harnesses.list` with states: which agents a chat may move to now. Absent or null from a Mac that does not send them. */
  harnessStates?: HarnessRow[] | null;
  /** `usage.get` for this Mac; absent where the screen has not read it. */
  usage?: UsageAccount[] | null;
};

/** The effort a model keeps when it is picked: the one the chat has if the model lists it, else the model's own default. */
export const effortAfterPick = (next: Model | undefined, current: string | null): string | null =>
  next?.efforts.some((e) => e.id === current) ? current : (next?.defaultEffort ?? null);

/** The agents to offer: the Mac's own judgement of each when it sent states, else its plain list; never the agent the chat is on. */
export function targetsOf(harnesses: Harness[], states: HarnessRow[] | null | undefined, current: string): SwitchTarget[] {
  const reported = switchTargets(states ?? null, current);
  return (reported ?? harnesses.filter((h) => h.id !== current)).map((h) => ({
    id: h.id,
    label: h.label,
    ...('unavailable' in h && h.unavailable ? { unavailable: true, detail: 'detail' in h ? (h.detail as string | null) : null } : {}),
  }));
}

/** One honest line about the chat's agent usage, or null when the screen has nothing to say. */
export function usageLine(accounts: UsageAccount[] | null | undefined, harness: string | undefined, now = Date.now()): string | null {
  const own = (accounts ?? []).filter((a) => a.harness === harness);
  const account = own.find((a) => a.active) ?? own[0];
  if (!account) return null;
  if (account.state === 'signin') return copy('composer.usage.signin');
  if (account.state === 'unsupported') return copy('composer.usage.unsupported');
  if (account.state === 'unavailable' || !account.windows.length) return copy('composer.usage.unavailable');
  // the window closest to its limit decides what the person can still do
  const tightest = account.windows.reduce((a, b) => (b.usedPercent > a.usedPercent ? b : a));
  return copy('composer.usage.line', { name: account.label, window: tightest.label, value: usageLines(tightest, now).value });
}

/** "Opus 5.5" and its effort, from the chat's controls: the words of the pill. */
export function ChatModelPillV2({
  words,
  stacked,
  open,
}: {
  words: { model: string; detail?: string } | null;
  stacked?: boolean;
  open: () => void;
}) {
  useCopyLanguage();
  return words ? <ModelPill model={words.model} effort={words.detail} stacked={stacked} onPress={open} /> : null;
}

export function ChatModelSheetsV2({
  request,
  chatId,
  controls,
  reload,
  ownHarness,
  failed,
  clear,
  sheet,
  setSheet,
  harnessStates,
  usage,
}: ChatModelSheetsProps) {
  useCopyLanguage();
  const said = useRef<string | null>(null);
  const picks = usePickQueue({ request, chatId, reload, failed, clear, said });
  // the sheet's line is about the sheet as it was: opening or closing it, or the chat's agent or its held move changing, takes it back
  // as the Mac said them: a pick's own change of either is not the chat changing, and a refusal's line must outlive taking the pick back
  const agentNow = controls?.asRead ? controls.asRead.agent : controls?.harness?.id;
  const heldNow = controls?.asRead ? controls.asRead.held : controls?.switching;
  // biome-ignore lint/correctness/useExhaustiveDependencies: those changes are the trigger
  useEffect(() => {
    if (said.current !== null) clear?.(said.current);
    said.current = null;
  }, [sheet, agentNow, heldNow]);
  if (!controls) return null;
  const { options, methods, harness, harnesses, switching } = controls;
  // a pick among the old agent's menus is not sent to the agent the chat was just moved to: those are read again first
  const writeMenu = (work: () => Promise<unknown>, apply: (c: ChatControls) => ChatControls): void =>
    controls.moved ? reload() : picks.write(work, apply);
  const { pick, permit } = methods;
  const agents = methods.agent && harness ? harnesses : [];
  // the login row is a choice only where the Mac can set it, the agent can hold a chat on its own login now, and there is a login to pick
  const canAccount = methods.account && options.perChat === true && options.accounts.some((a) => !a.signedOut);
  // a chat on a machine knows its own agent from the machine; any other from the chat list
  const own = controls.machine ? (controls.machine.current ?? undefined) : ownHarness;
  const stay = own && harness && own !== harness.id ? own : null;
  const stayTarget = stay ? { id: stay, label: harnesses.find((h) => h.id === stay)?.label ?? harnessChip(stay) ?? stay } : null;
  return (
    <ModelSheet
      open={sheet === 'model' || sheet === 'agent'}
      onClose={() => setSheet(null)}
      // what this Mac cannot set is left out of the sheet rather than offered and refused
      models={pick ? options.models : []}
      model={options.model}
      effort={options.effort}
      permissions={permit ? options.permissions : []}
      permission={options.permission}
      accounts={
        canAccount
          ? {
              list: options.accounts,
              value: options.account?.id ?? null,
              serving: options.account?.serving ?? null,
              pick: (id) => writeMenu(() => setChatAccount(request, chatId, id), withAccount(id)),
            }
          : undefined
      }
      targets={harness ? targetsOf(agents, harnessStates, harness.id) : []}
      moving={switching && harness ? { to: harness.label, stay: stayTarget } : null}
      usage={usageLine(usage, harness?.id)}
      onPickModel={(id) => {
        const effort = effortAfterPick(
          options.models.find((m) => m.id === id),
          options.effort,
        );
        writeMenu(() => setModel(request, pick!, chatId, id, effort), withModel(id, effort));
      }}
      onPickEffort={(id) => writeMenu(() => setModel(request, pick!, chatId, options.model!, id), withEffort(id))}
      onPickPermission={(id) => writeMenu(() => setPermission(request, permit!, chatId, id), withPermission(id))}
      onUnavailable={(reason) => {
        said.current = reason;
        failed(reason);
      }}
      onSwitch={(id) => {
        setSheet(null);
        picks.move(harnesses.find((h) => h.id === id) ?? { id, label: harnessChip(id) ?? id }, own, agentNow);
      }}
    />
  );
}
