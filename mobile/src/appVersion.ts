// The version Settings › About shows, read from the Expo config the build was made with.
/** Where a bundle pushed by scripts/push-dev-bundle.mjs lives (plugins/withDevBundle.js); a store build never loads from there. */
const PUSHED_PATH = '/Documents/dev-bundle/';

/** The script URL React Native reports for the running bundle: a plain property on the old bridge, behind getConstants() on the new architecture. */
export const scriptUrlOf = (sourceCode: unknown): string | undefined => {
  const source = sourceCode as { scriptURL?: unknown; getConstants?: () => { scriptURL?: unknown } } | null | undefined;
  const url = source?.getConstants?.().scriptURL ?? source?.scriptURL;
  return typeof url === 'string' ? url : undefined;
};

/** The running JavaScript came from the app's Documents folder, not from the embedded bundle. */
export const isPushedBundle = (scriptUrl: string | undefined): boolean => scriptUrl?.includes(PUSHED_PATH) === true;

/** What Settings › About shows: the version, and the commit the build was made from when it carries one. */
export const displayVersion = (
  constants: { expoConfig?: { version?: string; extra?: { buildCommit?: unknown } } | null },
  /** a pushed bundle names its own commit (the push script inlines it), because the build's commit is the older native build's */
  bundle: { scriptUrl?: string; pushedCommit?: string } = {},
): string | undefined => {
  const version = constants.expoConfig?.version;
  const pushed = isPushedBundle(bundle.scriptUrl);
  const commit = pushed && bundle.pushedCommit ? bundle.pushedCommit : constants.expoConfig?.extra?.buildCommit;
  const shown = version && typeof commit === 'string' ? `${version} (${commit})` : version;
  return shown && pushed ? `${shown} (pushed)` : shown;
};

export const appVersion = (constants: { expoConfig?: { version?: string } | null }): string | undefined => constants.expoConfig?.version;
