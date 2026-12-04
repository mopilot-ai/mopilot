// The Homebrew formula draft of a published Host release (#6151): each platform's archive pinned by the SHA-256 of the signed manifest. A draft: no tap publishes it yet.
// The formula's shape (per-platform url and sha256, a service caveat) follows Codync's packaging/homebrew/codync-host.rb (https://github.com/leepokai/Codync, Apache-2.0, at 4e24cd9f); written anew for MoPilot's archives.

/** The core builds Homebrew runs on; Linuxbrew is glibc. */
const PLATFORMS = [
  ['on_macos', 'on_arm', 'darwin-arm64'],
  ['on_macos', 'on_intel', 'darwin-x64'],
  ['on_linux', 'on_arm', 'linux-arm64-gnu'],
  ['on_linux', 'on_intel', 'linux-x64-gnu'],
];

/** @param {{ version: string, baseUrl: string, builds: Record<string, { file: string, sha256: string }>, installSha256: string }} release */
export function homebrewFormula({ version, baseUrl, builds, installSha256 }) {
  const system = (/** @type {string} */ os) =>
    [
      `  ${os} do`,
      ...PLATFORMS.filter(([o]) => o === os).flatMap(([, cpu, build]) => [
        `    ${cpu} do`,
        `      url "${baseUrl}/${builds[build].file}"`,
        `      sha256 "${builds[build].sha256}"`,
        '    end',
      ]),
      '  end',
    ].join('\n');
  return `# MoPilot Host: a draft formula, written by scripts/host-release.mjs.
# The install.sh of this release has SHA-256 ${installSha256}.
class MopilotHost < Formula
  desc "Runs MoPilot chats on this machine without the desktop app"
  homepage "https://mopilot.ai"
  version "${version}"

${system('on_macos')}

${system('on_linux')}

  depends_on "node"

  def install
    libexec.install Dir["*"]
    (bin/"mopilot-host").write <<~SH
      #!/bin/sh
      exec "#{Formula["node"].opt_bin}/node" "#{opt_libexec}/host/bin/mopilot-host.mjs" "$@"
    SH
  end

  def caveats
    <<~EOS
      Start the Host in the background and pair a computer:
        mopilot-host install
        mopilot-host pair
    EOS
  end

  test do
    assert_match "Usage: mopilot-host", shell_output("#{bin}/mopilot-host 2>&1", 1)
  end
end
`;
}
