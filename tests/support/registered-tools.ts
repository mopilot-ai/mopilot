// Every tool the app registers, collected by booting its registrars and spec lists with stand-ins: the invariants that decide each tool for a kind of chat (MoMo's, a bot's request chat) read this list. tests/momoToolScope.test.ts fails when a file that registers tools isn't booted here.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
// the scan reads main's own source only
export const ELECTRON = fileURLToPath(new URL('../../electron/', import.meta.url));

/** A stand-in for any dependency: every property and call gives another one. */
const any = (): any =>
  new Proxy(() => undefined, {
    get: (_t, k) => (k === 'then' ? undefined : k === Symbol.toPrimitive ? () => '' : any()),
    apply: () => any(),
  });

/** The files that register tools, and how each is booted here (the name of what it registers comes back). */
export function registeredTools() {
  const names = new Set<string>();
  const registered = new Set<string>();
  const add = (n: string) => names.add(n);
  // servesChat: the per-chat visibility MoMo's tools refuse to register without
  const registry = {
    register: (tool: any) => {
      add(tool.name);
      // A booted registrar may delegate to another module. Discover actual registering callers instead of appending paths.
      for (const frame of (new Error().stack ?? '').split('\n')) {
        const start = frame.indexOf(ELECTRON);
        if (start < 0) continue;
        const file = frame.slice(start).replace(/:\d+:\d+\)?$/, '');
        if (file.endsWith('.cjs')) registered.add(`electron/${path.relative(ELECTRON, file)}`);
      }
      return () => undefined;
    },
    setApprover: () => undefined,
    servesChat: () => true,
  };
  const boot = (file: string, run: (r: any) => void) => {
    run(registry);
    return file;
  };
  const specs = (file: string, list: any) => {
    for (const s of Array.isArray(list) ? list : Object.entries(list).map(([name, v]: any) => ({ name, ...v }))) add(s.name);
    return file;
  };
  const r = (p: string) => require(path.join(ELECTRON, p.replace(/^electron\//, '')));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'momo-scope-'));
  const booted = [
    boot('electron/capabilities/tools/sessions.cjs', (g) =>
      r('electron/capabilities/tools/sessions.cjs').registerSessionTools(g, { orchestrator: any(), owner: any() }),
    ),
    boot('electron/capabilities/tools/sessionRead.cjs', (g) =>
      r('electron/capabilities/tools/sessionRead.cjs').registerSessionReadTools(g, { orchestrator: any(), owner: any(), host: any() }),
    ),
    boot('electron/capabilities/tools/sessionControl.cjs', (g) =>
      r('electron/capabilities/tools/sessionControl.cjs').registerSessionControlTools(g, {
        orchestrator: any(),
        owner: any(),
        host: any(),
      }),
    ),
    'electron/capabilities/tools/sessionKit.cjs', // registers the session tools above
    boot('electron/capabilities/contract/peerMessages.cjs', (g) =>
      r('electron/capabilities/contract/peerMessages.cjs').registerPeerTools(g, {
        service: any(),
        owner: any(),
        directory: any(),
        read: any(),
      }),
    ),
    boot('electron/capabilities/tools/chatList.cjs', (g) => r('electron/capabilities/tools/chatList.cjs').registerChatListTool(g, any())),
    boot('electron/capabilities/tools/sidebarTools.cjs', (g) =>
      r('electron/capabilities/tools/sidebarTools.cjs').registerSidebarTools(g, any()),
    ),
    boot('electron/capabilities/tools/settingsTools.cjs', (g) =>
      r('electron/capabilities/tools/settingsTools.cjs').registerSettingsTools(g, any()),
    ),
    boot('electron/capabilities/tools/connectorTools.cjs', (g) =>
      r('electron/capabilities/tools/connectorTools.cjs').registerConnectorTools(g, any()),
    ),
    boot('electron/capabilities/tools/mcpRegistry.cjs', (g) =>
      r('electron/capabilities/tools/mcpRegistry.cjs').registerMcpRegistryTool(g, any()),
    ),
    boot('electron/capabilities/tools/paneTools.cjs', (g) =>
      r('electron/capabilities/tools/paneTools.cjs').registerPaneTools(g, {
        owner: any(),
        viewedBy: any(),
        windows: any(),
        projectOf: any(),
        approveTerminal: any(),
        ipcMain: any(),
      }),
    ),
    boot('electron/capabilities/tools/directoryTools.cjs', (g) =>
      r('electron/capabilities/tools/directoryTools.cjs').registerDirectoryTools(g, {
        owner: any(),
        sessionFolders: any(),
        grant: any(),
        ask: any(),
        pickFolder: any(),
        git: any(),
      }),
    ),
    boot('electron/capabilities/tools/hostActionTools.cjs', (g) =>
      r('electron/capabilities/tools/hostActionTools.cjs').registerHostActionTools(g, {
        owner: any(),
        sessionFolders: any(),
        ask: any(),
        editors: any(),
        preferredEditor: any(),
        reveal: any(),
        fileManager: 'Finder',
        keepAwake: any(),
        idleMinutes: 10,
      }),
    ),
    boot('electron/capabilities/tools/worktreeTools.cjs', (g) =>
      r('electron/capabilities/tools/worktreeTools.cjs').registerWorktreeTools(g, {
        owner: any(),
        storage: any(),
        sessionFolders: any(),
        ask: any(),
        git: any(),
        worktreeInfo: any(),
      }),
    ),
    boot('electron/capabilities/tools/linearTools.cjs', (g) =>
      r('electron/capabilities/tools/linearTools.cjs').registerLinearTools(g, { owner: any(), linear: any(), ask: any() }),
    ),
    boot('electron/capabilities/tools/jiraTools.cjs', (g) =>
      r('electron/capabilities/tools/jiraTools.cjs').registerJiraTools(g, { owner: any(), jira: any(), ask: any() }),
    ),
    'electron/capabilities/tools/hostToolKit.cjs', // helpers of the five above
    'electron/capabilities/tools/sessionFolders.cjs', // helpers of the five above
    'electron/app/hostToolsWiring.cjs', // registers the five above, at run time
    boot('electron/capabilities/tools/windowTools.cjs', (g) =>
      r('electron/capabilities/tools/windowTools.cjs').registerWindowTools(g, {
        owner: any(),
        journal: any(),
        viewedBy: any(),
        windows: any(),
        createWindow: any(),
        ipcMain: any(),
      }),
    ),
    boot('electron/capabilities/tools/remoteControl.cjs', (g) =>
      r('electron/capabilities/tools/remoteControl.cjs').registerRemoteControlTool(g, {
        owner: any(),
        journal: any(),
        refOf: any(),
        claude: any(),
      }),
    ),
    boot('electron/capabilities/tools/scheduledTasks.cjs', (g) =>
      r('electron/capabilities/tools/scheduledTasks.cjs').registerScheduledTaskTools(g, any()),
    ),
    boot('electron/capabilities/tools/pluginSkills.cjs', (g) =>
      r('electron/capabilities/tools/pluginSkills.cjs').registerPluginSkillTools(g, any()),
    ),
    boot('electron/capabilities/tools/simulatorTools.cjs', (g) =>
      r('electron/capabilities/tools/simulatorTools.cjs').registerSimulatorTools(g, { owner: () => null, prefs: () => undefined }),
    ),
    boot('electron/capabilities/tools/designTools.cjs', (g) =>
      r('electron/capabilities/tools/designTools.cjs').registerDesignTools(g, any()),
    ),
    boot('electron/capabilities/routines/routineTools.cjs', (g) =>
      r('electron/capabilities/routines/routineTools.cjs').registerRoutineTools(g, any()),
    ),
    boot('electron/molly/tools.cjs', (g) => r('electron/molly/tools.cjs').registerMollyTools(g, any())),
    boot('electron/momo/memoryTools.cjs', (g) => r('electron/momo/memoryTools.cjs').registerMemoryTools(g, any())),
    boot('electron/momo/loopTools.cjs', (g) => r('electron/momo/loopTools.cjs').registerLoopTools(g, any())),
    boot('electron/momo/suggestionTools.cjs', (g) => r('electron/momo/suggestionTools.cjs').registerSuggestionTools(g, any())),
    boot('electron/momo/historyTools.cjs', (g) => r('electron/momo/historyTools.cjs').registerHistoryTools(g, any())),
    boot('electron/momo/sources/tools.cjs', (g) => r('electron/momo/sources/tools.cjs').registerSourceTools(g, any())),
    boot('electron/momo/sources/writeTools.cjs', (g) => r('electron/momo/sources/writeTools.cjs').registerWriteTools(g, any())),
    boot('electron/momo/outputsTools.cjs', (g) => r('electron/momo/outputsTools.cjs').registerOutputsTools(g, any())),
    boot('electron/momo/draftTools.cjs', (g) => r('electron/momo/draftTools.cjs').registerDraftTools(g, any())),
    boot('electron/momo/debugAction.cjs', (g) => r('electron/momo/debugAction.cjs').registerMomoDebugAction(g, any())),
    boot('electron/momo/routineTools.cjs', (g) => r('electron/momo/routineTools.cjs').registerRoutineTools(g, any())),
    // a coding-side MCP server's tools, re-offered under momo_mcp_* names only for servers the user allowed (none here):
    // their names are a family toolTrust classes as MoMo's own (tests/momoMcpProxy.test.ts)
    boot('electron/momo/mcp/proxy.cjs', (g) => {
      const { McpProxy } = r('electron/momo/mcp/proxy.cjs');
      new McpProxy({ catalog: async () => [], allowlist: any(), allowed: () => true, decide: null, audit: null }).attach({
        registry: g,
        isMomoChat: () => true,
        owner: () => null,
      });
    }),
    // the MCP gateway's tools, under names made from the server and its tools: a ready server with one tool
    boot('electron/gateway/offer.cjs', (g) => {
      const { EventEmitter } = require('node:events');
      const { GatewayOffer } = r('electron/gateway/offer.cjs');
      const { gatewayTools } = r('electron/gateway/tools.cjs');
      const server = { key: '["stdio","x"]', name: 'x' };
      const tools = gatewayTools(server, [{ name: 'run', inputSchema: { type: 'object', properties: {} } }]);
      const upstreams = Object.assign(new EventEmitter(), {
        running: new Map([[server.key, {}]]),
        get: () => ({ status: 'ready', epoch: 1, server, tools }),
      });
      new GatewayOffer({ upstreams, registry: g, ask: async () => null, owner: () => null, visible: () => false });
    }),
    boot('electron/capabilities/browser/chromeTools.cjs', (g) =>
      // a real object: the registration spreads its dependencies, and a stand-in has no own keys to spread
      r('electron/capabilities/browser/chromeTools.cjs').registerChromeTools(g, { tabs: any(), grants: any() }),
    ),
    boot('electron/app/ipc/prMonitor.cjs', (g) =>
      r('electron/app/ipc/prMonitor.cjs').register(any(), {
        app: { getPath: () => tmp, once: () => undefined, on: () => undefined },
        live: { capabilities: g, controller: any() },
        run: any(),
        broadcastAll: any(),
        execWindows: any(),
        isFlagEnabled: () => true,
      }),
    ),
    'electron/app/ipc/prStack.cjs', // registered by prMonitor.cjs above
    'electron/capabilities/tools/designToolSpecs.cjs', // registered by designTools.cjs above
    specs('electron/capabilities/tools/computerSpecs.cjs', [
      ...r('electron/capabilities/tools/computerSpecs.cjs').SPECS,
      ...r('electron/capabilities/tools/computerSpecs.cjs').VISION_SPECS,
    ]),
    specs('electron/capabilities/tools/desktopSpecs.cjs', r('electron/capabilities/tools/desktopSpecs.cjs').SPECS),
    specs('electron/capabilities/tools/appScopedSpecs.cjs', r('electron/capabilities/tools/appScopedSpecs.cjs').SPECS),
    specs('electron/capabilities/tools/appScopedScript.cjs', r('electron/capabilities/tools/appScopedScript.cjs').SCRIPT_SPECS),
    specs('electron/capabilities/browser/hostToolSpecs.cjs', r('electron/capabilities/browser/hostToolSpecs.cjs').SPECS),
    // the deferred devtools group, merged into the browser_* tools (hostTools.cjs)
    specs('electron/capabilities/browser/devtools/tools.cjs', r('electron/capabilities/browser/devtools/tools.cjs').DEVTOOLS_SPECS),
    specs('electron/capabilities/browser/devPreview/tools.cjs', r('electron/capabilities/browser/devPreview/tools.cjs').SPECS),
    specs('electron/computerAccess/client.cjs', r('electron/computerAccess/client.cjs').SPECS),
    specs(
      'electron/capabilities/browser/tools.cjs',
      r('electron/capabilities/browser/tools.cjs').panelBrowserTools({ panel: any(), grants: any(), enabled: () => true }),
    ),
    specs('electron/capabilities/tools/debug.cjs', [r('electron/capabilities/tools/debug.cjs').echo]),
    // these register the lists above, at run time
    'electron/app/agentTools.cjs',
    'electron/app/browserTools.cjs',
    'electron/capabilities/browser/control.cjs',
    'electron/capabilities/browser/hostTools.cjs',
    'electron/capabilities/computerUse.cjs',
  ];
  fs.rmSync(tmp, { recursive: true, force: true });
  return { names, booted: [...booted, ...registered] };
}
