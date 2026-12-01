// What a chat's harness said about the quota it ran out of (when it resets, where its plan upgrades): kept per chat for the
// usage-limit note, which reads "Out of quota until 3:40 PM." and offers Upgrade and Switch account beside the way on.
export interface LimitDetail {
  /** when the quota resets (ms), or null when the harness named no time */
  resetsAt: number | null;
  /** the page where the harness's plan upgrades (https only) */
  upgradeUri?: string;
}

const details = new Map<string, LimitDetail>();

/** Keep what the harness said for the chat; an https upgrade page only. */
export function noteLimitDetail(chatId: string, detail: LimitDetail): void {
  details.set(chatId, {
    resetsAt: detail.resetsAt,
    ...(detail.upgradeUri?.startsWith('https://') ? { upgradeUri: detail.upgradeUri } : {}),
  });
}

/** The harness said nothing more for this chat (a limit it read from words alone, or a harness change). */
export const clearLimitDetail = (chatId: string): void => void details.delete(chatId);

/** What the chat's harness said about its quota, or undefined. */
export const limitDetailOf = (chatId: string): LimitDetail | undefined => details.get(chatId);

/** "Out of quota until 3:40 PM." (a reset more than a day away names its day), or "Out of quota." without a time. */
export function limitDetailText(detail: LimitDetail, now = Date.now()): string {
  if (detail.resetsAt === null || detail.resetsAt <= now) return 'Out of quota.';
  const at = new Date(detail.resetsAt);
  const clock = at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return detail.resetsAt - now < 86_400_000
    ? `Out of quota until ${clock}.`
    : `Out of quota until ${at.toLocaleDateString([], { weekday: 'short' })} ${clock}.`;
}
