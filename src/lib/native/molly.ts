// window.native.molly's types (the Bots page, electron/bridge/molly.cjs), merged into NativeApi. Everything main returns is parsed here as untrusted before the page draws it.
import type {
  MollyAsk,
  MollyGroup,
  MollyBot,
  MollyHistory,
  MollyItem,
  MollyRun,
  MollySettings,
  MollyState,
  MollySuggestion,
  MollyWait,
} from '../../../shared/model/molly';

export type {
  MollyAsk,
  MollyGroup,
  MollyBot,
  MollyChat,
  MollyEvent,
  MollyHistory,
  MollyItem,
  MollyRun,
  MollySettings,
  MollyState,
  MollySuggestion,
  MollyWait,
} from '../../../shared/model/molly';

declare module '../native' {
  interface NativeApi {
    molly: {
      /** The whole page: every bot with its items, chats, activity, suggestions and waits; `{ ok: false }` while the flag is off or the store cannot open */
      state(): Promise<MollyState>;
      /** The agent and permission a new bot starts with, shown before it is made */
      newBotDefaults(): Promise<{ harness: string; permission: string }>;
      /** A new bot; a template fills the name and purpose left out and brings its skills */
      create(input: {
        name?: string;
        purpose?: string;
        harness?: string;
        model?: string | null;
        permission?: string;
        template?: string;
      }): Promise<MollyBot>;
      update(
        id: string,
        patch: {
          name?: string;
          purpose?: string;
          harness?: string;
          model?: string | null;
          effort?: string | null;
          permission?: string;
          paused?: boolean;
        },
      ): Promise<MollyBot>;
      /** Removes the bot's record and its items; its home folder stays on disk */
      remove(id: string): Promise<MollyBot>;
      /** Opens the bot's Home Chat (made when there is none, and its first-run message sent), or a new side chat */
      openChat(id: string, role?: 'home' | 'side'): Promise<{ chatId: string; created: boolean }>;
      /** An item the owner opens: the bot is told and starts on it (`notStarted` says why not) */
      itemAdd(botId: string, input: { title: string; doneMeans?: string | null; description?: string | null }): Promise<MollyItem>;
      /** The owner's words on an item: the answer to what the bot asked there, else a comment. The bot is told */
      itemSay(botId: string, number: number, text: string): Promise<MollyItem>;
      itemClose(botId: string, number: number, options?: { note?: string | null; status?: 'done' | 'canceled' }): Promise<MollyItem>;
      itemContinue(botId: string, number: number): Promise<MollyItem>;
      itemLink(botId: string, number: number, kind: 'session' | 'pr' | 'url' | 'file' | 'automation', ref: string): Promise<MollyItem>;
      /** Forgets one MEMORY.md line; resolves the history entry Undo puts back */
      memoryForget(botId: string, fact: string): Promise<MollyHistory>;
      memoryUndo(botId: string, id: number): Promise<MollyHistory | null>;
      soulUpdate(botId: string, text: string): Promise<string>;
      suggestDismiss(botId: string, id: string): Promise<MollySuggestion>;
      suggestStart(botId: string, id: string): Promise<MollyItem>;
      waitCancel(botId: string, id: string): Promise<MollyWait>;
      /** Sends a wait again that could not be delivered after its tries */
      waitRetry(botId: string, id: string): Promise<MollyWait>;
      /** Merges a change into the bot's settings (look around, tidy-up, requests from outside); each value is checked in main */
      settings(
        botId: string,
        patch: {
          lookAround?: Partial<MollySettings['lookAround']>;
          folders?: string[];
          tidyUp?: Partial<MollySettings['tidyUp']>;
          asks?: Partial<MollySettings['asks']>;
          events?: MollySettings['events'];
          tools?: string[];
        },
      ): Promise<MollyBot>;
      /** Starts a look around or a memory tidy-up now */
      runNow(botId: string, kind: 'look' | 'tidy'): Promise<MollyRun>;
      /** Hands an ordinary chat to a bot: an item linked to it, and a message to the bot each time it finishes a turn; `notTold`: why the bot is only told later */
      hand(
        botId: string,
        chatId: string,
        input?: { title?: string | null; goal?: string | null },
      ): Promise<{ item: MollyItem; wait: MollyWait; notTold?: string }>;
      /** Adds a held request's sender to Who can ask, and answers (or records) the request */
      askAllow(botId: string, askId: string): Promise<MollyAsk>;
      /** Leaves a held request unanswered */
      askIgnore(botId: string, askId: string): Promise<MollyAsk>;
      /** The bot's Slack app manifest and the link that opens Slack's create-app page with it */
      slackManifest(botId: string): Promise<{ manifest: unknown; url: string }>;
      /** Checks the pasted tokens with Slack, keeps them sealed in main, and connects over Socket Mode */
      slackConnect(botId: string, input: { appToken: string; botToken: string; ownerId: string }): Promise<NonNullable<MollyBot['slack']>>;
      slackDisconnect(botId: string): Promise<NonNullable<MollyBot['slack']>>;
      /** A webhook for a bot and its automation; the URL is answered this once */
      hookCreate(botId: string, input: { name: string; prompt: string }): Promise<{ id: string; url: string }>;
      hookRemove(botId: string, hookId: string): Promise<MollyBot>;
      /** A room of two or more bots */
      groupCreate(input: { name: string; botIds: string[]; replies?: 'all' | 'mentioned' }): Promise<MollyGroup>;
      groupUpdate(id: string, patch: { name?: string; botIds?: string[]; replies?: 'all' | 'mentioned' }): Promise<MollyGroup>;
      groupRemove(id: string): Promise<boolean>;
      /** The owner speaks in a room; resolves the message and which bots it reached */
      groupPost(id: string, text: string): Promise<{ id: number; to: string[] }>;
      /** After a damaged store: forget the error and open a fresh one */
      acknowledge(): Promise<boolean>;
      /** After a damaged store: show the kept copy in the file manager */
      revealCopy(): Promise<boolean>;
      onChanged(cb: () => void): () => void;
    };
  }
}
