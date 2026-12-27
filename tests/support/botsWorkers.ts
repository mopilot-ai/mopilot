// A bots world, a real orchestrator over the same chat records, and the tools of both, for the tests of a bot's workers.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { botsWorld } from './botsWorld.ts';
import { orchestration } from './orchestration-harness.ts';

const require = createRequire(import.meta.url);
const { registerMollyTools } = require('../../electron/molly/tools.cjs');
const { createWorkers } = require('../../electron/molly/workers.cjs');
const { createChildOptions } = require('../../electron/session/orchestration/childSetup.cjs');
const { Registry } = require('../../electron/capabilities/contract/registry.cjs');

export const dir = (name: string) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `bots-workers-${name}-`)));

/** A bots world, a real orchestrator over the same chat records, and the tools of both, for one bot with an open item. */
export async function setup(over: { projects?: any[]; worktree?: any; linking?: () => void } = {}) {
  const w = botsWorld();
  const shop = dir('shop');
  const projects = over.projects ?? [{ name: 'Shop', path: shop }];
  const bot = w.service.createBot({ name: 'Molly', purpose: 'Keep the shop working' });
  const { chatId: home } = await w.service.openChat(bot.id, 'home');
  const made: any[] = [];
  const folders = new Map<string, any>();
  let n = 0;
  const startAs = (kind: string) => (cwd: string, worktreeOf: string | null, options: any) => {
    const id = `worker-${++n}`;
    w.records.set(id, { segments: [{ kind, nativeId: id }], updatedAt: w.now(), meta: { ...options.meta } });
    folders.set(id, { cwd, worktreeOf });
    made.push({ id, cwd, worktreeOf, options });
    return id;
  };
  const starter = {
    newWorktree: async (cwd: string) => over.worktree ?? { path: `${cwd}-wt` },
    startCodex: startAs('codex'),
    startClaude: startAs('claude'),
    startAcp: (_basic: string, cwd: string, worktreeOf: string | null, options: any) => startAs('acp')(cwd, worktreeOf, options),
    retainWorktree: () => undefined,
    discardWorktree: async () => undefined,
  };
  const chats = { records: w.records, isDeleted: (id: string) => w.deleted.has(id) };
  const h = orchestration({
    deps: {
      chats,
      starter,
      projectOf: async (id: string) => folders.get(id)?.cwd ?? '/never-the-bots-home',
      worktreeInfo: (cwd: string) => (cwd.endsWith('-wt') ? { branch: 'bot/fix' } : null),
      workerStarted: (parentId: string, chatId: string, item: number) => {
        over.linking?.();
        w.service.linkWorker(parentId, chatId, item);
      },
    },
  });
  const live = { molly: w.service, controller: h.controller, chats, prefs: () => ({}) };
  // the orchestrator is made before its child options need `live`
  h.orch.o.childOptions = createChildOptions({ live, prefs: () => ({ permission: 'default' }) });
  const workers = createWorkers({ service: w.service, orchestrator: () => h.orch, projects: () => projects });
  const registry = new Registry();
  registerMollyTools(registry, { service: w.service, owner: (ctx: any) => ctx.chatId, workers });
  const item = w.service.addItem(bot.id, { title: 'Fix the cart', doneMeans: 'checkout works', status: 'planned' });
  const call = async (chatId: string, name: string, args: any) => {
    const r = await registry.invoke(chatId, 's', name, args);
    const text = (r.content ?? []).map((c: any) => c.text ?? '').join('') + (r.error?.message ?? '');
    return { ok: r.ok, text, json: r.ok ? JSON.parse(text) : null, code: r.error?.code };
  };
  return { w, h, bot, home, shop, item, made, folders, call, registry, workers, projects };
}
