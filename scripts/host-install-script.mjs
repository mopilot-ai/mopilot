// Writes install.sh, the headless Host installer of a published release (#6151, docs/host.md "Install without the app"): MoPilot's pinned Node by SHA-256, the release manifest checked against the public key written into the script before anything of MoPilot runs, the archive checked against that manifest, then the service and `mopilot-host pair`. It uses the same commands as the app's own installs.
import { createRequire } from 'node:module';
import {
  checkRelease,
  MAX_RELEASE_VALIDITY_MS,
  RELEASE_FORMAT,
  RELEASE_MANIFEST,
  RELEASE_SIGNATURE,
} from '../shared/host/releaseManifest.mjs';
import { coreProbeCommand } from '../shared/host/coreBuild.mjs';

const require = createRequire(import.meta.url);
const { nodeBuild } = require('../electron/host/nodeRuntime.cjs');
const { runtimeCommands, HOST_NODE } = require('../electron/host/installRuntime.cjs');
const { bundleCommands, startCommand, BUNDLE_BIN, HOST_HOME, LINGER_ON } = require('../electron/host/installCommands.cjs');
const { UNAMES } = require('../electron/host/bootScript.cjs');

/** One shell word. @param {string} s */
const quote = (s) => `'${s.replace(/'/g, `'\\''`)}'`;

/** The script the machine's Node runs to judge a release: `<manifest> <signature> <build> <installer's floor file> <Host's floor file>` (the newest release this machine took, by this script or over the relay: the higher counts); prints `sha size seq version file`. @param {readonly string[]} keys `least`: the installer's own release, so a machine that never took one is not handed an older one by whoever serves the files. */
const verifyScript = (/** @type {readonly string[]} */ keys, /** @type {number} */ least) =>
  [
    'const fs=require("node:fs"),crypto=require("node:crypto");',
    `const check=${checkRelease.toString()};`,
    'const [manifest,signature,build,mine,host]=process.argv.slice(1);',
    'const read=(file,of)=>{try{return Number(of(fs.readFileSync(file,"utf8")))||0}catch{return 0}};',
    `const floor=Math.max(${least},read(mine,(t)=>t.trim()),read(host,(t)=>JSON.parse(t).seq));`,
    `const r=check(crypto,fs.readFileSync(manifest),fs.readFileSync(signature,"utf8"),{keys:${JSON.stringify(keys)},now:Date.now(),build,floor,maxValidity:${MAX_RELEASE_VALIDITY_MS},format:${JSON.stringify(RELEASE_FORMAT)}});`,
    'if(!r.ok){console.error("MoPilot: "+r.message);process.exit(1)}',
    'console.log([r.sha256,r.size,r.seq,r.version,r.file].join(" "));',
  ].join('\n');

/**
 * @param {object} o
 * @param {string} o.baseUrl where the release's files are (`MOPILOT_HOST_RELEASE_URL` names a mirror: what it serves is checked all the same)
 * @param {readonly string[]} o.keys the release's public keys (PEM)
 * @param {number} o.seq the sequence of the release this script belongs to
 */
export function installScript({ baseUrl, keys, seq }) {
  if (!Number.isSafeInteger(seq) || seq <= 0) throw new Error('An installer belongs to one release: name its sequence.');
  if (keys.length === 0)
    throw new Error(
      'There is no Host release public key (shared/host/releaseKeys.mjs): the owner has to give it before a release can be published.',
    );
  const runtimes = UNAMES.map((uname) => {
    const c = runtimeCommands(/** @type {NonNullable<ReturnType<typeof nodeBuild>>} */ (nodeBuild(uname)));
    return `  ${quote(uname)}) node_have() { ${c.have}; }; node_get() { ${c.download}; }; node_place() { ${c.place}; }; node_own() { ${c.system}; } ;;`;
  });
  // the archive's name on the machine is its checksum, known only once the manifest is verified: the shell fills it in
  const bundle = bundleCommands('${sha}');
  const cli = `"${HOST_NODE}" "${BUNDLE_BIN}"`;
  const floor = `${HOST_HOME}/release-seq`;
  const body = [
    `base="\${MOPILOT_HOST_RELEASE_URL:-}"; [ -n "$base" ] || base=${quote(baseUrl)}`,
    `command -v tar >/dev/null 2>&1 || fail 'This machine needs tar.'`,
    `command -v sha256sum >/dev/null 2>&1 || command -v shasum >/dev/null 2>&1 || fail 'This machine needs sha256sum or shasum.'`,
    `if command -v curl >/dev/null 2>&1; then get() { curl -fsSL --max-time 600 -o "$2" "$1"; }; elif command -v wget >/dev/null 2>&1; then get() { wget -q -T 600 -O "$2" "$1"; }; else fail 'This machine needs curl or wget.'; fi`,
    `uname_sm="$(uname -sm)"`,
    'case "$uname_sm" in',
    ...runtimes,
    `  *) fail "MoPilot runs on macOS and Linux (64-bit Intel or ARM); this machine is $uname_sm." ;;`,
    'esac',
    `echo 'MoPilot: getting Node…' >&2`,
    `if [ "$(node_have)" != have ]; then node_get || fail 'Could not download Node for this machine.'; [ "$(node_place)" = placed ] || (node_own >/dev/null) || fail 'The Node MoPilot brings does not run here, and this machine has no Node 22 or newer.'; fi`,
    `build="$(${coreProbeCommand(`"${HOST_NODE}"`)} </dev/null 2>/dev/null)" || fail 'Could not tell which Host build this machine needs.'`,
    `tmp="$(mktemp -d)" || fail 'Could not make a temporary folder.'`,
    `trap 'rm -rf "$tmp"' EXIT`,
    `get "$base/${RELEASE_MANIFEST}" "$tmp/release.json" && get "$base/${RELEASE_SIGNATURE}" "$tmp/release.sig" || fail "Could not download the release from $base."`,
    // nothing of MoPilot is downloaded or run before this verdict
    // where the Host keeps the newest release it took over the relay (host/src/paths.mjs, sessionUpdate.mjs)
    `data="\${MOPILOT_HOST_DATA:-}"; if [ -z "$data" ]; then if [ "$(uname -s)" = Darwin ]; then data="$HOME/Library/Application Support/mopilot-host"; else data="\${XDG_DATA_HOME:-$HOME/.local/share}/mopilot-host"; fi; fi`,
    `picked="$("${HOST_NODE}" -e ${quote(verifyScript(keys, seq))} "$tmp/release.json" "$tmp/release.sig" "$build" "${floor}" "$data/updates/release-floor.json" </dev/null)" || fail 'Get the current install.sh from the release page, then run it.'`,
    `read -r sha size seq version file <<MOPILOT_PICKED`,
    '$picked',
    'MOPILOT_PICKED',
    `echo "MoPilot: getting Host $version for $build…" >&2`,
    `mkdir -p "${HOST_HOME}/incoming" && get "$base/$file" "${bundle.file}" || fail 'Could not download the Host.'`,
    `(${bundle.verify}) >/dev/null || fail 'The Host download does not match the signed release; nothing was installed.'`,
    `(${bundle.unpack}) >/dev/null || fail 'The Host could not be unpacked. Check the free disk space.'`,
    // a version an earlier update staged would run in place of the one just installed
    `${cli} use-installed </dev/null >/dev/null || fail 'The Host could not be switched to the version just installed (see the line above).'`,
    `${cli} install </dev/null >/dev/null || fail 'The Host service could not be written.'`,
    `if [ "\${MOPILOT_HOST_RELAY_UPDATE:-}" = 1 ]; then ${cli} relay-update on </dev/null >/dev/null || fail 'Updating over the relay could not be turned on.'; fi`,
    `mkdir -p "$HOME/.local/bin" && printf '#!/bin/sh\\nexec "%s" "%s" "$@"\\n' "${HOST_NODE}" "${BUNDLE_BIN}" > "$HOME/.local/bin/mopilot-host" && chmod 755 "$HOME/.local/bin/mopilot-host" || echo 'MoPilot: could not write ~/.local/bin/mopilot-host.' >&2`,
    `if [ "$(uname -s)" = Darwin ]; then ${startCommand('Darwin')}; else case "$(${LINGER_ON})" in refused) echo "MoPilot: to keep the Host running with nobody signed in, run: sudo loginctl enable-linger $(id -un)" >&2 ;; esac; ${startCommand('Linux')}; fi >/dev/null || fail "The Host is installed, but its service did not start. Run it yourself with: ~/.local/bin/mopilot-host serve"`,
    `printf '%s\\n' "$seq" > "${floor}"`,
    `tries=0; until ${cli} status </dev/null 2>/dev/null | grep -q '"running":true'; do tries=$((tries+1)); [ "$tries" -lt 30 ] || fail 'The Host was installed but does not answer. See: ~/.local/bin/mopilot-host status'; sleep 1; done`,
    `echo "MoPilot: Host $version is running. Add ~/.local/bin to your PATH to use mopilot-host." >&2`,
    `${cli} pair </dev/null`,
  ];
  // all of it in one function called on the last line: a download cut short must not run half of it
  return [
    '#!/bin/sh',
    '# MoPilot Host installer (without the app). It installs into ~/.mopilot-host for this user only and needs no root.',
    '# Usage: sh install.sh   (check its SHA-256 against the one published with the release first)',
    'set -u',
    'fail() { echo "MoPilot: $1" >&2; echo "MoPilot: once that is fixed, run this script again." >&2; exit 1; }',
    'mopilot_install() {',
    ...body,
    '}',
    'mopilot_install',
    '',
  ].join('\n');
}
