// Which saved project folder holds a repository: one with a git remote that is it, else one only named like it.
import { useStore } from '../../../store/core';
import { native } from '../../../lib/native';
import { ignoring } from '../../../lib/ignored';
import { basename } from '../../../lib/paths';
import { githubRepo, validRepository } from '../../../../shared/mainRepairRepository.mjs';

/** How long one folder may take to answer: a hung disk must not hold up the press. */
const SLOW_MS = 3000;

function git(path: string, args: string[]) {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<null>((done) => (timer = setTimeout(done, SLOW_MS, null)));
  const answer = native.git.run(path, args).catch((e) => (ignoring("read a project folder's remotes")(e), null));
  return Promise.race([answer, late]).finally(() => clearTimeout(timer));
}

// Ways a person's own checkout reaches GitHub that a main repair's authority does not accept: an SSH host alias (a
// name with no dot, or "github.com-work"), GitHub's SSH-over-443 host, and an HTTPS address with a user name in it.
const HOST = String.raw`(?:[\w-]+|github\.com-[\w-]+|ssh\.github\.com)`;
const OWN_FORMS = [
  String.raw`ssh://(?:[\w.-]+@)?${HOST}(?::\d+)?/`,
  String.raw`(?:[\w.-]+@)?${HOST}:`,
  String.raw`https://[^/@]+@github\.com/`,
];
const OWN = new RegExp(String.raw`^(?:${OWN_FORMS.join('|')})([\w.-]+/[\w.-]+?)(?:\.git)?/?$`);

/** The "owner/name" a remote's address names, in lower case. */
function remoteRepo(url: string): string | null {
  const repo = githubRepo(url) ?? OWN.exec(url.trim())?.[1];
  return repo && validRepository(repo) ? repo.toLowerCase() : null;
}

/** The GitHub "owner/name" of each of the folder's remotes, `origin` first. */
async function remotesOf(path: string): Promise<string[]> {
  const listed = await git(path, ['remote', '-v']);
  if (!listed?.ok) return [];
  return listed.stdout
    .split('\n')
    .map((line) => line.split(/\s+/))
    .sort((a, b) => Number(b[0] === 'origin') - Number(a[0] === 'origin'))
    .map(([, url]) => (url ? remoteRepo(url) : null))
    .filter((repo): repo is string => repo !== null);
}

/** True when any of the folder's remotes is `owner/name` on GitHub. */
export async function hasRemote(path: string, repo: string): Promise<boolean> {
  return (await remotesOf(path)).includes(repo.toLowerCase());
}

/**
 * The project and folder that hold `repo` ("owner/name", or a bare name), else null; the project picked for new chats
 * comes first. `elsewhere`: only the folder's name matches, and none of its remotes is the repository.
 */
export async function checkoutOf(repo: string): Promise<{ id: string; path: string; elsewhere: boolean } | null> {
  const { savedProjects, newChatProjectId } = useStore.getState();
  const folders = [...savedProjects]
    .sort((a, b) => Number(b.id === newChatProjectId) - Number(a.id === newChatProjectId))
    .flatMap((p) => p.roots.map((r) => ({ id: p.id, path: r.path })));
  const full = repo.includes('/');
  if (full) {
    const holds = await Promise.all(folders.map((f) => hasRemote(f.path, repo)));
    const at = holds.indexOf(true);
    if (at >= 0) return { ...folders[at], elsewhere: false };
  }
  const name = repo.split('/').pop()!.toLowerCase();
  // a folder that is gone (or does not answer) can't hold the chat
  for (const folder of folders.filter((f) => basename(f.path).toLowerCase() === name))
    if ((await git(folder.path, ['--version']))?.ok) return { ...folder, elsewhere: full };
  return null;
}
