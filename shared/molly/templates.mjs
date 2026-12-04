// Bot templates: the 24 starting points copied from Orca (vendor/orca/templates/), each a purpose, the skills it brings, and the schedules and event automations its first chat offers. Here they are read for MoPilot: a template's cron schedule becomes one bot_schedule understands (or none), its events the ones MoPilot can watch (or none, said plainly), and its first chat a kickoff that offers each and makes it only when the owner agrees.

import { BOT_TEMPLATES_CODING } from './vendor/orca/templates/coding.mjs';
import { BOT_TEMPLATES_OPS, BOT_TEMPLATES_PERSONAL } from './vendor/orca/templates/ops-personal.mjs';
import { BOT_TEMPLATES_PLANNING } from './vendor/orca/templates/planning.mjs';
import { BOT_TEMPLATES_RELEASES } from './vendor/orca/templates/releases.mjs';
import { BOT_TEMPLATES_SUPPORT } from './vendor/orca/templates/support.mjs';
import { TEMPLATE_SKILLS } from './vendor/orca/templates/skills.mjs';

export { TEMPLATE_SKILLS };

/** Every template, in the order the picker shows them. */
export const BOT_TEMPLATES = Object.freeze([
  ...BOT_TEMPLATES_CODING,
  ...BOT_TEMPLATES_RELEASES,
  ...BOT_TEMPLATES_SUPPORT,
  ...BOT_TEMPLATES_PLANNING,
  ...BOT_TEMPLATES_OPS,
  ...BOT_TEMPLATES_PERSONAL,
]);

/** The events MoPilot watches for a bot (shared/molly/events.mjs), by source. */
export const WATCHABLE = Object.freeze({
  github: ['review_requested', 'ci_failed', 'pr_merged', 'issue_opened', 'mention', 'assigned'],
  linear: ['assigned'],
});

export const templateOf = (id) => BOT_TEMPLATES.find((t) => t.id === id) ?? null;

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const pad = (n) => String(n).padStart(2, '0');

/**
 * A template's cron line ("0 15 * * 5") as a schedule bot_schedule takes ("weekly fri 15:00"), or null when MoPilot has no
 * such repeat (a day of the month, a range of hours).
 */
export function scheduleOfCron(cron) {
  const m = /^(\d{1,2}) (\d{1,2}) \* \* (\*|[0-6]|1-5)$/.exec(String(cron ?? '').trim());
  if (!m) return null;
  const clock = `${pad(Number(m[2]))}:${pad(Number(m[1]))}`;
  if (m[3] === '*') return `daily ${clock}`;
  if (m[3] === '1-5') return `weekdays ${clock}`;
  return `weekly ${DAYS[Number(m[3])]} ${clock}`;
}

/** Whether MoPilot can watch one template event; a Slack message is a request (Settings → Requests from outside). */
export const watchable = (e) => (WATCHABLE[e?.source] ?? []).includes(e?.event);

/** The message a bot made from a template is given after its first-run message: what it is for and what to offer. */
export function templateKickoff(template) {
  if (!template) return '';
  const schedules = (template.schedules ?? []).map((s) => {
    const every = scheduleOfCron(s.rrule);
    return every
      ? `- ${s.when}: ${s.what}. With their yes: bot_schedule every "${every}", prompt "${s.prompt}"`
      : `- ${s.when}: ${s.what}. MoPilot has no repeat like this; offer the closest one bot_schedule takes.`;
  });
  const events = (template.events ?? []).map((e) =>
    watchable(e)
      ? `- ${e.name}. With their yes: bot_on_event source "${e.source}", event "${e.event}", prompt "${e.prompt}"`
      : e.source === 'slack'
        ? `- ${e.name}. In MoPilot this is a request from Slack: point your owner to Requests from outside in this bot's Settings tab.`
        : `- ${e.name}. MoPilot cannot watch this (${e.source}); say so if they ask.`,
  );
  return [
    '',
    `You were made from the "${template.name}" template: ${template.line}`,
    `It watches: ${template.watches}. It does: ${template.does} It reports: ${template.reports}.`,
    `Your first chat: ${template.firstChat}`,
    ...(template.skills?.length ? [`Your skills (in skills/): ${template.skills.join(', ')}.`] : []),
    ...(schedules.length || events.length
      ? ['Offer these to your owner one at a time, and make each only when they say yes:', ...schedules, ...events]
      : []),
  ].join('\n');
}
