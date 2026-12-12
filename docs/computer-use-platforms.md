# Computer use on Windows and Linux

MoPilot's computer use runs on macOS, and on Windows and (observe only) Linux behind switches that ship off: main talks to the macOS helper (`native/helper`) or the Linux helper (`native/linux-helper`) over a private socket, or to the Windows helper (`native/windows-helper`) over a named pipe, with the same newline-delimited JSON-RPC 2.0 (`electron/capabilities/computer.cjs`, the launch in `computerLaunch.cjs`). One module decides which systems have a helper, `electron/capabilities/computerPlatforms.cjs`, and every surface reads it: capability health (Settings, the welcome page, what works), the helper's start, and the briefs that need computer use (`electron/app/orchestration.cjs` `harnessLacks`).

| System | State | Reason code | What it says |
|---|---|---|---|
| macOS | supported | — | the helper's own states (permissions, missing, starting) |
| Windows, switch off (the default) | unavailable | `computer.windows` | "Computer use on Windows is in preview and turned off." (#5881 said "isn’t built for Windows yet" until the helper existed) |
| Windows, switch on | supported | — | the Windows helper's states (missing, starting); it has no permissions to grant |
| Linux, switch off (the default), and the rest | unavailable | `computer.platform` | "Computer use isn’t available on this system." (health: "unavailable on Linux") |
| Linux, switch on | supported, with limits | — | the Linux helper's states (missing, couldn't start); only the app and window list tools are shown |

The tools are hidden where it is unavailable, and a brief that needs computer use is not given to a harness there (`harnessLacks` reads the system only, so this holds even while a fake helper is connected). A helper that is already listening (`connectTo`, the e2e tests' fake helper) is still used by the tools on any system and judged on what it reports: that is the seam a Windows helper plugs into. A Host's own desktop (docs/host.md, "The Host's own desktop") keeps its own macOS gate in `host/src/helperClient.mjs`, and a Host without its helper reports `desktop: false`, so the app offers nothing there.

## The Linux helper (observe only)

`native/linux-helper` is a Node helper speaking the same protocol. It runs only while
`shared.computerUse.linuxHelper` (a `toggle` flag, off) and `shared.computerUse.enabled` are both on; in an unpackaged
build, `MOPILOT_FLAGS=shared.computerUse.linuxHelper=1`. **It is not packaged**: only a checkout has it, so the vendored runtime has no entry in the shipped notices; packaging it needs one (`scripts/third-party/`). It reads the
desktop through Orca's AT-SPI runtime, vendored byte for byte in `native/linux-helper/vendor/orca` (MIT,
`ORCA_FILES.md`, `tests/linuxHelperVendor.invariant.test.ts`), one `/usr/bin/python3` process per read, which needs
PyGObject, the AT-SPI introspection data and a running accessibility bus (`hello` fails with the runtime's reason
without them).

**Observe only.** Linux has no Esc or take-over guard here, so nothing may act. The helper serves `hello`, `ping`,
`shutdown`, `deny.set`, `permissions.*` (there are none to grant), `apps.list`, `apps.resolve`, `app.windows` and
`ax.snapshot` (which needs a pid). `control.state`, `control.release` and `turn.revoke` only report that nothing is
held. Every other method, so every input, clipboard, control-taking, launch and script method, answers `unsupported`
(code 15). The runtime is only ever asked for `handshake`, `list_apps`, `list_windows` and `get_app_state`, never to
restore (focus) a window or take a screenshot.

**Tools.** The runtime cannot say which app is in front, what displays there are or where the pointer is, so neither
the `computer_*` tools nor the screen-level `desktop_*` tools can work. Offered: `desktop_request_access` (view tier,
running apps only), `desktop_list_granted_applications`, `desktop_app_list_windows` and `desktop_app_release`. The
rest are hidden and refused with the reason, and a brief that needs computer use is not given to a harness. No tool
reaches `ax.snapshot` yet. What cannot be told (frontmost, main or minimized window) is `null`.

**Screenshots are off** (`screenshot`, `app.screenshot`, `app.zoom`): a window's capture is a region of the screen, and
without a trustworthy stacking order the helper cannot prove no denied window is in it.

