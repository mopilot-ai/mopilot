// Deadlines for tests that run a real SwiftPM build or `swift test`: sized from cold-build measurements, not a guess.
/**
 * One cold `swift build` or `swift test` of a native package takes about 10 s on an M-series Mac and took 50-90+ s on the
 * macOS CI runner (main-red #6085). 300 s is over 3x the slowest observed step, so a loaded runner passes and a hung
 * compiler still fails.
 */
export const SWIFT_STEP_TIMEOUT_MS = 300_000;
/** A test runs a build step and a `swift test` step; the same 600 s the other real-Swift tests (disclaim, computerHelper) use. */
export const SWIFT_TEST_TIMEOUT_MS = 600_000;
