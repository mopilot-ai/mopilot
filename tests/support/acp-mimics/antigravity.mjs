// ACP conformance fixture for antigravity: what a signed-in `agy acp` 1.5.20 declares in initialize (loadSession, resume, close,
// image, no mcpCapabilities) and in session/new (its four modes, and its model as a select config option).
import { modes, select } from './helpers.mjs';
export default {
  loadSession: true,
  resume: true,
  close: true,
  image: true,
  noMcpCapabilities: true,
  modes: modes('default', 'accept-edits', 'auto', 'plan'),
  configOptions: [select('model', 'model', ['gemini-4-hydrogen', 'gemini-3.8-flash', 'claude-sonnet-4-6', 'claude-opus-4-6-thinking'])],
};
