// Types for shared/molly/templates.mjs.
export interface BotTemplate {
  id: string;
  category: string;
  name: string;
  line: string;
  firstChat: string;
  watches: string;
  does: string;
  reports: string;
  connectors: string[];
  schedules: { id: string; when: string; what: string; rrule: string; prompt: string }[];
  events: { id: string; name: string; source: string; event: string; prompt: string }[];
  skills: string[];
  example: string[];
}
export declare const BOT_TEMPLATES: readonly BotTemplate[];
export declare const TEMPLATE_SKILLS: Readonly<Record<string, string>>;
export declare const WATCHABLE: Readonly<Record<string, string[]>>;
export declare function templateOf(id: string): BotTemplate | null;
export declare function scheduleOfCron(cron: string): string | null;
export declare function watchable(e: { source: string; event: string }): boolean;
export declare function templateKickoff(template: BotTemplate | null): string;
