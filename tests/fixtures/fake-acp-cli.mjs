// The fake ACP agent's own command lines: `profile.cli` maps one ("usage --json") to what the binary prints for it
// before exiting, as the plan usage readers run an agent's CLI.
export function answerOwnCommand(profile, argv) {
  const own = profile.cli?.[argv.slice(2).join(' ')];
  if (own === undefined) return;
  process.stdout.write(own);
  process.exit(0);
}
