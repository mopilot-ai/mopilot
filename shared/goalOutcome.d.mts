import type { ChatGoal } from './model/store';

export function goalDurationText(seconds: number): string;
export function goalTokensText(n: number): string;
export function goalFacts(goal: ChatGoal): string[];
export function goalOutcomeText(prev: ChatGoal | null | undefined, next: ChatGoal | null | undefined): string | null;
