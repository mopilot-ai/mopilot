export const FINISH_ACTIONS: string[];
export const FINISH_LABEL: Record<string, string>;
export const DIFF_BUDGET: number;
export type FinishRepoState = {
  branch: string;
  defaultBranch: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  /** commits the remote's default branch lacks; null on that branch, or when git could not say */
  own: number | null;
  hasRemote: boolean;
};
export function pickAction(state: FinishRepoState, picked: number, prUrl: string | null): { primary: string | null; menu: string[] };
export function looksSecret(path: string): boolean;
export function diffMaterial(
  files: {
    path: string;
    added: number;
    removed: number;
    isNew?: boolean;
    isDeleted?: boolean;
    binary?: boolean;
    tooLarge?: number;
    lines: { kind: string; text: string }[];
  }[],
  budget?: number,
): { text: string; shown: number; omitted: number };
export function commitPrompt(material: string): string;
export function prPrompt(material: string, subjects: string[]): string;
export function cleanMessage(reply: unknown): string | null;
export function cleanPrText(reply: unknown): { title: string; body: string } | null;
export function fallbackSubject(files: { path: string; isNew?: boolean; isDeleted?: boolean }[]): string;
export function branchFromSubject(subject: string, now?: Date): string;
export function hookOutput(result: { stdout: string; stderr: string; refused?: true }): string | null;
export function pushRejected(stderr: string): boolean;
export function pushHookOutput(result: { stdout: string; stderr: string }): string | null;
export function fixHookMessage(output: string, step?: 'commit' | 'push'): string;
export function fixConflictsMessage(upstream: string, files: string[]): string;
