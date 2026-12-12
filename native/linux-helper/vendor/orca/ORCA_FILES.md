# Files copied from Orca

Every file under `native/linux-helper/vendor/orca/` except this one has exactly one row. The copies are verbatim: add or refresh a row in the same commit that changes a file; `tests/linuxHelperVendor.invariant.test.ts` fails otherwise. MoPilot's own code lives one folder up (`native/linux-helper`) and runs `runtime.py` only for its four read operations.

| Column | Meaning |
|---|---|
| Path | Path of the copy, relative to `native/linux-helper/vendor/orca/`, in backticks |
| Orca path | Path in the Orca repository, relative to its root, in backticks |
| Orca commit | The 40-character commit the file was copied from |
| Orca blob | The 40-character git blob id of the file at that commit (so a diff against Orca is one command) |
| Changes | `none` for a verbatim copy, `renamed` for a verbatim copy under another name; anything else is a short phrase |
| Licence | `MIT (Lovecast Inc.)`, or the licence of the file when it differs |

The licence text is `LICENSE-ORCA.md`: MIT, Copyright (c) 2026 Lovecast Inc.

<!-- orca-files:start -->
| Path | Orca path | Orca commit | Orca blob | Changes | Licence |
|---|---|---|---|---|---|
| `runtime.py` | `native/computer-use-linux/runtime.py` | 175cc6785d17d9c84c7d4eb908a2c77c85078c34 | 127ad8f6135bc62004382542d1f3bb730109d47a | none | MIT (Lovecast Inc.) |
| `runtime_accessibility_bus_test.py` | `native/computer-use-linux/runtime_accessibility_bus_test.py` | 175cc6785d17d9c84c7d4eb908a2c77c85078c34 | c2d12ca83d824f9a75b3cee7e3537d22715556f3 | none | MIT (Lovecast Inc.) |
| `runtime_keyboard_test.py` | `native/computer-use-linux/runtime_keyboard_test.py` | 175cc6785d17d9c84c7d4eb908a2c77c85078c34 | c73b2ba268dd3fd01068a724ab5fc382e4c560d6 | none | MIT (Lovecast Inc.) |
| `runtime_render_test.py` | `native/computer-use-linux/runtime_render_test.py` | 175cc6785d17d9c84c7d4eb908a2c77c85078c34 | adcb208cafb722b0b2adb913707b5d73b439f292 | none | MIT (Lovecast Inc.) |
| `LICENSE-ORCA.md` | `LICENSE` | 175cc6785d17d9c84c7d4eb908a2c77c85078c34 | fbf46fc17dacb1f65e03e2b6290eb53ba94b149d | renamed | MIT (Lovecast Inc.) |
<!-- orca-files:end -->
