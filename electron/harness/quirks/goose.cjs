// Goose over ACP: `goose acp` (stdio; goose serve's HTTP interface isn't used). Its modes are auto
// (the default: approves every tool call), approve (asks for each), smart_approve (asks for sensitive
// ones) and chat (no tool calls). It needs a provider set (GOOSE_PROVIDER or `goose configure`)
// before session/new works. Its one auth method ("Configure Provider") answers authenticate without
// configuring anything, so signing in runs `goose configure` in a terminal instead. Without a provider its session/new
// fails as a bare "Internal error" with the cause only in data: `setup` reads that as a setup it needs, saying how.

/** Goose's typed "no provider" failure: -32603 whose data names the missing GOOSE_PROVIDER setting. */
const noProvider = (error) =>
  error?.code === -32603 && typeof error.data === 'string' && /Configuration value not found: GOOSE_PROVIDER\b/.test(error.data);

module.exports = {
  setup: {
    reason: 'Set a Goose provider first: run `goose configure` in a terminal (or set GOOSE_PROVIDER), then Re-check',
    matchesError: noProvider,
  },
  label: 'Goose',
  bins: ['goose'],
  args: ['acp'],
  privacyDefaults: [],
  admission: { handshakeTimeoutMs: 10_000 },
  loginCommand: ['goose', 'configure'],
  anchors: { chat: 'readOnly', approve: 'ask', smart_approve: 'ask', auto: 'full' },
};
