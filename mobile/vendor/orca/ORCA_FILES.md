# Files copied from Orca

Every file under `mobile/vendor/orca/` except the three documents (`README.md`, `LICENSE-ORCA.md`, this file) has exactly one row. Add the row in the same commit that adds the file; `tests/phoneVendorGuard.invariant.test.ts` fails otherwise.

| Column | Meaning |
|---|---|
| Path | Path of the copy, relative to `mobile/vendor/orca/`, in backticks |
| Orca path | Path in the Orca repository, relative to its root, in backticks |
| Orca commit | The 40-character commit the file was copied from |
| Orca blob | The 40-character git blob id of the file at that commit (so a diff against Orca is one command) |
| Changes | What we changed: `renamed`, `imports cut`, or a short phrase. Empty is not allowed |
| Licence | `MIT (Lovecast Inc.)`, or the licence of the file when it differs |

Orca commit read by the study: `fe8a4a4ae6f7c01907e270e58c5fdb4423936a5d` (2026-11-14). The i18n, support, design-system, and renderer rows use `175cc6785d17d9c84c7d4eb908a2c77c85078c34` (2026-12-03).

<!-- orca-files:start -->
| Path | Orca path | Orca commit | Orca blob | Changes | Licence |
|---|---|---|---|---|---|
| `i18n/pluralFamily.ts` | `src/shared/i18n/i18n-plural-family.ts` | 175cc6785d17d9c84c7d4eb908a2c77c85078c34 | 402c5201cd26f93fa59f1239b07d9672c2a1f989 | renamed; only `resolvePluralFamilyKey` kept; import of its shared helper cut | MIT (Lovecast Inc.) |
| `i18n/pseudoLocalization.ts` | `src/shared/i18n/pseudo-localization.ts` | 175cc6785d17d9c84c7d4eb908a2c77c85078c34 | 9019f1731683b7e93da6be13d4729fd1ca0fc34b | renamed; only `pseudoLocalizeString` kept; locale constants cut | MIT (Lovecast Inc.) |
| `i18n/mobileI18n.ts` | `mobile/src/i18n/mobile-i18n.ts` | 175cc6785d17d9c84c7d4eb908a2c77c85078c34 | a3521594661cd8c635e1179f3b84aa599aa21450 | renamed; made a factory; shared locale type, runtime subset and catalog imports cut; keyed calls with no inline fallback; missing-key hook | MIT (Lovecast Inc.) |
| `support/redactLog.ts` | `mobile/src/diagnostics/connection-log-redaction.ts` | 175cc6785d17d9c84c7d4eb908a2c77c85078c34 | 22869923ea4a1ba4a6987ca3c347f82fc317a2a9 | imports cut: entry type made local and generic; header added | MIT (Lovecast Inc.) |
| `support/LogRows.tsx` | `mobile/src/components/host-connection/ConnectionLog.tsx` | 175cc6785d17d9c84c7d4eb908a2c77c85078c34 | 7eaf1fb06cb44ad432df36007af76a0b7c8d8f9b | rows only; theme, store and scroll cut; colours and each line's time as props (upstream shows seconds since the first line; ours may be days apart); upstream repeat count and detail line not taken (our entries carry neither) | MIT (Lovecast Inc.) |
| `ds/metrics.ts` | `mobile/src/theme/mobile-theme.ts` | 175cc6785d17d9c84c7d4eb908a2c77c85078c34 | f509e48060fbbf3457d9d5c9f97dc56bbf5ddfe2 | extracted spacing, radii, concentricRadius and feedback; colours, scheme store and typography dropped; renamed header; upstream extra spacing steps not taken (unused) | MIT (Lovecast Inc.) |
<!-- orca-files:end -->
