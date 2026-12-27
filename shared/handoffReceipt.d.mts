import type { HandoffReceipt } from './model/harness';
/** A receipt as read from a store or a journal, its numbers checked; null when it is none. */
export function cleanReceipt(raw: unknown): HandoffReceipt | null;
/** The lines a switch divider shows for a receipt. */
export function receiptLines(r: HandoffReceipt): { sent: string; left: string | null; read: string | null };
