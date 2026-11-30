# Claude for Firefox connector

Lets Claude (Claude Code, Claude Desktop, or any MCP client) use your own Firefox: open tabs, read pages, click and type, with your sign-ins. It is the small program on the Claude side of the **Claude for Firefox** add-on, and it does nothing without the add-on.

Everything stays on your computer. The connector only listens on `127.0.0.1` and only the add-on, holding your private connection code, can talk to it.

## Set up

1. Install the **Claude for Firefox** add-on in Firefox.
2. Click the add-on's toolbar icon, then **Copy setup command**. It already contains your connection code.
3. Paste it into a terminal and run it. For Claude Code it looks like this:

   ```
   claude mcp add firefox -s user -e FF_BRIDGE_TOKEN=<your-code> -- npx -y claude-for-firefox
   ```

4. Restart Claude. The add-on's toolbar badge turns green **ON**.

You need [Node.js](https://nodejs.org) 18 or newer.

### Claude Desktop or another MCP client

Add this to the client's MCP settings (use the code from the add-on's Options page):

```json
{
  "mcpServers": {
    "firefox": {
      "command": "npx",
      "args": ["-y", "claude-for-firefox"],
      "env": { "FF_BRIDGE_TOKEN": "<your-code>" }
    }
  }
}
```

## Troubleshooting

- **`npx: command not found`, or it complains about the Node version.** Install Node.js 18 or newer from nodejs.org, then restart Claude.
- **The badge isn't ON.** Make sure Claude is running with the connector set up, and that the add-on is enabled. Ask Claude to run `connection_status`; it explains what is missing.
- **Code mismatch.** Click the add-on icon, **Copy setup command**, and run it again. Or open the add-on's Options page, copy the code, and paste it to Claude, which will save it.
- **Port in use.** The connector uses port 8765. Another copy of the connector sharing it is fine. If something else uses the port, set `FF_BRIDGE_PORT` to another number (for example in the `-e` options above) and set the same number in the add-on's Options page.

## Not affiliated

This is an unofficial community project. It is not affiliated with, endorsed by, or sponsored by Anthropic or Mozilla. "Claude" and "Firefox" are trademarks of their owners.

Based on [Firefox MCP Connect](https://github.com/thriftshoppin/claude-firefox-bridge) by thriftshoppin, used under the MIT license.

## License

MIT
