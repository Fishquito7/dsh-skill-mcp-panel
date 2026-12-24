<div align="center">

# dsh-skill-mcp-panel

**Manage DSH skills and MCP servers right from the DSH web sidebar, plus the unified `dsh-panel` CLI**

[![npm version](https://img.shields.io/npm/v/dsh-skill-mcp-panel?color=cb3837&logo=npm&label=npm)](https://www.npmjs.com/package/dsh-skill-mcp-panel)
[![npm downloads](https://img.shields.io/npm/dm/dsh-skill-mcp-panel?color=cb3837&label=downloads)](https://www.npmjs.com/package/dsh-skill-mcp-panel)
[![GitHub release](https://img.shields.io/github/v/release/Fishquito7/dsh-skill-mcp-panel?color=2ea043&label=release)](https://github.com/Fishquito7/dsh-skill-mcp-panel/releases)
[![DSH](https://img.shields.io/badge/DSH-0.2.x-4c6ef5)](https://github.com/Fishquito7/dsh-skill-mcp-panel)
[![license](https://img.shields.io/badge/license-MITNC--1.0-blue.svg)](LICENSE)

[English](README.en.md) · [简体中文](README.md)

</div>

---

A DSH plugin that brings **skill** and **MCP server** management into the DSH web home sidebar — click Skill / MCP in the left column and the center main area switches to a full panel (not a modal, not a tab in the Settings dialog), and changes take effect immediately. The package also ships the unified `dsh-panel` command: everything the panels can do, plus cross-profile upgrades.

- 🗂️ **Skill management** — list and preview installed skills, search, workspace split and group filters, expand a card to read the full content, hot enable/disable and delete, plus `.md` / `.zip` / skill-folder adding and batch migration
- 🔌 **MCP server management** — unified management of official `@deepseek-ai/dsh-mcp-manager` entries (DSH 0.2.2+, including read-only plugin-registered servers) and standalone `@deepseek-ai/dsh-mcp-client` rows across both Profile and `$DSH_HOME` `cordis.patch.yml`, with Stdio / HTTP, `on-demand` loading, DSH 0.2.3 native OAuth, one-click migration, single-server restart, connection probing, and hot reload
- 🧩 **Full panels, not modals** — the same slot mechanism as the host's built-in Plugins page; clicking the left column swaps the center main area, and each panel carries a “← Back to session” arrow
- ⌨️ **The `dsh-panel` CLI** — `dsh-panel skill …` and `dsh-panel mcp …` expose everything the two panels can do
- 📦 **Works out of the box** — both the npm package and the Release tarball ship prebuilt artifacts

> **Profile note**: the `mcp` sub-commands **require** an explicit `--profile <name>`, and the name must already exist — a typo is rejected rather than creating a profile. The `skill` sub-commands are not split per profile (skills live under the user root / workspace), so they need no `--profile`. `dsh-panel update` without `--profile` updates every profile that has the plugin installed (`desktop` is owned by the desktop app and is skipped automatically).

**Contents**: [Screenshots](#screenshots) · [Install](#install) · [Features](#features) · [CLI](#cli) · [How it works](#how-it-works) · [Development](#development) · [Uninstall](#uninstall) · [Changelog](#changelog) · [Links](#links) · [License](#license)

## Screenshots

> The panels live in the home sidebar, right below Plugins (moved there from the Settings dialog in v2.1.0). Clicking Skills/MCP swaps the center main area to that panel, and each panel's top-left “← Back to session” arrow returns you to the session you were reading.

<p align="center">
  <img src="https://raw.githubusercontent.com/Fishquito7/dsh-skill-mcp-panel/main/docs/images/sidebar-entry.png" width="260" alt="DSH home sidebar: Plugins / Skill / MCP">
  <br><sub>Entry · Skill / MCP in the home sidebar (one merged row since v2.1.5, label always in English)</sub>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/Fishquito7/dsh-skill-mcp-panel/main/docs/images/skills-panel.png" width="1000" alt="Skills panel (three-column layout): workspaces / groups / content columns, search, bulk enable/disable, show-plugin-skills switch and skill cards">
  <br><sub>Skills panel · three-column layout (workspaces / groups / content) · search / bulk enable-disable / show-plugin-skills switch</sub>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/Fishquito7/dsh-skill-mcp-panel/main/docs/images/skills-panel-compact.png" width="1000" alt="Skills panel (compact layout): both side columns collapsed, the workspace picker folded into a dropdown, groups as chips, two skills per row">
  <br><sub>Skills panel · compact layout (toggle at the far right of the toolbar) · side columns collapsed / workspace dropdown / two skills per row</sub>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/Fishquito7/dsh-skill-mcp-panel/main/docs/images/skill-groups.png" width="1000" alt="Group editor: create a group, pick a workspace, batch-select members">
  <br><sub>Skill groups · create / rename / batch-select members</sub>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/Fishquito7/dsh-skill-mcp-panel/main/docs/images/skill-migrate.png" width="1000" alt="Batch migration: source workspace, multi-select targets, copy or move">
  <br><sub>Batch migration · source / multi-target / copy or move</sub>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/Fishquito7/dsh-skill-mcp-panel/main/docs/images/mcp-panel.png" width="1000" alt="MCP panel: how-it-works note, server card, tool count, enable switch, test and delete">
  <br><sub>MCP panel · how-it-works note / server card / tool count / enable / test connection</sub>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/Fishquito7/dsh-skill-mcp-panel/main/docs/images/mcp-add-server.png" width="1000" alt="Add MCP server: STDIO and HTTP transports">
  <br><sub>Add MCP server · STDIO / HTTP transports</sub>
</p>

## Install

1. Install the package (npm is recommended so DSH's built-in Plugins manager can update it in one click; in DSH Desktop, enter `dsh-skill-mcp-panel` in the plugin installer):

   **Option 1: npm (recommended — supports one-click in-app updates in DSH Plugins)**

   ```bash
   dsh plugin --profile web add dsh-skill-mcp-panel
   ```

   **Option 2: GitHub Release tarball** (offline or fallback without npm registry access)

   ```bash
   dsh plugin --profile web add https://github.com/Fishquito7/dsh-skill-mcp-panel/releases/latest/download/dsh-skill-mcp-panel.tgz
   ```

   > **Important:** DSH's built-in Plugins manager only allows UI updates for npm packages (such as `dsh-skill-mcp-panel`) or pinned 40-character Git commits. If you install via a `.tgz` URL, DSH Desktop refuses in-place UI updates (and re-entering the same `.tgz` URL is skipped by pnpm); remove it once and reinstall as `dsh-skill-mcp-panel` to get one-click updates, or use `dsh-panel update` for CLI profiles like `web`. To pin a specific version, replace `latest/download/dsh-skill-mcp-panel.tgz` with `download/v<version>/dsh-skill-mcp-panel-<version>.tgz`.
   >
   > Both options install prebuilt artifacts — no local build needed. Installing from git also works
   > (git-hosted dependencies are blocked from running their prepare build scripts by default; if you see
   > `git-hosted plugins build on install...`, add the key pnpm printed under `allowBuilds` in the profile's
   > `pnpm-workspace.yaml` and re-run):
   >
   > ```bash
   > dsh plugin --profile web add github:Fishquito7/dsh-skill-mcp-panel
   > ```

2. Restart the gateway

   ```bash
   dsh-restart
   ```

   Then refresh the page: right below Plugins the left column lists a single merged **Skill / MCP** row — clicking it swaps the center main area to the panel, and tabs inside the panel switch between Skills and MCP.

## Features

The panel works exactly like the host's built-in Plugins page: a single **Skill / MCP** row in the left column swaps the center main area to the panel — no Settings tab, no dialog. Tabs inside the panel switch between Skills and MCP and remember the page you left; **← Back to session** takes you back to where you were.

### Skills panel

- **Master-detail reader workbench** — left sidebar with a full-width workspace switcher, `[+ Add]` `[Select]` `[Groups]` `[Filter]` action bar, name/description search, and clean group chips; right pane reads rendered `SKILL.md` with raw Markdown toggle, one-click copy, and collapsible frontmatter.
- **Redesigned group management workspace** — dedicated right-pane list view showing cross-workspace group members without pill clutter; create empty groups with Enter, rename inline without touching other workspaces, remove members directly, and add unassigned visible skills from the current workspace in one click.
- **Filtering & batch actions** — the Filter & Actions popover keeps the persisted plugin-skills toggle, friendly source filters (Local files / Nested skills / Plugin-provided), bulk toggle, and Open folder tidy; batch select handles multi-skill migration, toggling, and grouping, while delete stays undoable.
- **Import studio** — click Add or drag `.md`, `.zip`, or skill folders anywhere onto the page for hot-reloading import with custom dark/light themed dropdowns.

### MCP panel

- **Master-detail workbench** — clean left server directory (status LED, server name, search, group chips, enable switch) paired with a full in-pane right workspace with `Configure` / `Tools` / `YAML` tabs (no inline expanding drawers in the list, no cramped modal form); adding a server supports both a guided setup and one-click **Paste JSON import** (`mcpServers` / `servers` / single server), structured key-value editors, and **Test connection before creating**.
- **Unified official hosting (DSH 0.3.0 Connectors sync) & one-click top migration** — on **DSH 0.3.0+**, newly created MCP servers are written natively as official `@deepseek-ai/dsh-mcp-manager/server` rows via `ctx.configEditor` + `ctx.pluginManager`, staying 1:1 bidirectionally synced with DSH's built-in **Connectors** page while also managing existing `config.servers` entries, read-only `mcpManager.register()` plugin servers, and legacy `@deepseek-ai/dsh-mcp-client` rows across Profile and `$DSH_HOME` `cordis.patch.yml`. Whenever legacy client rows or unsynced `config.servers` entries exist, a top-level one-click migration banner appears (with automatic rollback on failure; DSH 0.2.0–0.2.3 hosts keep full backward compatibility).
- **On-demand tool loading** — supports DSH 0.2.3+ `toolLoading: "eager" | "on-demand"` and `catalogDescriptionMaxLength` (default `"eager"` is omitted from config).
- **Secrets & templates** — `env` / `headers` are redacted in UI and RPC; omitted keys preserve old values; supports `${credential:REF}` (auto-injecting `credentials`) and `${NAME}` / `!!js` (for standalone `client` rows).
- **Scoped tool filtering & `on-demand` loader boundary** — supports global, workspace, session, and subagent overrides that remove denied tools from model-facing schemas; on `on-demand` servers, per-tool or wildcard denies automatically escalate to the `mcp__<server>__load_tools` loader (with fail-closed cold-boot handling and explicit loader allow overrides) so restrictions cannot be bypassed.
- **OAuth sign-in (native + legacy)** — automatically uses DSH 0.2.3+ native OAuth (`oauth: { credentialKey, clientId?, scope? }`, delegating manager flows to `mcpManager.startAuthorization/cancelAuthorization/signOut`, committing `mcp-oauth-client`/`mcp-oauth-grant` via `ctx.credentials.modifyRecord` for standalone clients, guarding against `Authorization` header conflicts, and offering one-click legacy→native migration), with full fallback compatibility on older hosts (RFC 9728 / RFC 8414 / OIDC discovery, DCR with port-change re-registration and `client_secret`, PKCE + RFC 8707 `resource`, single-flight polling, visible/copyable auth URL, and cancel).

### DSH version compatibility

Supports **DSH `0.2.x`, `0.3.x`, and `0.4.x`** (`^0.2.0-rc.1 || ^0.2.1-0 || ^0.2.2-0 || ^0.2.3-0 || ^0.3.0-0 || ^0.3.1-0 || ^0.3.2-0 || ^0.3.3-0 || ^0.4.0-0 || ^0.4.1-0 || ^0.4.2-0 || ^0.4.3-0`, matching `0.2.x`, `0.3.x`, and `0.4.x` alpha/rc prereleases as well as stable releases under both strict pnpm semver and DSH's `includePrerelease` check; `@deepseek-ai/cordis` is widened to `^4.0.1 || ^4.2.0-0 || ^4.2.1-0 || ^4.2.2-0 || ^4.2.3-0`). DSH checks this declaration at install time and startup, refusing to load on mismatch rather than breaking silently.

If you really need it on an older host, grant the exemption the host prints:

```bash
dsh plugin --profile web allow-version dsh-skill-mcp-panel@2.3.16 --dsh-version <host-version> --accept-risk
```

## CLI

The unified parent command is `dsh-panel`.

> **Global shim**: at startup the host writes `dsh-panel` into the npm global bin directory. On Windows that is three files — `dsh-panel.cmd` (CMD), `dsh-panel.ps1` (PowerShell) and an **extension-less** `dsh-panel` sh script (what Git Bash / MSYS2 / Cygwin look for; without it bash says `command not found`, which is what v2.1.5 fixed); on macOS / Linux it is a single executable `dsh-panel`. All of them point at the plugin copy of whichever profile started last.

The `mcp` sub-commands **require** an explicit `--profile <name>`, and the name must already exist (a profile is a directory with a `package.json` under `$DSH_HOME/profiles/<name>`). A typo exits with code 2 — it will **not** silently create a profile the way `dsh plugin` does. The `skill` sub-commands do **not** need it: skills live under the user root / workspace and are not split per profile. `dsh-panel update` without `--profile` updates every profile that has the plugin installed.

### Profile overview

```bash
dsh-panel profiles        # installed version / bundle mount / install spec for every profile
```

The first line is the **current dsh-panel entry point** and its version. That matters: `dsh-panel` is a single global shim, written by whichever profile booted last (`src/global-shim.ts`), so it has no necessary relationship to any row in that table.

### Skill sub-commands

```bash
dsh-panel skill --help

dsh-panel skill list                                  # list skills (with scope: global / workspace)
dsh-panel skill add <path>                            # add to global (.md file, bundle dir, or .zip archive)
dsh-panel skill add <path> --workspace D:\projA        # add directly into a workspace
dsh-panel skill scope <name> --global                 # migrate one skill to global
dsh-panel skill scope <name> --workspace D:\projA      # migrate one skill into a workspace (--copy to copy)
dsh-panel skill migrate <name...|--all> --from <global|path> --to <global|path> [--copy] [--yes]
dsh-panel skill disable <name>                        # disable
dsh-panel skill enable <name>                         # enable
dsh-panel skill delete <name>                         # delete (asks for confirmation)
```

Skill files are **shared globally** (`~/.dsh/skills` and `<workspace>/.dsh/skills`) and are not split per profile, so the `skill` sub-commands need no `--profile`. Passing it optionally confirms that profile exists and warns you when it has not mounted this plugin in `dsh.profile.bundles` (such a profile simply will not show the panels).

### MCP sub-commands

```bash
dsh-panel mcp list [--ids] --profile web
dsh-panel mcp add --name <serverName> --stdio --command <cmd> [--args <arg> ...] [--env KEY=VALUE ...] [--cwd <path>] [--tool-loading eager|on-demand] [--catalog-description-max-length <n>] [--layer profile|home] --profile web
dsh-panel mcp add --name <serverName> --http --url <url> [--header KEY=VALUE ...] [--tool-loading eager|on-demand] [--catalog-description-max-length <n>] [--layer profile|home] --profile web
dsh-panel mcp enable|disable <serverName> [--id <entryId>] [--layer profile|home] --profile web
dsh-panel mcp remove <serverName> [--id <entryId>] [--layer profile|home] [--yes] --profile web
dsh-panel mcp raw <serverName> [--id <entryId>] [--layer profile|home] [--set <file>] --profile web
dsh-panel mcp test <serverName> [--id <entryId>] [--layer profile|home] --profile web
```

Write `${NAME}` in a value to read that environment variable (it is formatted into a `!!js` expression in `cordis.patch.yml`, evaluated by DSH at load time); a `!!js` prefix passes a raw JS expression through:

```bash
dsh-panel mcp add --name github --stdio --command npx --args -y --args @modelcontextprotocol/server-github \
  --env 'GITHUB_TOKEN=${GITHUB_TOKEN}' --profile web

dsh-panel mcp add --name web --http --url https://example.com/mcp \
  --header 'Authorization=Bearer ${MCP_TOKEN}' --profile web

# advanced: a raw JS expression, stored inside a !!js tag
dsh-panel mcp add --name web2 --http --url https://example.com/mcp \
  --header 'Authorization=!!js `Bearer ${process.env.MCP_TOKEN}`' --profile web
```

```bash
dsh-panel mcp add --name github --stdio --command npx --args -y --args @modelcontextprotocol/server-github \
  --env 'GITHUB_TOKEN=!!js process.env.GITHUB_TOKEN' --profile web

dsh-panel mcp add --name web --http --url https://example.com/mcp \
  --header 'Authorization=!!js `Bearer ${process.env.MCP_TOKEN}`' --profile web
```

New MCP servers are appended to the managed block in the target profile's `cordis.patch.yml`. Every existing `@deepseek-ai/dsh-mcp-client` row — including hand-written ones, **with or without an `id`** — can be `enable`d, `disable`d and `remove`d, and `dsh-panel mcp raw` prints or `--set` replaces that one entry. Raw editing may change that entry's content but not its indentation or placement (an `insert` member cannot become a top-level entry), and comments that belong to neighbouring rows are never touched. Changes hot-reload while the gateway is online.

Two rows sharing a `serverName` cannot be addressed by name alone: `dsh-panel mcp list --ids` prints each row's `entryId`, `--id <entryId>` targets exactly one of them, and `raw --set` can then rename one of them. A file that already contains duplicates is not blocked from saving — only **newly introduced** duplicates are rejected. The block is delimited by `# >>> dsh-skill-mcp-panel:mcp:begin` / `# <<< ...end`; leave non-MCP rows inside it alone.

### Updating the plugin

```bash
dsh-panel update                          # update every profile that has the plugin installed
dsh-panel update --yes                    # same, without prompting
dsh-panel update --profile web            # update only web
dsh-panel mcp update                      # same as dsh-panel update
```

- The comparison baseline is the version **each profile has installed in its own `node_modules`**, not the version of whichever CLI copy happens to be running.
- Updates **stay on the channel that profile was installed from**: a tarball install updates from the versioned
  tarball URL, an npm install updates from npm pinned to that version, and a git (or unknown) install keeps
  using `github:Fishquito7/dsh-skill-mcp-panel#v<version>`.
- Profiles already on the latest version are skipped, never reinstalled.
- Under older standalone CLIs, `desktop` is skipped during an automatic sweep and exits with code 2 when named explicitly; with **DSH 0.2.2+ Desktop's bundled CLI** or via the **top-right update button inside the panel**, `desktop` now upgrades directly in place (as of v2.3.16, failed direct upgrades automatically run `remove` + `add` while preserving `bundles`, without manual uninstall/reinstall).
- After an update: client bundles hot-swap (just refresh the page); server-side changes need that profile's gateway restarted.

The CLI only scans the cwd-anchored project roots and the user roots; add `--cwd <workspace-path>` to manage a different workspace's skills. If a skill name exists in several scopes, `enable`/`disable`/`delete` require `--global`/`--project`/`--workspace` to pick which copy to operate on.
`add` is not in that set: as long as the target scope has no skill of that name, adding one that already exists elsewhere succeeds and only prints a notice (v2.1.7).

## How it works

### Skills

Every action in the page or via `dsh-panel skill` ends up as a change to the skill files on disk (`SKILL.md`), and DSH's own file watcher notices immediately — that is why enable/disable, add/delete and migration are all hot, with no gateway restart.

- A skill's entity lives directly in its workspace's skill folder: global = `~/.dsh/skills`, workspace = `<workspace>/.dsh/skills` — no hidden store, no junctions: after uninstalling the plugin the skills are plain files DSH keeps discovering
- Disable = rename `SKILL.md` to `SKILL.md.disabled`; enable = rename it back
- Changing where a skill lives = physically copying/moving the files into the target folder (validated first, rolled back on failure)
- Deployment-bundled skills are read-only: they cannot be disabled or deleted

### MCP

The MCP backend is decomposed into `ManagerSource` (`@deepseek-ai/dsh-mcp-manager` via `ctx.settings` & `ctx.mcpManager`), `ClientSource` (standalone `@deepseek-ai/dsh-mcp-client` rows across Profile and `$DSH_HOME/cordis.patch.yml`), and `McpOAuthService` (native manager OAuth, native client credential-store OAuth, and legacy loopback OAuth), coordinated by `McpManagerGateway` over the `skillMcpPanel` RPC manifest.

## Development

The source is TypeScript under `src/`; the compiled `lib/*.js` is committed with the repo (so git installs keep working).
After editing the source, run `pnpm build`: `tsc` compiles to `lib/` and strips the extra module marker from the browser bundle.
When publishing, `npm pack` rebuilds automatically through prepack — no manual compile step.

## Uninstall

```bash
dsh plugin --profile web remove dsh-skill-mcp-panel
```

## Changelog

Only version notes that **change how you use the plugin**; see [Releases](https://github.com/Fishquito7/dsh-skill-mcp-panel/releases) for the full history.

- **v2.4.4** — **DSH `0.4.x` (`0.4.0-alpha.1`) Compatibility + Inline SVG Sidebar Icon Fix**:
  - **DSH `0.4.x` peer version alignment**: widened `@deepseek-ai/dsh` and `@deepseek-ai/dsh-typert-protocol` peer ranges with `^0.4.0-0 || ^0.4.1-0 || ^0.4.2-0 || ^0.4.3-0` (keeping `<0.5.0-0` as the upper bound) and widened `@deepseek-ai/cordis` to `^4.0.1 || ^4.2.0-0 || ^4.2.1-0 || ^4.2.2-0 || ^4.2.3-0`, cleanly supporting DSH `0.4.0-alpha.1`, `cordis@4.2.2-alpha.3`, and subsequent `0.4.x` prereleases and stable releases under both DSH's compatibility gate and strict pnpm semver resolution.
  - **Inline SVG sidebar icon fix (PR [#116](https://github.com/Fishquito7/dsh-skill-mcp-panel/pull/116), thanks to [@Rim-World](https://github.com/Rim-World))**: replaced the CSS `mask` `<span>` in `PanelGlyph` with a real inline `<svg viewBox="0 0 48 48">` matching `assets/skill-mcp-icon.svg` and removed the old mask CSS rule, restoring exact icon sizing, label alignment, sidebar-editor icon reuse, and hover rotation in host and community themes.
- **v2.4.3** — **Fix `.dsh-market\cordis.patch.yml ENOENT` under dshmarket overlay (`#114`) + Optimize new-session `tools/change → syncAll` lag (`#113`)**:
  - **Authoritative `cordis.patch.yml` path resolution & missing-file tolerance (`#114`, thanks to [@ViCrack](https://github.com/ViCrack))**: `ClientSource.profilePatchPath()` now prefers `profileContext.patchPath` → `configEditor.documentPath` → `profileContext.dir` before falling back to `ctx.baseUrl`, preventing `.dsh-market/hot-1.yml` overlay mounts from resolving to a nonexistent `.dsh-market/cordis.patch.yml`; missing `cordis.patch.yml` (`ENOENT`) on clean profiles is treated as an empty patch layer while syntax/permission errors continue to surface.
  - **New-session & `tools/change` sync performance fix (`#113`, thanks to [@caiqy](https://github.com/caiqy) for the CPU profile and patch analysis)**: `ToolFilterController` shares a single per-batch server loading-mode snapshot across all mounted agents during `syncAll()` / `reapply()` (no cross-event caching; failed lookups retry) and guards `syncing` around its own `restrict()` / `undo()` / mount paths to stop fan-out re-syncs when opening new sessions; `ManagerSource.serverLoadingMap()` adds a pure in-memory fast path (`configEditor.entries()`, `mcpManager.entries()`, `loader.entries()`), eliminating synchronous disk YAML parsing and `structuredClone` via `configEditor.configuration()` / `settings.describe()` on the `tools/change` hot path.
- **v2.4.2** — **DSH `0.3.0` Official Connectors Sync (`#110`) + DSH `0.3.0` `ctx.tools` & `on-demand` Detection Fix (`#111`)**:
  - **Bidirectional sync with Official Connectors (`@deepseek-ai/dsh-mcp-manager/server`, `#110`)**: discovers and manages all `@deepseek-ai/dsh-mcp-manager/server` rows (enabled, disabled, failed, and bundle/home inherited rows without duplicating them as read-only plugin entries); on DSH `0.3.0+`, new servers default to official `mcp-server-<name>` rows via `ctx.configEditor` + `ctx.pluginManager` so both this panel and DSH's official Connectors UI see every change immediately; supports one-click migration from legacy `dsh-mcp-client` rows and `config.servers` entries into official server rows (with automatic rollback on failure), plus offline listing in `dsh-panel mcp list`.
  - **DSH `0.3.0` `ctx.tools.getAll()` compatibility (`#111`)**: adapted tool enumeration, `on-demand` detection, the Tools tab, and `ToolFilterController` to DSH `0.3.0`'s removal of `ctx.tools.view()` / `ctx.tools.schemas()` in favor of `ctx.tools.getAll()` / `ctx.tools.get()`, fixing false `Eager loading` detection and restoring tool filtering (including immediate cold-boot fail-closed `load_tools` restriction) on DSH `0.3.0+`.
- **v2.4.1** — **DSH `0.3.x` Compatibility** (thanks to [@universe-st](https://github.com/universe-st) for PR [#109](https://github.com/Fishquito7/dsh-skill-mcp-panel/pull/109)): widened `@deepseek-ai/dsh` and `@deepseek-ai/dsh-typert-protocol` peer ranges with `^0.3.0-0 || ^0.3.1-0 || ^0.3.2-0 || ^0.3.3-0` so DSH `0.3.0-rc.1`, subsequent `0.3.x` prereleases, and stable `0.3.x` releases pass both DSH's compatibility gate and strict pnpm semver resolution while keeping `<0.4.0-0` as the upper bound. No runtime behavior changed (`0.3.0` only removed experimental `client-ui-rewind`, which this plugin does not use).
- **v2.4.0** — **Full MCP & Skills Master-Detail Rebuild + Official `dsh-mcp-manager` Hosting + DSH `0.2.3` Prerelease Compatibility** (thanks to [@soul-cat](https://github.com/soul-cat) for PR [#100](https://github.com/Fishquito7/dsh-skill-mcp-panel/pull/100)):
  - **Unified Official MCP Hosting & Backend Overhaul (#106 / #104 / #102 / #105 / #84)**: full support for DSH 0.2.2+ `@deepseek-ai/dsh-mcp-manager` (`config.servers` via `ctx.settings`, live status, `probe()`, per-server hot restart, and read-only plugin-registered servers); new MCP servers default to official manager hosting, with an automatic top-level **Migrate all to official manager** banner whenever legacy `cordis.patch.yml` client entries remain; adds DSH 0.2.3 `on-demand` `toolLoading` + `catalogDescriptionMaxLength`, native OAuth (with one-click migration from legacy OAuth, 3-step progress, and cancel), `on-demand` `load_tools` filter enforcement, and `$DSH_HOME/cordis.patch.yml` home-layer visibility and management.
  - **MCP Frontend Master-Detail Workbench**: clean left directory paired with right-pane `Configure` / `Tools` / `YAML` tabs, plus a Creation Studio with one-click `mcpServers` JSON import, structured KV editors, and pre-create connection probing.
  - **Skills Master-Detail Reader & Redesigned Group Management**: full-width workspace picker on Row 1, `[+ Add]` `[Select]` `[Groups]` `[Filter]` on Row 2, rendered `SKILL.md` + raw Markdown reader, custom themed dropdowns replacing native `<select>`, cross-workspace group visibility, and a clean list-row right-pane Group Management workspace (empty group creation, safe inline rename, and one-click current-workspace member addition).
  - **DSH `0.2.3-alpha` / `0.2.3-rc` Peer Dependency Fix (#107)**: widened `@deepseek-ai/dsh`, `@deepseek-ai/dsh-typert-protocol` (`^0.2.0-rc.1 || ^0.2.1-0 || ^0.2.2-0 || ^0.2.3-0`), and `@deepseek-ai/cordis` (`^4.0.1 || ^4.2.0-0`) so strict pnpm semver resolution matches `0.2.3-alpha` and `4.2.0-alpha` cleanly without pinning an incompatible protocol package.
- **v2.3.16** — **Self-healing updates + MCP groups/scoped filtering, proactive OAuth refresh, skill drag/batch groups, plugin read-only guards & credential fixes**:
  - **Self-updating & top-right update button (#96)**: replaced passive update banners with a dedicated top-right update button in the panel header (`skillsViewer/applyUpdate`); unified updater (`updater.ts`) preserves npm semver channels (`^`/`~`/exact), auto-detects DSH 0.2.2+ Desktop bundled CLI (supporting `desktop` profile plus `--channel`/`--force`/`-y`), recovers from direct-`add` errors via `remove` + `add` while keeping `dsh.profile.bundles` mounted (falling back to GitHub Release `.tgz` on npm `minimum-release-age`), and falls back to npm registry metadata when the GitHub API is rate-limited.
  - **MCP server groups & layered tool visibility (#55 / #91 / #92 / #99 phase 1)**: added MCP server groups (`mcp-groups.json`, leaving `cordis.patch.yml` untouched), per-profile `tool-filter.json` persistence with one-time legacy migration, 4-layer visibility overrides (`global` / `workspace` / in-memory `session` / `subagent`), inline tool descriptions and model-visible counts.
  - **Proactive OAuth refresh & streamlined auth dialog (#80)**: added `OAuthRefreshScheduler` to refresh tokens before expiry (rotating `refresh_token`, hot-reloading auth headers, redacting tokens in logs), `WWW-Authenticate` `resource_metadata` discovery, and moved OAuth sign-in/re-auth/refresh/disconnect into the Add/Edit server modal (keeping a compact "Needs re-auth" card badge).
  - **Skill group ergonomics & plugin read-only enforcement (#83 / #78 / #76 / #90)**: both toolbar and middle-pane `+ New Group` open the full group modal; added inline group enable/disable toggles, batch `Group…` menu, drag-and-drop onto groups or workspaces, and strict UI + backend read-only enforcement for all `pluginProvided` skills regardless of `source`.
  - **Credential templates & CLI symlink execution (#93 / #94 / #95)**: MCP form preserves unmodeled entry-level keys (`inject`, `expandTemplates`) and `${credential:REF}` templates; panel test connection and `dsh-panel mcp test` resolve `${credential:REF}` with secret redaction; `dsh-panel` resolves `.bin` symlinks/junctions via `realpathSync`.
- **v2.3.12** — **fixes "toggling an MCP server wipes the card, and turning it back on says invalid parameters"** (severe regression, reported by a user): the toggle call returns an envelope `{ server, reconciled }`, but the UI put that **whole envelope** into the card slot, so the card lost its name, transport, command/URL and tool count; the next toggle then sent `serverName: undefined` and the host could only answer with an invalid-parameter error. Now only the `server` inside the envelope replaces the card (falling back to "the same card with the new switch state"), plus a guard: if an action finds a card without a usable identity it reloads the list to self-heal and **never sends `undefined` to the host**. Note the file was never damaged — the config stays in `cordis.patch.yml`; only the in-memory card broke, so a panel refresh heals it.
- **v2.3.11** — **fixes "the whole main area goes black after toggling an MCP server"** (PR [#87](https://github.com/Fishquito7/dsh-skill-mcp-panel/pull/87), thanks [@gezi-wen](https://github.com/gezi-wen)): a card guard written as `oauthNotice?.serverName === server.serverName` is `true` when both sides are `undefined`, so it entered the branch and read `null.ok` — TypeError, and the host unmounted the entire `main` slot as one tree: black main area, the back-to-conversation button unusable, and `Ctrl+R` could not recover it. Both guards are explicit null checks now, and a `null` envelope from "test connection" is normalized to `{ ok: false, error: "empty result" }`. On top of that every card has its **own fallback**: if a card throws while rendering, only that card becomes a "render failed" card carrying the underlying message (handy to report), while the other cards and the page shell stay usable — bad data can look ugly, but it no longer blacks out the panel.
- **v2.3.10** — **DSH 0.2.2 compatibility** (#85 / #81): `@deepseek-ai/dsh-typert-protocol` moves from `dependencies` to `peerDependencies`. Under semver a prerelease range (`^0.2.0-rc.1 || ^0.2.1-rc.1`, and even the `>=0.2.0-rc.1 <0.3.0-0` suggested in the issue) can never match the prerelease of the **next** patch line, so the profile received a second protocol copy (the 0.2.1 line) next to the host's 0.2.2; plugins that check release consistency (multi-root-workspace, for example) then refuse to load. The protocol package now comes from the host and no second copy is installed. The host service the panel registers is renamed from `mcpManager` to `skillMcpPanel`, so it no longer competes with DSH 0.2.2's built-in `@deepseek-ai/dsh-mcp-manager` for the same service name (#81). Usability: the **add-skill menu, group editor, batch-migrate dialog, MCP form and raw editor** now close when you click the backdrop or press Escape (#82); skill search also matches the **description** (#79); the MCP card's tool list can be filtered by tool name/description with select-all / clear-all (#77), and the **MCP page gains a server search** in its toolbar (matches server name, URL, command, header names and env keys)
- **v2.3.7** — **narrow-screen support** (#71, thanks to @2532316972 for the screenshots): below **820px** (window *or* panel width) the page switches to the compact layout automatically, so the three-column shell no longer squeezes the list into a strip of icons, clips its right-hand side, or pushes the layout switch off screen. The automatic switch is display-only: it does not override your manual choice and does not write the browser preference, so widening the window restores the layout you picked; while the space is narrow the three-column / compact switch is not rendered at all (clicking it would only be overruled by the width). The check looks at the **viewport** and at the **panel's own width** — the panel lives in the host's main area, so window width differs from panel width once the session sidebar takes a slice. The MCP page also collapses to a single column (cards and form) on narrow screens, and its toolbar may wrap
- **v2.3.6** — the MCP page owns **every** `@deepseek-ai/dsh-mcp-client` row in `cordis.patch.yml` (#67 / PR #70): enable, form edit, delete and OAuth no longer depend on the managed block or a `panel-mcp-*` id. The form keeps fields it does not model yet (for example `maxInstructionBytes`) and an existing `disabled`; **Raw** on the card (CLI: `dsh-panel mcp raw`) edits that one entry byte for byte. Existing configs need no migration, and non-MCP foreign rows stay preserved per ADR-0003. Fixes from hands-on testing after the merge: **hand-written rows without an `id` can be toggled** (the `disabled` key is inserted with that row's own indentation, and form save no longer invents an id); a `!!js` `disabled` is evaluated by the host, so the card is badged “By expression” and its switch is disabled instead of offering a click that can only fail; deleting the last row of the managed block removes both markers cleanly instead of swallowing content after the block; comments after an entry are no longer eaten by form save or delete; CRLF files no longer gain bare-LF lines; **duplicate `id` / duplicate `serverName` no longer toggle the wrong row** — every operation resolves by `serverName` + `entryId`, the CLI gained `--id <entryId>` and `list --ids`, a duplicated file can be repaired entry by entry with Raw, and the panel only rejects **newly introduced** duplicates; Raw editing may not change the entry's indentation/placement (an `insert` member cannot become a top-level entry). OAuth discovery (PR #72) now prefers the RFC 9728 path form, accepts a PRM-declared `resource` only on the same origin, and requires an exact issuer match for PRM-driven discovery; see ADR-0007
- **v2.3.5** — fixes **the host freezing after disabling any MCP tool (#59 / #62)**. The cause was our own listener: the host's `ScopedLayers.effect()` emits `tools/change` synchronously both after a restriction is applied **and when it is undone**, while the plugin listened to that event and called `undo()` / `restrict()` from the listener — so it triggered itself and recursed synchronously; the `RangeError` from the exhausted stack was swallowed by an empty `catch`, so the process did not crash, it just kept burning 100% of the main thread. Reproduced against the host's real `@deepseek-ai/dsh-scope`: one event amplified into **887 `restrict` calls / 1774 `view` calls / 458 levels of recursion**. Now `tools/change` is owned by the controller alone and guarded against re-entry, each plugin's `sync()` only re-applies when the **denied set actually changes** (unchanged sets cost one `view`), agents still mounting are skipped via `mounting`, and every previously silent `catch` reports to the logger so this class of failure leaves a trace; the same issue's “Show plugin skills” checkbox is remembered in the browser now instead of resetting to checked
- **v2.3.4** — fixes the “Open folder” bug where only the Documents folder opened (a regression from 2.3.3). `explorer.exe` on Windows does not accept forward slashes: the panel normalised the skill root into `C:/Users/.../.dsh/skills`, explorer treated that as an invalid target and silently opened its own default location, so every workspace showed “Documents”. The host now converts the path to native separators before handing it to the system, and the notice echoes that same path, so it can be pasted straight into Explorer. Two edge cases fixed along the way: the drive root `C:/` is no longer trimmed to `C:`, and a redundant trailing `\` is collapsed. The preview screenshots are refreshed with the two layouts (three-column / compact)
- **v2.3.3** — the skills page gains a **three-column / compact layout switch** (#50): compact hides both side columns, turns the workspace picker into a collapsed dropdown and the groups into a chip row, and shows two cards per row; the button sits at the far right of the toolbar and the choice is remembered in the browser. The MCP page's “foreign rows in the managed block” notice can now actually be resolved: **[Move out of block]** copies those rows verbatim outside the markers (meaning unchanged), and **[How this works]** explains why a row lands there and why leaving it is harmless. **“Open folder” is fixed and really opens the file manager** (the host launches the platform's file manager, and creates the skill root first when it does not exist yet). The sidebar entry label is now `Skill / MCP`. Also merged two community PRs: `@deepseek-ai/cordis` moved to peerDependencies (no more shared-host-package-dependency warning from dshmarket) and panel rows outside the managed block are badged “Outside block”
- **v2.3.1** — fixes **#51: the per-tool disabling panel would not open** (`remote[method] is not a function`). The cause is blunt: the browser bundle carries its own Remote method list, and the client only knows methods mounted from that list — v2.2.0 added `listTools` / `getToolFilter` / `setToolFilter` plus the OAuth trio to the host-side list only, so clicking “Tools” always threw. The card's **OAuth sign-in / disconnect** buttons had the same root cause and are fixed too. A new `test-client-contribution.mjs` compares both lists in both directions so this cannot slip again
- **v2.3.0** — **DSH `0.2.x` only** (peer raised to `>=0.2.0-rc.1 <0.3.0-0`; every 0.1.x compatibility branch is gone: icons no longer fall back to the pixel-suffixed names, and the strict codec dropped its `schema` field); DSH `0.2.1` support: the protocol dependency is pinned to `@deepseek-ai/dsh-typert-protocol@^0.2.1-rc.1` and its peer `@deepseek-ai/cordis` is now declared explicitly (the old `^0.1.0-rc.6` installed a pre-0.2 protocol into the profile, which DSH 0.2.1 rejected with “strict definition withdrawn” and took both pages down; a missing `cordis` peer broke even the import — issue #48); the two pure helpers we used from `dsh-home-paths` / `dsh-subprocess` are inlined so their peer chains disappear; MCP cards gain **OAuth sign-in / sign-in again / disconnect** buttons (the CLI capability, now in the panel: open the authorization page, poll until done)
- **v2.2.0** — frontend rebuilt to the new design (three columns: workspaces, groups, content; batch select + migrate; undoable deletes); **#46** fixed: foreign rows inside the managed block are preserved (a save used to roll back every dsh-market update, see ADR-0003); MCP gains **per-tool disabling** (a real context saving, see ADR-0005) and **OAuth sign-in** (`dsh-panel mcp oauth`); the skills page gains **grouping by origin** and a scrollable workspace rail (#42); `dsh-panel skill add` narrows its name check to the target scope (ADR-0002)

- **v2.1.7** — the name-conflict test in “Adding skills” is narrowed to the **target scope**: it used to reject an add whenever the same name existed anywhere on the machine (another workspace, the global root), now only a same name *inside the target scope* is skipped; a same name in another scope is added and reported as a notice (`dsh-panel skill add` behaves the same). See ADR-0002: DSH resolves duplicate names by root rank, a workspace's discovery roots are resolved from the session cwd (other workspaces are not on that chain), and every other row-level operation already keys on (name + scope)

- **v2.1.6** — the add flow is fixed: the folder picker no longer drops the selected folder’s own name (until now, picking any valid bundle was answered with a bogus “missing a top-level SKILL.md”); all three entry points (files / folder·ZIP / drag & drop) classify through one rule — a selection that directly contains `SKILL.md` is a single **skill bundle** (top-level dependency `.md` files plus `references/`, `scripts/` are payload and are no longer validated as skills), otherwise every skill found inside is discovered recursively and **flattened to the first level** of the skill root, so a folder holding several skills imports in one go (ZIP included); invalid, duplicate and conflicting items are skipped with a reason, and only a total failure is an error. `dsh-panel skill add` matches the panel
- **v2.1.5** — the sidebar’s Skills and MCP rows merge into one “Skill / MCP” row (with a new merged-entry icon) plus tabs inside the panel (the tab you left is remembered); a new “show plugin skills” switch; MCP environment variables accept the intuitive `${NAME}` form (the panel/CLI formats them into `!!js`, and they read back as `${NAME}` instead of being flattened into a literal), a new “How it works” note on the MCP page, and grey examples on empty fields; an extension-less bash shim on Windows; `dsh-panel update` stays on each profile’s original install channel (tarball / npm / git) and the README install guide uses the version-less stable tarball link
- **v2.1.3** — DSH `0.2.0` support (peer upper bound raised to `<0.3.0-0`, without which the host denies the whole row at profile startup); an illegal MCP server name no longer answers with a bare gateway error
- **v2.1.2** — `mcp` sub-commands require an explicit `--profile`, a typo is rejected instead of creating a profile; `dsh-panel update` updates every profile; new `dsh-panel profiles`
- **v2.1.1** — DSH `0.1.7` support for the host's renamed icon exports, so the Skills page renders again
- **v2.1.0** — the panels moved from the Settings dialog to the home sidebar, each with a “← Back to session” arrow
- **v2.0.0** — the MCP panel

## Links

- npm package: [dsh-skill-mcp-panel](https://www.npmjs.com/package/dsh-skill-mcp-panel)
- Releases: [github.com/Fishquito7/dsh-skill-mcp-panel/releases](https://github.com/Fishquito7/dsh-skill-mcp-panel/releases)
- Issues: [github.com/Fishquito7/dsh-skill-mcp-panel/issues](https://github.com/Fishquito7/dsh-skill-mcp-panel/issues)
- Chinese docs: [README.md](README.md)

## License

[MITNC-1.0](LICENSE) (`LicenseRef-MITNC-1.0`)
