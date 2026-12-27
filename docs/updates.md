# App update delivery

Verified dogfood and beta packages can be promoted between channels without
rebuilding. Their embedded versions stay unchanged; the static feed's additive `promotions` list and
the one-time legacy desktop bridge are described in that runbook.

Stable desktop installs read the public manifest at
`https://raw.githubusercontent.com/mopilot-ai/mopilot-code-release/main/updates/stable.json`.
They do not call the GitHub REST API or mopilot.ai to discover stable updates. The manifest contains
published stable builds, their platform and architecture, download URL, notes, date and rollout percentage.
The app selects the newest eligible build using the same deterministic install bucket as the authenticated
feed. Older published builds remain eligible when a newer staged rollout excludes the install; withdrawn
builds disappear. No install ID or account token is sent to GitHub.

Linux builds use the additive `linuxReleases` list. The existing `releases` and `promotions` lists retain
only macOS and Windows builds so older desktop readers can continue discovering their bridge updates.

Every enabled update channel checks 10–15 seconds after startup and then about once a minute (plus up to
five seconds of jitter and the time the previous check took). Checks do not overlap. Failed checks back off, up to about
15 minutes; a successful check resets the interval. GitHub's HTTP/CDN caches can delay a newly published
manifest even when the app checks every minute. macOS scheduled checks require an app in Applications.

On eligible macOS installations, **Restart to Update** appears after the helper has extracted the app
on the destination volume, verified it against the running app's designated requirement, and completed
its Gatekeeper assessment. The existing exit gate approves the restart. The helper waits for MoPilot
to exit, rechecks the signed bundle, swaps the bundles and asks macOS to launch the
installed version. If macOS rejects that launch, the helper restores the previous bundle. A normal
Quit applies the prepared update without reopening MoPilot. Builds without the helper and locations
where it cannot replace the app continue to use Electron's built-in updater.

Checks continue while a downloaded update waits for its restart. When a release publishes several versions
in a row, a strictly newer version replaces the waiting one before the restart (an install that stages its update
downloads it and offers the restart again once it is ready; any other is offered the newer package), so the app installs only the
newest version instead of upgrading once per version. A same or older version (a stale CDN copy), a failed
check and a restart already approved keep the waiting update; a newer download that fails offers it again,
with why. A Restart when idle waits for the newer update and restarts into it.

An explicit installed-rollback rule is the exception to newer-only selection. It names the exact
withdrawn running or staged version, selected channel, older checked target and operation UUID. The
source stays excluded from normal updates for that cohort while the rule is active or paused. On macOS
the target's SHA-256 and size are checked before handing it to the signed native updater; a withdrawn
stage loses restart authority before replacement starts and stays blocked if replacement fails. Its
cached copy may still apply on restart with Electron's built-in updater, so the client retains that
warning. The staged installer cancels its revoked helper.
Windows and Linux installs that update themselves follow the same rule and verify the target as every other
package (below); the others are offered the target package to install. See release lifecycle
for pause, restore, compatibility and old-client limits.

## Windows and Linux

Every feed reply names the SHA-256 and size the release registered for its package: the stable manifest's rows and the
authenticated feed's reply. A Windows or Linux install that updates itself installs nothing without them, and nothing
that differs from them. A feed that names none (an older server), and an unsigned Windows build, are offered the
package in the browser instead, for the rest of that run.

**Windows.** A per-user install (the NSIS installer's default, with `Uninstall MoPilot.exe` beside the app in a folder
the user can replace) updates itself like macOS: the scheduled check downloads the installer with progress and resume,
checks its checksum, and requires a valid Authenticode signature whose signer subject is the running app's (Azure
Artifact Signing reissues the certificate, its subject stays). An unsigned build, or an installer signed by anyone else,
is not run. Then **Restart to Update** appears, through the same exit gate and the same stealth restart after ten idle
minutes. At the restart a detached PowerShell helper, started outside the install folder, waits for MoPilot and every
other process running from that folder to exit, copies the folder aside, runs the installer silently into it
(`/S --updated /D=<folder>`, at most five minutes), and starts the new version. The new version confirms it started by
writing `update-health.json` in its profile as soon as Electron is ready, before any window; the helper then removes
the copy. An installer that fails or hangs, or a version that exits or does not confirm within two minutes, is
stopped; the failed folder is renamed aside (an open file can block deleting it, not renaming it) and the copy takes
its place and is started. When even that fails the helper starts the copy where it is, so every way out of the helper
leaves a version running. The next start reports the failed install as macOS does, and scheduled checks do not stage
that version again; **Check for updates** still offers it. A rollback restores the files; the Windows uninstall entry
keeps the newer version number until the next install. A per-machine install, which would need an administrator to
replace, is offered the installer in the browser as before. It is told apart by creating a file in the install folder
and its parent, since Windows' access check reads only the read-only attribute.

