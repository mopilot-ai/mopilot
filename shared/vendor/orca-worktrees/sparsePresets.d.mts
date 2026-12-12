// Types for sparsePresets.mjs.
export const SPARSE_NAME_MAX: number;
export const SPARSE_DIRECTORIES_MAX: number;
export function sparseDirectories(list: unknown): string[] | null;
export function sparseLines(text: string): string[];
export function sparsePresetProblem(
  draft: { id?: string; name: string; directories: string[] },
  presets: readonly { id: string; name: string }[],
): string | null;
