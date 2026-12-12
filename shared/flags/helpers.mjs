// Builders shared by the flag domain files (shared/flags/*.mjs).

/**
 * A remote mode says what the server may do with a flag: `kill` only turns a shipped feature off (today's switches);
 * `toggle` may also turn it on, for a feature still in development (the server side comes later). `remove` is the
 * last day the flag may exist (YYYY-MM-DD, UTC), or `permanent` for a lasting kill switch.
 */
export const kill = (key, description, more = {}) => ({
  key,
  default: true,
  owner: 'platform',
  remove: 'permanent',
  mode: 'kill',
  description,
  ...more,
});

/**
 * Off in a Windows build: computer use is a macOS Swift helper. Basic harnesses run there too: their tools reach them
 * through the Rust sage-mcp (core/crates/sage-mcp), which the Windows build ships in place of the Swift one.
 */
export const NOT_ON_WINDOWS = { win32: false };
