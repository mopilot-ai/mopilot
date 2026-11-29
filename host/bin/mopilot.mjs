#!/usr/bin/env node
// The `mopilot` command's entry: drives the running MoPilot app (host/src/appCli.mjs); Settings installs it on the PATH.
import { main } from '../src/appCli.mjs';

process.exitCode = await main({ argv: process.argv.slice(2), env: process.env, stdout: process.stdout, stderr: process.stderr });
