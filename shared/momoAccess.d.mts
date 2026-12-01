// Types of shared/momoAccess.mjs: the MoMo access codes, their fixes and the problem a Host's lapse or refusal stands for.
export const MOMO_ACCESS_CODES: readonly string[];
export function momoAccessFix(code: string): { id: string; label: string } | null;
export function momoAccessProblem(
  code: string,
  cause: string,
): { code: string; cause: string; fix: { id: string; label: string } | null } | null;
export function momoAccessOf(access: unknown): { code: string; cause: string; fix: { id: string; label: string } | null } | null;
