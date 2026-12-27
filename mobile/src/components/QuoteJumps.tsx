// A tap on a quote in your own message goes to the message above it that it was taken from: the rows drawn tell their words and their view, and the list is scrolled to the newest one that holds the quote. Rows not drawn (older than the window shows) are said to be.
import { type ComponentRef, createContext, type ReactNode, type RefObject, useContext, useMemo, useRef } from 'react';
import { Alert, type View } from 'react-native';
import { findQuoted } from '../../../shared/quotedReply.mjs';
import { replyOn } from '../replyFlag';
import { quoteTarget } from '../presentation/blockIndex';
import type { Block } from '../presentation/toolRuns';

type Measured = { measureLayout?: (to: never, done: (x: number, y: number) => void, failed: () => void) => void };
/** The chat's list as far as a jump uses it. */
export type JumpScroller = { getInnerViewRef?: () => unknown; scrollTo(to: { y: number; animated: boolean }): void };
type Row = { text: string; role: 'you' | 'agent'; node: Measured };
type Jumps = { rows: Map<string, Row>; jump(from: string, quote: string, attempt?: number): void };

const JumpContext = createContext<Jumps | null>(null);
const RowContext = createContext<string | null>(null);

export const QUOTE_NOT_SHOWN = 'It isn’t among the messages shown. Show earlier messages, then try again.';
/** How far under the top of the list the message a quote goes to rests. */
const REST = 16;
/** How long (ms) a page that was just mounted is given to lay out before the jump looks for its row again, and how many times it does. */
const MOUNT_WAIT = 80;
const MOUNT_TRIES = 8;

/** `order` names the rows from the oldest down, as the list draws them now. */
export function QuoteJumps({
  order,
  scroller,
  owner,
  held,
  mount,
  children,
}: {
  order: string[];
  scroller: RefObject<unknown> | undefined;
  owner: string;
  /** Every block the phone holds, and the way to mount the page a row is in; a quote of a row that is held and not mounted mounts it, then goes. */
  held?: () => readonly Block[];
  mount?: (key: string) => void;
  children: ReactNode;
}) {
  const latest = useRef({ order, scroller, owner, held, mount });
  latest.current = { order, scroller, owner, held, mount };
  const value: Jumps = useMemo<Jumps>(() => {
    const rows = new Map<string, Row>();
    let intent = 0;
    const missing = () => Alert.alert('Quoted message', QUOTE_NOT_SHOWN);
    return {
      rows,
      jump(from, quote, attempt = 0) {
        const ticket = ++intent;
        const { order: keys, scroller: list, owner: original, held, mount } = latest.current;
        const above = keys.slice(0, Math.max(0, keys.indexOf(from))).flatMap((key) => {
          const row = rows.get(key);
          return row ? [{ key, row }] : [];
        });
        const found =
          above[
            findQuoted(
              above.map(({ row }) => row),
              quote,
              ['Claude Code', 'Codex'],
            )
          ];
        const view = list?.current as JumpScroller | null | undefined;
        const content = view?.getInnerViewRef?.();
        // try again once the page has laid out, unless another tap came first
        const later = () => setTimeout(() => intent === ticket && value.jump(from, quote, attempt + 1), MOUNT_WAIT);
        // the message it quotes is the newest one that holds the quote among all the phone holds: when that one is not drawn (not mounted, or in a page far from the reader)
        // the jump mounts its page and waits for the row, and does not settle for an older message that says the same
        const target = held && mount && attempt < MOUNT_TRIES ? quoteTarget(held(), from, quote) : null;
        if (target && found?.key !== target.key) {
          if (attempt === 0) mount!(target.key);
          return later();
        }
        if (!found?.row.node.measureLayout || !view || !content) return missing();
        const current = () =>
          intent === ticket &&
          latest.current.owner === original &&
          latest.current.scroller?.current === view &&
          rows.has(from) &&
          rows.get(found.key) === found.row;
        found.row.node.measureLayout(
          content as never,
          (_x, y) => {
            if (current()) view.scrollTo({ y: Math.max(0, y - REST), animated: true });
          },
          () => {
            // a page mounted a moment ago may not have a place yet
            if (current()) return attempt > 0 && attempt < MOUNT_TRIES ? later() : missing();
          },
        );
      },
    };
  }, []);
  return replyOn() ? <JumpContext.Provider value={value}>{children}</JumpContext.Provider> : <>{children}</>;
}

/** One message of the list a quote may go to or from. */
export function JumpRow({ id, children }: { id: string; children: ReactNode }) {
  const jumps = useContext(JumpContext);
  if (!jumps) return <>{children}</>;
  return <RowContext.Provider value={id}>{children}</RowContext.Provider>;
}

/** Register the existing animated row, not a new layout parent (its own y is used to pin sent bubbles). */
export function useQuoteRow(text: string, role: Row['role']) {
  const jumps = useContext(JumpContext);
  const id = useContext(RowContext);
  return useMemo(() => {
    if (!jumps || !id) return undefined;
    return (node: ComponentRef<typeof View> | null) => {
      if (node) jumps.rows.set(id, { text, role, node: node as unknown as Measured });
      else jumps.rows.delete(id);
    };
  }, [jumps, id, text, role]);
}

/** Goes to what a quote in this row quotes; null where a quote is only a quote. */
export function useQuoteJump(): ((quote: string) => void) | null {
  const jumps = useContext(JumpContext);
  const from = useContext(RowContext);
  return jumps && from ? (quote) => jumps.jump(from, quote) : null;
}
