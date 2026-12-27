// The model picker's search: a field focused on open, starred models on top, results across every agent, numbered rows and the empty and signed-out rows.
import { useDeferredValue, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { MenuRow, useFocusWhileOpen } from '../ui/MenuList';
import { Check, Search, Star } from '../ui/icons';
import { phaseLabelOf } from '../../harness/accountView';
import { PAGE, modelKey, searchModels, type SearchModel } from '../../harness/modelSearch';
import { toggleModelFavorite, useModelFavorites } from '../../store/modelFavorites';
import { claimPickerNumbers } from '../../lib/pickerNumberKeys';
import { imeComposing } from '../../lib/focus';
import { modKey, shortcutLabel } from '../../lib/platform';

/** A model the search lists: what it is, its agent's mark, whether it is the one in use, and what picking it does (the picker's own switch flow). */
export interface PickerModel extends SearchModel {
  icon: ReactNode;
  current: boolean;
  pick: () => void;
}

/** An agent that is signed out: it lists no models, so it is one row with its sign-in. */
export interface SignedOutAgent {
  agent: string;
  label: string;
  icon: ReactNode;
  signInLabel: string;
  signIn: () => void;
}

/** One line about an agent whose models are not in the results yet: still loading, or could not be loaded (with its own Retry when it has one). */
export interface AgentNote {
  key: string;
  text: string;
  retry?: { label: string; run: () => void };
}

/** How many numbered rows there are: ⌘1 to ⌘9. */
const NUMBERED = 9;
/** What a signed-out agent's row says, in the account view's own words. */
const SIGNED_OUT = phaseLabelOf({ state: 'signin' }).text;

export function ModelSearch({
  models,
  signedOut,
  notes = [],
  seed = '',
  onSearching,
  children,
}: {
  models: PickerModel[];
  signedOut: SignedOutAgent[];
  /** agents whose models are loading or could not be loaded: said under the results, and "No models found" waits for them */
  notes?: AgentNote[];
  /** what the field starts with: the text typed on the picker's first view, which opened this list */
  seed?: string;
  /** the field has text: the list below it is the results, not the harness rows (the caller closes what hangs off those) */
  onSearching: (searching: boolean) => void;
  /** the harness rows, shown below the starred models while the field is empty */
  children: ReactNode;
}) {
  const [text, setText] = useState(seed);
  const query = useDeferredValue(text.trim());
  // the pages shown and the older models opened belong to the query asked: any change of it, an emptied field included, starts folded on the first page
  const [asked, setAsked] = useState({ q: query, pages: 1, older: false });
  let current = asked;
  if (asked.q !== query) {
    current = { q: query, pages: 1, older: false };
    setAsked(current);
  }
  const { pages, older } = current;
  const listId = useId();
  const favorites = useModelFavorites();
  const input = useRef<HTMLInputElement>(null);
  // the field has the focus, as soon as the popover is placed (the list's own take comes first, and this one after it)
  useFocusWhileOpen(input);
  useEffect(() => {
    onSearching(!!text.trim());
  }, [text, onSearching]);
  // the field is a combobox over the list that owns the keyboard: the row the list highlights is the one the field names
  useEffect(() => {
    const field = input.current!;
    const list = field.closest<HTMLElement>('[data-menu-keyboard]')!;
    list.id ||= listId;
    field.setAttribute('aria-controls', list.id);
    const mirror = () => {
      const lit = list.getAttribute('aria-activedescendant');
      if (lit) field.setAttribute('aria-activedescendant', lit);
      else field.removeAttribute('aria-activedescendant');
    };
    const watch = new MutationObserver(mirror);
    watch.observe(list, { attributes: true, attributeFilter: ['aria-activedescendant'] });
    return () => watch.disconnect();
  }, [listId]);

  const searched = !!query;
  const found = useMemo(() => {
    if (!query) {
      const byKey = new Map(models.map((m) => [modelKey(m), m]));
      return favorites.flatMap((k) => byKey.get(k) ?? []);
    }
    return searchModels(models, query);
  }, [models, query, favorites]);
  // older models are folded only in results: with an empty field every favorite is listed, an older one included
  const main = searched ? found.filter((m) => !m.more) : found;
  const folded = found.length - main.length;
  // and then only unless nothing newer fits (or the user opened them)
  const open = !searched || older || !main.length;
  const listed = open && searched ? [...main, ...found.filter((m) => m.more)] : open ? found : main;
  const shown = listed.slice(0, pages * PAGE);
  const agents = useMemo(
    () =>
      query
        ? searchModels(
            signedOut.map((a) => ({ ...a, agentLabel: a.label, id: a.agent, label: a.label })),
            query,
          )
        : [],
    [signedOut, query],
  );

  // ⌘1 to ⌘9 pick the first nine rows while the list is open: the key itself, and the native menu's "Go to chat" route
  const rows = useRef(shown);
  rows.current = shown;
  useEffect(() => {
    const take = (n: number) => {
      const m = rows.current[n - 1];
      if (!m) return false;
      m.pick();
      return true;
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!modKey(e) || e.altKey || e.shiftKey || !/^[1-9]$/.test(e.key)) return;
      if (!take(Number(e.key))) return;
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener('keydown', onKey, true);
    const release = claimPickerNumbers(take);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      release();
    };
  }, []);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (imeComposing(e)) return;
    // an empty field leaves ArrowRight to the list: it opens the highlighted harness's models, as on the list itself
    if (e.key === 'ArrowRight' && !text) {
      const list = e.currentTarget.closest('[data-menu-keyboard]');
      const row = list?.querySelector<HTMLElement>('.kbd-active[aria-haspopup]');
      if (!row) return;
      e.preventDefault();
      row.click();
      return;
    }
    // Enter with no row highlighted yet picks the first one; with one highlighted the list's own keys pick it
    if (e.key !== 'Enter' || e.repeat) return;
    const list = e.currentTarget.closest('[data-menu-keyboard]');
    const lit = list?.getAttribute('aria-activedescendant');
    // a highlight left on a row the list no longer has is none
    if ((lit && document.getElementById(lit)) || !text.trim() || !shown[0]) return;
    e.preventDefault();
    shown[0].pick();
  };
  const row = (m: PickerModel, i: number) => (
    <div className="mp-model" key={modelKey(m)}>
      <MenuRow role="menuitemradio" aria-checked={m.current} className="has-desc" data-model={m.id} onClick={m.pick}>
        <span className="menu-icon hp-icon">{m.icon}</span>
        <span className="menu-label">
          <span className="menu-title">{m.label}</span>
          <span className="menu-desc">{[m.agentLabel, m.provider].filter(Boolean).join(' · ')}</span>
        </span>
        {i < NUMBERED && <kbd className="mp-num">{shortcutLabel(`⌘${i + 1}`)}</kbd>}
        <span className="menu-check">{m.current ? <Check size={15} strokeWidth={2} /> : null}</span>
      </MenuRow>
      <StarButton k={modelKey(m)} label={m.label} />
    </div>
  );
  return (
    <>
      <div className="menu-search mp-search">
        <Search size={15} strokeWidth={1.7} />
        <input
          ref={input}
          placeholder="Search models"
          aria-label="Search models"
          role="combobox"
          aria-expanded
          aria-autocomplete="list"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
          }}
          // a seeded field keeps what was typed and the caret after it
          onFocus={(e) => e.currentTarget.setSelectionRange(e.currentTarget.value.length, e.currentTarget.value.length)}
          onKeyDown={onKeyDown}
        />
      </div>
      <div className="menu-sep" role="separator" />
      {!query && shown.length > 0 && <div className="hp-head">Favorites</div>}
      {/* the results scroll, and the field above them stays where it is */}
      <div className="menu-scroll mp-results">
        {shown.map(row)}
        {query &&
          agents.map((a) => (
            <div className="menu-item has-desc hp-row" role="group" aria-label={a.label} data-harness={a.agent} data-disabled key={a.agent}>
              <span className="menu-icon hp-icon">{a.icon}</span>
              <span className="menu-label">
                <span className="menu-title hp-heading">
                  <span className="hp-title">{a.label}</span> <span className="hp-badge warn">{SIGNED_OUT}</span>
                </span>
                <span className="hp-actions">
                  <MenuRow bare className="hp-mini primary" aria-disabled={false} onClick={a.signIn}>
                    {a.signInLabel}
                  </MenuRow>
                </span>
              </span>
            </div>
          ))}
        {listed.length > shown.length && (
          <MenuRow onClick={() => setAsked({ q: query, pages: pages + 1, older })}>
            <span className="menu-label">
              <span className="menu-title hp-more">Show {Math.min(PAGE, listed.length - shown.length)} more</span>
            </span>
          </MenuRow>
        )}
        {searched && !open && folded > 0 && (
          <MenuRow onClick={() => setAsked({ q: query, pages, older: true })}>
            <span className="menu-label">
              <span className="menu-title hp-more">Show older models ({folded})</span>
            </span>
          </MenuRow>
        )}
        {query &&
          notes.map((n) => (
            <div className="menu-desc hp-note mp-note" role="status" key={n.key}>
              {n.text}
              {n.retry && (
                <MenuRow bare className="hp-mini" aria-disabled={false} aria-label={n.retry.label} onClick={n.retry.run}>
                  Retry
                </MenuRow>
              )}
            </div>
          ))}
        {query && !shown.length && !agents.length && !notes.length && (
          <div className="menu-empty" role="status">
            No models found
          </div>
        )}
      </div>
      {!query && shown.length > 0 && <div className="menu-sep" role="separator" />}
      {!query && children}
    </>
  );
}

/** The star on a model's row: starred models are listed first, for every chat. */
function StarButton({ k, label }: { k: string; label: string }) {
  const on = useModelFavorites().includes(k);
  return (
    <button
      type="button"
      tabIndex={-1}
      className={`mp-star ${on ? 'on' : ''}`}
      aria-pressed={on}
      aria-label={`${on ? 'Remove from favorites' : 'Add to favorites'}: ${label}`}
      // the search field keeps focus
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => toggleModelFavorite(k)}
    >
      <Star size={14} strokeWidth={1.7} fill={on ? 'currentColor' : 'none'} />
    </button>
  );
}
