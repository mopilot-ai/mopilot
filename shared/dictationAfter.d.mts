export const SILENCE_CHOICES: number[];
export const SPOKEN_LEVEL: number;
export function silenceWatch(ms: number): (level: number, now: number, held?: boolean) => boolean;
export const CLEANUP_MS: number;
export const CLEANUP_MAX_CHARS: number;
export const CLEANUP_INSTRUCTIONS: string;
export function cleanupPrompt(text: string): string;
export function cleanedText(reply: unknown, raw: string): string | null;
