// Shared fixtures for the auto-route replay tests: a recorded turn with overridable fields and a Claude Code setup.

/** A turn as scripts/auto-route/replay/transcripts.mjs reads it, with `over` replacing any field (even with a value a real turn never has). */
export const turn = (over: Record<string, any> = {}): any => ({
  harness: 'claude',
  session: 's1',
  id: `t${Math.random()}`,
  at: 1,
  text: 'do it',
  model: 'claude-opus-5-5',
  effort: 'medium',
  toolCalls: 0,
  outputTokens: 0,
  usage: { inputTokens: 0, outputTokens: 1000, cachedReadTokens: 0, cachedWriteTokens: 0 },
  durationMs: 1000,
  answer: '',
  interrupted: false,
  error: false,
  ...over,
});

/** Claude Code's ladder and efforts as Auto would read them. */
export const CLAUDE = {
  models: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'],
  efforts: ['low', 'medium', 'high', 'xhigh'],
};
