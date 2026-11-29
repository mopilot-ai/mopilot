# Computer use on Windows and Linux

MoPilot's computer use is built for macOS only: main talks to the macOS helper (`native/helper`) over a private socket with newline-delimited JSON-RPC 2.0 (`electron/capabilities/computer.cjs`). One module decides which systems have a helper, `electron/capabilities/computerPlatforms.cjs`, and every surface reads it: capability health (Settings, the welcome page, what works), the helper's start, and the briefs that need computer use (`electron/app/orchestration.cjs` `harnessLacks`).

| System | State | Reason code | What it says |
|---|---|---|---|
| macOS | supported | — | the helper's own states (permissions, missing, starting) |
| Windows | unavailable | `computer.windows` | "Computer use isn’t built for Windows yet." |
| Linux and the rest | unavailable | `computer.platform` | "Computer use isn’t available on this system." (health: "unavailable on Linux") |

The tools are hidden where it is unavailable, and a brief that needs computer use is not given to a harness there (`harnessLacks` reads the system only, so this holds even while a fake helper is connected). A helper that is already listening (`connectTo`, the e2e tests' fake helper) is still used by the tools on any system and judged on what it reports: that is the seam a Windows helper plugs into. A Host's own desktop (docs/host.md, "The Host's own desktop") keeps its own macOS gate in `host/src/helperClient.mjs`, and a Host without its helper reports `desktop: false`, so the app offers nothing there.

## Follow-up: a Windows helper

Not built, and not to be merged until it has been compiled and run: a native Windows helper speaking the macOS helper's protocol. It needs a Windows build-and-test lane first (CI on a Windows runner, or a Windows VM in `scripts/vm-exec.sh`); unit CI is Linux. The work, from the protocol as the macOS helper implements it:

- **Launch and transport.** A named pipe with the peer checked to be main (`GetNamedPipeClientProcessId`), the `launch.json` token read once and deleted, one connection at a time; `computerSupport('win32')` turns supported and `ComputerHelper` launches it.
- **Coordinates.** One point space across monitors with per-monitor DPI and negative origins, consistent between `displays.list`, `screenshot` (`pixelsPerPoint`), every input call, element frames and `app.windows` bounds.
- **App identity.** A stable Windows app id (an app user model id, else the exe) in place of bundle ids, with Windows entries in the deny floor (MoPilot itself, UAC's consent and credential prompts, the lock and sign-in screens, Windows Security, password managers) and in the tiers (browsers read-only, terminals and IDEs click-only).
- **The guard.** Low-level keyboard and mouse hooks for Esc (swallowed) and take-over (a person's input pauses control; the helper's own injected input is told apart), surviving Windows dropping a slow hook; with no guard, input fails `guard_unavailable`. Elevated windows refuse input without UI access, which must be reported, not retried.
- **The tree.** UI Automation mapped onto the roles the tools read (`AXButton`, `AXTextField`, the secure-field role for password boxes), with the same element ids and `element_changed` checks.
- **Keys and the clipboard.** What `cmd` means on Windows (`input.paste` sends cmd+v), the system combinations to guard (alt+tab, alt+f4, the Windows key), and saving the clipboard in every format.
- **Screenshots of granted apps only**, without MoPilot's or denied apps' windows, and the macOS-only ideas (Spaces, hiding other apps) given Windows meanings or refused as `unsupported`.
