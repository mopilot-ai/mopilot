// The types of ghProblem.mjs, for the renderer.
export function ghProblem(r: { stdout: string; stderr: string; code?: number | string }): {
  ok: false;
  reason: 'rate-limited' | 'sign-in' | 'unavailable' | 'failed';
  error: string;
};
