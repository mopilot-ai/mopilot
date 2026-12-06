// Per-harness quirks for the basic tier. One generic ACP adapter (electron/harness/acp.cjs) runs every
// basic harness; what differs lives in quirks/<id>.cjs. A file has:
//
// required
//   label, bins            how it is called and found on the login shell's PATH
//   args | launch(ctx)     how it starts in ACP mode; launch returns {args, env} and may write files
//   privacyDefaults        uploads and telemetry it turns off at launch ([] when it has none to turn off)
//   admission              { handshakeTimeoutMs, privacyGate?(ctx) => {ok, reason} }; the gate runs
//                          before every start and must fail closed
// optional
//   env                    extra environment
//   anchors                mode id → readOnly | ask | auto | full (unlisted modes count as ask)
//   permissionModes        mode id → the composer's permission row it is (read-only | default | auto-review |
//                          full-access); an unlisted mode shows under its own name
//   agentModes             mode ids that are the agent's own (opencode's build), not how much it may do: the composer
//                          shows them in a mode menu apart from the permission menu (#1875)
//   plan                   which mode, or which config option value, is plan: { mode } | { configOption, value };
//                          its anchor must be readOnly
//   afterPlan              text the model is told once, ahead of the first prompt after the chat leaves its plan mode, when the
//                          harness's own reminder covers only its own agent (opencode's build, #5937)
//   modalities             model id → ['text'] | ['text', 'image']; without it a model's input is unknown
//   resumeCommand(id)      the shell command that resumes a session in the harness's own CLI
//   steering               true when its ACP server takes a message into the prompt that is running over its own
//                          `_session/steering` request (opencode 2.4+), so follow-ups steer instead of queueing
//   titleSessions          false when its sessions show in MoPilot's own lists (Claude Code's or Codex's): a hidden
//                          session that writes a chat's title would show there too, so its chats keep their first words
//   versions               { min, knownBad, tested }
//   binGroups              bins split by program, most preferred first, when its bins name more than one program
//                          (Antigravity's server and its agy CLI): the highest-version choice ranks copies within the
//                          first group that has one, since the programs' version numbers don't compare
//   loginCommand           argv for signing in in a terminal, when its authMethods don't say
//   loginFor(bin)          the same, for the binary found: null when that program has no terminal sign-in (Antigravity's
//                          standalone server, unlike its agy CLI); wins over loginCommand
//   signIn                 { primary: <auth method id> }: that method is the one sign-in button and the others wait behind
//                          "Other ways to sign in"; the terminal login (loginCommand / loginFor) is then only a fallback
//                          link, never what a method that authenticates over ACP opens (Antigravity)
//   signInOptional         true when its auth methods only connect the user's own providers and it runs without one
//                          (opencode's free models): Settings shows it ready, with the sign-in as an optional connection
//   providerConnect        true when its server can list its providers and connect one with a key or a browser sign-in
//                          (opencode: electron/harness/opencode), so Settings offers "Connect a provider" without a terminal
//   accountEmail()         the signed-in account's email when the agent's own files name it (null: not known); best effort, read
//                          for the picker's account row, never from the ACP handshake
//   popularProviders       provider ids its Add provider dialog lists first (opencode: electron/harness/opencode), in this order
//   usable({bin, version}) false when a found copy can't be run at all (agy before `acp`): with binGroups, the next
//                          group's copy is taken instead, and only when none is usable does the first group's stand
//   limitOf(text, at)      the usage limit a reply line or a failure's words say: { resetsAt } (ms or null), else null; the turn's
//                          end then carries it with the plan's upgrade page (tierOf) (acp/quirkHooks.cjs)
//   failureWords(text)     a failed prompt's error in better words
//   sessionLost(text)      whether a failed prompt's error says the harness no longer has the session: the chat is reopened once
//   tierOf(result)         { name, id?, upgradeUri? } the plan a session/new result reports
//   securityWarning(opts)  the one-line warning a permission's options carry, shown on its card
//   newSessionMeta({init, layers})  session/new's `_meta` carrying the chat's instructions (layers joined), when the harness takes them there
//   clientMeta             initialize's `clientCapabilities._meta` the harness reads: opencode 2.x streams a background
//                          sub-agent's child session as `opencode/session/child_update` only when asked here
//   clientSession          initialize's `clientCapabilities.session` features the harness asks for by name: opencode 2.x
//                          reports its own compaction as `compaction_update` (the item the chat shows) when it is here
//   refuseText(text)       why a message must not be sent (a command its ACP server doesn't serve), else null
//   lateReplies            true when replies may arrive after the turn ended: they join the turn that last ended
//   lateWork               true when the harness keeps working after its prompt has answered (opencode 2.x's background
//                          children and shells, a finished shell waking the session): each burst of its own work is a
//                          turn of its own, ended once it goes quiet; a child's update joins the turn that launched it.
//                          None counts as an unattended harness (acp/lateWork.cjs, acp/quirkHooks.cjs)
//   preferResume           true when a session is reopened with session/resume although session/load is offered too
//   staleUsageAfterCompact true when a compaction's usage_update carries the total from before it
//   instructionsFiles      files it reads instructions from
//   mcpStdio               false when it refuses stdio MCP servers from the client (plugins' local servers are then withheld)
//   mcpScope               'session' when the harness gives a session's MCP servers to that session alone (opencode shares them
//                          across a folder). Every chat holds a process alone unless its quirks say so, and the claim needs a test
//                          on the fake agent (#2311)
//   mcp                    { servers(env) => [{name, enabled}], off(names) => env }: the MCP servers in the user's own
//                          settings, read only, and an env layer that turns some off for MoPilot's process only
//                          (electron/harness/acp/ownMcp.cjs); a harness without it can't, and Settings says so
//   setup                  { reason, model?, ready?, error? }: what it needs before a turn runs when it asks for no
//                          sign-in (a provider key), and how to set it (reason). It reads Signed out with that reason
//                          when its session has no model (model: true), ready(ctx) says it isn't set up, or a turn
//                          fails with words matching `error` (a RegExp)
//                          matchesError(error) optionally recognizes a vendor's verified typed configuration error
//   isolation              { env(ctx) => env, mode: { mode } | { configOption, value } }: how a process of its own runs
//                          MoMo's chats with its own tools, instructions and settings off (env, last over the rest) on
//                          the mode pinned for them (acp/isolation.cjs). A harness without it can't be confined and
//                          runs no MoMo chat (#2278). Its optional blocked(ctx) says why MoMo can't run on it now
//                          (opencode with free models only, #2357), or null
//   loginBilling           'subscription' when its sign-in can only be a plan the user pays for by the month, never a
//                          provider key or per-token billing; without it MoPilot can't tell what its usage costs, and
//                          an automatic harness choice treats it as unknown (session/orchestration/autoHarness.cjs)
const { localOverride } = require('../../platform/flags.cjs');

