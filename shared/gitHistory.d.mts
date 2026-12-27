// Types of shared/gitHistory.mjs.
export type GitRead = (args: string[]) => Promise<{ ok: boolean; stdout: string; stderr?: string; code?: number | string; cut?: boolean }>;
export type HistoryCommit = { sha: string; short: string; subject: string; at: number; own: boolean; merge: boolean };
export type HistoryRef = { ref: string; name: string; remote: boolean };
export type CommitInfo = { sha: string; short: string; subject: string; body: string; author: string; at: number; merge: boolean };
export const COMMIT_PAGE: number;
export const MAX_REFS: number;
export function validSha(v: unknown): boolean;
export function validRef(v: unknown): boolean;
export function listCommits(git: GitRead, o?: { skip?: number; query?: string }): Promise<{ commits: HistoryCommit[]; more: boolean }>;
export function listRefs(git: GitRead): Promise<{ refs: HistoryRef[] }>;
export function commitTarget(git: GitRead, sha: string): Promise<{ from: string; info: CommitInfo } | null>;
export function compareTarget(git: GitRead, ref: string): Promise<{ from?: string; gone?: true; unrelated?: true }>;
