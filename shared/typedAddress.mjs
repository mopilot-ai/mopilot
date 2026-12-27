// What a person types or pastes into a Connect dialog, reduced to the address main keeps: a Jira site, a code host or an organization. The dialog's links and main read the same text the same way.

// a Jira page's own path, which a pasted address carries after the install's. Cloud's pages are under /jira, where a Data Center
// install is often put too: only the names Cloud alone has there count as pages
const PAGE = /\/(?:jira\/(?:software|core|your-work|servicedesk\/projects)|browse|projects|secure|plugins|issues|servicedesk)(?:\/.*)?$/;

/** The Jira site `text` names (https only, no user in it), else null. @param {unknown} text */
export function siteOf(text) {
  if (typeof text !== 'string') return null;
  const typed = text.trim();
  const schemed = typed.includes('://');
  try {
    const u = new URL(schemed ? typed : `https://${typed}`);
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    // a bare word is no address: an intranet name is taken with its https://
    if (!schemed && !u.hostname.includes('.')) return null;
    // Jira Cloud is always at its origin; a Server or Data Center install may be under a path, before its own pages
    const base = u.hostname.endsWith('.atlassian.net') ? '' : u.pathname.replace(PAGE, '').replace(/\/+$/, '');
    return `${u.origin}${base}`;
  } catch {
    return null;
  }
}

/**
 * The host, or the Azure DevOps organization, in what was typed: a pasted address loses its scheme, any user and its path,
 * and a dev.azure.com or <organization>.visualstudio.com one gives the organization.
 * @param {string} text
 */
export function typedHost(text) {
  const [host, first] = text
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/^[^/?#]*@/, '')
    .split(/[/?#]/);
  if (host.toLowerCase() === 'dev.azure.com' && first) return first;
  return host.replace(/\.visualstudio\.com$/i, '');
}
