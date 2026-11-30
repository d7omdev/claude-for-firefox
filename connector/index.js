#!/usr/bin/env node
"use strict";
const { VERSION } = require("./lib/config");

const HELP = `claude-for-firefox ${VERSION}

Usage:
  npx claude-for-firefox install [--no-claude]    Set everything up (then restart Claude)
  npx claude-for-firefox uninstall [--no-claude]  Remove it again
  claude-for-firefox mcp                          MCP server (what Claude runs; also the default)
  claude-for-firefox host                         Helper that Firefox starts (not for you to run)
  --help, --version
`;

function startMcp() {
  // stdout carries only MCP messages; anything that would print there goes to stderr instead.
  console.log = console.error;
  console.info = console.error;
  const { link } = require("./lib/link");
  require("./lib/mcp").serveStdio(link);
  process.stdin.on("end", () => process.exit(0));
  process.on("SIGTERM", () => process.exit(0));
  process.on("SIGINT", () => process.exit(0));
}

function main(argv) {
  const [cmd = "mcp", ...rest] = argv;
  const opts = { claude: !rest.includes("--no-claude") };
  switch (cmd) {
    case "mcp": return startMcp();
    case "host": console.log = console.error; return require("./lib/host").runHost();
    case "install": return require("./lib/install").install(opts);
    case "uninstall": return require("./lib/install").uninstall(opts);
    case "--version": case "-v": return process.stdout.write(`${VERSION}\n`);
    case "--help": case "-h": return process.stdout.write(HELP);
    default:
      process.stderr.write(`Unknown command "${cmd}".\n\n${HELP}`);
      process.exitCode = 2;
  }
}

main(process.argv.slice(2));