const { ACP_PUBLIC_IDS: IDS, ACP_SPIKE_IDS: SPIKE_IDS, ACP_CATALOG, catalogQuirks } = require('../../../shared/harnessCatalog.mjs');
const ANCHORS = new Set(['readOnly', 'ask', 'auto', 'full']);
const PERMISSION_ROWS = new Set(['read-only', 'default', 'auto-review', 'full-access']);

function load(id, req = require) {
  const base = catalogQuirks(id);
  if (!base) return null;
  try {
    return { ...base, ...req(`./${id}.cjs`), label: base.label, bins: base.bins };
  } catch (e) {
    if (e?.code === 'MODULE_NOT_FOUND' && String(e.message).includes(`${id}.cjs`)) return ACP_CATALOG[id].runtimeQuirks ? null : base;
    throw e;
  }
}

/**
 * Every harness to list: the basic ones, and each spike harness an unpackaged build's MOPILOT_FLAGS turns on. A caller
 * that doesn't say it runs unpackaged lists none of them.
 */
function ids({ packaged = true, env = process.env } = {}) {
  const on = localOverride(packaged, env.MOPILOT_FLAGS);
  return [...IDS, ...SPIKE_IDS.filter((id) => on[`harness.acp.${id}.enabled`] === true)];
}

/** The quirks for a harness id, with defaults filled in; null when it has no quirks file. */
function quirks(id, loadFn = load) {
  if (!Object.hasOwn(ACP_CATALOG, id)) return null;
  const q = loadFn(id);
  return q ? { id, env: {}, ...q } : null;
}

