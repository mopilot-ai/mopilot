// Expo config plugin for a development device build only: the Release build loads Documents/dev-bundle/main.jsbundle when it was pushed for this exact native build, so a JavaScript change needs no new signed build.
const { withAppDelegate, withInfoPlist } = require('@expo/config-plugins');

const PLIST_KEY = 'MoPilotNativeFingerprint';
const ORIGINAL = 'return Bundle.main.url(forResource: "main", withExtension: "jsbundle")';
const REPLACEMENT = 'return MoPilotDevBundle.url ?? Bundle.main.url(forResource: "main", withExtension: "jsbundle")';

/**
 * The Swift that picks the bundle. The decision is made once per process (bundleURL() is asked more than once, and the second ask must not see the marker the first one wrote).
 * The marker holds the stamp of the bundle being started and lives beside the folder, so a new push after a failure is not mistaken for the failed one.
 */
const SWIFT = `
// Development device build only: a JavaScript bundle pushed into Documents/dev-bundle replaces the embedded one while it matches this native build.
enum MoPilotDevBundle {
  static let url: URL? = pick()

  private static func pick() -> URL? {
    let fm = FileManager.default
    guard let docs = fm.urls(for: .documentDirectory, in: .userDomainMask).first else { return nil }
    let dir = docs.appendingPathComponent("dev-bundle")
    let marker = docs.appendingPathComponent("dev-bundle-starting")
    let bundle = dir.appendingPathComponent("main.jsbundle")
    guard fm.fileExists(atPath: bundle.path),
      let data = try? Data(contentsOf: dir.appendingPathComponent("stamp.json")),
      let stamp = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let pushed = stamp["fingerprint"] as? String,
      let built = Bundle.main.object(forInfoDictionaryKey: "${PLIST_KEY}") as? String,
      pushed == built
    else { return nil }
    if let started = try? Data(contentsOf: marker), started == data {
      // This very bundle was loaded last time and never drew its first screen: it is not trusted again.
      let failed = docs.appendingPathComponent("dev-bundle-failed")
      try? fm.removeItem(at: failed)
      try? fm.moveItem(at: dir, to: failed)
      try? fm.removeItem(at: marker)
      return nil
    }
    // A marker of an older bundle (a failure followed by a new push) is overwritten, so a fresh push is always tried once.
    fm.createFile(atPath: marker.path, contents: data)
    // React Native posts this when the first screen's content is on screen.
    NotificationCenter.default.addObserver(forName: NSNotification.Name("RCTContentDidAppearNotification"), object: nil, queue: nil) { _ in
      try? fm.removeItem(at: marker)
    }
    return bundle
  }
}
`;

/** @param {string} contents AppDelegate.swift */
function patchAppDelegate(contents) {
  if (contents.includes('MoPilotDevBundle')) return contents;
  if (!contents.includes(ORIGINAL)) throw new Error('withDevBundle: the release branch of bundleURL() in AppDelegate.swift changed, update the plugin');
  return contents.replace(ORIGINAL, REPLACEMENT) + SWIFT;
}

/**
 * @param {import('@expo/config-plugins').ExportedConfig} config
 * @param {{ fingerprint: string }} options the native fingerprint of this build
 */
function withDevBundle(config, { fingerprint }) {
  config = withInfoPlist(config, (c) => {
    c.modResults[PLIST_KEY] = fingerprint;
    return c;
  });
  return withAppDelegate(config, (c) => {
    c.modResults.contents = patchAppDelegate(c.modResults.contents);
    return c;
  });
}

module.exports = withDevBundle;
module.exports.patchAppDelegate = patchAppDelegate;
module.exports.PLIST_KEY = PLIST_KEY;
