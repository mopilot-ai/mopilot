// Windows self-update: a per-user NSIS install runs its signed installer silently after quit and restores the old app if the new one does not start.
const path = require('node:path');
const { fs } = require('../platform/ports/fs.cjs');
const { proc } = require('../platform/ports/proc.cjs');
const { noteIgnored } = require('../ignored.cjs');
const { HEALTH_FILE, HELPER_WAIT_S, verifyPackage, helperStage, scratchFolders } = require('./desktopStage.cjs');
const { desktop } = require('../../shared/edition.json');

const POWERSHELL = 'powershell.exe';
const PS_FLAGS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass'];
/** How long the silent installer may run before the helper stops it and restores the copy. */
const INSTALL_WAIT_S = 300;

/**
 * The helper, run by PowerShell once the app has quit, from outside the install (a folder that is a process's working
 * directory cannot be moved): wait for every process running from the install, copy it aside, run the installer
 * silently into the same folder (at most five minutes), start the new version and keep it once it confirms it started
 * (desktopStage.cjs confirmStarted). An installer that fails or hangs, or a version that exits or never confirms, is
 * stopped; the failed folder is renamed aside (a file still open cannot be deleted, a folder can still be renamed) and
 * the copy takes its place. Every way out starts a working version: the copy when it cannot be put back (the failed
 * folder then returns, so the shortcut still finds an app). Versions start in the user's profile, never in the install.
 */
const HELPER = `param([int]$AppPid, [string]$Installer, [string]$InstallDir, [string]$Exe, [string]$Health, [string]$Version)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $env:TEMP
$backup = "$InstallDir.mopilot-previous"
$failed = "$InstallDir.mopilot-failed"
function Write-Health([string]$state) { Set-Content -LiteralPath $Health -Encoding ascii -Value ('{"version":"' + $Version + '","state":"' + $state + '"}') }
function Get-Installed { Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith("$InstallDir\\", 'OrdinalIgnoreCase') } }
function Stop-Installed { Get-Installed | Stop-Process -Force -ErrorAction SilentlyContinue; Start-Sleep -Seconds 2 }
function Start-App([string]$path) { try { Start-Process -FilePath $path -WorkingDirectory $env:USERPROFILE | Out-Null } catch {} }
try { Wait-Process -Id $AppPid -Timeout ${HELPER_WAIT_S} } catch {}
if (Get-Process -Id $AppPid -ErrorAction SilentlyContinue) { exit 1 }
for ($i = 0; $i -lt 30 -and (Get-Installed); $i++) { Start-Sleep -Seconds 1 }
if (Get-Installed) { Stop-Installed }
try {
  if (Test-Path -LiteralPath $backup) { Remove-Item -LiteralPath $backup -Recurse -Force }
  Copy-Item -LiteralPath $InstallDir -Destination $backup -Recurse
} catch {
  Start-App $Exe
  exit 1
}
$kept = $false
try {
  Write-Health 'waiting'
  $setup = Start-Process -FilePath $Installer -ArgumentList @('/S', '--updated', "/D=$InstallDir") -PassThru
  $null = $setup.Handle
  if (-not $setup.WaitForExit(${INSTALL_WAIT_S} * 1000)) { Stop-Process -Id $setup.Id -Force -ErrorAction SilentlyContinue }
  elseif ($setup.ExitCode -eq 0) {
    $app = Start-Process -FilePath $Exe -WorkingDirectory $env:USERPROFILE -PassThru
    for ($i = 0; $i -lt ${HELPER_WAIT_S} -and -not $kept; $i++) {
      Start-Sleep -Seconds 1
      $kept = (Get-Content -LiteralPath $Health -Raw -ErrorAction SilentlyContinue) -match '"state":"started"'
      if (-not $kept -and $app.HasExited) { break }
    }
  }
} catch {}
if ($kept) {
  Remove-Item -LiteralPath $backup -Recurse -Force -ErrorAction SilentlyContinue
  exit 0
}
Stop-Installed
$restored = $false
for ($i = 0; $i -lt 10 -and -not $restored; $i++) {
  try {
    if (Test-Path -LiteralPath $failed) { Remove-Item -LiteralPath $failed -Recurse -Force -ErrorAction SilentlyContinue }
    if (Test-Path -LiteralPath $InstallDir) { Rename-Item -LiteralPath $InstallDir -NewName (Split-Path -Leaf $failed) }
    try { Rename-Item -LiteralPath $backup -NewName (Split-Path -Leaf $InstallDir) }
    catch {
      if (-not (Test-Path -LiteralPath $InstallDir) -and (Test-Path -LiteralPath $failed)) { Rename-Item -LiteralPath $failed -NewName (Split-Path -Leaf $InstallDir) }
      throw
    }
    $restored = $true
  } catch { Start-Sleep -Seconds 2 }
}
Write-Health 'rolled-back'
if ($restored) {
  Remove-Item -LiteralPath $failed -Recurse -Force -ErrorAction SilentlyContinue
  Start-App $Exe
} else { Start-App (Join-Path $backup (Split-Path -Leaf $Exe)) }
exit 1
`;

