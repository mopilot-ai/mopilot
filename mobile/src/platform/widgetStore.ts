// The widgets' files on the device: the `widgets` folder of the App Group, written through the app's App Group module so a locked phone can still draw them.
import { Directory, File, Paths } from 'expo-file-system';
import { GATE, WIDGETS_ROOT } from '../widgets/contract';
import type { WidgetStore } from '../widgets/controller';

type Native = {
  writeShared(relative: string, text: string): Promise<void>;
  excludeFromBackup(relative: string): Promise<void>;
  reloadWidgets(): Promise<void>;
};

/** Expo registers each linked native module on this global; there is none where the module is not built in. */
const linked = (): Native | null =>
  (globalThis as { expo?: { modules?: Record<string, Native | undefined> } }).expo?.modules?.MoPilotAppGroup ?? null;

/** The store, or null where there is no App Group: not iOS, or a build that cannot sign the group. */
export function createWidgetStore(appGroup: string | undefined, native: Native | null = linked()): WidgetStore | null {
  const group = appGroup ? Paths.appleSharedContainers[appGroup] : undefined;
  if (!group || !native) return null;
  const root = new Directory(group, WIDGETS_ROOT);
  const file = (name: string) => new File(group, WIDGETS_ROOT, ...name.split('/'));
  const read = async (name: string) => (file(name).exists ? file(name).text() : null);
  return {
    async list(folder) {
      const dir = new Directory(group, WIDGETS_ROOT, folder);
      if (!dir.exists) return [];
      const found = await Promise.all(
        dir
          .list()
          .filter((entry) => entry instanceof File && entry.name.endsWith('.json'))
          .map(async (entry) => ({ name: `${folder}/${entry.name}`, text: await read(`${folder}/${entry.name}`) })),
      );
      return found.filter((entry): entry is { name: string; text: string } => entry.text !== null);
    },
    read,
    async write(name, text) {
      if (name === GATE) await native.excludeFromBackup(WIDGETS_ROOT);
      await native.writeShared(`${WIDGETS_ROOT}/${name}`, text);
    },
    async remove(name) {
      if (file(name).exists) file(name).delete();
    },
    async wipe() {
      // the gate goes first: without it nothing is shown and the notification extension writes nothing
      if (file(GATE).exists) file(GATE).delete();
      if (root.exists) root.delete();
    },
    reload: () => native.reloadWidgets(),
  };
}
