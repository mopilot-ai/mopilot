// Settings → Connectors → Apps → Jira: the user's own Jira site and token, kept encrypted in main (electron/platform/jiraSource.cjs), so agents can read, comment on and move Jira issues.

import { useEffect, useState } from 'react';
import { Row } from './Controls';
import { ConnectButton, DisconnectButton, UnreadRow, type ConnectSpec } from './ConnectDialog';
import { native } from '../../../lib/native';
import { errorText } from '../../../lib/ignored';
import { toast } from '../../../store/core';
import { siteOf } from '../../../../shared/typedAddress.mjs';

type Status = { connected: boolean; site: string | null; name?: string | null };

/** Jira Cloud, which takes the account's email with an API token; Server and Data Center take the token alone. */
const isCloud = (site: string) => /\.atlassian\.net(?=[/:?#]|$)/i.test(site.trim());

const JIRA: ConnectSpec = {
  name: 'Jira',
  fields: (v) => [
    {
      key: 'site',
      label: 'Site',
      placeholder: 'https://your-team.atlassian.net',
    },
    // asked for on any site: a Cloud site can have a domain of its own, which looks like a Server's
    { key: 'email', label: 'Account email', placeholder: 'Only for Jira Cloud', optional: !isCloud(v.site ?? '') },
    { key: 'token', label: 'Token', secret: true },
  ],
  link: (v) => {
    const typed = (v.site ?? '').trim();
    // an account email means Cloud, on a domain of its own too: its tokens are made at Atlassian
    if (!typed || isCloud(typed) || (v.email ?? '').trim()) return 'https://id.atlassian.com/manage-profile/security/api-tokens';
    // a Server or Data Center site makes its personal access tokens in the person's own profile there
    const site = siteOf(typed);
    return site && `${site}/secure/ViewProfile.jspa?selectedTab=com.atlassian.pats.pats-plugin:jira-user-personal-access-tokens`;
  },
  connect: (value) => native.jira.connect(value('site'), value('email'), value('token')),
};

const failed = (e: unknown) => toast(`Couldn't read the Jira connection: ${errorText(e)}`, 'error');

export function JiraConnection() {
  const [status, setStatus] = useState<Status | null>(null);
  // why the first read failed: the row stays, with the read offered again
  const [unread, setUnread] = useState('');
  const [attempt, setAttempt] = useState(0);
  const refresh = () => void native.jira.status().then(setStatus, failed);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Try again reads once more
  useEffect(() => {
    let live = true;
    setUnread('');
    native.jira.status().then(
      (s) => live && setStatus(s),
      (e) => live && setUnread(errorText(e)),
    );
    return () => {
      live = false;
    };
  }, [attempt]);
  if (unread) return <UnreadRow title="Jira" error={unread} onRetry={() => setAttempt((n) => n + 1)} />;
  if (!status) return null;
  const disconnect = async () => {
    try {
      await native.jira.disconnect();
      refresh();
    } catch (e) {
      toast(`Couldn't disconnect Jira: ${errorText(e)}`, 'error');
    }
  };
  return (
    <Row
      title="Jira"
      desc={
        status.connected
          ? [status.name, status.site?.replace(/^https:\/\//, '')].filter(Boolean).join(' · ')
          : 'Read, comment on and move issues.'
      }
    >
      {status.connected ? (
        <DisconnectButton name="Jira" onDisconnect={() => void disconnect()} />
      ) : (
        <ConnectButton spec={JIRA} onConnected={refresh} />
      )}
    </Row>
  );
}
