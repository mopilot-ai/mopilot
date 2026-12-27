// Each chat's last settled sidebar PR, kept in local storage so a reloaded or relaunched window shows it while its first read runs.
import type { Freshness } from './pullRequestRest';
import { noteIgnored } from './ignored';
import type { PullRequestDetails } from './pullRequestIndicator';
import type { createPullRequestReader, PullRequestState, ThreadPullRequest } from './threadPullRequest';
import { pullRequestUrl } from '../../shared/pullRequest.mjs';

export const PR_MEMORY_PREFIX = 'mopilot.prBadge.v1/';
/** The most chats kept: past it, the ones read longest ago go when a window first uses the memory. */
export const PR_MEMORY_MAX = 200;
/** How long an unchanged entry keeps its stored time before a read writes it again. */
export const REFRESH_MS = 60 * 60_000;

/** A chat's last settled PR with the folder and history version it was read for, and when (ms epoch). */
export interface RememberedPullRequest {
  cwd: string;
  version?: string;
  pr: ThreadPullRequest;
  at: number;
}

export interface PullRequestMemory {
  get(id: string): RememberedPullRequest | undefined;
  /** null forgets the chat's PR (its read found none); an unknown status keeps the one saved for the same PR. */
  put(id: string, entry: RememberedPullRequest | null): void;
}

const STATES: ReadonlySet<unknown> = new Set<PullRequestState>(['open', 'draft', 'merged', 'closed', 'unknown']);
const CHECKS: ReadonlySet<unknown> = new Set<PullRequestDetails['checks']>(['none', 'passing', 'pending', 'failing', 'unknown']);
const MERGEABLE: ReadonlySet<unknown> = new Set<PullRequestDetails['mergeable']>(['MERGEABLE', 'CONFLICTING', 'UNKNOWN']);
const optional = (value: unknown, valid: (v: unknown) => boolean) => value === undefined || valid(value);
const isCount = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The fields the badge, its hover card and its presentation read, each of the type they read it as. */
function validDetails(value: unknown): boolean {
  return isRecord(value) && CHECKS.has(value.checks) && MERGEABLE.has(value.mergeable) && typeof value.mergeState === 'string';
}

function validPullRequest(value: unknown, nested = false): value is ThreadPullRequest {
  if (!isRecord(value)) return false;
  const pr = value;
  // the badge opens the link on click: only a pull request's own link on a host MoPilot works with
  if (typeof pr.url !== 'string' || pullRequestUrl(pr.url) === null || !isCount(pr.number) || !STATES.has(pr.state)) return false;
  if (
    !optional(pr.title, (v) => typeof v === 'string') ||
    !optional(pr.source, (v) => v === 'response') ||
    !optional(pr.additions, isCount) ||
    !optional(pr.deletions, isCount) ||
    !optional(pr.mergedAt, (v) => typeof v === 'number' && Number.isFinite(v)) ||
    !optional(pr.details, validDetails)
  )
    return false;
  if (pr.entries === undefined) return true;
  return !nested && Array.isArray(pr.entries) && pr.entries.every((e) => validPullRequest(e, true));
}

/** What a stored value names, or undefined when it is not a remembered PR (an older format, a hand edit). */
export function parseRemembered(text: string | null): RememberedPullRequest | undefined {
  if (text === null) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== 'object') return undefined;
    const { cwd, version, pr, at } = value as Record<string, unknown>;
    if (typeof cwd !== 'string' || (version !== undefined && typeof version !== 'string') || typeof at !== 'number') return undefined;
    return validPullRequest(pr) ? { cwd, version: version as string | undefined, pr, at } : undefined;
  } catch {
    return undefined;
  }
}

function localStore(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch (error) {
    noteIgnored('reach local storage for the PR badges', error);
    return null;
  }
}

/**
 * One storage entry per chat, so windows never overwrite each other's chats. A memory that cannot be reached or written
 * only costs the placeholder: the badge's own read still answers.
 */
