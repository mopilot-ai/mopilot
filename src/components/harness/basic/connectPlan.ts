// How one provider is connected from the Add provider dialog: one way in, a browser sign-in when it has one, else its key,
// and the key kept behind a link when both exist. A provider lists several sign-ins (browser, headless, device): the
// browser one is offered, the others only when nothing else can sign in.
import type { ProviderMethod, ProviderRow } from '../../../lib/native/providers';

export interface ConnectPlan {
  /** the sign-in to start on Connect, or null for a provider that takes a key only */
  signIn: ProviderMethod | null;
  /** the key way, or null when the provider has none */
  key: ProviderMethod | null;
}

const NOT_BROWSER = /headless|device|code|manual/i;

export function connectPlan(p: Pick<ProviderRow, 'methods'>): ConnectPlan {
  const browsers = p.methods.filter((m) => m.kind === 'browser');
  return {
    signIn: browsers.find((m) => !NOT_BROWSER.test(m.label)) ?? browsers[0] ?? null,
    key: p.methods.find((m) => m.kind === 'key') ?? null,
  };
}

/** The providers whose name or id holds the search text, as typed in any case. */
export function matchProviders<T extends Pick<ProviderRow, 'id' | 'name'>>(rows: T[], search: string): T[] {
  const q = search.trim().toLowerCase();
  return q ? rows.filter((r) => r.name.toLowerCase().includes(q) || r.id.toLowerCase().includes(q)) : rows;
}

/**
 * The providers in the order the dialog lists them. Searching: the matches only, in one flat list as given (alphabetical).
 * Otherwise the popular ones first in the harness's own order, then the rest as given; `split` is how many lead, for the
 * divider after them. A connected provider and the harness's own are not offered, and a popular id the catalog lacks is absent.
 */
export function offered<T extends Pick<ProviderRow, 'id' | 'name' | 'connected' | 'builtin' | 'popular'>>(
  rows: T[],
  search: string,
): { list: T[]; split: number } {
  const open = rows.filter((r) => !r.builtin && !r.connected);
  if (search.trim()) return { list: matchProviders(open, search), split: 0 };
  const lead = open.filter((r) => r.popular != null).sort((a, b) => a.popular! - b.popular!);
  const rest = open.filter((r) => r.popular === null);
  return { list: [...lead, ...rest], split: lead.length };
}
