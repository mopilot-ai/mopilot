// What a person types to clone a repository (an https or ssh address, any page of a repository on a known code host, or owner/repo on GitHub), and why a clone failed.
import { publicRemote } from './host/codeTransfer.mjs';

const ADDRESS = 'Paste a repository\u2019s https or ssh address.';
/** Hosts whose repositories are the first two parts of a path: what follows is a page of theirs. */
const TWO_PARTS = new Set(['github.com', 'bitbucket.org']);

/**
 * The folder a repository clones into: the last part of its address without `.git`; '' for one that is no plain folder name. Never `.git` itself:
 * the folder around it would become a repository of whoever made the other one, whose settings name programs git runs.
 * @param {string | undefined} last
 */
export const cloneFolder = (last) => {
  const name = (last ?? '').replace(/\.git$/i, '');
  return /^[\w.][\w.-]*$/.test(name) && !/\.$|^\.git$/i.test(name) ? name : '';
};

/** The parts of a web address's path that name the repository; GitLab puts a repository's own pages below `/-/`. @param {string} host @param {string} pathname */
function repositoryParts(host, pathname) {
  const parts = pathname.split('/').filter(Boolean);
  if (TWO_PARTS.has(host)) return parts.slice(0, 2);
  const pages = parts.indexOf('-');
  return pages > 0 ? parts.slice(0, pages) : parts;
}

/**
 * The address to clone and the folder it makes, or what is wrong ('' while nothing is typed).
 * @param {unknown} text
 * @returns {{ url: string, name: string } | { error: string }}
 */
export function cloneSource(text) {
  const typed = String(text ?? '').trim();
  if (!typed) return { error: '' };
  let address = typed;
  if (/^[\w-]+\/[\w.-]+$/.test(typed)) address = `https://github.com/${typed}`;
  else if (/^(www\.)?(github\.com|gitlab\.com|bitbucket\.org)\//i.test(typed)) address = `https://${typed}`;
  if (!/^https:\/\//i.test(address)) {
    const url = /^(ssh:\/\/|git@)/i.test(address) ? publicRemote(address) : null;
    const name = url && cloneFolder(url.replace(/\/+$/, '').split(/[/:]/).pop());
    return url && name ? { url, name } : { error: ADDRESS };
  }
  if (!URL.canParse(address)) return { error: ADDRESS };
  const u = new URL(address);
  // git keeps a clone's address in the repository's own config, a token in it included
  if (u.username || u.password) return { error: 'Leave the sign-in out of the address.' };
  const host = u.host.replace(/^www\./, '');
  const parts = repositoryParts(host, u.pathname);
  const name = cloneFolder(parts.at(-1));
  return name && parts.length > (TWO_PARTS.has(host) ? 1 : 0) ? { url: `https://${host}/${parts.join('/')}`, name } : { error: ADDRESS };
}

/** A repository of a code host whose web and ssh addresses all read the same, by both; null for any other. @param {string} url @returns {{ web: string, ssh: string } | null} */
export function bothAddresses(url) {
  // ssh://git@host/path is git@host:path written in full
  const short = url.replace(/^ssh:\/\/git@([^/:]+)\//, 'git@$1:');
  const m = /^(?:https:\/\/|git@)(github\.com|gitlab\.com|bitbucket\.org)[:/](.+?)(?:\.git)?\/?$/.exec(short);
  return m && { web: `https://${m[1]}/${m[2]}`, ssh: `git@${m[1]}:${m[2]}.git` };
}

/** What git said without the names it quotes: a repository may be called openssl. @param {string} said */
const unquoted = (said) => said.replace(/'[^'\n]*'/g, "''");

const UNREACHABLE =
  /Could not resolve|Failed to connect|Couldn't connect|Connection (timed out|refused|reset|closed)|Operation timed out|Network is (unreachable|down)|No route to host|\bSSL[ _](certificate|connect|error|read|write)|certificate verif|from proxy|returned error: 5\d\d/i;
const SIGN_IN =
  /could not read (Username|Password)|Authentication failed|Permission denied \(|Host key verification|Repository (?:'' )?not found|could not read from remote|error: 40[13]/i;

/** Why a clone failed, by how git says it, and the sentence for it; the first that fits. @type {[RegExp, (where: 'This Mac' | 'This machine') => string][]} */
const REASONS = [
  [/No space left|Disk quota/i, (where) => `${where} is out of disk space.`],
  // the git macOS has before its developer tools are installed
  [/xcode-select|invalid active developer path/i, (where) => `${where} has no Git. Install it, then try again.`],
  [UNREACHABLE, (where) => `${where} can\u2019t reach that address.`],
  [/checkout failed|unable to checkout/i, () => 'It was downloaded, but its files could not be checked out.'],
  [/Host key verification/i, (where) => `${where} doesn\u2019t know that host yet. Connect to it once with ssh.`],
  [
    SIGN_IN,
    // a code host answers a wrong address and a private repository the same way; a machine may be lent a sign-in, so it names that
    (where) =>
      where === 'This Mac'
        ? 'No such repository, or this Mac can\u2019t sign in to it.'
        : `${where} can\u2019t sign in to that repository.`,
  ],
  [/early EOF|hung up|unexpected disconnect|RPC failed|index-pack/i, () => 'The connection dropped. Try again.'],
  [/Permission denied/i, (where) => `${where} can\u2019t write to that folder.`],
];

/** Whether git never got to the repository this way: it could not be reached, or asked for a sign-in. @param {string} said */
export const noWayIn = (said) => UNREACHABLE.test(unquoted(said)) || SIGN_IN.test(unquoted(said));

/** Whether git failed because it was asked to sign in, or a private repository was hidden from it. @param {string} said */
export const askedToSignIn = (said) => !UNREACHABLE.test(unquoted(said)) && SIGN_IN.test(unquoted(said));

/** The one line of what git said that tells why: the one a reason is known by, else its own `fatal:` line, else the last. @param {string} said */
export function cloneReason(said) {
  const lines = said
    .split(/[\r\n]+/)
    .map((line) => line.trim())
    .filter(Boolean);
  for (const [looks] of REASONS) {
    const line = lines.find((l) => looks.test(unquoted(l)));
    if (line) return line;
  }
  return lines.find((line) => /^(fatal|error):/.test(line)) ?? lines.at(-1) ?? '';
}

/**
 * Why a clone failed, from what git said: the cause in words, else git's own line without the paths it names.
 * @param {string} said
 * @param {'This Mac' | 'This machine'} where
 */
export function cloneFailure(said, where) {
  const known = REASONS.find(([looks]) => looks.test(unquoted(said)));
  if (known) return known[1](where);
  const own = unquoted(cloneReason(said)).replace(/^(fatal|error):\s*/i, '');
  return own.replace(/\s*''/g, '').trim() || 'The clone failed.';
}