**The floor.** An app is identified from `/proc/<pid>`: its executable, or for an interpreter the script or module it
runs (every argument is checked too), plus its accessible name. Never shown: MoPilot (main's and the helper's process trees, and anything named
MoPilot), password managers, password and authentication prompts (polkit agents, sudo front ends, pinentry, keyrings and secret services, askpass, network, Bluetooth, disk and online-account sign-ins), the
desktop shells that draw such prompts and lock screens (GNOME Shell, Cinnamon), system settings, screen lockers,
greeters and desktop portals, and main's own deny ids. Fail closed: another user's process, a sandbox proxy (Flatpak) or wrapper, `wine` and
emulators, inline interpreter code, and runtimes whose arguments do not name the app (Java, Mono, .NET, a shared
Electron and others) are not shown at all. The rules go by name, so a prompt or manager they do not name can still be
listed. The runtime's own
password-manager check also refuses an app with such a window title, nothing that names or hides a secret carries a value, a secure field (a password box or secret input) also loses everything below it; selected
text is never forwarded. To list apps the runtime does read every app's name and top-level windows, denied ones
included; nothing of a denied app leaves the helper.

**Launch and transport.** Main runs `bridge.mjs --launch <config>` with its own binary as Node. The config and the
socket sit in main's private folder; the helper refuses a config or folder open to others, deletes the config once
read, makes the socket `0600`, requires `hello` with the token first and serves one connection at a time. Node gives no
peer credentials on a unix socket, so unlike the macOS and Windows helpers it **cannot check that the connecting
process is main**; main does check that the `hello` pid is the process it spawned. The helper exits when main exits or
disconnects, or after 30 seconds without a connection. One request's
reads take at most 25 s in all, under main's 30 s call timeout, and errors never carry the runtime's output or a
traceback. Running the script with main's binary needs Electron's `RunAsNode` fuse: a packaged build with that fuse
off could not start the helper, which packaging has to settle. It keeps no turn gate (it holds nothing and main refuses a
stopped call itself) and carries no build stamp. On Wayland, window positions are not claimed.

**Not verified.** Its tests use a fake `/proc` and a stand-in runtime. It has not run on any real Linux desktop, X11
or Wayland, and no CI lane runs the vendored Python tests.

## Shortcuts refused by default

`electron/capabilities/contract/desktopBlockedKeys.cjs` (ported from Orca, notice beside it) lists, per platform, the shortcuts that quit or close an app, log out, lock, force quit, empty the Trash, power off or leave the session. Extra modifiers still match. Every harness reaches the same handlers:

- `desktop_key`, `desktop_hold_key` and `desktop_batch` refuse them, and the other whole-Mac shortcuts, unless the chat holds the user's `systemKeyCombos` grant.
- `desktop_app_key` and `computer_key` have no such grant and never press them, and `desktop_app_menu` never presses a menu item (by its English title) that quits, force quits, logs out, locks, shuts down or restarts.
- A key text holding anything but printable ASCII and plain white space is refused whole: a helper may trim an invisible character the policy would read as part of a name.
- Codex Computer Use presses its own keys, so MoPilot stops a turn whose program names a refused shortcut in a key call, and tells the model why. The program has already started, and a combination it builds, or writes behind a regular expression or inside a template's `${}`, is not seen.
- Not covered: `desktop_app_script`, and a click on a menu item or button on the display.

Text for the clipboard or a field must be a string of at most 16 MB (`desktopPasteText.cjs`).

## The Windows helper

`native/windows-helper` is a C#/.NET 8 helper, `MoPilotComputerUse.exe`, speaking the macOS helper's protocol. It runs
only while `shared.computerUse.windowsHelper` (a `toggle` flag, off) and `shared.computerUse.enabled` (off on Windows)
are both on; in an unpackaged build, `MOPILOT_FLAGS=shared.computerUse.enabled=1,shared.computerUse.windowsHelper=1`.
The Windows installer ships the helper in `resources/computer-use`, signed with the app's certificate. The release
job `core-win` publishes it, `scripts/package.mjs` packs it, `scripts/package-win.mjs` signs it, and `windows-verify`
checks its signature in the installed app (`scripts/windows-helper-package.mjs`). It is published self-contained as one
compressed exe of about 66 MB, so it runs on any Windows 10 or 11 with no .NET installed; .NET unpacks its native parts
to a cache folder on first launch. `DOTNET_DISABLE_GUI_ERRORS` keeps .NET's own dialog away should the bundle fail to
start (its error reaches main through stderr). A package built without the published helper still builds and says so.

- `src/Core`: everything that is not a Win32 call, built for any OS: the launch config, the JSON-RPC connection, the
  dispatcher (`Service.cs`, a port of `Helper.swift`), the deny floor, tiers, guard decisions, turn tokens, keys,
  coordinates and roles. `tests/Core.Tests` tests it against a fake desktop and runs on Linux as well.
- `src/Helper`: the exe. Win32 and UI Automation behind the core's `IDesktop`.
- `tests/Helper.Tests` and `tests/TestWindow`: the built exe driven over its pipe on a real desktop, against a window
  the tests open.

