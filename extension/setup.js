"use strict";
const shellQuote = (s) => (/^[\w-]+$/.test(s) ? s : `'${s.replace(/'/g, "'\\''")}'`);

const setupCommand = (token) =>
  `claude mcp add firefox -s user -e FF_BRIDGE_TOKEN=${shellQuote(token)} -- npx -y claude-for-firefox`;

const setupPrompt = (token) =>
  `Connect yourself to my Firefox. Run this command in my terminal, then tell me to restart you:\n\n${setupCommand(token)}`;

const setupJson = (token) => JSON.stringify(
  { mcpServers: { firefox: { command: "npx", args: ["-y", "claude-for-firefox"], env: { FF_BRIDGE_TOKEN: token } } } },
  null,
  2,
);

const maskCode = (token) => (token.length > 10 ? `${token.slice(0, 4)}…${token.slice(-4)}` : "…");
