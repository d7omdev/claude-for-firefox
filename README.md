# Claude for Firefox

Let Claude use your own Firefox (or Zen, LibreWolf, Floorp, Waterfox): open tabs, read pages, click, type, fill forms and take screenshots, with your existing sign-ins. A visible cursor and a soft orange glow show when Claude is acting.

Unofficial. Not affiliated with Anthropic or Mozilla.

## Install

1. Install the **Claude for Firefox** add-on.
2. Run `npx claude-for-firefox install` in a terminal (needs [Node.js](https://nodejs.org) 18+).
3. Restart Claude Code. The add-on's toolbar icon turns green **ON**.

The add-on's setup page walks through the same steps and shows live status.

## Repository

| Folder | What |
|---|---|
| `extension/` | The Firefox add-on (Manifest V2) |
| `connector/` | The `claude-for-firefox` npm package: MCP server, native messaging host, installer |

```
Claude Code ── MCP (stdio) ──▶ connector ── local socket ──▶ native host ── native messaging ──▶ add-on
```

Develop: `cd connector && npm test`, and load `extension/manifest.json` from `about:debugging`.

## License

MIT.
