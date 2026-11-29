// Types for shared/startRef.mjs.
export function linearRef(text: unknown): { key: string } | null;
export function startRef(
  text: unknown,
):
  | { number: number; repo: string | null; kind: 'pull' | 'issue' | null; host: string | null }
  | { kind: 'linear' | 'jira'; key: string }
  | null;
