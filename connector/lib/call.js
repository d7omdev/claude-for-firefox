"use strict";
const { TOOLS, TOOL_MAP, checkArgs } = require("./tools");
const { normalizeWebUrl, sleep } = require("./util");
const { ONLY_WEB } = require("./messages");
const { textResult, errorResult } = require("./results");
const { connectFirefox } = require("./connect");
const { connectionStatus } = require("./status");
const { openLocal } = require("./local");

const isHistoryStep = (url) => /^(back|forward)$/i.test(String(url).trim());

function screenshotResult(result) {
  return {
    content: [
      { type: "image", data: result.data, mimeType: "image/png" },
      { type: "text", text: `viewport ${result.width}x${result.height} CSS px (tabId ${result.tabId})` },
    ],
  };
}

async function callTool(link, name, args = {}) {
  const tool = TOOL_MAP.get(name);
  if (!tool) return errorResult(`Unknown tool "${name}". Available tools: ${TOOLS.map((t) => t.name).join(", ")}.`);
  const problem = checkArgs(tool, args);
  if (problem) return errorResult(`Invalid arguments for ${name}: ${problem}.`);
  try {
    if (name === "wait") {
      await sleep(args.seconds * 1000);
      return textResult(`Waited ${args.seconds} s.`);
    }
    if (name === "connect_firefox") return await connectFirefox(link, args.code);
    if (name === "connection_status") return textResult(await connectionStatus(link));
    if (name === "open_local") return textResult(await openLocal(link, args));
    if (name === "tab_open" || (name === "navigate" && !isHistoryStep(args.url))) {
      const url = normalizeWebUrl(args.url);
      if (!url) return errorResult(ONLY_WEB);
      args = { ...args, url };
    }
    const result = await link.forward(name, args);
    return name === "screenshot" ? screenshotResult(result) : textResult(result);
  } catch (e) {
    return errorResult(e.message || String(e));
  }
}

module.exports = { callTool };