Build a checkout's helper where main looks for it with
`dotnet publish native/windows-helper/src/Helper -c Release -o native/windows-helper/build`. Run the core's tests
anywhere with `dotnet test native/windows-helper/tests/Core.Tests`. The helper's tests move the real mouse and type on
the real keyboard, so they run on CI's Windows runner and never on a person's computer.

### How it maps the protocol

- **Launch and transport.** Main spawns the exe with `--launch <config>`. The config holds a random pipe name
  (`\\.\pipe\mopilot-cu-<hex>`), the token and main's pid. The helper reads the config and deletes it, then creates the pipe
  as its only instance, for the current user only. It accepts a connection only from main's pid
  (`GetNamedPipeClientProcessId`) and needs `hello` with the token first. Main in turn requires the `hello` pid to be
  the process it spawned. The helper exits when main exits or disconnects, or 30 seconds after starting without a
  connection. A helper that exits at start is reported with its stderr. The Windows helper carries no build stamp yet,
  so main does not check one (`computerStamp.cjs`).
- **Coordinates.** The helper is per-monitor DPI aware (v2). A point is a physical pixel divided by its monitor's
  scale, and each monitor's point origin is its physical origin divided by its scale (`Coordinates.cs`). Displays,
  screenshots (`pixelsPerPoint`), input, element frames and window bounds all use this space. Negative origins work.
- **App identity.** An app id is a packaged app's user model id, else the lowercase exe name. A UWP frame
  (ApplicationFrameHost) counts as the app it hosts. An Explorer window showing the Control Panel is
  `microsoft.windows.controlpanel`; if the shell cannot answer, the window counts as Control Panel, so the floor fails
  closed. `shared/computerWindowsApps.json` holds the deny floor and the tiers. The helper embeds it, and main's
  `desktopPolicy.cjs` reads the same file for `tierOf`. An app that is not running is found in the Start menu, on the
  PATH or in the registry's App Paths (`winword`), and `apps.open` checks the floor against the exe that would open.
