// The model picker's effort panel and the More row that opens it: a head that names the model (back to the model list) over
// one effort bar, whose thumb carries the name of the stop in effect, shared by the composer's model picker and MoMo's brain chip.
import { useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode, type Ref } from 'react';
import { effortLabel } from '../../lib/format';
import { typedText } from '../../lib/focus';
import { MenuRow, useFocusWhileOpen } from '../ui/MenuList';
import { ChevronRight } from '../ui/icons';

/** The model list's More row: effort (and speed) behind it, with what they are now as its line. */
export function MoreRow({ desc, onClick }: { desc: string; onClick: () => void }) {
  return (
    <MenuRow className="has-desc hp-more-row" aria-haspopup="menu" onClick={onClick}>
      <span className="menu-label">
        <span className="menu-title">More</span>
        <span className="menu-desc">{desc}</span>
      </span>
      <ChevronRight size={13} className="menu-chevron" />
    </MenuRow>
  );
}

/**
 * A choice on the effort bar that is not a level, set off from the levels by a hairline. The agent's own default (opencode's
 * "default"), or else Automatic ("Auto"), goes before them with its name always on the bar, so it never reads as the lowest level. Several agents
 * (Codex's Ultra, Claude Code's ultracode) is the bar's last stop, named like a level: on the thumb, and under the pointer.
 */
export interface EffortZone {
  label: string;
  /** it is the choice in effect: the thumb rests here, on no level */
  on: boolean;
  onPick: () => void;
  /** why it can't be picked now: it is greyed out, with this as its tooltip */
  disabled?: string;
}

export interface EffortPanelProps {
  /** the panel shows: it takes focus, so its arrows and Tab work from the keyboard */
  open: boolean;
  /** the model's effort levels, lowest first */
  efforts: string[];
  /** the level in effect; none (or one the model does not list): no level is chosen, and the bar has no thumb on any */
  effort: string | null;
  /** a level's name; the app's effort names by default */
  labelOf?: (effort: string) => string;
  /** what the panel says without effort levels (Auto's note); empty or none: it says nothing, only the head shows */
  noEffort?: string;
  /** a level picked: one other than the level in effect, or any level while a zone is on (which leaves the zone) */
  onEffort: (effort: string) => void;
  /** the agent's own default, before the levels; none: the agent offers no such choice */
  before?: EffortZone;
  /** several agents, after the levels; none: the model has no such choice */
  after?: EffortZone;
  /** the effort follows the model's own default (Automatic) rather than a level picked: the thumb rests on the bar's Auto
   *  stop, and the level it resolves to (`effort`, where the harness names one) is marked on the bar */
  automatic?: boolean;
  /** offer Automatic as the bar's first stop, which leaves the effort to the model's default from then on; none: the
   *  agent's own default is a zone (`before`) instead */
  onAutomatic?: () => void;
  /** the head's title row: back to the model list (MoMo), or the harness list it opens (the composer's picker) */
  onBack: () => void;
  /** the title row, when it anchors a list it opens */
  titleRef?: Ref<HTMLButtonElement>;
  /** that list is open (the title row is then a menu button); none: the row only goes back */
  titleExpanded?: boolean;
  /** the head's model line (harness icon, provider, model); one line, truncated with an ellipsis */
  model: ReactNode;
  /** the model line in full, as its tooltip */
  modelTitle?: string;
  /** the head's left button (fast mode); none: the model line has the whole head */
  lead?: ReactNode;
  /** Auto picks the model and effort for each message: the head names what Auto runs on (`model`) and the note (`noEffort`)
   *  says what it picks; no effort bar, speed or account here */
  auto?: boolean;
  /** a letter or digit typed on the panel (outside a field): the picker's search takes it, so typing finds a model without knowing where the field is */
  onType?: (text: string) => void;
  /** below the bar: speed tiers, notes, the account row */
  children?: ReactNode;
}

/** What the panel says in Auto: on one harness, or across all of them (its head then names no harness). */
export const AUTO_HARNESS_NOTE = 'Auto picks the model and effort for each message';
export const AUTO_GLOBAL_NOTE = 'Auto picks the harness, model and effort for each message';
export const AUTO_GLOBAL_HEAD = 'All harnesses';
/** The harness list's Auto row line: Auto across harnesses (harness, model and effort), beside each harness's own Auto model. */
export const AUTO_GLOBAL_ROW = 'Picks the harness, model and effort for each message';

/** A stop on the bar:the zone before the levels, a level by its index, or the zone after them. */
type Stop = 'before' | 'after' | number;

