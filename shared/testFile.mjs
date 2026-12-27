// Whether a path is a test file, by the common conventions of the big languages (the Changes pane's "Hide test files").

/** A folder of this name holds tests and their fixtures; `FooTests` is Swift's and C#'s form of it. */
const TEST_FOLDER = /^(?:tests?|__tests__|__mocks__|__snapshots__|testdata|androidTest|testFixtures)$|[A-Za-z0-9]Tests$|\.Tests?$/;
const TEST_NAME = [
  // JavaScript and TypeScript
  /\.(?:test|spec|e2e)\.(?:[cm]?[jt]sx?|vue|svelte)$/,
  // Go, Python, Rust, C and C++, Elixir, Dart
  /_test\.(?:go|py|rs|c|cc|cpp|exs|dart)$/,
  /^test_.*\.py$/,
  /^conftest\.py$/,
  // Ruby
  /_(?:spec|test)\.rb$/,
  /^spec_helper\.rb$/,
  // Java, Kotlin, Scala, C#, Swift, PHP
  /[a-z0-9](?:Test|Tests|TestCase)\.(?:java|kt|kts|scala|cs|swift|php)$/,
  /[a-z0-9]IT\.(?:java|kt)$/,
  /[a-z0-9]Spec\.(?:scala|kt|groovy|hs)$/,
];

/** @param {string} path a repository path, either separator */
export function isTestFile(path) {
  const parts = path.split(/[\\/]/);
  // splitting always leaves a last part
  const name = /** @type {string} */ (parts.pop());
  // Ruby's `spec/` holds its tests; other `spec` folders often hold specifications
  if (name.endsWith('.rb') && parts.includes('spec')) return true;
  return parts.some((part) => TEST_FOLDER.test(part)) || TEST_NAME.some((pattern) => pattern.test(name));
}