/** PowerShell's single-quoted literal of a path. */
const quoted = (value) => `'${String(value).replaceAll("'", "''")}'`;

/**
 * Each file's Authenticode status and signer subject, in order, read by PowerShell.
 * @param {string[]} files
 * @returns {Promise<{ status: string, subject: string }[]>}
 */
function authenticode(files, run = proc.execFile) {
  const script = files
    .map((file) => `$s = Get-AuthenticodeSignature -LiteralPath ${quoted(file)}; "$($s.Status)|$($s.SignerCertificate.Subject)"`)
    .join('; ');
  return new Promise((resolve, reject) =>
    run(POWERSHELL, [...PS_FLAGS, '-Command', script], { timeout: 60_000, windowsHide: true }, (error, out) => {
      if (error) return reject(new Error(`Could not read the update's signature: ${error.message}`));
      const lines = String(out).trim().split(/\r?\n/);
      if (lines.length !== files.length || lines.some((line) => !line.includes('|')))
        return reject(new Error("Could not read the update's signature."));
      resolve(
        lines.map((line) => {
          const at = line.indexOf('|');
          return { status: line.slice(0, at), subject: line.slice(at + 1).trim() };
        }),
      );
    }),
  );
}

/**
 * The installer must carry a valid Authenticode signature from the same signer as the running app (the certificate is
 * reissued, its subject stays): an unsigned build, or an installer signed by anyone else, is not run.
 */
async function checkSigner(installer, exe, url, run = proc.execFile) {
  const [setup, app] = await authenticode([installer, exe], run);
  if (app.status !== 'Valid' || !app.subject)
    // an unsigned build is offered the package instead (windows.cjs offerPackage)
    throw Object.assign(
      new Error(`This copy of MoPilot is not signed, so it cannot install updates itself. Download the update from ${url}`),
      {
        offerPackage: true,
      },
    );
  if (setup.status !== 'Valid' || setup.subject !== app.subject)
    throw new Error('The downloaded installer is not signed by MoPilot. Check for updates to try again.');
}

/**
 * Whether this copy can update itself: a per-user NSIS install (its uninstaller beside the app) in a folder the user may
 * replace. Anything else (a per-machine install, a copied folder) keeps the installer download in the browser.
 * @param {{ getPath: (name: 'exe' | 'userData') => string }} app
 */
function windowsInstaller(
  app,
  { platform = process.platform, disk = fs, launch = proc.spawn, run = proc.execFile, pid = process.pid } = {},
) {
  if (platform !== 'win32') return null;
  const exe = app.getPath('exe');
  if (typeof exe !== 'string' || !path.isAbsolute(exe)) return null;
  const dir = path.dirname(exe);
  try {
    disk.accessSync(path.join(dir, `Uninstall ${desktop.name}.exe`), disk.constants.F_OK);
    // a real write: Windows' access check reads only the read-only attribute, so Program Files would pass it
    for (const folder of [dir, path.dirname(dir)])
      disk.rmSync(disk.mkdtempSync(path.join(folder, '.mopilot-update-')), { recursive: true });
  } catch (error) {
    noteIgnored('check if this Windows install can update itself', error, ['EACCES', 'ENOENT', 'EPERM', 'EROFS']);
    return null;
  }
  const userData = app.getPath('userData');
  const folders = scratchFolders(path.join(userData, 'update-install'), disk);
  return {
    restartOnly: true,
    /**
     * @param {string} file the downloaded installer
     * @param {string} version
     * @param {AbortSignal} signal
     * @param {unknown} _lost the stage never stops by itself
     * @param {{ url: string, sha256?: string, size?: number }} update
     */
    async prepare(file, version, signal, _lost, update) {
      signal.throwIfAborted();
      await verifyPackage(file, update, disk);
      signal.throwIfAborted();
      return folders.stage(async (scratch) => {
        const installer = path.join(scratch, `${desktop.artifactPrefix}-Setup-${version}.exe`);
        await disk.promises.copyFile(file, installer);
        await checkSigner(installer, exe, update.url, run);
        signal.throwIfAborted();
        const helper = path.join(scratch, 'install.ps1');
        await disk.promises.writeFile(helper, HELPER, { mode: 0o600 });
        // -File passes each value as one argument, spaces and quotes included
        const args = [...PS_FLAGS, '-WindowStyle', 'Hidden', '-File', helper, '-AppPid', String(pid), '-Installer', installer];
        args.push('-InstallDir', dir, '-Exe', exe, '-Health', path.join(userData, HEALTH_FILE), '-Version', version);
        return helperStage({ command: POWERSHELL, args, scratch, release: folders.release, launch, disk });
      });
    },
  };
}

module.exports = { windowsInstaller, authenticode, checkSigner, HELPER };
