// Typed model and effort intent and resolution shared by native adapters and window selection readers.
export function chatModelChoice<T>(
  saved: { model?: string | null } | null | undefined,
  reported: string | null | undefined,
  fallback: T,
): string | null | T;
export function effectiveModel(
  selected: string | null | undefined,
  recommended: string | null | undefined,
  configured?: string | null,
): string | null;
export function chatEffortChoice<T>(
  saved: { effort?: string | null } | null | undefined,
  reported: string | null | undefined,
  fallback: T,
): string | null | T;
export function effectiveEffort(
  selected: string | null | undefined,
  modelDefault: string | null | undefined,
  configured?: string | null,
): string | null;
