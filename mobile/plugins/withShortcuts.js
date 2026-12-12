// Expo config plugin: compiles the App Intents "Send to chat" and "What needs me", with the share inbox and widget file readers they use, into the app target.
const fs = require('node:fs');
const path = require('node:path');
const { withDangerousMod, withInfoPlist, withXcodeProject } = require('@expo/config-plugins');
const share = require('./shareFiles');
const { addSources, appTargetName } = require('./xcodeExtension');

const DIR = 'MoPilotShortcuts';
// each file and the plugin folder it comes from: the inbox and the widget readers are the extensions' own sources
const COPIED = [
  ['Shortcuts', 'MoPilotShortcuts.swift'],
  ['Shortcuts', 'ShortcutLogic.swift'],
  ['Shortcuts', 'ShortcutTitle.swift'],
  ['Share', 'ShareInbox.swift'],
  ['Widgets', 'WidgetStore.swift'],
  ['Widgets', 'WidgetDigest.swift'],
];
const LIMITS = 'ShareLimits.swift';
const SOURCES = [...COPIED.map(([, file]) => file), LIMITS];

const addToApp = (project) =>
  addSources(
    project,
    appTargetName(project),
    SOURCES.map((file) => `${DIR}/${file}`),
    {},
  );

function writeShortcutFiles(iosRoot) {
  const dir = path.join(iosRoot, DIR);
  fs.mkdirSync(dir, { recursive: true });
  for (const [from, file] of COPIED) fs.copyFileSync(path.join(__dirname, from, file), path.join(dir, file));
  fs.writeFileSync(path.join(dir, LIMITS), share.limitsSwift());
}

function withShortcuts(config, ids) {
  // the intents run in the app and read its App Group (the entitlement is merged in by the notification extension's plugin)
  config = withInfoPlist(config, (c) => {
    c.modResults.MPAppGroup = ids.appGroup;
    return c;
  });
  config = withDangerousMod(config, [
    'ios',
    (c) => {
      writeShortcutFiles(c.modRequest.platformProjectRoot);
      return c;
    },
  ]);
  return withXcodeProject(config, (c) => {
    c.modResults = addToApp(c.modResults);
    return c;
  });
}

module.exports = withShortcuts;
module.exports.addToApp = addToApp;
module.exports.writeShortcutFiles = writeShortcutFiles;
module.exports.DIR = DIR;
module.exports.SOURCES = SOURCES;
