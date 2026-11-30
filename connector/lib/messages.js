"use strict";

const NOT_CONNECTED =
  "Firefox isn't connected yet. Check three things: (1) Firefox is open. (2) The Claude for Firefox icon in the " +
  "Firefox toolbar shows a green ON badge. (3) The connection code matches: click the icon, then 'Copy setup command', " +
  "and run that command again in a terminal. If the badge isn't ON, open the add-on's Options page and check the code and port.";

const NO_CODE =
  "Claude doesn't have your connection code yet. In Firefox, click the Claude for Firefox icon in the toolbar and click " +
  "'Copy setup command', then run it in a terminal. Or, to skip that, open the add-on's Options page, click 'Copy' " +
  "next to the connection code, paste the code here and I'll connect with it.";

const ONLY_WEB = "Only normal web addresses (starting with http:// or https://) can be opened. Links to apps, files or Firefox's own pages are blocked for safety.";

const NEED_CODE_FORMAT =
  "That doesn't look like a connection code. In Firefox, click the Claude for Firefox icon, open Options, and click " +
  "'Copy' next to the connection code. Then paste the whole thing. It's one long string of letters and numbers.";

module.exports = { NOT_CONNECTED, NO_CODE, ONLY_WEB, NEED_CODE_FORMAT };
