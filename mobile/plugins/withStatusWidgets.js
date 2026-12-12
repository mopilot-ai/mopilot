// Expo config plugin: adds the iOS widget target "Needs you" and Usage, and compiles the widgets' record into the notification extension.
const fs = require('node:fs');
const path = require('node:path');
const { withDangerousMod, withInfoPlist, withXcodeProject } = require('@expo/config-plugins');
const files = require('./widgetsFiles');
const nse = require('./withNotificationServiceExtension');
const { addAppExtension, addSources, findTarget } = require('./xcodeExtension');
const { extensionManifest } = require('../config/privacy');

const OWN = ['StatusWidgets.swift', 'WidgetStore.swift', 'WidgetDigest.swift', 'WidgetKeys.swift'];
const SHARED = 'SealedTitle.swift';
const SOURCES = [...OWN, SHARED];
/** What the notification extension gains. */
const IN_NOTIFICATIONS = ['WidgetStore.swift', 'WidgetKeys.swift', 'WidgetPush.swift'];
const PRIVACY = 'PrivacyInfo.xcprivacy';

/** Add the widget target to an Xcode project: embedded in the app, signed with the shared groups. */
function addStatusTarget(project, ids, appVersion, buildNumber) {
  return addAppExtension(project, {
    name: files.NAME,
    bundleId: files.bundleId(ids),
    sources: SOURCES,
    resources: [PRIVACY],
    buildSettings: files.buildSettings(ids, appVersion, buildNumber),
  });
}

/** The notification extension's added sources and its compilation condition. Adds the extension first if its own plugin has not run yet. */
function extendNotificationService(project, ids, appVersion, buildNumber) {
  nse.addExtensionTarget(project, ids, appVersion, buildNumber);
  addSources(
    project,
    ids.extensionName,
    IN_NOTIFICATIONS.map((file) => `${ids.extensionName}/${file}`),
    { SWIFT_ACTIVE_COMPILATION_CONDITIONS: `"$(inherited) ${files.CONDITION}"` },
  );
  return project;
}

/** Append the widget's pod target once. */
function patchPodfile(text, ids) {
  return text.includes(`target '${files.NAME}'`) ? text : `${text.trimEnd()}\n${files.podfileBlock(ids)}`;
}

const source = (file) => (file === SHARED ? path.join(__dirname, 'Shared', file) : path.join(__dirname, 'Widgets', file));

/** Write the widget's files under ios/<name>/, and the record's beside the notification extension's. */
function writeStatusFiles(iosRoot, ids, plist) {
  for (const [target, list] of [
    [files.NAME, SOURCES],
    [ids.extensionName, IN_NOTIFICATIONS],
  ]) {
    fs.mkdirSync(path.join(iosRoot, target), { recursive: true });
    for (const file of list) fs.copyFileSync(source(file), path.join(iosRoot, target, file));
  }
  const dir = path.join(iosRoot, files.NAME);
  fs.writeFileSync(path.join(dir, `${files.NAME}-Info.plist`), files.infoPlist(ids));
  fs.writeFileSync(path.join(dir, `${files.NAME}.entitlements`), plist.build(files.entitlementsPlist(ids)));
  fs.writeFileSync(path.join(dir, PRIVACY), plist.build(extensionManifest));
}

function withStatusWidgets(config, ids) {
  // the app writes the widget files to this App Group (its entitlement is merged in by the notification extension's plugin)
  config = withInfoPlist(config, (c) => {
    c.modResults.MPAppGroup = ids.appGroup;
    return c;
  });
  config = withDangerousMod(config, [
    'ios',
    (c) => {
      const iosRoot = c.modRequest.platformProjectRoot;
      writeStatusFiles(iosRoot, ids, require('@expo/plist').default);
      const podfile = path.join(iosRoot, 'Podfile');
      fs.writeFileSync(podfile, patchPodfile(fs.readFileSync(podfile, 'utf8'), ids));
      return c;
    },
  ]);
  return withXcodeProject(config, (c) => {
    const version = c.version ?? '1.0.0';
    c.modResults = extendNotificationService(c.modResults, ids, version, c.ios?.buildNumber);
    c.modResults = addStatusTarget(c.modResults, ids, version, c.ios?.buildNumber);
    return c;
  });
}

module.exports = withStatusWidgets;
module.exports.addStatusTarget = addStatusTarget;
module.exports.extendNotificationService = extendNotificationService;
module.exports.patchPodfile = patchPodfile;
module.exports.writeStatusFiles = writeStatusFiles;
module.exports.findTarget = findTarget;
module.exports.SOURCES = SOURCES;
module.exports.IN_NOTIFICATIONS = IN_NOTIFICATIONS;
