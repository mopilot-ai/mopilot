// The files and settings of the iOS widget target "Needs you" and Usage, as pure functions of the resolved identifiers: the notification extension's groups, Sodium pod and signing under its own name.
const nse = require('./nseFiles');

const NAME = 'StatusWidgetsExtension';
// the app itself needs 16.4; Lock Screen widgets need 16
const DEPLOYMENT_TARGET = '16.4';
/** The Swift compilation condition that compiles the widgets' record into the notification extension. */
const CONDITION = 'MOPILOT_WIDGETS';

const bundleId = (/** @type {{ iosBundleId: string }} */ ids) => `${ids.iosBundleId}.widgets`;
const asTarget = (ids) => ({ ...ids, extensionName: NAME });

/** @param {{ appGroup: string }} ids */
const infoPlist = (ids) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key><string>$(DEVELOPMENT_LANGUAGE)</string>
  <key>CFBundleDisplayName</key><string>MoPilot</string>
  <key>CFBundleExecutable</key><string>$(EXECUTABLE_NAME)</string>
  <key>CFBundleIdentifier</key><string>$(PRODUCT_BUNDLE_IDENTIFIER)</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleName</key><string>$(PRODUCT_NAME)</string>
  <key>CFBundlePackageType</key><string>$(PRODUCT_BUNDLE_PACKAGE_TYPE)</string>
  <key>CFBundleShortVersionString</key><string>$(MARKETING_VERSION)</string>
  <key>CFBundleVersion</key><string>$(CURRENT_PROJECT_VERSION)</string>
  <key>MPKeychainService</key><string>mopilot-push</string>
  <key>MPAppGroup</key><string>${ids.appGroup}</string>
  <key>NSExtension</key>
  <dict>
    <key>NSExtensionPointIdentifier</key><string>com.apple.widgetkit-extension</string>
  </dict>
</dict>
</plist>
`;

/** The keychain group holds the title keys, the App Group the widget files. */
const entitlementsPlist = (ids) => nse.entitlementsPlist(ids);

/** The same static Sodium as the notification extension, under this target's name. */
const podfileBlock = (ids) => nse.podfileBlock(asTarget(ids));

const buildSettings = (ids, appVersion, buildNumber) => ({
  ...nse.buildSettings(asTarget(ids), appVersion, buildNumber),
  PRODUCT_BUNDLE_IDENTIFIER: bundleId(ids),
  IPHONEOS_DEPLOYMENT_TARGET: DEPLOYMENT_TARGET,
  APPLICATION_EXTENSION_API_ONLY: 'YES',
});

module.exports = { NAME, DEPLOYMENT_TARGET, CONDITION, bundleId, asTarget, infoPlist, entitlementsPlist, podfileBlock, buildSettings };
