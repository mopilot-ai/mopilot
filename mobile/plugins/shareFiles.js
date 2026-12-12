// The files and settings of the iOS share extension target, as pure functions of the resolved identifiers; the limits it writes into the extension are the composer's and the computer's.
const nse = require('./nseFiles');

const NAME = 'ShareExtension';
// SwiftUI's NavigationStack and multi-line TextField need 16; the app itself needs 16.4
const DEPLOYMENT_TARGET = '16.4';
// shared/remote/schema.mjs MAX_FILE_BYTES and MAX_TEXT, and useAttachments' MAX_FILES; tests/phoneShareConfig.test.ts holds them equal (a config plugin cannot import them)
const LIMITS = Object.freeze({ maxFiles: 10, maxFileBytes: 20 * 1024 * 1024, maxText: 100_000 });

const bundleId = (/** @type {{ iosBundleId: string }} */ ids) => `${ids.iosBundleId}.share`;

const limitsSwift = () => `// Written by plugins/shareFiles.js: what one share may carry, the same numbers the app and the computer keep.
enum ShareLimits {
  static let maxFiles = ${LIMITS.maxFiles}
  static let maxFileBytes = ${LIMITS.maxFileBytes}
  static let maxText = ${LIMITS.maxText}
}
`;

/** Text, one link, and up to as many pictures, videos and files as a message holds. */
const activationRule = () =>
  [
    '<key>NSExtensionActivationSupportsText</key><true/>',
    '<key>NSExtensionActivationSupportsWebURLWithMaxCount</key><integer>1</integer>',
    ...['Image', 'Movie', 'File', 'Attachments'].map(
      (kind) => `<key>NSExtensionActivationSupports${kind}WithMaxCount</key><integer>${LIMITS.maxFiles}</integer>`,
    ),
  ].join('\n        ');

/** @param {{ appGroup: string }} ids */
const infoPlist = (ids) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key><string>$(DEVELOPMENT_LANGUAGE)</string>
  <key>CFBundleDisplayName</key><string>Send to MoPilot</string>
  <key>CFBundleExecutable</key><string>$(EXECUTABLE_NAME)</string>
  <key>CFBundleIdentifier</key><string>$(PRODUCT_BUNDLE_IDENTIFIER)</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleName</key><string>$(PRODUCT_NAME)</string>
  <key>CFBundlePackageType</key><string>$(PRODUCT_BUNDLE_PACKAGE_TYPE)</string>
  <key>CFBundleShortVersionString</key><string>$(MARKETING_VERSION)</string>
  <key>CFBundleVersion</key><string>$(CURRENT_PROJECT_VERSION)</string>
  <key>MPAppGroup</key><string>${ids.appGroup}</string>
  <key>NSExtension</key>
  <dict>
    <key>NSExtensionPointIdentifier</key><string>com.apple.share-services</string>
    <key>NSExtensionPrincipalClass</key><string>ShareViewController</string>
    <key>NSExtensionAttributes</key>
    <dict>
      <key>NSExtensionActivationRule</key>
      <dict>
        ${activationRule()}
      </dict>
    </dict>
  </dict>
</dict>
</plist>
`;

/** Only the App Group: the extension holds no keys and sends nothing itself. */
const entitlementsPlist = (/** @type {{ appGroup: string }} */ ids) => ({ 'com.apple.security.application-groups': [ids.appGroup] });

/** C617.1: the age of a half-written item folder in the App Group, read to remove it. */
const privacyManifest = Object.freeze({
  NSPrivacyTracking: false,
  NSPrivacyTrackingDomains: [],
  NSPrivacyCollectedDataTypes: [],
  NSPrivacyAccessedAPITypes: [
    { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryFileTimestamp', NSPrivacyAccessedAPITypeReasons: ['C617.1'] },
  ],
});

/** The notification extension's signing and version settings under this target's name, with no pod to link. */
function buildSettings(ids, appVersion, buildNumber) {
  const { OTHER_LDFLAGS: _noPods, ...settings } = nse.buildSettings({ ...ids, extensionName: NAME }, appVersion, buildNumber);
  return {
    ...settings,
    PRODUCT_BUNDLE_IDENTIFIER: bundleId(ids),
    IPHONEOS_DEPLOYMENT_TARGET: DEPLOYMENT_TARGET,
    APPLICATION_EXTENSION_API_ONLY: 'YES',
  };
}

module.exports = { NAME, DEPLOYMENT_TARGET, LIMITS, bundleId, limitsSwift, infoPlist, entitlementsPlist, privacyManifest, buildSettings };
