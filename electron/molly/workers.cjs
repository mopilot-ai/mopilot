// A bot's workers: the one tool that starts them (bot_worker_start) in the project the owner means, the folders the owner named to a bot in their own words, and the mark that makes every chat started from a bot's own chat the bot's own. The start itself is the ordinary linked-session path (session/orchestration); this file only picks the folder, writes the brief and tags the result.

const nodePath = require('node:path');
const nodeOs = require('node:os');
const { botChatMeta, botOfMeta, botRoleOf, botItemOf } = require('../../shared/molly/chat.mjs');
const { withoutBotBlock } = require('../../shared/molly/context.mjs');
const { botSettings, FOLDERS_MAX } = require('../../shared/molly/settings.mjs');
const { CLOSED_STATUSES, cleanLine } = require('../../shared/molly/items.mjs');

/** The most project names a refusal lists. */
const NAMES_SHOWN = 20;
/** The chats of a bot whose children are the bot's workers (and whose typed words can name a folder). */
const MARKING = ['home', 'side', 'group', 'worker'];

const refuse = (code, message) => Object.assign(new Error(message), { code });
const text = (v, max) => (typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : null);

/**
 * The meta a chat started from chat `parentId` gets, or null: only the own chats of a bot (home, side, group, worker) make
 * the bot's workers, and only while Bots are on. A worker's own child keeps its item.
 * @param {{ enabled: () => boolean, chats: any }} o
 */
function workerMetaOf({ enabled, chats }, parentId, item = null) {
  if (!enabled()) return null;
  const meta = chats.records?.get(parentId)?.meta;
  const botId = botOfMeta(meta);
  const role = botRoleOf(meta);
  if (!botId || !MARKING.includes(String(role))) return null;
  return botChatMeta({ botId, role: 'worker', item: Number.isSafeInteger(item) ? item : role === 'worker' ? botItemOf(meta) : null });
}

/**
 * The parts of the service that belong here: the mark, the link of a new worker to its item, a bot's home, and the
 * folders its owner named to it in their own words (kept in its settings, at most FOLDERS_MAX).
 * @param {{ enabled: () => boolean, chats: any, linkItem: (botId: string, n: number, kind: string, ref: string) => any, homeOf: (bot: any) => string,
 *           requireBot: (id: string) => any, setSettings: (botId: string, patch: object) => any, fsOps: any, home?: string }} o
 */
