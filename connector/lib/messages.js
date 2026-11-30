"use strict";

const NOT_CONNECTED =
  "Firefox isn't connected. Check that Firefox is open and the Claude for Firefox add-on is switched on. " +
  "If you haven't installed the helper yet, run `npx claude-for-firefox install` in a terminal and restart Claude.";

const REINSTALL = "Run `npx claude-for-firefox install` again, reload the Claude for Firefox add-on, then retry.";

const ONLY_WEB = "Only normal web addresses (starting with http:// or https://) can be opened. Links to apps, files or Firefox's own pages are blocked for safety.";

module.exports = { NOT_CONNECTED, REINSTALL, ONLY_WEB };
