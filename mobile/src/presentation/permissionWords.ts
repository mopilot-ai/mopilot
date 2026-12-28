// An open chat's permission in words, for its pill, menus and sheets: its name, and what a pick that waits for the next turn says of it and of the one that runs.
import type { Options } from '../remote/client';

/** Its name; a pick that waits says so, because until the next turn the chat runs in another. */
export const permissionWord = (o: Options): string | null =>
  o.permissionLabel && o.permissionRuns ? `${o.permissionLabel} · next` : o.permissionLabel;

/** What the model sheet's Permissions row says: the one `picked`, or that the chat's own pick waits. */
export const permissionValue = (o: Options, picked: string | null): string =>
  (o.permissionRuns ? permissionWord(o) : o.permissions.find((p) => p.id === picked)?.label) ?? 'Choose';

/** While a pick waits: when it starts, on its row (a message sent before the turn is over may still join that one), and until when the other runs, on that one's. */
export const permissionWhen = (o: Options, id: string): string | undefined => {
  if (!o.permissionRuns) return undefined;
  return id === o.permission ? 'From the next turn' : id === o.permissionRuns.id ? 'Runs until then' : undefined;
};

/** The line under a permission: why it can't be picked, when it applies, or what it does. */
export const permissionLine = (o: Options, row: Options['permissions'][number]): string | undefined =>
  row.disabled ?? permissionWhen(o, row.id) ?? (row.detail || undefined);

/** What a list has no row to say it on: the chat's permission, the pick that waits or the one that still runs, where it is one only the computer can set. */
export const permissionNotes = (o: Options): string[] => {
  const notes: string[] = [];
  if (o.permission === null && o.permissionLabel)
    notes.push(`${o.permissionRuns ? 'Next' : 'Now'}: ${o.permissionLabel}, which only your Mac can set.`);
  const runs = o.permissionRuns;
  if (runs && !o.permissions.some((p) => p.id === runs.id)) notes.push(`${runs.label} runs until then.`);
  return notes;
};