export function pullRequestMemory(storage: () => Storage | null = localStore, max = PR_MEMORY_MAX): PullRequestMemory {
  /** what each chat's entry held when last read or written here, so a render parses it once */
  const seen = new Map<string, { text: string | null; entry: RememberedPullRequest | undefined }>();
  let pruned = false;
  const prune = (store: Storage) => {
    if (pruned) return;
    pruned = true;
    const kept: { key: string; at: number }[] = [];
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (key?.startsWith(PR_MEMORY_PREFIX)) kept.push({ key, at: parseRemembered(store.getItem(key))?.at ?? -Infinity });
    }
    if (kept.length <= max) return;
    kept.sort((a, b) => a.at - b.at);
    for (const { key } of kept.slice(0, kept.length - max)) {
      store.removeItem(key);
      seen.delete(key.slice(PR_MEMORY_PREFIX.length));
    }
  };
  const stored = (store: Storage, id: string) => {
    const text = store.getItem(PR_MEMORY_PREFIX + id);
    const cached = seen.get(id);
    if (cached && cached.text === text) return cached.entry;
    const entry = parseRemembered(text);
    seen.set(id, { text, entry });
    return entry;
  };
  return {
    get(id) {
      try {
        const store = storage();
        if (!store) return undefined;
        prune(store);
        return stored(store, id);
      } catch (error) {
        noteIgnored("read a chat's remembered PR", error);
        return undefined;
      }
    },
    put(id, entry) {
      try {
        const store = storage();
        if (!store) return;
        prune(store);
        const key = PR_MEMORY_PREFIX + id;
        if (!entry) {
          store.removeItem(key);
          seen.set(id, { text: null, entry: undefined });
          return;
        }
        const text = JSON.stringify(entry);
        // a minute's poll that found the same PR leaves the entry, and other windows' storage events, alone; its time
        // moves on at most every REFRESH_MS, enough to order pruning
        const had = stored(store, id);
        // a read GitHub couldn't answer keeps the status saved for the same PR: a launch offline still shows it next time
        if (entry.pr.state === 'unknown' && had?.pr.url === entry.pr.url) return;
        if (had && entry.at - had.at < REFRESH_MS && JSON.stringify({ ...had, at: 0 }) === JSON.stringify({ ...entry, at: 0 })) return;
        store.setItem(key, text);
        seen.set(id, { text, entry });
      } catch (error) {
        noteIgnored("remember a chat's PR", error);
      }
    },
  };
}

type Reader = ReturnType<typeof createPullRequestReader>;

/**
 * `read` with `memory`: each read that settles as the chat's latest answer is remembered, and until this window has
 * settled a read of a chat, `known` without `maxAge` answers with what an earlier window remembered for the same folder
 * and history version. It is shown while the first read runs and never reused in its place (the badge's remount check
 * passes a `maxAge`). `complete`: whether a read started now sees every source (main answers the monitor binding once
 * the window is ready); one that doesn't is shown but not remembered, so it cannot replace a better-informed PR.
 */
export function rememberedReader(read: Reader, memory: PullRequestMemory, complete: () => boolean = () => true, now = Date.now): Reader {
  const readHere = new Set<string>();
  const remembered = async (id: string, cwd = '', fresh: Freshness = false, version?: string) => {
    const full = complete();
    const pr = await read(id, cwd, fresh, version);
    readHere.add(id);
    // the same answer the reader settled on: a newer read that settled first keeps its own
    if (full && read.known(id, cwd, version) === pr) memory.put(id, pr ? { cwd, version, pr, at: now() } : null);
    return pr;
  };
  const known: Reader['known'] = (...args) => {
    const [id, cwd = '', version, maxAge = Infinity] = args;
    if (readHere.has(id) || maxAge !== Infinity) return read.known(...args);
    const entry = memory.get(id);
    return entry && entry.cwd === cwd && entry.version === version ? entry.pr : undefined;
  };
  return Object.assign(remembered, { status: read.status, listed: read.listed, known });
}
