// What the native vault check must read on the simulator's screen once the production app is up, signed out.
// The words come from mobile/src/screens/Welcome.tsx; tests/mobileReleaseChecks.test.ts holds them to it on every change,
// since the spec itself runs only before a phone app release and would otherwise keep waiting for copy the app dropped.

/** Each is matched against the screen's recognized text, so any space may be a line break there. */
export const PRODUCTION_SCREEN = Object.freeze([
  { what: 'show the production app', pattern: /MoPilot/i },
  { what: 'say what the app is', pattern: /connected\s+to\s+your\s+computer/i },
  { what: 'reach sign in', pattern: /Sign\s+in/i },
]);
