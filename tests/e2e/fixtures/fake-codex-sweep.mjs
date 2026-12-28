#!/usr/bin/env node
// The fake Codex with what a Codex that has hooks, a git marketplace, OAuth MCP servers, a shared plugin and a reset card answers:
// a relay in front of fake-codex.mjs that answers those requests itself, in the app-server protocol's shapes
// (src/protocol/v2), and passes everything else through. Loaded by codex-sweep-hook.cjs.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const fake = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fake-codex.mjs');
const args = process.argv.slice(2);
const child = spawn(process.execPath, [fake, ...args], { stdio: ['pipe', 'pipe', 'inherit'] });
child.on('exit', (code) => process.exit(code ?? 1));
if (args[0] !== 'app-server') {
  child.stdout.pipe(process.stdout);
} else {
  relay();
}

function relay() {
  const LOG = process.env.FAKE_CODEX_LOG;
  const home = process.env.CODEX_HOME;
  const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
  const market = path.join(home, '.tmp', 'marketplaces', 'team-tools', '.agents', 'plugins', 'marketplace.json');
  // more than the catalog's Installed section shows at once
  const teamPlugins = Array.from({ length: 7 }, (_, i) => ({
    id: `team-${i + 1}@team-tools`,
    name: `team-${i + 1}`,
    installed: true,
    enabled: true,
    interface: { displayName: `Team tool ${i + 1}`, shortDescription: 'From the team', category: 'Productivity' },
  }));
  const signedIn = new Set(['tracker']);
  // the redemptions asked for, in any of this login's processes; the first one's answer settles nothing
  const redemptions = () => fs.readFileSync(LOG, 'utf8').split('"method":"account/rateLimitResetCredit/consume"').length - 1;
  // MoPilot's marketplace is refused while this file stands
  const refused = path.join(home, 'fake-marketplace-refused');
  let removed = false;
  let upgrades = 0;

  const hook = (key, eventName, pluginId, more) => ({
    key,
    eventName,
    matcher: null,
    timeoutSec: 60,
    statusMessage: null,
    additionalContextLimit: null,
    sourcePath: path.join(home, 'config.toml'),
    source: pluginId ? 'plugin' : 'user',
    pluginId,
    displayOrder: 0,
    enabled: true,
    isManaged: false,
    currentHash: key,
    trustStatus: 'trusted',
    handlerType: 'command',
    async: false,
    ...more,
  });

  const answers = {
    'hooks/list': (p) => ({
      data: (p.cwds ?? []).map((cwd) => ({
        cwd,
        hooks: [
          hook('a', 'preToolUse', null, { command: 'echo from-config', matcher: 'shell' }),
          hook('b', 'postToolUse', 'notes-helper@openai-curated', { command: 'echo from-plugin' }),
        ],
        warnings: [],
        errors: [],
      })),
    }),
    'marketplace/upgrade': (p) => {
      upgrades += 1;
      return {
        selectedMarketplaces: [p.marketplaceName],
        upgradedRoots: upgrades === 1 ? [path.dirname(market)] : [],
        errors: upgrades === 3 ? [{ marketplaceName: p.marketplaceName, message: 'git fetch failed' }] : [],
      };
    },
    'marketplace/remove': (p) => {
      removed = true;
      return { marketplaceName: p.marketplaceName, installedRoot: null };
    },
    'account/rateLimitResetCredit/consume': () => ({ outcome: redemptions() > 1 ? 'reset' : 'pending' }),
    'mcpServer/oauth/login': (p) => ({ authorizationUrl: `https://auth.example.test/authorize?server=${p.name}` }),
    'plugin/read': (p) => ({
      plugin: {
        marketplaceName: 'openai-curated',
        marketplacePath: p.marketplacePath ?? null,
        summary: {
          id: 'notes-helper@openai-curated',
          name: p.pluginName,
          interface: {
            displayName: 'Notes Helper',
            shortDescription: 'Keeps your notes tidy',
            developerName: 'Example',
            category: 'Productivity',
            capabilities: [],
            websiteUrl: 'https://notes.example.test/',
            privacyPolicyUrl: 'https://notes.example.test/privacy',
            termsOfServiceUrl: 'https://notes.example.test/terms',
          },
        },
        shareUrl: 'https://chatgpt.example.test/plugins/share/notes-helper',
        description: null,
        skills: [],
        hooks: [],
        apps: [],
        appTemplates: [],
        mcpServers: [],
        scheduledTasks: null,
      },
    }),
  };

  // what the fake answers, with this relay's marketplace and sign-in states laid over it
  const patches = {
    'plugin/list': (result) => ({
      ...result,
      marketplaces: [
        ...result.marketplaces,
        ...(removed ? [] : [{ name: 'team-tools', path: market, interface: { displayName: 'Team Tools' }, plugins: teamPlugins }]),
      ],
    }),
    'account/rateLimits/read': (result) => {
      const used = redemptions() > 1;
      const card = { id: 'card-1', title: 'Full reset', description: 'One free reset', expiresAt: 4e9, resetType: 'codexRateLimits' };
      const credits = [{ ...card, status: used ? 'redeemed' : 'available' }];
      return { ...result, rateLimitResetCredits: { availableCount: used ? 0 : 1, credits } };
    },
    'mcpServerStatus/list': (result) => ({
      ...result,
      data: [...result.data, { name: 'tracker', pluginId: 'tracker@openai-curated' }].map((server) => ({
        pluginId: null,
        tools: {},
        resources: [],
        resourceTemplates: [],
        ...server,
        authStatus: signedIn.has(server.name) ? 'oAuth' : 'notLoggedIn',
      })),
    }),
  };

  const pending = new Map();
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    const message = JSON.parse(line);
    if (message.id === 'sweep-seed') return;
    const patch = message.method == null && pending.get(message.id);
    if (!patch) return void process.stdout.write(`${line}\n`);
    pending.delete(message.id);
    send(message.result ? { ...message, result: patch(message.result) } : message);
  });

  const input = readline.createInterface({ input: process.stdin });
  input.on('line', (line) => {
    if (!line.trim()) return;
    const message = JSON.parse(line);
    const answer = message.id != null && answers[message.method];
    if (answer) {
      const params = message.params ?? {};
      fs.appendFileSync(LOG, `${JSON.stringify({ at: Date.now(), id: message.id, method: message.method, params })}\n`);
      return send({ id: message.id, result: answer(params) });
    }
    if (message.method === 'marketplace/add' && fs.existsSync(refused)) {
      fs.appendFileSync(LOG, `${JSON.stringify({ at: Date.now(), id: message.id, method: message.method, params: message.params })}\n`);
      return send({ id: message.id, error: { code: -32000, message: 'config.toml is locked' } });
    }
    if (message.id != null && patches[message.method]) pending.set(message.id, patches[message.method]);
    child.stdin.write(`${line}\n`);
    // an MCP server with a URL in config.toml, which the fake keeps as it keeps what Settings writes
    if (message.method === 'initialize') {
      const params = { keyPath: 'mcp_servers."docs"', value: { url: 'https://mcp.example.test/mcp' }, mergeStrategy: 'replace' };
      child.stdin.write(`${JSON.stringify({ id: 'sweep-seed', method: 'config/value/write', params })}\n`);
    }
  });
  input.on('close', () => child.stdin.end());

  // a sign-in finished in the browser: the spec writes the server's name to this file
  const done = `${LOG}.oauth-done`;
  setInterval(() => {
    if (!fs.existsSync(done)) return;
    const name = fs.readFileSync(done, 'utf8');
    fs.rmSync(done);
    signedIn.add(name);
    send({ method: 'mcpServer/oauthLogin/completed', params: { name, success: true } });
  }, 100);
}
