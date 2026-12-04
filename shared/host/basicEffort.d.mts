// Types for a basic harness's thought levels, shared by the Mac's pickers and the phone.
export const NO_VARIANT: 'default';
export const DEFAULT_NAME: 'Default';
export function levelName(value: unknown, name?: string | null): string;
export function basicDefault(values: { value: unknown }[]): { value: unknown } | undefined;
export function isBasicDefault(effort: unknown): boolean;
export function basicEffortLevels(values: { value: unknown; name?: string | null }[]): { value: unknown; name: string }[];
export function effortOnChip(effort: string | null | undefined): effort is string;
export function basicMachineModel<M extends { efforts: string[]; defaultEffort: string | null }>(model: M): M;
