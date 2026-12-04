// Settings → General → New chats: the harness and model new chats use, whether they start with the last used or
// that default, and the default's thinking effort (session/newChatStart.ts). One place; harness pages carry no copy of it.
import { chooseDefaultHarness } from '../../store/connection';
import { savedDefaultHarness, savedDefaultResolved } from '../../store/chats';
import { defaultHarnessNote, harnessKindLabel } from '../../harness/defaultHarness';
import { useStore } from '../../store/core';
import { harnessPhase } from '../../harness/accountView';
import { HARNESS_IDS, HARNESS_LABEL, type HarnessId } from '../../harness/types';
import type { HarnessKind } from '../../harness/adapter';
import { admittedBasics } from '../../harness/launch';
import { Group, Row, Select } from '../pages/Settings';
import { selectionFor, setSelection, useHarnessModels, useHarnessStatus } from '../../session/harness/select';
import { newChatStartMode, setNewChatDefault, setNewChatStart, type NewChatStart } from '../../session/newChatStart';
import { isFirstTier } from '../../harness/adapter';
import { effortLabel } from '../../lib/format';
import { groupModels } from '../../harness/modelGroups';
import type { HarnessModel } from '../../harness/types';
import type { AppState } from '../../store/state';

/** Every first-class harness's status, read the same way each render (as the welcome flow does). */
export function useFirstClassStatus(): Record<HarnessId, Parameters<typeof harnessPhase>[0]> {
  return { codex: useHarnessStatus('codex'), claude: useHarnessStatus('claude') };
}

/** A first-class harness can start a new chat when it is ready, or when it starts with its first chat (Codex idle). */
const canStart = (st: Parameters<typeof harnessPhase>[0]) => ['ready', 'not-started'].includes(harnessPhase(st));

/**
 * The one choice of the harness new chats start on (#1880), the same on All harnesses and on every harness's page:
 * the harnesses that can start a new chat now, first-class first, then admitted basic ones. Exactly one is chosen; a
 * saved default that can't run is still listed, so the select never shows a value it doesn't offer.
 */
/** A first-tier choice names its model too ('claude::opus'): picking one sets the harness and the model new chats use. */
const SEP = '::';
const modelChoice = (h: HarnessId, m: HarnessModel) => ({ value: `${h}${SEP}${m.id}`, label: `${HARNESS_LABEL[h]} · ${m.label}` });

/** The fixed default saved for `h` while new chats start from it, else null. */
const fixedFor = (s: AppState, h: HarnessId) =>
  newChatStartMode(s) === 'default' && s.prefs.newChatDefault?.harness === h ? s.prefs.newChatDefault : null;
/** The model new chats on `h` start with: the fixed default's, else the harness's own pick. */
const fixedModel = (s: AppState, h: HarnessId) => (fixedFor(s, h) ?? selectionFor(h, s)).model;