function workerParts({ enabled, chats, linkItem, homeOf, requireBot, setSettings, fsOps, home = nodeOs.homedir() }) {
  const real = (p) => {
    try {
      return fsOps.realpathSync(p);
    } catch {
      return null;
    }
  };
  const isDir = (p) => {
    try {
      return fsOps.statSync(p).isDirectory();
    } catch {
      return false;
    }
  };
  const expand = (p) => (p === '~' ? home : p.startsWith('~/') ? nodePath.join(home, p.slice(2)) : p);
  const namedBy = (botId) => botSettings(requireBot(botId).settings).folders;
  // by the file's identity, so another spelling (case, a link) is the same folder
  const idOf = (p) => {
    try {
      const s = fsOps.statSync(p);
      return `${s.dev}:${s.ino}`;
    } catch {
      return p;
    }
  };
  /** The disk root, the home folder and what holds it: a lone `~` or `/` in a sentence, never a folder to hand a bot. */
  const tooWide = (dir) => {
    const id = idOf(dir);
    let p = real(home) ?? home;
    while (idOf(p) !== id && p !== nodePath.dirname(p)) p = nodePath.dirname(p);
    return idOf(p) === id;
  };

  /** Existing directories written as an absolute or ~ path in `words`, as real paths. */
  function foldersIn(words) {
    const found = [];
    for (const m of String(words).matchAll(/(?:^|[\s"'`(<[])((?:~|\/)[^\s"'`<>()[\],;]*)/g)) {
      let candidate = m[1].replace(/[.:!?]+$/, '');
      if (candidate.length > 1) candidate = candidate.replace(/\/+$/, '');
      const dir = candidate && real(expand(candidate));
      if (dir && isDir(dir) && !tooWide(dir) && !found.includes(dir)) found.push(dir);
    }
    return found;
  }

  return {
    workerTools: { real, isDir, expand, namedBy, foldersIn },
    itemOfChat: (chatId) => botItemOf(chats.records?.get(chatId)?.meta),
    workerMeta: (parentId, item) => workerMetaOf({ enabled, chats }, parentId, item),
    homeOf: (botId) => homeOf(requireBot(botId)),
    /** The owner's words (never the bot's own, a tool result or a peer's): a folder in them is one the owner named to this bot. */
    noteWords(botId, words) {
      if (!enabled() || typeof words !== 'string') return;
      const named = foldersIn(withoutBotBlock(words));
      if (!named.length) return;
      const had = namedBy(botId);
      const next = [...had.filter((f) => !named.includes(f)), ...named].slice(-FOLDERS_MAX);
      if (next.length !== had.length || next.some((f, i) => f !== had[i])) setSettings(botId, { folders: next });
    },
    /** A worker started for item `number` is linked to it at once; a chat that is not a worker of that bot is left alone. */
    linkWorker(parentId, chatId, number) {
      const botId = botOfMeta(chats.records?.get(parentId)?.meta);
      if (!botId || !enabled() || botOfMeta(chats.records?.get(chatId)?.meta) !== botId) return null;
      return linkItem(botId, number, 'session', chatId);
    },
    /** An item linked to the bot's own worker chat is that worker's item. */
    markWorkerItem(botId, number, chatId) {
      const meta = chats.records?.get(chatId)?.meta;
      if (botOfMeta(meta) !== botId || botRoleOf(meta) !== 'worker' || botItemOf(meta) === number) return false;
      return chats.patchMeta(chatId, { botItem: number }) !== false;
    },
  };
}

/**
 * @param {{ service: any, orchestrator: () => any, projects: () => { name?: string, path: string }[] }} o `service`: the Molly service (with workerParts)
 */
function createWorkers({ service, orchestrator, projects }) {
  const { real, isDir, expand } = service.workerTools;
  const folders = (botId) => service.workerTools.namedBy(botId);

  /**
   * A controller beforeDispatch step: a message a person typed into one of a bot's own chats. Only a composer marks what
   * was typed (`opts.typed`: true for the whole text, or the typed part alone): a send with `human` only may carry an
   * agent's words (a question's title, a suggestion's, an option the person clicked), which name no folder.
   */
  function dispatching({ chatId, item }) {
    const botId = service.botOfChat(chatId);
    if (!botId || !MARKING.includes(String(service.roleOfChat(chatId)))) return;
    // not what the owner said on an item: that is the bot's own item title and question around their words (ownerSays.cjs)
    if (item?.opts?.human !== true || item.peer || item.opts.prefix || item.viaItem) return;
    const { typed } = item.opts;
    if (typed === true) service.noteWords(botId, item.text);
    else if (typeof typed === 'string') service.noteWords(botId, typed);
  }

  /** The cards of this bot's chats that still offer a worker for item `number`: the start below takes their place. */
  function cardsFor(orch, botId, number) {
    const open = Object.entries(orch.journal.data.proposals).filter(
      ([, p]) => p.status === 'open' && p.args.botItem === number && service.botOfChat(p.parentId) === botId,
    );
    for (const [id, p] of open) orch.dismiss(p.parentId, { task_id: id });
    return () => {
      orch.journal.change((d) => {
        for (const [id] of open) if (d.proposals[id]) d.proposals[id].status = 'open';
      });
    };
  }

  /** What the bot is told of a worker that was started. */
  function started(orch, out, { title, number, project }) {
    return {
      status: out.status,
      chat_id: out.chat_id,
      title,
      name: out.name,
      folder: out.folder,
      branch: out.worktree ? (orch.o.worktreeInfo(out.folder)?.branch ?? null) : null,
      // `worktree` and `project` are what the chat's session card reads (src/lib/sessionToolCall.ts)
      worktree: out.worktree === true,
      ...(!out.worktree && project ? { project } : {}),
      item: number,
      ...(out.error ? { error: out.error } : {}),
      next: `Worker ${out.name} is linked to item #${number}. End your turn: its report arrives here as a message. Do not poll it.`,
    };
  }

  /** bot_worker_start with only a proposal_id: an open card of this chat (a restart after a usage limit), on the owner's word. */
  async function startCard(orch, botId, chatId, id) {
    const p = orch.journal.proposal(id);
    if (!p || p.parentId !== chatId) throw refuse('not_found', `No proposal ${id} from this chat.`);
    const out = await orch.start(chatId, { proposal_id: id });
    const number = p.args.botItem;
    const item = number ? service.item(botId, number) : null;
    return started(orch, out, { title: p.args.title, number: item?.number ?? null, project: null });
  }

  const asked = (names) => {
    const shown = names.slice(0, NAMES_SHOWN).join(', ');
    return names.length
      ? `Your owner's projects: ${shown}${names.length > NAMES_SHOWN ? ` and ${names.length - NAMES_SHOWN} more` : ''}. `
      : '';
  };

  /** Where a worker works: the home folder, one of the owner's projects, or a folder the owner named to this bot. */
  function placeOf(botId, project) {
    const given = text(project, 500);
    if (!given) return { folder: service.homeOf(botId), project: null, home: true };
    const list = projects().filter((p) => p && typeof p.path === 'string');
    const named = (p) => (typeof p.name === 'string' && p.name.trim() ? p.name.trim() : nodePath.basename(p.path));
    const ask = `${asked(list.map(named))}Ask your owner which one to use, or for the folder.`;
    if (given.startsWith('/') || given.startsWith('~')) {
      const dir = real(expand(given));
      if (!dir || !isDir(dir)) throw refuse('no_folder', `${given} is not a folder here. ${ask}`);
      const known = list.find((p) => real(p.path) === dir);
      if (known) return { folder: dir, project: named(known), home: false };
      if (folders(botId).some((f) => real(f) === dir)) return { folder: dir, project: nodePath.basename(dir), home: false };
      throw refuse('unknown_folder', `${given} is not one of your owner's projects, and they have not named it to you. ${ask}`);
    }
    const hits = list.filter((p) => named(p).toLowerCase() === given.toLowerCase());
    if (hits.length > 1)
      throw refuse(
        'ambiguous_project',
        `"${given}" fits two projects: ${hits.map((p) => p.path).join(' and ')}. Pass the folder of the one you mean.`,
      );
    if (!hits.length) throw refuse('unknown_project', `"${given}" is not one of your owner's projects. ${ask}`);
    const dir = real(hits[0].path);
    if (!dir || !isDir(dir)) throw refuse('no_folder', `The folder of "${given}" is not there any more. ${ask}`);
    return { folder: dir, project: named(hits[0]), home: false };
  }

  /** Words that our own full stop follows: theirs goes, so it never reads twice. */
  const bare = (text) => text.trim().replace(/[.\s]+$/, '');

  /** The background a worker is given, written from what the app knows so no length rule ever refuses a first try. */
  function backgroundOf(bot, item, place, given) {
    const done = item.doneMeans ? `\nDone means: ${item.doneMeans}` : '';
    const where = place.project ? `the project ${place.project} (${place.folder})` : `the home folder of ${bot.name} (${place.folder})`;
    const own = given ? `\n\nFrom ${bot.name}:\n${given}` : '';
    return `You are a worker of ${bot.name}, a bot${bot.purpose ? ` for: ${bare(bot.purpose)}` : ''}. This is item #${item.number}: ${bare(item.title)}.${done}\nYou work in ${where}.${own}`;
  }

  /** bot_worker_start: the folder and brief, then the ordinary linked-session start. */
  async function start(args, botId, chatId) {
    const orch = orchestrator();
    if (!orch) throw refuse('unavailable', 'Starting workers is not available here yet.');
    if (args.proposal_id !== undefined) return startCard(orch, botId, chatId, String(args.proposal_id));
    if (args.item === undefined) throw refuse('invalid_task', 'Pass item: the number of an open item.');
    const bot = service.bot(botId);
    const item = service.item(botId, args.item);
    if (!item) throw refuse('not_found', `No item #${args.item}. Open one with bot_item_add first.`);
    if (CLOSED_STATUSES.includes(item.status)) throw refuse('item_closed', `Item #${item.number} is closed. Open a new item for new work.`);
    const task = text(args.task, 30000);
    if (!task) throw refuse('invalid_task', 'task is the brief: what to do, where in the project and what done looks like.');
    const place = placeOf(botId, args.project);
    const title = cleanLine(args.title, 120) || item.title;
    const own = orch.mayStart(chatId);
    const raw = {
      title,
      prompt: task,
      background: backgroundOf(bot, item, place, text(args.background, 20000)),
      initiation: own ? 'user_asked' : 'own_initiative',
      context: 'fresh',
      // the home folder is no repository and no project's: the workers there share it
      use_worktree: place.home ? false : typeof args.use_worktree === 'boolean' ? args.use_worktree : undefined,
      ...Object.fromEntries(
        [
          ['harness', args.harness],
          ['model', args.model],
          ['effort', args.effort],
          ['permission_mode', args.permission_mode],
        ].filter(([, v]) => typeof v === 'string' && v),
      ),
    };
    // the owner's yes in chat answers a card still open for this item: left open it would start a second worker
    const restore = own ? cardsFor(orch, botId, item.number) : null;
    let out;
    try {
      out = await orch.start(chatId, raw, { place: { folder: place.folder, item: item.number, share: place.home } });
    } catch (error) {
      restore?.();
      throw error;
    }
    if (out.status === 'proposed')
      return {
        status: 'proposed',
        task_id: out.task_id,
        title,
        folder: place.folder,
        next: 'No owner message began this turn, so a card in this chat asks your owner to start the worker; it starts in that folder and is linked to the item when they do. End your turn.',
      };
    return started(orch, out, { title, number: item.number, project: place.project });
  }

  return { start, dispatching };
}

module.exports = { createWorkers, workerParts, workerMetaOf, NAMES_SHOWN };
