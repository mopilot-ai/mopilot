// window.native.chats's types (the chat store and the data migration), merged into NativeApi; the calls are declared in electron/bridge/chats.cjs.
import type { ChatDeletionReceipt } from '../chatDeletion';
import type { MigrationReport, MigrationStatus } from '../native';
import type { Segment } from '../../../shared/model/harness';
import type { ChatMeta, ChatView, ChatsSnapshot } from '../chatMeta';

declare module '../native' {
  interface NativeApi {
    /** per-chat state in userData/threads/<id>.v2, owned by main (electron/platform/chats.cjs) */
    chats: {
      snapshot(): Promise<ChatsSnapshot>;
      delete(id: string): Promise<ChatDeletionReceipt>;
      deletions(): Promise<ChatDeletionReceipt[]>;
      /** name a chat in every session behind it, on every harness it ran on (electron/session/chatTitle.cjs); `failed`: why the sessions that did not take it did not */
      rename(id: string, name: string): Promise<{ failed: string[] }>;
      /** a new title for the chat's first message, written by the agent the chat runs on (electron/session/chatTitle.cjs); it does not name the chat */
      writeTitle(id: string, prompt: string): Promise<{ name: string }>;
      /** whether the chat can move to another project now, and whether its agent gets the conversation again */
      movePreview(id: string): Promise<{ blocked: string | null; handoff: boolean; commands?: string[]; servers?: string[] }>;
      /** move the chat into another project's folder (electron/session/chatMove.cjs); from and to name the projects */
      move(id: string, target: { projectId: string; cwd: string; from: string; to: string }): Promise<{ ok: boolean; error?: string }>;
      /** save a fork of a moved chat as one that works in `cwd`; `segments` are the fork's, in the source's order */
      forkMoved(sourceId: string, forkId: string, segments: Segment[], cwd: string): Promise<{ ok: boolean; error?: string }>;
      /** a `!` command of the chat starts (true) or ends in this window: a move waits for it */
      command(id: string, running: boolean): void;
      onDeleted(cb: (receipt: ChatDeletionReceipt) => void): () => void;
      patchMeta(id: string, patch: Partial<ChatMeta>): Promise<boolean>;
      setSegments(id: string, segments: Segment[] | null): Promise<boolean>;
      /** The texts of the hand-overs a chat's segments hold in main, by their `held` numbers. */
      handoffTexts(held: number[]): Promise<Record<number, string>>;
      /** another window changed a chat */
      onChanged(cb: (e: { id: string; chat: ChatView | null }) => void): () => void;
      /** the whole store was reloaded (after a migration retry) */
      onReset(cb: (snap: ChatsSnapshot) => void): () => void;
      migration(): Promise<MigrationStatus[]>;
      retryMigration(): Promise<MigrationStatus[]>;
      /** the last run of the chat-data migration: result, counts, failed chats, backup */
      migrationReport(): Promise<MigrationReport | null>;
      /** put the pre-migration data back from the backup; null when there is none */
      restoreMigration(): Promise<MigrationStatus[] | null>;
    };
  }
}