function useDefaultChoices(ids: readonly HarnessId[]) {
  const saved = useStore((s) => savedDefaultHarness(s));
  const status = useFirstClassStatus();
  const models: Record<HarnessId, HarnessModel[]> = { codex: useHarnessModels('codex'), claude: useHarnessModels('claude') };
  // the model new chats on the saved harness use: the fixed default's while new chats start from it, else its own pick
  const want = useStore((s) => (isFirstTier(saved) ? fixedModel(s, saved) : null));
  const fixed = useStore((s) => newChatStartMode(s) === 'default');
  const ready = ids.filter((h) => canStart(status[h]));
  // a harness still listing its models is offered by name
  const firstTier = ready.flatMap((h) => {
    const main = groupModels(models[h]).main;
    return main.length ? main.map((m) => modelChoice(h, m)) : [{ value: h as string, label: HARNESS_LABEL[h] }];
  });
  const choices: { value: string; label: string }[] = [
    ...firstTier,
    ...admittedBasics(useStore((s) => s.basicHarnesses)).map((b) => ({ value: `acp:${b.id}` as HarnessKind, label: b.label })),
  ];
  const list = saved === 'codex' || saved === 'claude' ? models[saved] : [];
  const own = list.find((m) => m.id === want) ?? list.find((m) => m.isDefault);
  const value = own && choices.some((c) => c.value === `${saved}${SEP}${own.id}`) ? `${saved}${SEP}${own.id}` : saved;
  if (!choices.some((c) => c.value === value)) choices.push({ value: saved, label: harnessKindLabel(saved) });
  const choose = (v: string) => {
    const [kind, id] = v.split(SEP) as [HarnessKind, string | undefined];
    chooseDefaultHarness(kind);
    const m = id && isFirstTier(kind) ? models[kind].find((x) => x.id === id) : undefined;
    // the fixed default keeps the model and its default effort; a harness picked by name keeps what it uses now
    const now = isFirstTier(kind) ? selectionFor(kind) : null;
    setNewChatDefault(kind, m?.id ?? now?.model ?? null, m ? m.defaultEffort : (now?.effort ?? null));
    // following the last used, the pick is also the model new chats on that harness use next, as it always was
    if (m && !fixed && isFirstTier(kind)) setSelection(kind, { model: m.id, effort: m.defaultEffort }, null);
  };
  return { value, choices, choose };
}

export function DefaultHarnessSelect({ ids = HARNESS_IDS }: { ids?: readonly HarnessId[] }) {
  const { value, choices, choose } = useDefaultChoices(ids);
  return <Select value={value} width={220} options={choices} onChange={choose} />;
}

const START_OPTIONS: { value: NewChatStart; label: string }[] = [
  { value: 'last', label: 'Last used' },
  { value: 'default', label: 'Default' },
];

/** Whether new chats start with the last used harness, model and effort, or always with the default. */
function NewChatStartRow() {
  const mode = useStore((s) => newChatStartMode(s));
  return (
    <Row title="Start new chats with">
      <Select value={mode} width={220} options={START_OPTIONS} onChange={setNewChatStart} />
    </Row>
  );
}

/** The effort select's value for no level chosen. */
const NOT_SET = '';

/** The fixed default's thinking effort, offered while new chats always start from the default on Codex or Claude Code. */
function DefaultEffortRow() {
  const saved = useStore((s) => savedDefaultHarness(s));
  const h = isFirstTier(saved) ? saved : null;
  const fixed = useStore((s) => (h ? fixedFor(s, h) : null));
  const models = useHarnessModels(h ?? 'codex');
  const model = models.find((m) => m.id === fixed?.model) ?? models.find((m) => m.isDefault);
  if (!h || !fixed || !model?.efforts.length) return null;
  const own = model.defaultEffort && model.efforts.includes(model.defaultEffort) ? model.defaultEffort : null;
  const chosen = fixed.effort && model.efforts.includes(fixed.effort) ? fixed.effort : own;
  const levels = model.efforts.map((e) => ({ value: e, label: effortLabel(e) }));
  return (
    <Row title="Thinking effort">
      <Select
        value={chosen ?? NOT_SET}
        width={220}
        // a model that names no default has none chosen until the user picks one: the harness then runs it at its own
        options={own ? levels : [{ value: NOT_SET, label: 'Not set' }, ...levels]}
        onChange={(e) => setNewChatDefault(h, fixed.model ?? model.id, e || null)}
      />
    </Row>
  );
}

/** The one "New chats" group: what new chats use, how they start, and the default's thinking effort. */
export function NewChatsGroup() {
  // the saved default's own note: the open draft's pick is not what this page sets
  const note = useStore((s) => defaultHarnessNote(savedDefaultResolved(s)));
  return (
    <Group title="New chats">
      <Row title="New chats use" desc={note}>
        <DefaultHarnessSelect />
      </Row>
      <NewChatStartRow />
      <DefaultEffortRow />
    </Group>
  );
}
