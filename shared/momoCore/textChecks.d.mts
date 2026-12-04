// Types for textChecks.mjs: the checks every kept text passes.
export function looksSecret(...texts: Array<string | undefined>): boolean;
export function looksLikeInstruction(...texts: Array<string | undefined>): boolean;
export function hasHiddenText(text: string): boolean;
export function namesDestination(...texts: Array<string | undefined>): boolean;
