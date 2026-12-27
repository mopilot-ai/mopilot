// This Mac's feed for the model picker's search: the models of Claude Code, Codex and every admitted basic harness, as the picker's own picks.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useStore } from '../../store/core';
import { HARNESS_LABEL, type HarnessId, type HarnessModel } from '../../harness/types';
import { useHarnessModels } from '../../session/harness/select';
import { useAccountView } from '../../session/harness/useAccountView';
import { basicLabel, optionValues } from '../../session/harness/acp';
import { useBasicSelection } from '../../session/acpControls';
import { useProviderModels } from '../../session/harness/providerModels';
import { groupModelOptions, modelLabel } from '../../harness/modelLabel';
import { PARTS } from '../harness/parts';
import { BasicHarnessIcon, HarnessIcon, signInHarness } from './badges';
import { onIt, type BasicModelPick } from './BasicHarnessRows';
import { ModelSearch, type AgentNote, type PickerModel, type SignedOutAgent } from './ModelSearch';

type Props = {
  threadId: string | null;
  /** the first-tier harness the picker is on (a pending switch's target), and the basic one when it is on one */
  h: HarnessId;
  basic: string | null;
  modelId: string | null;
  /** Auto (all harnesses) is on: no model is the one in use */
  global: boolean;
  /** Auto on the harness's own model is on: its Auto row is the one in use, not a model */
  autoOnHarness: boolean;
  enabled: HarnessId[];
  onPick: (target: HarnessId, m: HarnessModel) => void;
  onPickBasic: (id: string, pick: BasicModelPick) => void;
  onSearching: (searching: boolean) => void;
  /** the text typed on the first view, which opened the list */
  seed?: string;
  children: ReactNode;
};

/** A basic harness's models as search entries, reported up (its selection is a hook, so each harness is a component). */
function BasicSource({
  id,
  threadId,
  current,
  quiet,
  pick,
  report,
}: {
  id: string;
  threadId: string | null;
  /** the harness the picker is on, so its current model is checked */
  current: boolean;
  quiet: boolean;
  pick: (id: string, p: BasicModelPick) => void;
  report: (id: string, list: PickerModel[], loading: boolean) => void;
}) {
  const sel = useBasicSelection(threadId, id);
  const known = useProviderModels(id);
  const label = basicLabel(id);
  const pickRef = useRef(pick);
  pickRef.current = pick;
  const selRef = useRef(sel);
  selRef.current = sel;
  const here = (!threadId || onIt(threadId, id)) && !quiet;
  const list = (() => {
    const o = sel.options.find((x) => x.category === 'model' && x.type !== 'boolean');
    if (!o) return [];
    const values = optionValues(o);
    const groups = groupModelOptions(values, label, known);
    const providerOf = new Map(groups.length > 1 ? groups.flatMap((g) => g.items.map((v) => [v.value, g.label] as const)) : []);
    // a chat on another harness has no choice here yet; the harness the picker is on shows its own
    return values.map((v): PickerModel => {
      const group = providerOf.get(v.value);
      const name = modelLabel(v.name, label, known.get(String(v.value))?.free).name;
      return {
        agent: id,
        agentLabel: label,
        id: String(v.value),
        label: name,
        provider: group && group !== 'Other' ? group : undefined,
        icon: <BasicHarnessIcon id={id} size={16} />,
        current: current && here && v.value === o.currentValue,
        pick: () => pickRef.current(id, { sel: selRef.current, configId: o.id, value: v.value }),
      };
    });
  })();
  // the selection is a new object each render: the rows are reported again only when what they say changes
  const loading = !sel.known;
  const signature = JSON.stringify([loading, ...list.map((m) => [m.id, m.label, m.provider, m.current])]);
  const latest = useRef(list);
  latest.current = list;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the signature stands for the list
  useEffect(() => {
    report(id, latest.current, loading);
    return () => report(id, [], false);
  }, [id, signature, report]);
  return null;
}

