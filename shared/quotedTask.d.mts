// Types for shared/quotedTask.mjs.
export const MAX_BODY: number;
export function shown(text: string): string;
export function unfenced(text: string): string;
export function quotedTask(o: { intro: string; link?: string; where: string; title: string; body: string; forTool?: boolean }): string;
