// Types for the machine-owned readiness and native model catalog projection.
/** A login an agent has on the machine, as the Host reports it (shared/host/logins.mjs): the account's email, its standing, how it is billed, and the usage windows. */
export type HostLogin = {
  id: string;
  label: string;
  state: 'ok' | 'signedOut' | 'expired';
  limited: boolean;
  limitedUntil?: number;
  billing: 'subscription' | 'apiKey';
  active: boolean;
  usage?: { label: string; usedPercent: number; resetsAt: number | null }[];
};
export type HostAgent = {
  id: string;
  label: string;
  state: 'ready' | 'signin' | 'missing';
  reason: string;
  lent?: true;
  lendable?: true;
  unsure?: true;
  /** signed out as far as the Host knows yet, but still being checked */
  checking?: true;
  using?: 'own' | 'key' | 'org';
  sources?: { own: boolean; key: boolean; org: boolean };
  loginsSupported?: boolean;
  planMode?: boolean;
  /** the permission anchors the machine's Host can set on this agent's own modes */
  permissions?: import('../model/store').PermissionMode[];
  loginAccount?: { name?: string; email?: string; plan?: string };
  models?: import('./models.mjs').MachineModel[];
  logins?: HostLogin[];
};
export function agentLabel(id: string): string;
export function agentsOf(
  harnesses: {
    id: string;
    detected: boolean;
    signedIn: boolean;
    reason?: string;
    signIn?: string[];
    checking?: boolean;
    unsure?: boolean;
    keyed?: boolean;
    models?: unknown;
    logins?: unknown;
    using?: 'own' | 'key' | 'org';
    sources?: { own: boolean; key: boolean; org: boolean };
    loginsSupported?: boolean;
    planMode?: true;
    permissions?: string[];
    loginAccount?: { name?: string; plan?: string };
    account?: { name?: string; email?: string; plan?: string };
    acp?: unknown;
  }[],
  machine: string,
): HostAgent[];
export function installedIds(harnesses: { id: string; detected: boolean }[]): string;
/** What a Host's advertised ACP modes and options let a client offer: Plan where one is the plan mode. */
export function modesOf(acp: unknown): { plan: boolean };
export function loginsOf(raw: unknown): HostLogin[] | undefined;

/** The line under an agent that is not installed: where to install it (`settings` names this Mac's path page, `machine` the machine). */
export function missingHint(label: string, where: { machine?: string; settings?: string }): string;
