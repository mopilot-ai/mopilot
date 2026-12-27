// The browser toolbar's profile button: which profile the page is in, the same page in another one, and the one this chat's new tabs use.
import { DEFAULT_NAME, DEFAULT_PROFILE, partitionOf, profileOf } from '../../../shared/browserProfiles.mjs';
import { native } from '../../lib/native';
import { profileChange, useBrowserProfiles } from '../../store/browserProfiles';
import { toast, useStore } from '../../store/core';
import { navigate } from '../../store/panes';
import { Menu, MenuItem, MenuLabel, MenuSeparator, useAnchor } from '../ui/Popover';
import { ChevronDown } from '../ui/icons';

/** A new tab right after `tabId`, on the same page, in the profile `id`. */
export function openInProfile(tabId: string, chat: string | null, id: string) {
  const { paneTabs, diffPanel } = useStore.getState();
  const index = paneTabs.findIndex((t) => t.id === tabId);
  if (index < 0) return;
  const source = paneTabs[index];
  const copy = {
    id: `browser-${crypto.randomUUID()}`,
    kind: 'browser' as const,
    url: source.url,
    title: source.title,
    browserPartition: partitionOf(id),
    ...(chat ? { ownerChat: chat } : {}),
  };
  useStore.setState({
    paneTabs: [...paneTabs.slice(0, index + 1), copy, ...paneTabs.slice(index + 1)],
    paneActive: copy.id,
    diffPanel: { ...diffPanel, open: true },
  });
}

export function BrowserProfileButton({ tabId, chatId, partition }: { tabId: string; chatId: string | null; partition: string }) {
  const state = useBrowserProfiles(chatId);
  const menu = useAnchor<HTMLButtonElement>();
  if (!state.supported || !state.profiles.length) return null;
  const all = [{ id: DEFAULT_PROFILE, name: DEFAULT_NAME }, ...state.profiles];
  const here = profileOf(partition);
  // a chat's own storage ("This chat only") is no profile
  const label = all.find((p) => p.id === here)?.name ?? 'This chat';
  const pick = async (id: string, name: string) => {
    if (await profileChange(native.browser.profiles.pickChat(chatId!, id)))
      toast(`New tabs in this chat use ${name}. Open tabs keep theirs.`);
  };
  return (
    <>
      <button
        type="button"
        ref={menu.ref}
        className="browser-btn browser-profile"
        aria-label={`Browser profile: ${label}`}
        title="Browser profile"
        aria-haspopup="menu"
        aria-expanded={menu.open}
        onClick={menu.toggle}
      >
        <span className="browser-profile-name">{label}</span>
        <ChevronDown size={12} />
      </button>
      <Menu anchor={menu.anchor} open={menu.open} onClose={menu.close} placement="bottom-end" width={240}>
        <MenuLabel>Open this page in</MenuLabel>
        {all
          .filter((p) => p.id !== here)
          .map((p) => (
            <MenuItem key={p.id} onSelect={() => openInProfile(tabId, chatId, p.id)}>
              {p.name}
            </MenuItem>
          ))}
        {chatId && (
          <>
            <MenuSeparator />
            <MenuLabel>This chat uses</MenuLabel>
            {all.map((p) => (
              <MenuItem key={p.id} checked={state.uses === p.id} onSelect={() => void pick(p.id, p.name)}>
                {p.name}
              </MenuItem>
            ))}
          </>
        )}
        <MenuSeparator />
        <MenuItem onSelect={() => navigate({ name: 'settings', section: 'browser', find: 'Browser profiles' })}>Manage profiles…</MenuItem>
      </Menu>
    </>
  );
}
