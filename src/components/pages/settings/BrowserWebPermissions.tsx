// Settings → Browser → Site permissions: sites the built-in browser lets use the camera, microphone, location or notifications for good, each with Remove.
//
// "Always allow for this site" on a page's permission card (electron/capabilities/browser/webPermissions.cjs)
// is kept in browser-web-permissions.json for every harness's chats; removing a site makes its pages ask again.
import { ownTable } from '../../../../shared/ownTable.mjs';
import { useEffect, useState } from 'react';
import { native, type WebPermissionSite } from '../../../lib/native';
import { toast } from '../../../store/core';
import { useBrowserProfiles } from '../../../store/browserProfiles';
import { errorText } from '../../../lib/ignored';
import { Group, Row } from '../Settings';

const LABELS: Record<WebPermissionSite['permissions'][number], string> = ownTable({
  camera: 'Camera',
  microphone: 'Microphone',
  geolocation: 'Location',
  notifications: 'Notifications',
});

/** What a site may use, as one line ("Camera, Microphone"). */
export const permissionsText = (site: WebPermissionSite) => site.permissions.map((p) => LABELS[p] ?? p).join(', ');

/** A site's permissions in one profile; no profile id: the shared one. */
type Allowed = WebPermissionSite & { profile?: { id: string; name: string } };

const inProfile = (list: WebPermissionSite[], profile?: Allowed['profile']): Allowed[] =>
  (Array.isArray(list) ? list : []).map((site) => ({ ...site, ...(profile ? { profile } : {}) }));

export function BrowserWebPermissions() {
  const { profiles } = useBrowserProfiles();
  const [sites, setSites] = useState<Allowed[] | null>(null);
  // a list that couldn't be read says so: "No sites" would hide permissions that are still granted. The other profiles' still show
  const [failed, setFailed] = useState<string | null>(null);
  const [reads, setReads] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `reads` only says to read again
  useEffect(() => {
    let live = true;
    setFailed(null);
    void Promise.allSettled([
      native.browser.webPermissions().then((s) => inProfile(s)),
      ...profiles.map((p) => native.browser.webPermissions(p.id).then((s) => inProfile(s, p))),
    ]).then((lists) => {
      if (!live) return;
      const refused = lists.find((list) => list.status === 'rejected');
      setFailed(refused ? errorText(refused.reason) : null);
      setSites(lists.flatMap((list) => (list.status === 'fulfilled' ? list.value : [])));
    });
    return () => {
      live = false;
    };
  }, [reads, profiles]);
  const remove = async ({ origin, profile }: Allowed) => {
    try {
      const left = profile
        ? await native.browser.forgetWebPermission(origin, profile.id)
        : await native.browser.forgetWebPermission(origin);
      setSites((all) => [...all!.filter((s) => s.profile?.id !== profile?.id), ...inProfile(left, profile)]);
    } catch {
      toast("Couldn't remove the site permission. Please try again.", 'error');
    }
  };
  return (
    <Group title="Site permissions" desc="Sites you chose “Always allow” for in the built-in browser. Removing one makes it ask again.">
      {failed && (
        <Row title="Couldn't read site permissions" desc={failed}>
          <button className="btn-pill soft" onClick={() => setReads((n) => n + 1)}>
            Retry
          </button>
        </Row>
      )}
      {sites && (sites.length > 0 || !failed) && (
        <Row
          title={sites.length === 0 ? 'No sites' : 'Always allowed'}
          desc={
            sites.length === 0 ? 'Sites you always allow to use your camera, microphone, location or notifications show here.' : undefined
          }
        >
          {sites.length > 0 && (
            <ul className="web-permission-sites">
              {sites.map((site) => (
                <li key={`${site.profile?.id} ${site.origin}`}>
                  <span>
                    {site.origin} · {permissionsText(site)}
                    {site.profile ? ` · ${site.profile.name}` : ''}
                  </span>
                  <button
                    className="btn-pill soft"
                    aria-label={`Remove ${site.origin}${site.profile ? ` in ${site.profile.name}` : ''}`}
                    onClick={() => remove(site)}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Row>
      )}
    </Group>
  );
}
