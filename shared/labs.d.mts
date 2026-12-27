// Types for the Labs list (shared/labs.mjs).
export interface LabsFeature {
  key: string;
  name: string;
  line: string;
  needs: string | null;
  restart: boolean;
}
export const LABS: readonly LabsFeature[];
export const LABS_KEYS: readonly string[];
export const LABS_NOTE: string;
export function isLabsKey(key: unknown): boolean;
export function labsRows(on: Readonly<Record<string, boolean>>, rows?: readonly LabsFeature[]): LabsFeature[];
export function cleanChoices(raw: unknown): Record<string, boolean>;