/** The phases in which an agent's models are listed: it runs, or waits to start with its first chat (its list is known already). */
const LISTS = new Set(['ready', 'not-started']);

/** The picker's search over every agent on This Mac; `children` (the harness rows) show while the field is empty. */
export function LocalModelSearch(p: Props) {
  const claude = useHarnessModels('claude');
  const codex = useHarnessModels('codex');
  const claudePhase = useAccountView('claude').phase;
  const codexPhase = useAccountView('codex').phase;
  const phases = { claude: claudePhase, codex: codexPhase };
  const listed = { claude: claude.length > 0, codex: codex.length > 0 };
  const all = useStore((s) => s.basicHarnesses);
  const basics = useMemo(() => all.filter((b) => b.state === 'admitted').map((b) => b.id), [all]);
  const [fromBasic, setFromBasic] = useState<Record<string, { list: PickerModel[]; loading: boolean }>>({});
  const report = useCallback(
    (id: string, list: PickerModel[], loading: boolean) =>
      setFromBasic((now) => {
        if (!list.length && !loading && !now[id]) return now;
        const { [id]: _old, ...rest } = now;
        return list.length || loading ? { ...rest, [id]: { list, loading } } : rest;
      }),
    [],
  );
  const { h, modelId, basic, global, autoOnHarness } = p;
  // the picker's pick changes with every render; a row reads the latest when it is picked
  const pickRef = useRef(p.onPick);
  pickRef.current = p.onPick;
  const first = useMemo(() => {
    const byHarness = { claude, codex };
    const phase = { claude: claudePhase, codex: codexPhase };
    return p.enabled.flatMap((id) =>
      !LISTS.has(phase[id])
        ? []
        : byHarness[id].map(
            (m): PickerModel => ({
              agent: id,
              agentLabel: HARNESS_LABEL[id],
              id: m.id,
              label: m.label,
              more: m.more,
              icon: <HarnessIcon h={id} size={16} />,
              current: !basic && !global && !autoOnHarness && id === h && m.id === modelId,
              pick: () => pickRef.current(id, m),
            }),
          ),
    );
  }, [claude, codex, p.enabled, claudePhase, codexPhase, basic, global, autoOnHarness, h, modelId]);
  const models = useMemo(() => [...first, ...basics.flatMap((id) => fromBasic[id]?.list ?? [])], [first, basics, fromBasic]);
  // an agent that has not listed its models yet, or could not, says so: "No models found" is for when every agent has answered
  const loadingBasics: AgentNote[] = basics
    .filter((id) => fromBasic[id]?.loading)
    .map((id) => ({ key: id, text: `Loading ${basicLabel(id)} models` }));
  const notes: AgentNote[] = [
    ...p.enabled.flatMap((id) => {
      const label = HARNESS_LABEL[id];
      if (phases[id] === 'checking') return [{ key: id, text: `Loading ${label} models` }];
      // an agent that waits for its first chat has no list to search yet
      if (phases[id] === 'not-started' && !listed[id]) return [{ key: id, text: `${label} starts with your first chat` }];
      return phases[id] === 'error' ? [{ key: id, text: `Couldn't load ${label} models` }] : [];
    }),
    ...loadingBasics,
  ];
  const signedOut: SignedOutAgent[] = p.enabled
    .filter((id) => phases[id] === 'signed-out')
    .map((id) => ({
      agent: id,
      label: HARNESS_LABEL[id],
      icon: <HarnessIcon h={id} size={16} />,
      signInLabel: PARTS[id].signInLabel,
      signIn: () => signInHarness(id, p.threadId),
    }));
  return (
    <>
      {basics.map((id) => (
        <BasicSource
          key={id}
          id={id}
          threadId={p.threadId}
          current={basic === id && !autoOnHarness}
          quiet={global}
          pick={p.onPickBasic}
          report={report}
        />
      ))}
      <ModelSearch models={models} signedOut={signedOut} notes={notes} seed={p.seed} onSearching={p.onSearching}>
        {p.children}
      </ModelSearch>
    </>
  );
}
