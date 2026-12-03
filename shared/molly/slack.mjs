// A bot's own Slack app, pure: the manifest the owner creates it from (Socket Mode, so the computer opens the connection and no public address is needed), the link that opens Slack's create-app page with it filled in, the token shapes, and what a Socket Mode event becomes as a request (a mention in a channel, or a direct message), with the thread a reply goes to.

/** The bot scopes the app asks for: read its mentions and direct messages, and post as itself. */
export const SLACK_SCOPES = Object.freeze([
  'app_mentions:read',
  'chat:write',
  'im:history',
  'im:read',
  'im:write',
  'channels:history',
  'groups:history',
  'users:read',
]);

/** The manifest of one bot's Slack app. */
export function slackManifest({ name, purpose }) {
  const display =
    String(name ?? 'Bot')
      .trim()
      .slice(0, 35) || 'Bot';
  return {
    display_information: {
      name: display,
      description:
        String(purpose ?? '')
          .trim()
          .slice(0, 140) || 'A MoPilot bot',
    },
    features: {
      bot_user: { display_name: display, always_online: false },
      app_home: { messages_tab_enabled: true, messages_tab_read_only_enabled: false },
    },
    oauth_config: { scopes: { bot: [...SLACK_SCOPES] } },
    settings: {
      event_subscriptions: { bot_events: ['app_mention', 'message.im'] },
      interactivity: { is_enabled: false },
      org_deploy_enabled: false,
      socket_mode_enabled: true,
      token_rotation_enabled: false,
    },
  };
}

/** Slack's create-app page with the manifest filled in. */
export function createAppUrl(manifest) {
  return `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(JSON.stringify(manifest))}`;
}

/** An app-level token (Socket Mode, connections:write) starts with xapp-; a bot token with xoxb-. */
export const isAppToken = (t) => typeof t === 'string' && /^xapp-[\w-]{10,}$/.test(t.trim());
export const isBotToken = (t) => typeof t === 'string' && /^xoxb-[\w-]{10,}$/.test(t.trim());
/** A Slack member ID: U or W and letters and digits. */
export const isMemberId = (t) => typeof t === 'string' && /^[UW][A-Z0-9]{2,}$/.test(t.trim());

/**
 * One Socket Mode event as a request, or null when it is not one: a bot's own or another bot's message, an edit or a
 * join, an empty one, or anything but a channel mention or a direct message.
 * @param {any} payload the events_api envelope's payload
 * @param {{ botUserId: string | null, ownerId: string | null }} who
 */
export function slackEvent(payload, { botUserId, ownerId }) {
  const e = payload?.event;
  if (!e || typeof e !== 'object' || typeof e.user !== 'string' || typeof e.text !== 'string' || typeof e.channel !== 'string') return null;
  if (e.bot_id || e.subtype || (botUserId && e.user === botUserId)) return null;
  const direct = e.type === 'message' && e.channel_type === 'im';
  if (e.type !== 'app_mention' && !direct) return null;
  const threadTs = typeof e.thread_ts === 'string' ? e.thread_ts : null;
  // a direct message is one conversation per DM unless it is in a thread; a channel mention is answered in its thread
  const replyThread = direct ? threadTs : (threadTs ?? e.ts);
  return {
    externalId: `${e.channel}:${e.ts}`,
    threadKey: replyThread ? `${e.channel}:${replyThread}` : e.channel,
    threadUrl: null,
    actor: e.user,
    isBot: false,
    isOwner: !!ownerId && e.user === ownerId,
    text: e.text,
    at: Math.round(Number(e.ts) * 1000) || 0,
    replyTo: { channel: e.channel, thread: replyThread },
  };
}
