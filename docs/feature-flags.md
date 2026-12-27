# Feature flags

Every flag is defined once, in `shared/flagDefs.mjs`: its key, build default, owner, removal date (or `permanent`),
description and remote mode. The desktop's defaults (`electron/platform/flags.cjs`) and the server's key list
(`web/lib/flags.ts`) are read from it, and the renderer reads the values main resolved.

- `kill`: the server can only turn the flag off (`/api/flags`), as the switches that guard shipped features do. These
  are usually `permanent`.
- `toggle`: a feature still in development. It needs a removal date; the server turning one on per channel comes later.

`tests/flagExpiry.invariant.test.ts` fails, naming the key and owner, for a flag with no owner, a dated flag with no
date, or one past its removal date. A flag may live through its removal date itself.

## Flags for trunk-based development

Unfinished work merges to main behind a `toggle` flag that ships off, with an owner and a removal date a few weeks out.
Remove the flag (and the off path) once the feature ships, before that date.

In an unpackaged build, `MOPILOT_FLAGS=@dev` turns on every `toggle` flag not past its removal date; a packaged build
ignores `MOPILOT_FLAGS`. A key named beside it wins: `@dev,x=0` keeps `x` off. The E2E fixtures launch with `@dev`
(`tests/e2e/fixtures/devFlags.ts`), so a flagged feature is tested with its flag on from its first pull request. A
spec pins a flag off with `test.use({ env: { MOPILOT_FLAGS: 'x=0' } })`, or passes `{}` for no override at all.

## Labs

A feature that is built but not on for everyone can be listed in Settings → Labs, so a person turns it on for themselves.
A row is one entry in `shared/labs.mjs` (flag key, name, one plain line, the Labs key it needs, whether a restart is
needed): a feature enters Labs by a reviewed change to that list, never by itself, and only a `toggle` flag the build
ships off can be listed. The choice is stored on that Mac (`userData/labs.json`), read by main at start and applied at
once when switched; main refuses any key that is not in the list, and no tool an agent can call reaches the switch.

The order is: a developer override (`MOPILOT_FLAGS`) in an unpackaged build, then a server kill, then the person's choice,
then the server's `true` for a toggle, then the build default. A feature leaves Labs when it ships for everyone: set its
default to `true` (or delete the flag) and remove its row. A stored choice is ignored for a flag that is no longer listed
or no longer ships off, so an old "off" never pins a shipped feature.

A flag that is built but not ready to be tried stays out of the list and so stays off for everyone, whatever the file holds
(only listed keys are read, and main refuses to switch any other). Labs lists Bots alone for now: `molly.asks` and
`molly.slack` wait for a trial with a real Claude Code (`shared/labs.mjs` says so beside the list). The Labs page reads
its rows again on any flag change, so a server kill shows as locked at once, and Bots follow a switch while the app runs
(stores and connections close or open, worker and side chats hide or show as ordinary chats).
