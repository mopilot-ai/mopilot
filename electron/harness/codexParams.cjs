// What a Codex turn runs with: permission and sandbox params, the message as app-server input, and a chat's own prefs.
const { userInput } = require('../../shared/userInput.mjs');
const { handoffImageAttachments } = require('../../shared/handoffImages.mjs');
const { withAttachedFiles } = require('../../shared/attachedFiles.mjs');
const { historyContext, HISTORY_CONTEXT_KEY } = require('../../shared/computerHistory.mjs');
const { isMomoBlock, MOMO_CONTEXT_KEY } = require('../../shared/momoContext.mjs');
const { isBotBlock, BOT_CONTEXT_KEY } = require('../../shared/molly/context.mjs');
const { effectiveModel, effectiveEffort } = require('../../shared/modelChoice.mjs');
const { withFileLinks } = require('../../shared/fileMentionText.mjs');
const nodePath = require('node:path');

const FILES_CONTEXT_KEY = 'mopilot.files-mentioned';

function permissionParams(mode) {
  switch (mode) {
    case 'read-only':
      return { approvalPolicy: 'on-request', sandbox: 'read-only' };
    case 'full-access':
      return { approvalPolicy: 'never', sandbox: 'danger-full-access', approvalsReviewer: 'user' };
    case 'auto-review':
      return { approvalPolicy: 'on-request', sandbox: 'workspace-write', approvalsReviewer: 'auto_review' };
    default:
      return { approvalPolicy: 'on-request', sandbox: 'workspace-write', approvalsReviewer: 'user' };
  }
}
function sandboxPolicyFor(mode, cwd) {
  switch (mode) {
    case 'read-only':
      return { type: 'readOnly', networkAccess: false };
    case 'full-access':
      return { type: 'dangerFullAccess' };
    default:
      return {
        type: 'workspaceWrite',
        writableRoots: cwd ? [cwd] : [],
        networkAccess: false,
        excludeTmpdirEnvVar: false,
        excludeSlashTmp: false,
      };
  }
}

/**
 * A message as app-server UserInput items; a referenced Chrome tab becomes the Browser plugin's tab mention.
 * Codex does not read a `mention` item as content (it is for apps and plugins), so a file or folder a Host staged for the
 * message (`staged`, host/src/chatEffects.mjs) is also named by its path in a hidden block ahead of the text
 * (shared/attachedFiles.mjs; the thread strips it, shared/userText.mjs). This Mac's own attachments are unchanged.
 */
function buildInput(text, attachments = []) {
  // each `@file` reaches Codex as a markdown link, as ChatGPT sends one (spaces and Chinese stay literal)
  const input = userInput(withFileLinks(String(text ?? '')).text, attachments, { tabsFor: 'codex-browser-plugin' });
  const paths = attachments
    .filter((a) => a.kind === 'file' && a.staged === true && typeof a.path === 'string' && a.path)
    .map((a) => a.path);
  if (!paths.length) return input;
  const at = input.findIndex((i) => i.type === 'text');
  if (at < 0) return [{ type: 'text', text: withAttachedFiles('', paths), text_elements: [] }, ...input];
  return input.map((i, n) => (n === at ? { ...i, text: withAttachedFiles(String(i.text), paths) } : i));
}

/**
 * The files a message names, as ChatGPT's turn context block (`# Files mentioned by the user:`, one `## name: path` each,
 * the path absolute where the chat's folder is known), in the turn's untrusted additionalContext; nothing without a file.
 * @param {string} text
 * @param {string | null} [cwd]
 * @returns {{ additionalContext?: Record<string, { kind: 'untrusted', value: string }> }}
 */
function fileMentionParams(text, cwd) {
  const { files } = withFileLinks(String(text ?? ''));
  if (!files.length) return {};
  const lines = files.map(({ label, path }) => `## ${label}: ${cwd && !/^(~|\/)/.test(path) ? nodePath.resolve(cwd, path) : path}`);
  return {
    additionalContext: { [FILES_CONTEXT_KEY]: { kind: 'untrusted', value: `# Files mentioned by the user:\n\n${lines.join('\n\n')}` } },
  };
}

/**
 * The memories the user shared with a message, as the turn's untrusted additionalContext (kept out of the message the
 * thread shows and records), or nothing.
 * @param {any[]} [attachments]
 * @returns {{ additionalContext?: Record<string, { kind: 'untrusted', value: string }> }}
 */
function historyParams(attachments = []) {
  const value = historyContext(attachments);
  return value ? { additionalContext: { [HISTORY_CONTEXT_KEY]: { kind: 'untrusted', value } } } : {};
}

/**
 * turn/start params with MoMo's memory (electron/momo/contract/context.cjs) in the turn's untrusted additionalContext, beside
 * any shared memories; the params as they were without a block.
 * @template {{ additionalContext?: Record<string, { kind: 'untrusted', value: string }> }} P
 * @param {P} params
 * @param {string | null} block
 * @returns {P}
 */
