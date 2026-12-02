// window.native.hostNative's types (the sessions people started outside MoPilot on each machine, read-only; flag `hosts.nativeSessions`), merged into NativeApi; the calls are declared in electron/bridge/hostNative.cjs.
import type { HostChatIndex } from './hostChats';
import type { TurnState } from '../../../shared/model/store';
import type { HostReply } from './host';

/** What a machine's Host said it could not list, in its own words (a Codex that is not running, sessions outside its shared folders). */
export type NativeNote = { family: string; reason: string; words: string };

/** One machine's native rows: a chat index (ids `native:<family>:<id>`) and its Host's notes. */
export type NativeIndex = HostChatIndex & { notes?: NativeNote[] };

/** A session's turns as far as they are written: `more`, more is already written (the next read goes on); `older`, its oldest turns are not shown. */
export type NativeRead = { turns: TurnState[]; more: boolean; older: boolean };

declare module '../native' {
  interface NativeApi {
    hostNative: {
      /** The machines whose "By machine" group this window shows now (expanded, window visible); none when hidden. */
      shown(machineIds: string[]): Promise<void>;
      list(): Promise<NativeIndex[]>;
      onChanged(cb: (index: NativeIndex[]) => void): () => void;
      /** Reads a machine's list again now, after it failed. */
      retry(machineId: string): Promise<void>;
      /** A session's turns, read on from where this Mac's last read of it stopped; a refusal comes as `error` with its code (unwrap it). */
      read(machineId: string, chatId: string): Promise<HostReply<NativeRead>>;
    };
  }
}