/** What a quirks file gets wrong; empty when it can be admitted. Missing privacyDefaults or admission keeps it out. */
function validate(q) {
  const out = [];
  if (!q || typeof q !== 'object') return ['missing'];
  if (typeof q.label !== 'string' || !q.label) out.push('label');
  if (!Array.isArray(q.bins) || !q.bins.length) out.push('bins');
  if (!Array.isArray(q.args) && typeof q.launch !== 'function') out.push('args or launch');
  if (!Array.isArray(q.privacyDefaults)) out.push('privacyDefaults');
  // the user's own MCP servers: listed, and turned off when `off` is given; a harness without `off` shows the list only (acp/ownMcp.cjs)
  if (q.mcp != null && (typeof q.mcp?.servers !== 'function' || (q.mcp.off != null && typeof q.mcp.off !== 'function'))) out.push('mcp');
  if (!q.admission || typeof q.admission !== 'object' || !(q.admission.handshakeTimeoutMs > 0)) out.push('admission');
  else if (q.admission.privacyGate != null && typeof q.admission.privacyGate !== 'function') out.push('admission.privacyGate');
  if (q.anchors != null && (typeof q.anchors !== 'object' || Object.values(q.anchors).some((a) => !ANCHORS.has(a)))) out.push('anchors');
  if (
    q.permissionModes != null &&
    (typeof q.permissionModes !== 'object' || Object.values(q.permissionModes).some((r) => !PERMISSION_ROWS.has(r)))
  )
    out.push('permissionModes');
  // a mode is the agent's own or a permission row, never both
  if (
    q.agentModes != null &&
    (!Array.isArray(q.agentModes) || q.agentModes.some((m) => typeof m !== 'string' || Object.hasOwn(q.permissionModes ?? {}, m)))
  )
    out.push('agentModes');
  if (q.plan != null && !(typeof q.plan?.mode === 'string' || typeof q.plan?.configOption === 'string')) out.push('plan');
  // plan only reads on every harness: MoPilot's computer and browser tools read the anchor, so plan must be one
  else if (q.plan != null && q.anchors?.[q.plan.mode ?? q.plan.value] !== 'readOnly') out.push('plan anchor');
  if (q.afterPlan != null && (typeof q.afterPlan !== 'string' || !q.afterPlan || q.plan == null)) out.push('afterPlan');
  if (q.modalities != null && (typeof q.modalities !== 'object' || Object.values(q.modalities).some((m) => !Array.isArray(m))))
    out.push('modalities');
  if (q.resumeCommand != null && typeof q.resumeCommand !== 'function') out.push('resumeCommand');
  if (q.titleSessions != null && typeof q.titleSessions !== 'boolean') out.push('titleSessions');
  if (q.loginBilling != null && q.loginBilling !== 'subscription') out.push('loginBilling');
  if (q.versions != null && typeof q.versions !== 'object') out.push('versions');
  if (q.signIn != null && (typeof q.signIn !== 'object' || typeof q.signIn.primary !== 'string' || !q.signIn.primary)) out.push('signIn');
  if (q.signInOptional != null && typeof q.signInOptional !== 'boolean') out.push('signInOptional');
  if (q.providerConnect != null && typeof q.providerConnect !== 'boolean') out.push('providerConnect');
  if (q.popularProviders != null && (!Array.isArray(q.popularProviders) || q.popularProviders.some((id) => typeof id !== 'string' || !id)))
    out.push('popularProviders');
  for (const hook of ['loginFor', 'usable', 'accountEmail']) if (q[hook] != null && typeof q[hook] !== 'function') out.push(hook);
  if (
    q.binGroups != null &&
    (!Array.isArray(q.binGroups) ||
      q.binGroups.some((g) => !Array.isArray(g) || !g.length || g.some((n) => !q.bins?.includes(n))) ||
      q.binGroups.flat().length !== q.bins?.length)
  )
    out.push('binGroups');
  if (
    q.isolation != null &&
    (typeof q.isolation?.env !== 'function' ||
      !(
        typeof q.isolation.mode?.mode === 'string' ||
        (typeof q.isolation.mode?.configOption === 'string' && q.isolation.mode.value != null)
      ))
  )
    out.push('isolation');
  if (
    q.setup != null &&
    (typeof q.setup?.reason !== 'string' ||
      !q.setup.reason ||
      // a global or sticky RegExp keeps its place between tests, so the same failure would read differently next time
      (q.setup.error != null && (!(q.setup.error instanceof RegExp) || q.setup.error.global || q.setup.error.sticky)) ||
      (q.setup.matchesError != null && typeof q.setup.matchesError !== 'function') ||
      (q.setup.ready != null && typeof q.setup.ready !== 'function'))
  )
    out.push('setup');
  return out;
}

/** Whether a harness's quirks confine it for MoMo's chats (its `isolation`): one that can't runs none of them. */
const isolates = (id, loadFn = load) => !!quirks(id, loadFn)?.isolation;

/**
 * Why a harness that isolates can't run MoMo now (its isolation's blocked), or null.
 * @param {string} id @param {Record<string, string | undefined>} env the login shell's environment
 */
const momoBlocked = (id, env, loadFn = load) => quirks(id, loadFn)?.isolation?.blocked?.({ env }) ?? null;

/** The anchor a mode stands for in the computer-use authorization table; unlisted modes are 'ask'. */
const anchorOf = (q, modeId) => q?.anchors?.[modeId] ?? 'ask';

/**
 * Where a harness's binary is: SAGE_ACP_BINS (a JSON map of id to path, for tests) when set, else
 * the first of its bins on the login shell's PATH.
 */
function findBin(id, which, env = process.env) {
  if (env.SAGE_ACP_BINS) {
    try {
      const p = JSON.parse(env.SAGE_ACP_BINS)[id];
      return typeof p === 'string' && p ? p : null;
    } catch {
      return null;
    }
  }
  const bins = quirks(id)?.bins ?? [];
  for (const b of bins) {
    const p = which(b);
    if (p) return p;
  }
  return null;
}

/** What the window needs to know about a harness's quirks (no functions). */
function describe(id, loadFn = load) {
  const q = quirks(id, loadFn);
  if (!q) return null;
  return {
    id,
    label: q.label,
    privacyDefaults: q.privacyDefaults ?? [],
    anchors: q.anchors ?? {},
    plan: q.plan ?? null,
    // the agent's own modes; main's permissions capability counts the others (#1875)
    agentModes: q.agentModes ?? [],
    // its own `_session/steering` request: a follow-up joins the running prompt instead of queueing
    steering: q.steering === true,
    modalities: q.modalities ?? null,
    hasResumeCommand: typeof q.resumeCommand === 'function',
    instructionsFiles: q.instructionsFiles ?? [],
  };
}

module.exports = { quirks, ids, validate, anchorOf, findBin, describe, isolates, momoBlocked, load, ANCHORS, SPIKE_IDS };