**Linux `.tar.gz`.** An unpacked `.tar.gz` in a folder the user owns updates itself the same way. Releases register a
checksum only for the `.deb`, so the app downloads the `.deb` the feed names, checks it, and unpacks its `/opt/MoPilot`
payload with the system `tar` into a folder beside the install, so the swap is a rename on one file system. At the
restart a detached `/bin/sh` helper waits for MoPilot to exit, renames the install aside, renames the new version into
its place and starts it, keeping it once it confirms it started and restoring the previous folder otherwise. The
`.deb`'s sandbox helper is unpacked without its setuid bit, as a `.tar.gz` ships it. An install whose
`chrome-sandbox` was made setuid root by hand is offered the package instead, because an unprivileged swap cannot keep
that. A rolled-back version is not staged again by scheduled checks, as on Windows. Linux packages carry no code
signature: the checksum, read from the HTTPS feed, is what ties the download to the registered release.

**Linux `.deb`.** A `.deb` install (dpkg lists the running executable) defers to the system package manager and keeps
the package download in the browser. Its files are owned by root under `/opt`, and its maintainer scripts set up the
sandbox helper, the desktop entry and the URL handler. Replacing them from the unprivileged app would need a password
prompt and would leave dpkg's record of the installed version wrong. Installing the downloaded `.deb` with the package
manager keeps both right. An AppImage is also offered the download.

On Windows and Linux only a restart applies a staged update: a normal Quit leaves the installed version, because only a
launch shows that the new version starts. A staged update left at quit is prepared again at the next check.

Beta and dogfood retain the authenticated MoPilot feed and use the same polling schedule as stable. Dogfood is for
staff; beta is for staff and accounts invited to the `beta` feature in Admin → Alpha. Anyone else is served stable. App
updates are owned by the main process, independently of the selected harness or whether a chat window is open.

With usage data on, the first run of a new version reports `update_installed`, and an update that fails to download,
prepare or install reports `update_failed` with its stage and target version, once per run. The
release train reads these per exact version.

## Publishing and deployment order

1. Give the web server's `GITHUB_RELEASE_TOKEN` Contents read and write, in addition to its existing Actions
   permissions, on the public `mopilot-ai/mopilot-code-release` repository. The desktop's manifest URL is
   fixed to that repository; the server's `GITHUB_RELEASE_REPO` must match it.
2. Apply additive database migrations and deploy the web changes before releasing a desktop build that uses this feed. Bootstrap the manifest
   with `POST /api/admin/releases/feed`, authenticated with the existing release publish bearer token.
   This endpoint also repairs a failed manifest sync without changing release state.
3. Verify that the public manifest exists, then release the desktop build through the existing release
   workflow. This code change alone does not publish or install a desktop build.

The admin portal and release API refresh the GitHub manifest after release registration, publish,
rollout, withdrawal and artifact-host changes. Compare-and-swap publication retries reload the current
catalog, so an older writer cannot overwrite a newer withdrawal. Each publication has a unique revision,
including when the catalog is unchanged, to prevent an older in-flight write from winning after a no-op.
Only public stable update fields are exported; private channels and account data are omitted.

## Discord announcement

Each push of `updates/stable.json` to the release repository runs `.github/release-repo/announce-stable.yml`
(`scripts/announceRelease.mjs`), which compares the feed with every earlier version of the file. When the newest macOS version at
100% rollout (what `/download` serves) is higher than any that was ever at 100%, it posts "MoPilot <version> is out", up to six highlights from that build's notes and
`https://mopilot.ai/download` to the Discord #announcements channel through the "MoPilot Releases" webhook (secret
`DISCORD_RELEASE_WEBHOOK_URL` on the release repository; a fork without it posts nothing). A rollout change below
100%, a pause and resume, a withdrawal or a rollback posts nothing, nor does a build of the old tagged scheme, and a failed post is not retried, so it is lost rather than doubled. The post
never ties into a release: the job continues on error. It does not run for a feed that was never pushed, so a manifest
repaired by hand posts when that edit adds a higher version.