/** What the bar says while nothing is chosen on it. */
const NOT_SET = 'Not set';
/** What it says while the effort follows the model's own default. */
const AUTOMATIC = 'Automatic';
/** Automatic's stop before the levels: its name on the bar, and what it means (its tooltip). */
const AUTOMATIC_STOP = 'Auto';
const AUTOMATIC_NOTE = "Follows the model's default effort";

/** A name pill over the level at `f` of the way along: it slides within the levels' room, flush with either end. */
const pillAt = (f: number): CSSProperties => ({ left: `calc(2px + ${f} * (100% - 4px))`, transform: `translateX(${-f * 100}%)` });
/** A level's own centre, 14px inside either end of the levels' room. */
const centreAt = (f: number) => `calc(14px + ${f} * (100% - 28px))`;

export function EffortPanel(p: EffortPanelProps) {
  // no effort picked: no name, as effortLabel has none for it
  const name = (e: string) => (e ? (p.labelOf ?? effortLabel)(e) : '');
  const { efforts, after } = p;
  // Automatic is the stop before the levels, where the agent has no default of its own there
  const autoStop: EffortZone | undefined =
    p.onAutomatic && !p.before ? { label: AUTOMATIC_STOP, on: !!p.automatic, onPick: p.onAutomatic } : undefined;
  const before = p.before ?? autoStop;
  const pop = useRef<HTMLDivElement>(null);
  useFocusWhileOpen(pop, p.open);
  const levels = useRef<HTMLDivElement>(null);
  // the stop under the pointer, named beside the thumb: a level, or the last stop
  const [hover, setHover] = useState<number | 'after' | null>(null);
  const zoneOn = !!before?.on || !!after?.on;
  const automatic = !!autoStop?.on;
  // under Automatic, the level the model resolves to, marked on the bar; -1: the harness names none
  const resolved = automatic ? efforts.indexOf(p.effort ?? '') : -1;
  // -1: no level is in effect (a zone is, Automatic included, or nothing is chosen yet)
  const ei = zoneOn ? -1 : efforts.indexOf(p.effort ?? '');
  const at = (i: number) => (efforts.length > 1 ? i / (efforts.length - 1) : 0);
  // every stop in order, for the arrows; a zone that can't be picked is not one
  const stops: Stop[] = [
    ...(before && !before.disabled ? ['before' as const] : []),
    ...efforts.map((_, i) => i),
    ...(after && !after.disabled ? ['after' as const] : []),
  ];
  const current: Stop | null = before?.on ? 'before' : after?.on ? 'after' : ei >= 0 ? ei : null;
  // clear hover once the panel closes or the stop under the pointer becomes the chosen one
  const shownHover = !p.open || hover === current ? null : hover;
  const pick = (stop: Stop | undefined) => {
    if (stop === undefined) return;
    // the stop already in effect changes nothing: a drag over it, an arrow at either end
    if (stop === current) return;
    setHover(null);
    if (stop === 'before') return before!.disabled ? undefined : before!.onPick();
    if (stop === 'after') return after!.disabled ? undefined : after!.onPick();
    p.onEffort(efforts[stop]);
  };
  const step = (by: 1 | -1) => {
    // nothing chosen yet: the right arrow starts at the first stop (the first level, past Auto), the left has nowhere to go
    if (current === null) return by === 1 ? pick(autoStop ? 0 : stops[0]) : undefined;
    const idx = stops.indexOf(current);
    if (idx >= 0) pick(stops[idx + by]);
  };
  /** The stop under the pointer: a zone past either end of the levels' room, else the nearest level. */
  const stopAt = (clientX: number): Stop => {
    const r = levels.current!.getBoundingClientRect();
    if (before && clientX < r.left) return 'before';
    if (after && clientX > r.right) return 'after';
    const span = r.width - 28;
    const i = efforts.length > 1 && span > 0 ? Math.round(((clientX - r.left - 14) / span) * (efforts.length - 1)) : 0;
    return Math.max(0, Math.min(efforts.length - 1, i));
  };
  const onMove = (e: ReactPointerEvent) => {
    const stop = stopAt(e.clientX);
    if (e.buttons) return pick(stop);
    // the zone before the levels always shows its name, and the stop in effect has the thumb; any other is named here
    setHover(stop === 'before' || stop === current ? null : stop);
  };
  const zoneClass = (z: EffortZone, side: 'lead' | 'end') => `effort-zone ${side}${z.on ? ' on' : ''}${z.disabled ? ' disabled' : ''}`;
  // what the bar says is in effect: Automatic with the level it follows, a zone's name, a level's name, or neither
  const followed = resolved >= 0 ? `${AUTOMATIC} · ${name(efforts[resolved])}` : AUTOMATIC;
  const valueText = automatic ? followed : before?.on ? before.label : after?.on ? after.label : ei >= 0 ? name(efforts[ei]) : NOT_SET;
  return (
    <div
      ref={pop}
      className="menu effort-pop hp-pop"
      tabIndex={-1}
      onKeyDown={(e) => {
        const typed = p.onType && typedText(e);
        if (typed) {
          e.preventDefault();
          return p.onType!(typed);
        }
        if (p.auto || !efforts.length) return;
        // let child radio groups (speed tiers) keep their own arrow keys
        if ((e.target as HTMLElement | null)?.closest?.('[role="radiogroup"], [role="radio"]')) return;
        if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
          e.preventDefault();
          step(-1);
        } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
          e.preventDefault();
          step(1);
        } else if (e.key === 'Home') {
          e.preventDefault();
          pick(stops[0]);
        } else if (e.key === 'End') {
          e.preventDefault();
          pick(stops[stops.length - 1]);
        }
      }}
    >
      <div className={`effort-head${p.auto ? ' auto' : ''}`}>
        {!p.auto && p.lead}
        <button
          type="button"
          ref={p.titleRef}
          className={`effort-title${p.titleExpanded ? ' open' : ''}`}
          onClick={p.onBack}
          aria-haspopup={p.titleExpanded === undefined ? undefined : 'menu'}
          aria-expanded={p.titleExpanded}
          aria-label="Select harness and model"
        >
          {/* one line whatever the model's name: truncated with an ellipsis, never wrapped. In Auto the caller names the
              harness alone (the button below already says Auto) */}
          <span className="effort-model-text" title={p.auto ? undefined : p.modelTitle}>
            {p.model}
          </span>
          <ChevronRight size={12} />
        </button>
        {/* the lead's twin on the other side keeps the model line centred */}
        {!p.auto && p.lead && <span className="effort-icon-btn" aria-hidden />}
      </div>
      {efforts.length > 0 ? (
        <div
          className="effort-track"
          tabIndex={0}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture?.(e.pointerId);
            setHover(null);
            pick(stopAt(e.clientX));
          }}
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
          role="slider"
          aria-label="Effort"
          aria-valuemin={0}
          aria-valuemax={stops.length - 1}
          aria-valuenow={current === null ? undefined : stops.indexOf(current)}
          aria-valuetext={valueText}
        >
          {before && (
            <span
              className={zoneClass(before, 'lead')}
              title={
                before.disabled ??
                (autoStop ? (resolved >= 0 ? `${AUTOMATIC_NOTE} · now ${name(efforts[resolved])}` : AUTOMATIC_NOTE) : undefined)
              }
              data-label={before.label}
            >
              <span className="effort-zone-name">{before.label}</span>
            </span>
          )}
          <div className="effort-levels" ref={levels}>
            {/* the fill belongs to the levels: it starts at the first one, never under the zone before them */}
            {after?.on ? (
              <div className="effort-fill through" />
            ) : (
              ei >= 0 && <div className="effort-fill" style={{ width: centreAt(at(ei)) }} />
            )}
            {efforts.map((e, i) => (
              // under Automatic, the level it resolves to is marked, so the bar still says where the effort lands
              <span
                key={e}
                className={`effort-dot${after?.on || i < ei ? ' in' : ''}${i === resolved ? ' resolved' : ''}`}
                style={{ left: centreAt(at(i)) }}
              />
            ))}
            {typeof shownHover === 'number' && shownHover < efforts.length && (
              <span className="effort-ghost" style={pillAt(at(shownHover))}>
                {name(efforts[shownHover])}
              </span>
            )}
            {ei >= 0 && (
              <span className="effort-thumb" style={pillAt(at(ei))}>
                {name(efforts[ei])}
              </span>
            )}
          </div>
          {after && (
            <span className={zoneClass(after, 'end')} title={after.disabled}>
              {after.on ? <span className="effort-thumb">{after.label}</span> : <span className="effort-dot" />}
              {shownHover === 'after' && <span className="effort-ghost">{after.label}</span>}
            </span>
          )}
        </div>
      ) : (
        p.noEffort && <div className="hp-no-effort">{p.noEffort}</div>
      )}
      {!p.auto && p.children}
    </div>
  );
}
