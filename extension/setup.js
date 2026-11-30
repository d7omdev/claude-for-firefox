"use strict";
const shellQuote = (s) => (/^[\w-]+$/.test(s) ? s : `'${s.replace(/'/g, "'\\''")}'`);
const setupCommand = (token) => `claude mcp add firefox -s user -e FF_BRIDGE_TOKEN=${shellQuote(token)} -- npx -y claude-for-firefox`;
