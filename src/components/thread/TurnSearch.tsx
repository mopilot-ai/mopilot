// The turn rail's search: the chat's prompts in a list that filters as one types, each opening its place in the transcript.
import { useEffect, useRef, useState } from 'react';
import type { NavigationItem } from '../../session/threadNavigation';
import { Popover } from '../ui/Popover';
import { Search } from '../ui/icons';

const LEAD = 12;

/** The prompt on one line, cut around its first match, with the match marked. */
function Match({ text, query }: { text: string; query: string }) {
  const line = text.replace(/\s+/g, ' ').trim();
  const at = query ? line.toLowerCase().indexOf(query.toLowerCase()) : -1;
  if (at < 0) return <>{line.slice(0, 200)}</>;
  // the row's one line holds few characters (fewer in Chinese): a match further in than that starts the cut
  const from = at > LEAD ? at - LEAD / 2 : 0;
  return (
    <>
      {from > 0 && '…'}
      {line.slice(from, at)}
      <mark>{line.slice(at, at + query.length)}</mark>
      {line.slice(at + query.length, at + query.length + 200)}
    </>
  );
}

/** Gives the focus, and an editor's caret with it, back to where it is now. */
function rememberFocus() {
  const el = document.activeElement as HTMLElement;
  const selection = window.getSelection();
  const range = selection?.rangeCount && el.contains(selection.anchorNode) ? selection.getRangeAt(0).cloneRange() : null;
  return () => {
    if (!el.isConnected) return;
    el.focus({ preventScroll: true });
    if (!range) return;
    selection!.removeAllRanges();
    selection!.addRange(range);
  };
}

export function TurnSearch({
  items,
  onOpen,
  onNavigate,
  hasOlder,
  loadingOlder,
  onLoadOlder,
}: {
  items: NavigationItem[];
  onOpen: () => void;
  onNavigate: (id: string) => void;
  /** the chat has prompts older than `items` */
  hasOlder: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const button = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const giveBack = useRef<(() => void) | null>(null);
  const needle = query.trim();
  const found = items.filter((item) => item.prompt.replace(/\s+/g, ' ').toLowerCase().includes(needle.toLowerCase()));
  const shut = () => {
    setOpen(false);
    setQuery('');
    giveBack.current?.();
    giveBack.current = null;
  };
  // Escape clears the box first; with it empty the popover's own Escape closes the list
  useEffect(() => {
    if (!open || !query) return;
    const clear = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setQuery('');
    };
    window.addEventListener('keydown', clear, true);
    return () => window.removeEventListener('keydown', clear, true);
  }, [open, query]);
  const go = (id: string) => {
    shut();
    onNavigate(id);
  };
  return (
    <>
      <button
        type="button"
        ref={button}
        className="turn-navigation-search"
        aria-label="Search prompts"
        title="Search prompts"
        aria-expanded={open}
        // the press leaves the focus where it is, to be given back when the list closes
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          onOpen();
          if (open) return shut();
          giveBack.current = rememberFocus();
          setOpen(true);
        }}
      >
        <Search size={13} />
      </button>
      <Popover open={open} anchor={button.current} onClose={shut} placement="right-start" offset={4}>
        <div className="turn-search" role="group" aria-label="Prompts in this chat">
          <input
            ref={input}
            autoFocus
            className="turn-search-input"
            aria-label="Search prompts"
            placeholder="Search prompts"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && found[0]) {
                e.preventDefault();
                go(found[0].id);
              }
            }}
          />
          <div className="turn-search-list">
            {found.map((item) => (
              <button type="button" key={item.id} className="turn-search-row" onClick={() => go(item.id)}>
                <Match text={item.prompt} query={needle} />
              </button>
            ))}
            {!found.length && <div className="turn-search-none">{hasOlder ? 'No matches in loaded messages' : 'No matches'}</div>}
            {hasOlder && (
              <button
                type="button"
                className="turn-search-row turn-search-older"
                aria-disabled={loadingOlder}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  input.current!.focus();
                  if (!loadingOlder) void onLoadOlder();
                }}
              >
                {loadingOlder ? 'Loading earlier messages' : 'Load earlier messages'}
              </button>
            )}
          </div>
        </div>
      </Popover>
    </>
  );
}