function withMomoParams(params, block) {
  if (!isMomoBlock(block) && !isBotBlock(block)) return params;
  const key = isBotBlock(block) ? BOT_CONTEXT_KEY : MOMO_CONTEXT_KEY;
  return {
    ...params,
    additionalContext: { ...params.additionalContext, [key]: { kind: 'untrusted', value: /** @type {string} */ (block) } },
  };
}

/**
 * What a chat's turn runs with: its approval policy, reviewer and sandbox, as turn/start and thread/settings/update take
 * them. `opts` are a message's own picks, which win over `prefs`; Plan runs on the permission it was entered from.
 * @param {any} prefs @param {string | null | undefined} cwd @param {any} [opts]
 */
function permissionSettings(prefs, cwd, opts = {}) {
  const requestedPermission = opts.permission ?? prefs.permission;
  const permission = requestedPermission === 'plan' ? (prefs.planBasePermission ?? 'default') : requestedPermission;
  const additionalDirectories = opts.additionalDirectories ?? prefs.additionalDirectories;
  const perm = permissionParams(permission);
  return {
    approvalPolicy: perm.approvalPolicy,
    approvalsReviewer: perm.approvalsReviewer,
    sandboxPolicy: {
      ...sandboxPolicyFor(permission, cwd),
      ...(permission !== 'read-only' && permission !== 'full-access' && additionalDirectories
        ? { writableRoots: [...new Set([...(cwd ? [cwd] : []), ...additionalDirectories])] }
        : {}),
    },
  };
}

/** What permissionSettings reads from a chat's config or the prefs, as a key that changes when its result can. */
const permissionKey = (source) =>
  JSON.stringify([source?.permission ?? null, source?.planBasePermission ?? null, source?.additionalDirectories ?? null]);

/**
 * The same model and effort choice for explicit turns and native runs on a thread's own settings. Automatic effort (none
 * chosen) is the effective model's own default, so it follows an Automatic model upgrade; Codex's configured effort only
 * when the model list names none.
 */
function modelSettings(prefs, opts = {}, defaults = {}) {
  const requestedPermission = opts.permission ?? prefs.permission;
  const model = effectiveModel(opts.model ?? prefs.model, defaults.defaultModel, defaults.model);
  const effort = effectiveEffort(opts.effort ?? prefs.effort, defaults.efforts?.[model ?? ''], defaults.effort);
  return {
    model,
    effort,
    serviceTier: prefs.serviceTier,
    // the mode is the thread's until changed, so every turn says which one it is (D-13)
    collaborationMode: {
      mode: opts.plan || requestedPermission === 'plan' ? 'plan' : 'default',
      settings: {
        model: model ?? '',
        reasoning_effort: effort,
        developer_instructions: null,
      },
    },
  };
}

/** A queued message as turn/start params; Automatic uses the current native recommendation. */
function turnParams(threadId, clientId, item, prefs, cwd, defaults = {}) {
  const opts = item.opts || {};
  const text = opts.prefix ? `${opts.prefix}\n\n${item.text}` : item.text;
  const history = historyParams(item.attachments || []);
  const files = fileMentionParams(text, cwd);
  return {
    threadId,
    clientUserMessageId: clientId,
    // the earlier pictures a switch sends again go to the model beside the user's own, and are never shown as theirs
    input: buildInput(text, [...(item.attachments || []), ...handoffImageAttachments(opts)]),
    ...(history.additionalContext || files.additionalContext
      ? { additionalContext: { ...history.additionalContext, ...files.additionalContext } }
      : {}),
    ...modelSettings(prefs, opts, defaults),
    ...permissionSettings(prefs, cwd, opts),
  };
}

/**
 * The prefs a chat's turn uses: its own model, effort and service tier where it set them (a key
 * that is there, even null, wins), the user's defaults for the rest. Two chats never share them (D-29).
 */
function chatPrefs(prefs, config) {
  const out = { ...prefs };
  if (config && typeof config === 'object')
    for (const k of ['model', 'effort', 'serviceTier', 'permission', 'planBasePermission', 'additionalDirectories'])
      if (k in config) out[k] = config[k] ?? null;
  return out;
}

/** A developer message in a Codex thread's model-visible history (thread/inject_items takes Responses API items). */
const developerItem = (/** @type {string} */ text) => ({ type: 'message', role: 'developer', content: [{ type: 'input_text', text }] });

module.exports = {
  developerItem,
  permissionParams,
  permissionSettings,
  permissionKey,
  modelSettings,
  sandboxPolicyFor,
  buildInput,
  turnParams,
  chatPrefs,
  historyParams,
  fileMentionParams,
  withMomoParams,
};
