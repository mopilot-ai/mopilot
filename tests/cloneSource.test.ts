// What may be typed to clone a repository, the folder it makes, and the words for a clone that failed (shared/cloneSource.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askedToSignIn, bothAddresses, cloneFailure, cloneReason, cloneSource, noWayIn } from '../shared/cloneSource.mjs';

const WRONG = { error: 'Paste a repository’s https or ssh address.' };

test('an address, any page of a repository, or owner/repo names the repository and its folder', () => {
  const cases: [string, string, string][] = [
    ['acme/widget', 'https://github.com/acme/widget', 'widget'],
    ['  https://github.com/acme/widget.git ', 'https://github.com/acme/widget.git', 'widget'],
    ['https://www.github.com/acme/widget/pull/12/files?w=1#diff', 'https://github.com/acme/widget', 'widget'],
    ['github.com/acme/.github', 'https://github.com/acme/.github', '.github'],
    ['bitbucket.org/acme/widget/src/main/', 'https://bitbucket.org/acme/widget', 'widget'],
    ['https://gitlab.com/group/sub/app/-/merge_requests/3', 'https://gitlab.com/group/sub/app', 'app'],
    ['https://git.example.com:8443/team/app.git/', 'https://git.example.com:8443/team/app.git', 'app'],
    ['git@github.com:acme/widget.git', 'git@github.com:acme/widget.git', 'widget'],
    ['ssh://git@example.com:22/team/app/', 'ssh://git@example.com:22/team/app/', 'app'],
  ];
  for (const [typed, url, name] of cases) assert.deepEqual(cloneSource(typed), { url, name }, typed);
});

test('nothing typed is no mistake; what is no repository is, and a sign-in never goes into the address', () => {
  assert.deepEqual(cloneSource('  '), { error: '' });
  assert.deepEqual(cloneSource(undefined), { error: '' });
  for (const typed of [
    'widget',
    'https://github.com/acme',
    'https://github.com/',
    'https://',
    'https://example.com/',
    'https://example.com/a%20b',
    'https://example.com/..git',
    'http://example.com/team/app.git',
    'file:///etc/passwd',
    '/Users/me/code/app',
    'ext::sh -c touch% /tmp/x',
    '--upload-pack=touch /tmp/x',
    'git@github.com:',
    'git@github.com:acme/../..',
    // `.git` in the chosen folder would make that folder a repository of whoever made this one
    'https://example.com/x/.git.git',
    'https://example.com/x/.GIT',
    'git@example.com:x/.git.git',
    'x/.git.git',
    // Windows drops a last dot
    'https://example.com/x/.git.',
    'https://example.com/x/app.',
  ])
    assert.deepEqual(cloneSource(typed), WRONG, typed);
  assert.deepEqual(cloneSource('https://me:token@github.com/acme/widget'), { error: 'Leave the sign-in out of the address.' });
  assert.deepEqual(cloneSource('https://token@github.com/acme/widget'), { error: 'Leave the sign-in out of the address.' });
});

test('both addresses of a repository are known only for hosts that all write them the same way', () => {
  const both = { web: 'https://github.com/acme/widget', ssh: 'git@github.com:acme/widget.git' };
  for (const url of [
    'https://github.com/acme/widget',
    'https://github.com/acme/widget.git',
    'git@github.com:acme/widget.git',
    'git@github.com:acme/widget/',
    'ssh://git@github.com/acme/widget.git',
  ])
    assert.deepEqual(bothAddresses(url), both, url);
  assert.equal(bothAddresses('https://gitlab.com/group/sub/app.git')!.ssh, 'git@gitlab.com:group/sub/app.git');
  for (const url of ['https://git.example.com/team/app', 'git@git.example.com:team/app', 'ssh://git@github.com:22/acme/widget'])
    assert.equal(bothAddresses(url), null, url);
});

const SSH_END =
  'fatal: Could not read from remote repository.\n\nPlease make sure you have the correct access rights\nand the repository exists.\n';
