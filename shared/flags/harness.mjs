// Harness, tier, channel, native and plugin flags: append new definitions here (docs/shared-files.md "Feature flags").
import { kill } from './helpers.mjs';
import { ACP_CATALOG, ACP_IDS } from '../harnessCatalog.mjs';

/** Key prefixes this file owns (tests/flagDomains.invariant.test.ts: every flag sits in the file of its longest prefix). */
export const PREFIXES = ['harness', 'tier', 'channel', 'native', 'codex', 'plugins', 'mcp'];

export const DEFS = [
  kill('harness.codex.enabled', 'Codex chats'),
  kill('mcp.apps', 'interactive cards from MCP servers (MCP Apps): off draws none, declares nothing to a server and saves nothing'),
  kill('harness.claude.enabled', 'Claude Code chats'),
  kill('tier.basic.enabled', 'the basic (ACP) harness tier'),
  ...ACP_IDS.map((id) =>
    kill(`harness.acp.${id}.enabled`, `the ${ACP_CATALOG[id].label} basic harness`, { default: ACP_CATALOG[id].enabled }),
  ),
  kill('channel.claude.sdkMcp', "MoPilot's tools reach Claude Code over the SDK's in-process MCP"),
  kill('channel.codex.threadConfigMcp', "MoPilot's tools reach Codex through the thread's MCP config"),
  kill('channel.acp.sessionMcp', "MoPilot's tools reach a basic harness through the ACP session's MCP servers"),
  kill('plugins.claude', "MoPilot's plugin store delivered to Claude Code (electron/plugins/delivery.cjs)"),
  kill('plugins.codex', "MoPilot's plugin store delivered to Codex (electron/plugins/delivery.cjs)"),
  kill('plugins.acp', "MoPilot's plugin store delivered to basic harnesses (electron/plugins/delivery.cjs)"),
  kill('codex.disableUserNodeRepl', "Codex threads start without the user's own node_repl tool"),
  kill('native.codex.enabled', "Codex threads load the vendor's own browser and computer-use plugin (unified-computer-use)"),
  kill(
    'native.codex.inAppBrowser',
    'on a native Codex thread, the Browser plugin\'s in-app browser ("iab") is MoPilot\'s pane (iabBackend.cjs)',
  ),
  kill('native.claude.chrome', 'Claude Code sessions on a claude.ai subscription use the vendor-native Claude in Chrome'),
  kill(
    'native.claude.artifacts',
    'Claude Code sessions get its Artifact tool (publishing to claude.ai) unless the user turned it off (electron/harness/claude/artifacts.cjs)',
  ),
  kill(
    'codex.browser.chromeExtension',
    "native Codex threads drive the user's Chrome through MoPilot's own extension wherever the build ships it (browser/chromeControl.cjs codexChromeOn); off, they use the vendor's own Chrome (the ChatGPT extension)",
  ),
  kill(
    'harness.opencode.native',
    "opencode 2.x chats run on MoPilot's own `opencode serve` per chat (electron/harness/opencode/native): real rewind with file restore, branch, the turn's changes and its to-do plan; off, or when the server doesn't start, they run over ACP",
  ),
];
