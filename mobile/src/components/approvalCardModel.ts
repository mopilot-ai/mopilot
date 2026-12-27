// The pure rules of the approval stack: which card is up, its "1 of 3", the one-line "Next:" of the others, the command's 4-line limit, and when the wider allow may be offered.
import { splitApprovalRisk } from '../presentation/approvalRisk';
import { cardKey, type CardData } from './RequestCard';

/** The buttons of a card that just appeared take no tap for this long, so a thumb still aimed at the last card answers nothing (gate D2). */
export const APPROVAL_LOCK_MS = 300;
/** A command wraps to this many lines; past it the card says "Show all". */
export const COMMAND_LINES = 4;

export type Stack = { head: string | null; position: { index: number; total: number } | null; next: Record<string, string> };

/** What an approval is about, on one line: the action of a tainted turn's detail, else the detail, else the title. */
export function summaryOf(card: Pick<CardData, 'detail' | 'title'>): string {
  const text = card.detail ? splitApprovalRisk(card.detail).action : card.title;
  return text.split('\n')[0].trim() || card.title;
}

/** "Next: <summary>" for a card waiting behind the one that is up. */
export const nextLine = (card: Pick<CardData, 'detail' | 'title'>): string => `Next: ${summaryOf(card)}`;

/**
 * One card at a time, the oldest first. `approvals` are the plain approvals in the order the chat shows them and `answered`
 * says which were already answered (they keep their count: "2 of 3" after the first). With a single card there is no position.
 */
export function approvalStack(approvals: readonly CardData[], answered: (key: string) => boolean): Stack {
  const keys = approvals.map(cardKey);
  const waiting = approvals.filter((_, i) => !answered(keys[i] as string));
  const head = waiting[0];
  const next: Record<string, string> = {};
  for (const card of waiting.slice(1)) next[cardKey(card)] = nextLine(card);
  return {
    head: head ? cardKey(head) : null,
    position: head && approvals.length > 1 ? { index: keys.indexOf(cardKey(head)) + 1, total: approvals.length } : null,
    next,
  };
}

/** "1 of 3". */
export const positionWords = (p: { index: number; total: number }): string => `${p.index} of ${p.total}`;

/** A single line that is a file path: shown on its own mono line, cut in the middle so the file name stays. */
export const isPathLine = (text: string): boolean => !/\s/.test(text) && /^(\/|~\/|\.{1,2}\/)[^/]/.test(text) && text.includes('/');

/** Whether the wider allow may be offered: never while part of the command is hidden (its dangerous end could be the part not read). */
export const offersWider = (hidden: boolean, shownAll: boolean): boolean => !hidden || shownAll;

/** Whether the command has more lines than the card shows. */
export const isHidden = (lineCount: number): boolean => lineCount > COMMAND_LINES;

/** The review walk moves on this long after the last card of a chat was answered: at once-ish for an answer given here, 1.5 s for one given elsewhere so "Answered on your computer" can be read. */
export const ADVANCE_MS = { phone: 600, mac: 1500 } as const;

/** How long to wait before the walk moves to the next chat, or null while a card still waits or the chat has no answered card. */
export function advanceDelay(waiting: number, receipts: readonly { by: 'phone' | 'mac' }[]): number | null {
  if (waiting > 0 || receipts.length === 0) return null;
  return receipts.some((r) => r.by === 'mac') ? ADVANCE_MS.mac : ADVANCE_MS.phone;
}
