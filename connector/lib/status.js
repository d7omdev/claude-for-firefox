"use strict";
const { VERSION, codes } = require("./config");
const { NOT_CONNECTED, NO_CODE } = require("./messages");
const { sameMajorMinor } = require("./util");

// Status as seen by the copy that holds the add-on's connection (the primary).
function localStatus(link) {
  const connected = !!(link.ext && link.ext.readyState === 1);
  const addonVersion = connected ? (link.extInfo && link.extInfo.version) || "unknown" : null;
  const matches = connected ? sameMajorMinor(addonVersion, VERSION) : null;
  let advice = "Everything is working.";
  if (!codes.token) advice = NO_CODE;
  else if (!connected) advice = NOT_CONNECTED;
  else if (!matches) {
    advice = `The Firefox add-on is version ${addonVersion} but this connector is ${VERSION}. Things may not work until both are the same version. ` +
      "In Firefox, open the menu, choose Add-ons and themes, click the gear icon, and choose 'Check for Updates'. " +
      "To update the connector, restart Claude (it fetches the newest one automatically).";
  }
  return {
    bridge_version: VERSION,
    connected,
    connection_code_set: !!codes.token,
    addon_version: addonVersion,
    addon_up_to_date: matches,
    advice,
  };
}

async function connectionStatus(link) {
  if (link.server || !link.upstream) return localStatus(link);
  try {
    const s = await link.forward("connection_status", {});
    return { ...s, this_copy_bridge_version: VERSION, this_copy_role: "relay" };
  } catch (e) {
    return { ...localStatus(link), advice: e.message };
  }
}

module.exports = { localStatus, connectionStatus };