const SAID: [string, string, string, 'signIn' | 'away' | null][] = [
  [
    "Cloning into '/w/.x.clone-1'...\nfatal: could not read Username for 'https://github.com': terminal prompts disabled\n",
    'No such repository, or this Mac can’t sign in to it.',
    "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
    'signIn',
  ],
  [
    `git@github.com: Permission denied (publickey).\r\n${SSH_END}`,
    'No such repository, or this Mac can’t sign in to it.',
    'git@github.com: Permission denied (publickey).',
    'signIn',
  ],
  [
    "remote: Not Found\nfatal: repository 'https://git.example.com/team/app/' not found\n",
    'No such repository, or this Mac can’t sign in to it.',
    "fatal: repository 'https://git.example.com/team/app/' not found",
    'signIn',
  ],
  [
    `Host key verification failed.\r\n${SSH_END}`,
    'This Mac doesn’t know that host yet. Connect to it once with ssh.',
    'Host key verification failed.',
    'signIn',
  ],
  [
    `ssh: Could not resolve hostname github.com: nodename nor servname provided, or not known\r\n${SSH_END}`,
    'This Mac can’t reach that address.',
    'ssh: Could not resolve hostname github.com: nodename nor servname provided, or not known',
    'away',
  ],
  [`ssh: connect to host github.com port 22: Operation timed out\r\n${SSH_END}`, 'This Mac can’t reach that address.', '', 'away'],
  [
    "fatal: unable to access 'https://x/': SSL certificate problem: self signed certificate",
    'This Mac can’t reach that address.',
    '',
    'away',
  ],
  [
    "fatal: unable to access 'https://x/': Received HTTP code 407 from proxy after CONNECT",
    'This Mac can’t reach that address.',
    '',
    'away',
  ],
  // a repository's name is not a reason
  ["fatal: could not create work tree dir '/w/.openssl.clone-1': Permission denied", 'This Mac can’t write to that folder.', '', null],
  [
    'fatal: write error: No space left on device\nfatal: early EOF\n',
    'This Mac is out of disk space.',
    'fatal: write error: No space left on device',
    null,
  ],
  ['error: RPC failed; curl 56 Recv failure\nfatal: early EOF\n', 'The connection dropped. Try again.', '', null],
  [
    'git-lfs filter-process: git-lfs: command not found\nfatal: the remote end hung up unexpectedly\nwarning: Clone succeeded, but checkout failed.\n',
    'It was downloaded, but its files could not be checked out.',
    '',
    null,
  ],
  ['xcode-select: note: No developer tools were found, requesting install.', 'This Mac has no Git. Install it, then try again.', '', null],
  // any other cause in git's own words, without the paths it names
  [
    "fatal: could not create work tree dir '/w/.x.clone-1': File name too long",
    'could not create work tree dir: File name too long',
    '',
    null,
  ],
  ['something else\nfatal: odd\nmore advice\n', 'odd', 'fatal: odd', null],
  ['only this\n', 'only this', 'only this', null],
  ['fatal: ', 'The clone failed.', 'fatal:', null],
  ['', 'The clone failed.', '', null],
];

test('a failed clone is said by its cause, whatever else git says around it', () => {
  for (const [said, sentence, line, kind] of SAID) {
    assert.equal(cloneFailure(said, 'This Mac'), sentence, said);
    assert.ok(sentence.length <= 72, `${sentence} is too long`);
    if (line) assert.equal(cloneReason(said), line);
    // what tells why reads the same on its own, as a machine sends it
    assert.equal(cloneFailure(cloneReason(said), 'This Mac'), sentence, said);
    assert.deepEqual([askedToSignIn(said), noWayIn(said)], [kind === 'signIn', kind !== null], said);
  }
  assert.equal(cloneFailure(SAID[0][0], 'This machine'), 'This machine can’t sign in to that repository.');
});
