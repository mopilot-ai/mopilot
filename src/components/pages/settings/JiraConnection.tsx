// Settings → Connections → Jira: the user's own Jira site and token, kept encrypted in main (electron/platform/jiraSource.cjs) and shown only as the site and the token's last four characters, so agents can read, comment on and move Jira issues.

import { useEffect, useState } from 'react';
import { Group, Row } from './Controls';
import { native } from '../../../lib/native';
import { errorText } from '../../../lib/ignored';
import { isEnter } from '../../../lib/focus';
import { toast } from '../../../store/core';

type Status = { connected: boolean; site: string | null; last4: string | null };

export function JiraConnection() {
  const [status, setStatus] = useState<Status | null>(null);
  const [site, setSite] = useState('');
  const [email, setEmail] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    native.jira.status().then(
      (s) => live && setStatus(s),
      (e) => live && toast(`Couldn't read the Jira connection: ${errorText(e)}`, 'error'),
    );
    return () => {
      live = false;
    };
  }, []);
  if (!status) return null;
  const ready = !!site.trim() && !!token.trim();
  const connect = async () => {
    if (busy || !ready) return;
    setBusy(true);
    try {
      const r = await native.jira.connect(site.trim(), email.trim(), token.trim());
      if (!r.ok) return void toast(r.error, 'error');
      setToken('');
      setStatus(await native.jira.status());
      toast(r.name ? `Connected to Jira as ${r.name}` : 'Connected to Jira', 'success');
    } catch (e) {
      toast(`Couldn't connect Jira: ${errorText(e)}`, 'error');
    } finally {
      setBusy(false);
    }
  };
  const disconnect = async () => {
    try {
      await native.jira.disconnect();
      setStatus(await native.jira.status());
    } catch (e) {
      toast(`Couldn't disconnect Jira: ${errorText(e)}`, 'error');
    }
  };
  const enter = (e: React.KeyboardEvent) => isEnter(e) && connect();
  return (
    <Group title="Jira">
      {status.connected ? (
        <Row
          title="Jira"
          desc={`Connected to ${status.site} with the token ending in ${status.last4}. Agents can read, comment on and move its issues, with your approval for each change.`}
        >
          <button className="btn sm" onClick={disconnect}>
            Disconnect
          </button>
        </Row>
      ) : (
        <Row
          title="Jira"
          desc="Let agents read, comment on and move Jira issues, each change with your approval. Jira Cloud: your site, your account's email and an API token (id.atlassian.com, Security, API tokens). Server or Data Center: your site and a personal access token, no email. Kept encrypted on this computer."
        >
          <input
            className="text-input slim"
            placeholder="https://your-team.atlassian.net"
            aria-label="Jira site"
            autoComplete="off"
            value={site}
            onChange={(e) => setSite(e.target.value)}
            onKeyDown={enter}
          />
          <input
            className="text-input slim"
            placeholder="Email (Jira Cloud)"
            aria-label="Jira account email"
            autoComplete="off"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onKeyDown={enter}
          />
          <input
            className="text-input slim"
            type="password"
            placeholder="Token"
            aria-label="Jira token"
            autoComplete="off"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            onKeyDown={enter}
          />
          <button className="btn primary sm" disabled={busy || !ready} onClick={connect}>
            Connect
          </button>
        </Row>
      )}
    </Group>
  );
}
