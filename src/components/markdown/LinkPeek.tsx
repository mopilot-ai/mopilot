// The hover card on a GitHub pull request or issue link: title, state, author, checks and labels, asked for only once the pointer has rested on the link (or focus has), and shown only for a link the signed-in account can read.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Popover } from '../ui/Popover';
import { peekTarget } from '../../../shared/linkPeek.mjs';
import { checksWords, readPeek, stateWords } from '../../lib/linkPeek';
import type { LinkPeek as Peek } from '../../lib/native/codePages';
import { PullRequestIcon } from './PullRequestIcon';
import { CircleDot } from '../ui/icons';

/** How long the pointer rests on a link before anything is asked. */
export const REST_MS = 450;

const prState = (s: string) => (s === 'merged' || s === 'closed' || s === 'draft' ? s : 'open');

/** The card for facts already read. */
export function PeekFacts({ peek }: { peek: Peek }) {
  return (
    <div className="peek-card-body">
      <div className="peek-card-head">
        <span className={`peek-card-state ${peek.state}`}>
          {peek.kind === 'pull' ? <PullRequestIcon state={prState(peek.state)} size={14} /> : <CircleDot size={14} />}
          {stateWords(peek)}
        </span>
        <span className="peek-card-ref">
          {peek.repo}#{peek.number}
        </span>
      </div>
      <div className="peek-card-title">{peek.title}</div>
      <div className="peek-card-meta">
        {peek.author && <span>@{peek.author}</span>}
        {peek.checks && (
          <span data-checks={peek.checks.failed ? 'failed' : peek.checks.running ? 'running' : 'passed'}>{checksWords(peek.checks)}</span>
        )}
      </div>
      {peek.labels.length > 0 && (
        <div className="peek-card-labels">
          {peek.labels.map((l) => (
            <span
              key={l.name}
              className="peek-card-label"
              style={l.color ? { borderColor: `#${l.color}`, ['--dot' as string]: `#${l.color}` } : undefined}
            >
              {l.name}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** Reads `url` and shows its card at `anchor` once there is something to show; nothing for a link that cannot be read. */
export function PeekCard({ url, anchor, onClose }: { url: string; anchor: HTMLElement | { x: number; y: number }; onClose: () => void }) {
  const [peek, setPeek] = useState<Peek | null>(null);
  useEffect(() => {
    let alive = true;
    setPeek(null);
    void readPeek(url).then((p) => alive && setPeek(p));
    return () => {
      alive = false;
    };
  }, [url]);
  if (!peek) return null;
  return (
    <Popover anchor={anchor} open onClose={onClose} placement="bottom-start" className="peek-card" offset={4}>
      <PeekFacts peek={peek} />
    </Popover>
  );
}

/** Wraps a link: the card opens after the pointer rests (or the keyboard focuses the link) and closes when both leave. */
export function PeekHover({ href, children }: { href: string | undefined; children: ReactNode }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const url = peekTarget(href)?.url ?? null;
  useEffect(() => () => clearTimeout(timer.current), []);
  if (!url) return <>{children}</>;
  const rest = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(true), REST_MS);
  };
  const leave = () => {
    clearTimeout(timer.current);
    // a short grace lets the pointer cross onto the card without it vanishing
    timer.current = setTimeout(() => setOpen(false), 150);
  };
  return (
    <span
      ref={setAnchor}
      className="peek-anchor"
      onMouseEnter={rest}
      onMouseLeave={leave}
      onFocus={(e) => {
        // a click focuses the link too: only focus from the keyboard asks for the card
        if (e.target.matches(':focus-visible')) rest();
      }}
      onBlur={leave}
      onMouseDown={() => {
        clearTimeout(timer.current);
        setOpen(false);
      }}
    >
      {children}
      {open && anchor && <PeekCard url={url} anchor={anchor} onClose={() => setOpen(false)} />}
    </span>
  );
}
