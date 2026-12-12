// Expo config plugin: adds the iOS share extension "Send to MoPilot", which shares the app's App Group and nothing else.
const fs = require('node:fs');
const path = require('node:path');
const { withDangerousMod, withInfoPlist, withXcodeProject } = require('@expo/config-plugins');
const files = require('./shareFiles');
const { addAppExtension } = require('./xcodeExtension');

const COPIED = ['ShareViewController.swift', 'ShareSheet.swift', 'ShareModel.swift', 'ShareInbox.swift'];
const LIMITS = 'ShareLimits.swift';
const SOURCES = [...COPIED, LIMITS];
const PRIVACY = 'PrivacyInfo.xcprivacy';

/** Add the share target to an Xcode project, embedded in the app. */
function addShareTarget(project, ids, appVersion, buildNumber) {
  return addAppExtension(project, {
    name: files.NAME,
    bundleId: files.bundleId(ids),
    sources: SOURCES,
    resources: [PRIVACY],
    buildSettings: files.buildSettings(ids, appVersion, buildNumber),
  });
}

/** Write the extension's files under ios/ShareExtension/. */
function writeShareFiles(iosRoot, ids, plist) {
  const dir = path.join(iosRoot, files.NAME);
  fs.mkdirSync(dir, { recursive: true });
  for (const source of COPIED) fs.copyFileSync(path.join(__dirname, 'Share', source), path.join(dir, source));
  fs.writeFileSync(path.join(dir, LIMITS), files.limitsSwift());
  fs.writeFileSync(path.join(dir, `${files.NAME}-Info.plist`), files.infoPlist(ids));
  fs.writeFileSync(path.join(dir, `${files.NAME}.entitlements`), plist.build(files.entitlementsPlist(ids)));
  fs.writeFileSync(path.join(dir, PRIVACY), plist.build(files.privacyManifest));
}

function withShareExtension(config, ids) {
  // the app reads the same App Group (its entitlement is merged in by the notification extension's plugin)
  config = withInfoPlist(config, (c) => {
    c.modResults.MPAppGroup = ids.appGroup;
    return c;
  });
  config = withDangerousMod(config, [
    'ios',
    (c) => {
      writeShareFiles(c.modRequest.platformProjectRoot, ids, require('@expo/plist').default);
      return c;
    },
  ]);
  return withXcodeProject(config, (c) => {
    c.modResults = addShareTarget(c.modResults, ids, c.version ?? '1.0.0', c.ios?.buildNumber);
    return c;
  });
}

module.exports = withShareExtension;
module.exports.addShareTarget = addShareTarget;
module.exports.writeShareFiles = writeShareFiles;
module.exports.SOURCES = SOURCES;
