// The types of shared/mcpApps.mjs.

export const UI_EXTENSION: string;
export const UI_MIME: string;
export const PROTOCOL_VERSION: string;
export const LIMITS: Readonly<{
  html: number;
  result: number;
  cardsPerChat: number;
  chatBytes: number;
  resourceRead: number;
  message: number;
  domains: number;
  uri: number;
}>;
export function uiCapability(): { extensions: Record<string, { mimeTypes: string[] }> };
export function resourceUriOf(meta: unknown): string | null;
export function visibilityOf(meta: unknown): ('model' | 'app')[];
export function isAppOnly(meta: unknown): boolean;
export function domainsOf(list: unknown): string[];
export function cspOf(meta: unknown): string;
export function pageOf(contents: unknown, uri: string): { html: string; csp: string; border: boolean } | null;
export type AppResult = {
  content: unknown[];
  structuredContent?: Record<string, unknown>;
  _meta?: Record<string, unknown>;
  isError?: boolean;
};
export function resultOf(value: unknown): AppResult;
export function stableJson(value: unknown): string;
export function callSig(item: unknown): string;
export function cardFor<T extends { callId: string; turnId: string; sig: string }>(
  cards: readonly T[] | null | undefined,
  turnId: string,
  item: unknown,
  turns?: { has(turnId: string): boolean },
): T | null;
export function answerStrings(item: unknown): string;
export function succeeded(item: unknown): boolean;
