// Types for shared/lockScreenHold.mjs.
export interface LockFacts {
  tool: string;
  line: string;
  allow: string | null;
  deny: string | null;
}
export interface Folder {
  editable(file: string): boolean;
  within(dir: string): boolean;
  readable(file: string, dir?: string): 'file' | 'directory' | null;
}
export function lockFacts(approval: { method: string; params?: unknown }, card: unknown, folder?: Folder): LockFacts;
