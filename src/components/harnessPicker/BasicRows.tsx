// Admitted basic-harness rows for menus that pick one (MoMo's brain) and the value rows of a basic harness's options.
import { UpdateAvailable } from '../harness/UpdateAvailable';
import { useEffect, useRef } from 'react';
import { useStore } from '../../store/core';
import { basicLabel, optionValues, useFreshBasics } from '../../session/harness/acp';
import type { AcpConfigOption } from '../../lib/native';
import { basicAccountView } from '../../harness/accountView';
import { groupModelOptions, modelLabel, modelText } from '../../harness/modelLabel';
import { MenuRow } from '../ui/MenuList';
import { Check } from '../ui/icons';
import { BasicHarnessIcon } from './badges';
import { AUTO_MODEL_ID } from '../../session/harness/autoRoute';
import { contextText, useProviderModels } from '../../session/harness/providerModels';
import type { ProviderModel } from '../../lib/native/providers';

/** What a basic harness's row says when it can't run MoMo (#2278). */
export const UNCONFINED = "Can't run MoMo: its own tools can't be turned off";

/**
 * Basic harnesses that passed admission, for a new chat. The rest are only in Settings → Other harnesses. `momo`: MoMo's
 * brain menu, where one whose quirks can't confine it is shown off, with why.
 */
export function BasicRows({ current, onPick, momo = false }: { current: string | null; onPick: (id: string) => void; momo?: boolean }) {
  // one installed since the app last looked shows up when the menu opens
  useFreshBasics();
  const all = useStore((s) => s.basicHarnesses);
  const list = all.filter((h) => h.state === 'admitted');
  if (!list.length) return null;
  return (
    <>
      <div className="menu-sep" role="separator" />
      {list.map((h) => {
        // MoMo's menu: one its quirks can't confine, or one that can't run MoMo now, is off with why
        const why = momo ? (h.isolates ? h.momoBlocked : UNCONFINED) : null;
        const off = !!why;
        return (
          <MenuRow
            key={h.id}
            className="has-desc hp-row"
            data-harness={h.id}
            role="menuitemradio"
            aria-checked={current === h.id}
            disabled={off}
            onClick={() => onPick(h.id)}
          >
            <span className="menu-icon hp-icon">
              <BasicHarnessIcon id={h.id} size={18} />
            </span>
            <span className="menu-label">
              <span className="menu-title hp-title">{basicLabel(h.id)}</span>
              <span className="menu-desc" data-account={`acp:${h.id}`}>
                {why || basicAccountView({ ...h, label: h.label ?? basicLabel(h.id) }).line}
              </span>
              <UpdateAvailable kind={`acp:${h.id}`} />
            </span>
            <span className="menu-check">{current === h.id ? <Check size={15} strokeWidth={2} /> : null}</span>
          </MenuRow>
        );
      })}
    </>
  );
}

/** A model's name without its harness base prefix, with plan and Free tags when applicable. */
function ModelName({ name, harness, known }: { name: string; harness: string; known?: ProviderModel }) {
  const m = modelLabel(name, harness, known?.free);
  const window = contextText(known?.context ?? null);
  return (
    <>
      {m.name}
      {m.tag && <span className="hp-badge ok model-tag">{m.tag}</span>}
      {m.free && <span className="hp-badge model-free">Free</span>}
      {window && <span className="model-window"> {window}</span>}
    </>
  );
}

/** More values than this scroll in their own list (opencode lists every model of every provider). */
const LONG_LIST = 8;

/** One select option's values as radio rows; a long list scrolls, with the current value in view when it opens. */
export function OptionValues({
  o,
  onPick,
  auto,
  automatic,
  harness = '',
  harnessId = null,
}: {
  o: AcpConfigOption;
  /** the harness's name: a model's name drops it as a prefix, and a trailing Free becomes a tag */
  harness?: string;
  /** the harness's id: its own server's model data (free flag, context window) is read for it */
  harnessId?: string | null;
  onPick: (value: unknown) => void;
  /** the model option's Auto row (src/session/harness/autoRoute.ts): whether it is on, and turning it on */
  auto?: { on: boolean; pick: () => void };
  /** the Automatic row of a model or thought-level option: on, MoPilot sets none and the harness keeps its own value */
  automatic?: { on: boolean; pick: () => void };
}) {
  const values = optionValues(o);
  const known = useProviderModels(harnessId);
  const list = useRef<HTMLDivElement>(null);
  // a block body: scrollIntoView may return a promise, which React would take for a cleanup
  useEffect(() => {
    list.current?.querySelector('[aria-checked="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, []);
  // in Auto the agent's current value is the last turn's pick, not the chat's choice; under Automatic it is the harness's own
  const checked = (v: { value: unknown }) => !auto?.on && !automatic?.on && v.value === o.currentValue;
  const rawNow = values.find((v) => v.value === o.currentValue)?.name;
  const now = rawNow && o.category === 'model' ? modelText(rawNow, harness, known.get(String(o.currentValue))?.free) : rawNow;
  const groups = o.category === 'model' ? groupModelOptions(values, harness, known) : [{ key: 'all', label: null, items: values }];
  const rowOf = (v: { value: unknown; name: string }) => (
    <MenuRow key={String(v.value)} role="menuitemradio" aria-checked={checked(v)} onClick={() => onPick(v.value)}>
      <span className="menu-label">
        <span className="menu-title">
          {o.category === 'model' ? <ModelName name={v.name} harness={harness} known={known.get(String(v.value))} /> : v.name}
        </span>
      </span>
      <span className="menu-check">{checked(v) ? <Check size={15} strokeWidth={2} /> : null}</span>
    </MenuRow>
  );
  const rows =
    groups.length > 1
      ? groups.flatMap((g) => [
          <div key={`group:${g.key}`} className="hp-head acp-model-group">
            {g.label}
          </div>,
          ...g.items.map(rowOf),
        ])
      : values.map(rowOf);
  if (automatic)
    rows.unshift(
      <MenuRow key="automatic" className="has-desc" role="menuitemradio" aria-checked={automatic.on} onClick={automatic.pick}>
        <span className="menu-label">
          <span className="menu-title">Automatic</span>
          <span className="menu-desc">{now ? `The harness's own choice · now ${now}` : "The harness's own choice"}</span>
        </span>
        <span className="menu-check">{automatic.on ? <Check size={15} strokeWidth={2} /> : null}</span>
      </MenuRow>,
    );
  if (auto)
    rows.unshift(
      <MenuRow key={AUTO_MODEL_ID} role="menuitemradio" aria-checked={auto.on} onClick={auto.pick}>
        <span className="menu-label">
          <span className="menu-title">Auto model</span>
        </span>
        <span className="menu-check">{auto.on ? <Check size={15} strokeWidth={2} /> : null}</span>
      </MenuRow>,
    );
  return values.length > LONG_LIST ? (
    <div ref={list} className="menu-scroll acp-values">
      {rows}
    </div>
  ) : (
    <>{rows}</>
  );
}
