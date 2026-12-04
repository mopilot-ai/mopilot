// The folder a connections link named, once its machine is added: checked on the machine, then picked for the next new chat (`activate`) or only remembered as that machine's folder.
import { hostFolders, folderNotice } from '../../../lib/hostFolders';
import { pickNewChatHost, setNewChatHostFolder } from '../../../store/projects';
import { navigate } from '../../../store/panes';
import { setPrefs, toast, useStore } from '../../../store/core';

/** True once the folder is in place; false when the machine does not have it, which is said. */
export async function openLinkedFolder(machine: { id: string; name: string }, folder: string, activate: boolean): Promise<boolean> {
  let path: string;
  try {
    ({ path } = await hostFolders.list(machine.id, { path: folder }));
  } catch (e) {
    toast(`${folder}: ${folderNotice(e)}`, 'error');
    return false;
  }
  if (activate) {
    pickNewChatHost(machine);
    setNewChatHostFolder(machine, path);
    navigate({ name: 'home' });
  } else {
    setPrefs({ hostFolders: { ...useStore.getState().prefs.hostFolders, [machine.id]: path } });
    toast(`Saved ${path} for ${machine.name}`);
  }
  return true;
}
