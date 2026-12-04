# Compatibility between the phone, the Mac and the Host

The three update on their own schedules: the iPhone app waits for App Review, the Mac app updates when its owner
installs a release, and a machine's Host is updated from a Mac or by hand. Any one of them can meet an older or a
newer other.

## Floors

`shared/compat.mjs` (`FLOORS`) names, for each pair, the oldest version of each side the other still works with.

| Pair | Floor | Version it counts |
|---|---|---|
| phone ↔ Mac | `phoneMac.phone`, `phoneMac.mac` | phone: `mobile/config/version.json`; Mac: the app release |
| phone ↔ Host | `phoneHost.phone`, `phoneHost.host` | Host: the app release that built it (`host.status` `appVersion`) |
| Mac ↔ Host | `macHost.mac`, `macHost.host` | as above |

`0.0.0` means every version is served. Each side checks its own floor for the other, and sends the floor it asks of
the other:

| Sender | Where | Field |
|---|---|---|
| Mac → phone | `machine.hello` reply | `floors: { phone }` |
| Host → Mac and phone | `host.status` reply | `floors: { mac, phone }` |

A floor of `0.0.0` is not sent. A version that cannot be read, and a peer that sends no floor, never block: an unknown
is no reason to lock someone out. A pre-release or build suffix is ignored.

Floors are about releases. What two ends of one session can do is still negotiated per feature
(`shared/host/protocol.mjs`, `REQUIRES` in `shared/host/schema.mjs`, `capabilities.methods` of `machine.hello`); prefer
a feature or capability, which hides one control, over a floor, which asks for an update.

## What a person sees

One sentence, `updateLine` in `shared/compat.mjs`: **Update MoPilot on _where_[ to _do something_].** Missing
capabilities and floors both use it.

| Where | When | Shown | Behind |
|---|---|---|---|
| Phone, in a chat above the composer | this phone, the Mac, or the chat's machine is below a floor | the sentence; for the phone, a button to the App Store | build flag `EXPO_PUBLIC_MOPILOT_UPDATE_CARD=1` |
| Mac, in a machine chat above the composer | this Mac or the machine's Host is below a floor | the sentence and the version needed, with the machine's Update or Check for updates | flag `shared.compat.updateCard` |

Nothing is blocked and drafts are kept: the controls a peer lacks are already refused one by one.

The Mac shows nothing about an old phone: it is not told the phone's version, and the phone says it itself.

## Changing what crosses the wire

- Adding a field, method or feature needs no floor.
- Removing, renaming or changing the meaning of something an older peer reads or sends: keep the old form, or raise
  that peer's floor in the release that ships the change, and add a row to the history below.
- A floor never exceeds a version that exists. A phone floor above what the App Store sells holds beta and stable
  releases (next section).

### The wire-shape snapshot

`tests/fixtures/wire-shape/` records, for the requests of `shared/remote/schema.mjs` and `shared/host/schema.mjs`:
each method, the fields its parser reads, the features it requires, the `MAX_*` and `DEFAULT_*` numbers its modules
declare, the lists the schema exports, the Host's features and protocol, and the floors. `tests/wireShape.invariant.test.ts` fails when the tree differs from it.

```bash
node scripts/wire-shape.mjs
```

says what differs, and

```bash
node scripts/wire-shape.mjs --record
```

records it. A removed method, field, feature, list entry or limit, a lowered limit, a raised protocol floor or a newly
required feature is refused until the floor of **each side it breaks** is raised, or until
`--keep-floor "<why older peers still work>"` gives a reason:

| Break | Floors it needs |
|---|---|
| a request of `shared/remote/schema.mjs` | `phoneMac.phone` |
| a Host request only the Mac app names | `macHost.mac` |
| a Host request only the phone names | `phoneHost.phone` |
| a Host request both name, or neither, or a feature, list, limit or protocol of the Host | both |

Every recorded break leaves a note in `tests/fixtures/wire-shape/notes/` (the floors raised, or the reason kept), and
the invariant test fails on a pull request whose snapshot differs from main's by a break no note lists, however the
snapshot was edited. Main's own shallow runs skip that one check. Review reads the notes.

It covers requests only. Not covered, so review by the rule above: replies and events, the type or accepted values of a
field, and fields read through a key held in a variable (recorded as `*`).

## Holding a release for the App Store

A release that asks phones for a version the App Store does not sell yet would tell every paired phone to install an
update that is not there. `scripts/phoneStoreGate.mjs` runs in the release plan (`scripts/releasePlan.mjs`): when the
tree names a phone floor, it reads Apple's public lookup of the listing (app id 6836211752, no key) and **stops a beta
or stable release** while the store's version is below the floor, or cannot be read. A dogfood release is only warned.
Run the release again once the phone version is live.

**Security fix during a store outage.** When the lookup itself fails and a security fix cannot wait, run the release
workflow with `store_override` ticked and `store_override_reason` filled in. Both are needed. The run logs
`STORE HOLD OVERRIDDEN` with the reason as a warning annotation; the log of the release repository is public, so say
nothing there that discloses the flaw. The override never applies when the App Store answers with an older version.

```bash
gh workflow run release.yml -f version=1.2.3 -f channel=stable -f sha=<full sha> -f store_override=true -f store_override_reason="security fix, store lookup down"
```

The hold is on building the release. Publishing or promoting a draft that was built before the floor was raised is not
checked, and a floor raise ships only in a build made after it.

## Floor history

| Release | Floors | Why |
|---|---|---|
| introduction | all `0.0.0` | The contract starts with every shipped pair served. |
