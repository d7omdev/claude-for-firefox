"use strict";

const textResult = (t) => ({ content: [{ type: "text", text: typeof t === "string" ? t : JSON.stringify(t, null, 2) }] });
const errorResult = (msg) => ({ content: [{ type: "text", text: `Error: ${msg}` }], isError: true });

module.exports = { textResult, errorResult };