A sync failure is reported as a failure, even though the database mutation may already have been saved.
Repair the feed with the authenticated endpoint above; until then GitHub can retain its previous catalog.
An invalid GitHub response is an update-check error, not an empty catalog. There is no automatic per-client
fallback to mopilot.ai if GitHub is unavailable.

The existing `scripts/github-release.mjs` uploads verified packages and records their GitHub download URLs.
A legacy build without a recorded GitHub mirror retains its original download URL in the static manifest;
mirror those builds with that script to move their downloads off the website too. Existing desktop builds
continue using the MoPilot feed until they install a build with the new updater.

## Homebrew cask

macOS users can install the app with `brew install --cask mopilot-ai/tap/mopilot` from the public tap
`mopilot-ai/homebrew-tap`, which that command taps and trusts. Each push of `updates/stable.json` to the release
repository also runs `.github/release-repo/homebrew-tap.yml`, which writes `Casks/mopilot.rb` with
`scripts/homebrewCask.mjs` from the feed's `main`. The cask names the newest plain version whose macOS arm64 and x64 zips
are both at 100% rollout on the GitHub release, with each zip's registered SHA-256. That is what `/download` serves, except
that `/download` picks each architecture on its own, so while one architecture lags the cask keeps the previous version
for both. A rollout below 100% changes nothing, and a pause, withdrawal or rollback that removes the version from the feed
moves the cask back to the newest one left. The cask's `livecheck` applies the same version rule to the published feed, without checking each zip's host and SHA-256.

A changed cask is installed from a local tap on an Apple silicon and an Intel runner (`brew style`, `brew audit --online`
without the livecheck version comparisons, which read a cached copy of the feed; install; version and architecture; `codesign`;
Gatekeeper must report a notarized Developer ID; then `brew uninstall --zap`). Only when both pass is it pushed to the tap
with the deploy key in secret `HOMEBREW_TAP_DEPLOY_KEY` (deploy keys must be allowed in the organization's settings). A
fork without `SOURCE_REPO` renders nothing, and without the key pushes nothing. Started by hand, the workflow checks the
cask that would be in the tap and pushes it only with `publish`; such a check never replaces a pending publishing run. A
failed run never affects a release: the tap keeps its previous cask until the next feed push. The tap's own workflow runs
the same checks on pull requests and, after each push to its `main`, installs the published cask exactly as users do.

The cask sets `auto_updates`: the app keeps updating itself in /Applications, and `brew upgrade` replaces it only when
the installed app is older than the cask. `brew uninstall --zap` removes its settings and caches but leaves `~/.mopilot`,
which holds agent worktrees, plugins and connectors.

## When a download waits

On a Mac, a download does not start by itself on battery below 40 percent, or while the network the system
lists is marked expensive (a personal hotspot) or constrained (Low Data Mode). The sidebar and Settings › About
say "Waiting for power" or "Waiting for Wi-Fi" with "Download now"; the machine is read again each minute and
the download goes on by itself. A rollback never waits (the feed has no other urgency mark), a ready update
stays on offer while a newer one would have to wait, turning automatic updates off drops a wait that no one
asked for, and where the system cannot tell (Windows, Linux, a
failed command) the update downloads as before. Owner: `electron/updates/waits.cjs`.

## Agents' command-line tools

Each agent's Version row has "New versions": "Remind me" (default), "Update by itself" or "Off" (no note in the
harness picker or the All agents banner, and Update all leaves it out; the agent's own page still offers the
update). "Remind me" shows the picker's note on one opening for each new version. By itself runs the same
command as the Update button, only while no chat of that agent runs, one agent at a time and once per version
(choosing it again after another setting tries a cancelled or failed version once more).
Installs MoPilot cannot identify, or that need admin rights, are never touched. Owner:
`electron/harness/autoUpdates.cjs`.

## Suggested next message

Settings › General › Chats, "Suggest a next message": "Where built in" (default: Claude Code, Codex and ACP
agents that send their own), "Every agent" (MoPilot also writes one for the other ACP agents that offer a small model, at most 12 words,
on that model and with no tools, only for the chat on screen, never for MoMo or under ten percent of the plan) or
"Off". Tab or the "Tab" button takes it; typing hides it. Owner: `electron/app/nextSteps.cjs`.
