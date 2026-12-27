// Native-session preparation and activation for stable-chat switches on every harness family.
const crypto = require('node:crypto');
const { latestAcpSessionRecords } = require('../../shared/acpSessionRecords.mjs');
const { selectValues } = require('../../shared/acpMode.mjs');
const { parseKind } = require('../../shared/harnessKind.mjs');
const { HARNESS_LABEL, SUMMARY_PROMPT } = require('../../shared/handoff.mjs');
const { autoModeOf } = require('../../shared/autoRoute.mjs');
const { segmentKey } = require('../platform/segmentOwner.cjs');
const { noteIgnored } = require('../ignored.cjs');
const { ISOLATED_THREAD } = require('../harness/codexIsolation.cjs');
const { forkAt } = require('../harness/acp/nativeFork.cjs');

const ADAPTERS = {
  codex: {
    turns: (r, _chatId, seg, _cwd, failed, hadTurns) => r.codexTurns(seg.nativeId, failed, hadTurns),
    cwd: async (r, ref) => {
      await r.codex.ensureResumed(ref.id).catch((error) => noteIgnored('resume the Codex thread to find its folder', error));
      return r.codex.cwdOf(ref.id) ?? (await r.fromRollout(ref.id))?.cwd ?? null;
    },
    summarize: (r, _chatId, ref) => r.codex.summarize(ref.id, SUMMARY_PROMPT),
    // `config.permission`: the chat's own, given by a move, which carries no row onto the thread afterwards
    start: async (r, cwd, model, claim, chatId, _kind, config) => {
      const prefs = r.prefs();
      const isolated = r.isolated(chatId) ? { [ISOLATED_THREAD]: true } : {};
      // a chat in Auto runs its thread on the plan login; a kept-apart chat never does (harness/codex.cjs threadProvider)
      const auto = !r.isolated(chatId) && autoModeOf(r.chats?.record?.(chatId)?.meta?.config) ? { autoChat: true } : {};
      const started = await r.codex.startThread(
        { ...isolated, ...auto, cwd, model, ...r.permissionParams(config?.permission ?? prefs.permission), serviceTier: prefs.serviceTier },
        { onThread: claim },
      );
      return { nativeId: started.thread.id, fresh: false };
    },
  },
  claude: {
    turns: (r, chatId, seg, cwd, failed) => r.claudeTurns(chatId, seg.nativeId, cwd, failed),
    cwd: async (r, ref) => r.claude.cwdOf(ref),
    summarize: (r, chatId, ref, cwd) =>
      r.claude.summarize(ref.id, cwd, SUMMARY_PROMPT, r.prefs().claudeBin, r.claude.accountOf(chatId), chatId),
    start: async (r, cwd, _model, claim) => {
      const nativeId = crypto.randomUUID();
      claim(segmentKey('claude', nativeId));
      r.claude.registerSession(segmentKey('claude', nativeId), { cwd });
      return { nativeId, fresh: true };
    },
  },
  acp: {
    turns: (r, _chatId, seg, cwd, failed) => r.acpTurns(seg, cwd, failed),
    cwd: async (r, ref) => r.acpHost.chats.get(ref.key)?.cwd ?? (await r.acpHost.history(ref.key)).find((x) => x.t === 'session')?.cwd,
    // Generic ACP has no isolated summarization fork; the UI offers transcript handoff instead.
    summarize: null,
    // a fork of the session at one of its turns, where its agent can (harness/acp/nativeFork.cjs); null where it can't
    fork: (r, ref, cut) => forkAt(r.acpHost, ref.key, cut),
    start: (r, cwd, _model, claim, chatId, kind, config) => prepareAcp(r, kind, crypto.randomUUID(), cwd, claim, chatId, config),
    resume: (r, seg, cwd, claim, chatId, config) => prepareAcp(r, seg.kind, seg.nativeId, cwd, claim, chatId, config),
    activate: (r, prepared) => {
      const chat = prepared.chat;
      // session/new answers before the segment commits; publish its options (and which are Automatic) again under the committed owner.
      r.acpHost.emitEvent({
        key: chat.key,
        kind: 'session',
        switched: true,
        sessionId: chat.sessionId,
        fresh: false,
        caps: chat.agent.caps,
        anchors: r.acpQuirks.describe(chat.harness)?.anchors ?? {},
        ...chat.state,
      });
      // the session event names the options; which of them the chat leaves Automatic follows (acp/settings.cjs announceSession)
      r.acpHost.emitEvent({ key: chat.key, kind: 'state', state: { automatic: chat.state?.automatic ?? [] } });
    },
  },
};

async function prepareAcp(r, kind, nativeId, cwd, claim, chatId, config) {
  const key = segmentKey(kind, nativeId);
  claim(key);
  const chat = await r.acpHost.ensure(key, { cwd, chatId });
  if (config) await configure(r, kind, chat, config);
  // A prepared replacement can outlive a refused segment write or a restart. Its durable session record
  // does not establish conversation ownership until a prompt completed after it. Keep sending full context
  // until then, even when ensure now returns that replacement as a live or successfully loaded session.
  const records = await r.acpHost.history(key);
  let context = false;
  for (const record of latestAcpSessionRecords(records)) {
    if (record.t === 'end' && record.stopReason === 'end_turn' && !record.error) context = true;
  }
  return { nativeId, fresh: false, needsContext: !context, chat };
}

/**
 * The config values (its model) picked with a switch, set on the session just opened, new or reopened, after its own
 * settings: setConfigOption records each in the transcript, so a later reopen keeps it. One the agent refuses is said by
 * its name, and the switch goes on with the agent's own value.
 */
async function configure(r, kind, chat, config) {
  const missed = [];
  const modelIds = new Set((chat.state?.configOptions ?? []).filter((o) => o.category === 'model').map((o) => o.id));
  const entries = Object.entries(config).sort(([a], [b]) => Number(modelIds.has(b)) - Number(modelIds.has(a)));
  for (const [configId, value] of entries) {
    // an option the session doesn't declare (one picked for another harness, or an agent that lists its models only in the older
    // `models` shape) is not sent: the agent would refuse it, or take and record a setting it doesn't have
    if (!chat.state?.configOptions?.some((o) => o.id === configId)) {
      missed.push(String(value));
      continue;
    }
    try {
      await r.acpHost.setConfigOption(chat.key, configId, value);
    } catch (error) {
      noteIgnored('set the model picked with a switch on the basic session', error);
      const opt = chat.state?.configOptions?.find((o) => o.id === configId);
      missed.push(selectValues(opt).find((v) => v.value === value)?.name ?? String(value));
    }
  }
  if (missed.length) r.toast('error', `${r.label(kind)} didn't take ${missed.join(', ')}; it keeps its own`);
}

/** Unknown or malformed kinds never become valid switch destinations. */
function switchAdapter(kind) {
  const parsed = parseKind(kind);
  if (!parsed || parsed.basic === '' || String(kind).split(':').length > 2) return null;
  return ADAPTERS[parsed.family];
}

/** The user-visible name, supplied by ACP's adapter rather than its session-id spelling. */
function switchLabel(kind, quirks) {
  const basic = parseKind(kind)?.basic;
  return basic ? (quirks.describe(basic)?.label ?? basic) : (HARNESS_LABEL[kind] ?? 'another harness');
}

module.exports = { switchAdapter, switchLabel };
