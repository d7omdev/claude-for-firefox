"use strict";
const INSTALL_COMMAND = "npx claude-for-firefox install";
const INSTALL_PROMPT = `Install Claude for Firefox for me by running: ${INSTALL_COMMAND} — then tell me to restart you.`;

const HELPER_HINTS = {
  missing: "The helper isn't installed yet. Run the install command below.",
  lost: "Firefox lost the helper. Run the install command again.",
  failed: "The helper stopped right away. Run the install command again.",
};
