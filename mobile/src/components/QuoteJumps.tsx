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
type Jumps = { rows: Map<string, Row>; jump(from: string, quote: string): void };

const JumpContext = createContext<Jumps | null>(null);
const RowContext = createContext<string | null>(null);

export const QUOTE_NOT_SHOWN = 'It isn’t among the messages shown. Show earlier messages, then try again.';
/** How far under the top of the list the message a quote goes to rests. */
const REST = 16;

/** `order` names the rows from the oldest down, as the list draws them now. */
export function QuoteJumps({
  order,
  scroller,
  owner,
  blocks,
  jump: toIndex,
  children,
}: {
  order: string[];
  scroller: RefObject<unknown> | undefined;
  owner: string;
  /** With `jump`: the blocks of a recycled list, whose rows are not all mounted: the quote is found in their words and the list goes to its index. */
  blocks?: readonly Block[];
  jump?: (index: number) => void;
  children: ReactNode;
}) {
  const latest = useRef({ order, scroller, owner, blocks, toIndex });
  latest.current = { order, scroller, owner, blocks, toIndex };
  const value = useMemo<Jumps>(() => {
    const rows = new Map<string, Row>();
    let intent = 0;
    const missing = () => Alert.alert('Quoted message', QUOTE_NOT_SHOWN);
    return {
      rows,
      jump(from, quote) {
        const ticket = ++intent;
        const { order: keys, scroller: list, owner: original, blocks: held, toIndex: go } = latest.current;
        if (go && held) {
          const target = quoteTarget(held, from, quote);
          return target ? go(target.index) : missing();
        }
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
            if (current()) missing();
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
