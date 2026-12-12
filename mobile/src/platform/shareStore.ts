// The share inbox on the device: the App Group folder the share extension writes, read and cleared by the app, with its chat list written under complete file protection.
import { Directory, File, Paths } from 'expo-file-system';
import type { ShareStore } from '../share/queue';

/** The folder in the App Group; plugins/Share/ShareInbox.swift names the same ones. */
export const ROOT = 'share';
const INBOX = 'inbox';
const TARGETS = 'targets.json';
const ITEM = 'item.json';
const STATE = 'state.json';

type Native = {
  writeProtected(relative: string, text: string): Promise<void>;
  excludeFromBackup(relative: string): Promise<void>;
};

/** Expo registers each linked native module on this global; there is none where the module is not built in. */
const linked = (): Native | null =>
  (globalThis as { expo?: { modules?: Record<string, Native | undefined> } }).expo?.modules?.MoPilotAppGroup ?? null;

const text = async (file: File) => (file.exists ? file.text() : null);

/** The store, or null where there is no App Group to read: not iOS, a build without the extension, or a build that cannot sign the group. */
export function createShareStore(appGroup: string | undefined, native: Native | null = linked()): ShareStore | null {
  const group = appGroup ? Paths.appleSharedContainers[appGroup] : undefined;
  if (!group || !native) return null;
  const inbox = new Directory(group, ROOT, INBOX);
  const targets = new File(group, ROOT, TARGETS);
  const item = (folder: string) => new Directory(inbox, folder);
  return {
    async items() {
      if (!inbox.exists) return [];
      const folders = inbox.list().filter((entry): entry is Directory => entry instanceof Directory);
      return Promise.all(
        folders.map(async (folder) => ({
          folder: folder.name,
          item: await text(new File(folder, ITEM)),
          state: await text(new File(folder, STATE)),
        })),
      );
    },
    readFile: (folder, file) => new File(item(folder), file).base64(),
    async writeState(folder, value) {
      // never recreates an item that was removed meanwhile
      if (item(folder).exists) await new File(item(folder), STATE).write(value);
    },
    async remove(folder) {
      // the marker goes first, so a removal that is cut off leaves nothing that reads as an item
      const marker = new File(item(folder), ITEM);
      if (marker.exists) marker.delete();
      if (item(folder).exists) item(folder).delete();
    },
    readTargets: () => text(targets),
    async writeTargets(value) {
      await native.excludeFromBackup(ROOT);
      await native.writeProtected(`${ROOT}/${TARGETS}`, value);
    },
    async wipe() {
      const root = new Directory(group, ROOT);
      if (root.exists) root.delete();
    },
  };
}