- **The floor.** The helper never sends input to, reads or shows any of these: MoPilot (its pids, `mopilot.exe`,
  `ai.mopilot.code*`), User Account Control (`consent.exe`), credential prompts (`credentialuibroker.exe`), Credential
  Manager and the Control Panel, Windows Settings, the sign-in and lock screens, Windows Security, Microsoft sign-in
  prompts and password managers. Main can add ids but never remove these. A password box is never typed or pasted
  into and its value is never read (UI Automation's `IsPassword`, or an Edit control's `ES_PASSWORD`). Whenever the
  input desktop is not `Default` (UAC's secure desktop, the sign-in screen), every screenshot, tree read and input is
  refused. A click is checked twice: once before it starts and again after the pointer arrives. Typing checks the app in front again before each character, so text never goes on into a prompt or MoPilot window that came forward mid-type. If another window came in front in between (seen on the CI runner, where a terminal window rose over the target), the click is refused and nothing is pressed. An app running at a higher integrity level than the helper (as administrator) is refused input, because
  Windows would drop that input silently (UIPI). The helper says so rather than retrying.
- **Tiers.** Main grants tiers as on macOS. The helper also refuses what an app's tier does not allow: browsers are
  view only, and terminals, IDEs, `regedit`, `mmc` and Task Manager allow only left clicks and scrolling.
- **The guard.** Low-level keyboard and mouse hooks run on the helper's UI thread. The helper's own input carries a
  marker in `dwExtraInfo`. Esc from anyone else is swallowed and pauses control as `escape`. Any other key, a button,
  the wheel, or a move of more than 8 pixels from where its burst started pauses as `takeover`. A move that echoes the
  helper's own does not, and neither does input that lands on MoPilot. Input another program injects counts as a
  person's: Windows does not say who injected it, and erring that way only stops control. `input.escape` reports
  such an Esc as `unknown`. While the agent is in control, another program's injected clicks and keys that land on
  MoPilot's own windows are dropped (an Esc still stops control), so only a person answers MoPilot's cards. An
  injected key Windows leaves unassigned (a keep-awake tool's) is no take-over. Windows removes a hook that runs too slowly without saying so. So the hooks decide only
  whether to swallow, the rest runs on the thread pool, and an own event the hooks have not seen within a second
  means they were dropped: they are installed again before the next input, and input fails `guard_unavailable` if
  that fails.
- **The tree.** UI Automation's control view. The app is `0`, its top-level windows are `0.<n>` in handle order (z-order
  changes between a screenshot and a press, handles don't), then child indexes. Control types map onto AX roles, a
  password box is `AXTextField` with subrole `AXSecureTextField`, and `element_changed` compares role, title and
  description as on macOS. `ax.press` uses Invoke, Toggle, SelectionItem or ExpandCollapse, and `text.insert`
  replaces the selection through the Value and Text patterns, leaving the caret after it. It writes only into Edit and
  Document controls outside Chromium; anything else answers `rejected` or `not_settable`, and main types instead. A write whose caret could not be placed
  answers `caret: false`, and main reports it as unverified.
- **Keys and the clipboard.** `cmd` means Ctrl, so main's `cmd+v` pastes. `win` is the Windows key. Shifted
  punctuation (`?`, `!`) presses the US layout's key with Shift. The helper refuses
  combinations Windows itself takes: Windows-key shortcuts, alt+tab, alt+f4, ctrl+alt+del, ctrl+shift+esc and
  ctrl+esc. Text is typed as Unicode, whatever the keyboard layout. `pasteboard.save` keeps every clipboard format
  that is a memory block; bitmaps and metafiles come back through their memory-block twins.
- **Screenshots.** One monitor in physical pixels (`CopyFromScreen` with `CAPTUREBLT`). For granted apps, only their
  visible window area is kept and everything else is black, walking windows front to back (a click-through overlay
  covers nothing). A display capture blacks out MoPilot's, denied apps' and unnameable processes' windows whole,
  whatever is above them, and reads the window list after the capture. The clipboard runs on its own thread, so a
  slow clipboard owner never holds up the input hooks or the pipe.
- **Not on Windows.** These answer `unsupported` (code 15), which main reads as unavailable rather than as an outdated
  helper: speech, EventKit, watch-and-record, Computer History, OCR, hiding other apps, scripts and app-scoped
  background control (`app.*`). There is no glow around the window (`glow.*` answer `shown: false`), and
  `screen.settle` is a short fixed wait reported as not known to be stable.

### The Windows lane

Job `windows-helper` in `.github/release-repo/pr-unit-tests.yml` runs on `windows-latest` for any change under
`native/windows-helper` or to `shared/computerWindowsApps.json`, and `unit-tests` fails when it fails. It builds the four
projects, runs the core's tests with coverage (the rates go to the run's summary), then runs the helper's tests on the
runner's desktop, one at a time, each with a hang deadline. Those tests cover hello, the pipe's peer and token checks,
displays, apps, the tree (roles, frames, no password values), press and focus by id with `element_changed`, click,
type, keys, scroll, move, drag and release, the password box, paste with the clipboard restored, screenshots of the
display, of a granted app and by pid (including JPEG and size), the floor (main's ids at launch and through
`deny.set`, and the built-in ids by exe: copies of the test window named `keepass.exe`, `consent.exe` and
`credentialuibroker.exe`), MoPilot's own window (the test process plays main), Esc (swallowed, stops typing, `unknown`
sender, resume), a person's mouse and key taking over, another desktop standing in for the secure desktop, one
controller at a time, a revoked turn, and exit on shutdown.

### What has and hasn't run on real Windows

The core's tests run on Linux and on the Windows runner. The helper has run only on GitHub's `windows-latest` runner:
one monitor at 100% scale, the runner's own account, a Windows Terminal window and nothing else open. There, all of
the lane's tests pass. The runner also showed what the code now handles: a mouse hook gets only the low 32 bits of
`dwExtraInfo`; a program there injects the reserved key `0xB9` (an injected unassigned key is no take-over); and a
terminal window can come in front of the target between the check and the click (the click checks again). The
console can also keep the foreground through a click, so the tests wait for the keyboard to reach the window and,
if it doesn't, bring the window forward themselves before control.

These have **not** run on real Windows:

- more than one monitor, any scale other than 100%, and negative monitor origins (the coordinate math is tested in
  `Core.Tests` only);
- UAC's real consent prompt and the real secure desktop (a desktop the test creates stands in for it), the sign-in and
  lock screens, Windows Security, Credential Manager, the Control Panel check, and real password managers (only
  renamed copies of the test window);
- input refused to an elevated app (the runner runs everything at one integrity level), and a hook Windows dropped (the
  detection is tested in `Core.Tests` only);
- packaged (UWP) apps, ApplicationFrameHost, `apps.open` of a packaged app, and Start-menu lookup in `apps.resolve`;
- a person's real keyboard and mouse: the tests inject input the way another program would;
- the whole app on Windows (Electron main launching the exe, the desktop tools, Settings), and the installed helper
  running (the release's `windows-verify` checks only that it is installed and signed). Main's side is covered by
  fake-helper unit tests (`tests/computerWindowsHelper.test.ts`).
