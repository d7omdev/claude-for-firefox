# Claude for Firefox

Let Claude use your own Firefox (or Zen, LibreWolf, Floorp, Waterfox): open tabs, read pages, click, type, fill forms and take screenshots, with your existing sign-ins. A visible cursor and a soft orange glow show when Claude is acting.

Unofficial. Not affiliated with Anthropic or Mozilla.

## Install

1. Install the **Claude for Firefox** add-on.
2. Run `npx claude-for-firefox install` in a terminal (needs [Node.js](https://nodejs.org) 18+).
3. Restart Claude Code. The add-on's toolbar icon turns green **ON**.

The add-on's setup page walks through the same steps and shows live status.

## Stop

While Claude is acting on a tab, a small bar at the bottom of the page says "Claude is using this tab" with a **Stop** button. Pressing it pauses Claude everywhere: the toolbar badge turns red **STOP**, every request except `tabs_list` and `connection_status` is refused straight away (a running call or batch ends with a message telling Claude to ask you how to continue), and the bar and the toolbar popup offer **Resume**. Only a real click counts; Claude's own clicks can't press it, and it can't click on the bar. Stop is not saved: restarting Firefox clears it, and it's separate from switching the add-on off.

## Permission per tab

Claude can always read your tabs (list, screenshot, page text, console, network). To act in one (click, type, key, form fields, scroll, hover, drag, file upload, navigate, close) it needs your OK, unless Claude opened that tab itself or it was opened from one of Claude's tabs. On the first action in another tab a bar appears there: "Claude wants to use this tab" with **Allow** and **Don't allow**. If the tab isn't the one you're looking at, the toolbar badge shows **ASK** and the toolbar popup lists the question too. Claude waits up to 60 s; "Don't allow" or no answer refuses the command and tells Claude to ask you or use `tab_open`. Stop cancels open questions.

An approval lasts while the tab stays on the same site (scheme, host and port, `www.` ignored) and ends when the tab closes. A site change the page makes itself ends it. Claude's own navigation in a tab it may use is followed, redirects included, and then the new site is the approved one. The toolbar popup lists "Tabs Claude may use" with a **Revoke** button for each. Advanced settings has the switch "Ask before Claude acts in my tabs" (on by default); off restores the behaviour before 1.8. `connection_status` reports `ask_before_acting`. Approvals are kept in memory only, so reloading the add-on or restarting Firefox clears them.

## Private windows

If you allow the add-on in private windows, Claude can act there, but nothing about them is kept: the activity list in the toolbar popup shows "private window" instead of the address and what was done, the network log records no requests, and console capture is off.

## Repository

| Folder | What |
|---|---|
| `extension/` | The Firefox add-on (Manifest V2): TypeScript in `src/`, manifest, pages and icons in `static/` |
| `connector/` | The `claude-for-firefox` npm package: MCP server, native messaging host, installer (TypeScript in `src/`) |

```
Claude Code ── MCP (stdio) ──▶ connector ── local socket ──▶ native host ── native messaging ──▶ add-on
```

## Develop

Needs [Bun](https://bun.sh) and Node.js 18+.

```
bun install
bun run check      # typecheck, build, tests, web-ext lint
```

Then load `extension/build/manifest.json` from `about:debugging` (This Firefox, Load Temporary Add-on). `bun run dev` in `extension/` rebuilds the add-on when a file changes.

## Building the add-on from source

The add-on in `extension/build/` is generated from `extension/src/` (TypeScript) and `extension/static/`. The scripts are bundled one file per entry with `bun build`, not minified.

```
bun install
bun run build      # output: extension/build
```

To make the package for upload, run `bunx web-ext build --source-dir extension/build` from `extension/`.

## License

MIT.
