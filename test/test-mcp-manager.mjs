import assert from "node:assert/strict";
import { Context } from "@deepseek-ai/cordis";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { McpManagerGateway } from "../lib/mcp/gateway.js";
import { ManagerSource } from "../lib/mcp/manager-source.js";
import { mcpServerInputSchema } from "../lib/mcp/model.js";
import {
  clientRowToManagerEntry,
  inputToManagerEntry,
  inputToServerRowConfig,
  managerEntryText,
  managerEntryToView,
  parseManagerEntryText,
  parseServerRowEntryText,
  phaseOfManagerStatus,
  registeredServerToView,
  serverRowEntryText
} from "../lib/mcp/manager-model.js";
import { listManagerServerPatchRows, MCP_MANAGER_SERVER_PLUGIN_NAME } from "../lib/patch-editor.js";
import { ToolFilterController, emptyToolFilterPolicy } from "../lib/tool-filter.js";
import { mcpListResultSchema, mcpMigrateResultSchema, mcpToolsResultSchema } from "../lib/mcp/wire.js";

let passed = 0;
function pass(name) {
  passed += 1;
  console.log("PASS  " + name);
}

/** 构造与 DSH 真实 `ctx.settings` 同构的测试替身（describe + revision + ops mutate）。 */
function createFakeSettings(serversObj) {
  let revision = 1;
  return {
    describe: () => [
      {
        ns: "mcp-manager",
        plugin: "@deepseek-ai/dsh-mcp-manager",
        revision: "rev-" + revision,
        value: { servers: structuredClone(serversObj) },
        base: { servers: {} }
      }
    ],
    mutate: async (_ns, ops) => {
      for (const op of ops) {
        if (!Array.isArray(op.path) || op.path[0] !== "servers") continue;
        if (op.path.length === 2) {
          const key = op.path[1];
          if (op.op === "unset") delete serversObj[key];
          else if (op.op === "set") serversObj[key] = structuredClone(op.value);
        } else if (op.path.length === 3) {
          const [, key, field] = op.path;
          if (!serversObj[key] || typeof serversObj[key] !== "object") serversObj[key] = {};
          if (op.op === "unset") delete serversObj[key][field];
          else if (op.op === "set") serversObj[key][field] = structuredClone(op.value);
        }
      }
      revision += 1;
    }
  };
}

// ── 1. manager-model 纯函数测试 ───────────────────────────────────────────────
{
  const parsedInput = mcpServerInputSchema.parse({
    serverName: "figma",
    transport: "streamable-http",
    url: "https://mcp.figma.com/mcp",
    toolLoading: "on-demand",
    catalogDescriptionMaxLength: 100,
    oauth: { credentialKey: "mcp-client/figma", scope: "files:read" }
  });
  const entry = inputToManagerEntry(parsedInput, {}, { enabled: true });
  assert.equal(entry.transport, "streamable-http");
  assert.equal(entry.toolLoading, "on-demand");
  assert.equal(entry.catalogDescriptionMaxLength, 100);
  assert.deepEqual(entry.oauth, { credentialKey: "mcp-client/figma", scope: "files:read" });
  assert.equal(entry.enabled, undefined, "启用态省略默认 enabled: true");

  const view = managerEntryToView("figma", entry);
  assert.equal(view.source, "manager");
  assert.equal(view.toolLoading, "on-demand");
  assert.equal(view.catalogDescriptionMaxLength, 100);
  assert.deepEqual(view.oauthConfig, { credentialKey: "mcp-client/figma", scope: "files:read" });

  const yaml = managerEntryText("figma", entry);
  const parsed = parseManagerEntryText(yaml);
  assert.equal(parsed.name, "figma");
  assert.equal(parsed.entry.transport, "streamable-http");
  assert.equal(parsed.entry.toolLoading, "on-demand");

  assert.throws(
    () =>
      parseManagerEntryText(
        "figma:\n  transport: streamable-http\n  url: https://mcp.figma.com/mcp\n  headers:\n    Authorization: Bearer x\n  oauth:\n    credentialKey: mcp-client/figma\n"
      ),
    /Authorization/i,
    "manager 原文编辑必须拒绝 oauth + Authorization 冲突"
  );

  const pluginView = registeredServerToView("builtin-git", { state: "connected" }, undefined, 4, false);
  assert.equal(pluginView.source, "manager");
  assert.equal(pluginView.readOnly, true);
  assert.equal(pluginView.registeredByPlugin, true);
  assert.equal(phaseOfManagerStatus({ state: "connected" }), "active");
  assert.equal(phaseOfManagerStatus({ state: "waiting-authorization" }), "pending");
  assert.equal(phaseOfManagerStatus({ state: "failed" }), "failed");

  // clientRowToManagerEntry：普通行成功、!!js 行拒绝
  const plainClientRow = {
    id: "panel-mcp-alpha",
    name: "@deepseek-ai/dsh-mcp-client",
    config: { serverName: "alpha", transport: "stdio", command: "node", args: ["a.js"], env: { K: "V" } }
  };
  const migrated = clientRowToManagerEntry(plainClientRow);
  assert.equal(migrated.name, "alpha");
  assert.equal(migrated.entry.transport, "stdio");
  assert.equal(migrated.entry.command, "node");
  assert.throws(
    () =>
      clientRowToManagerEntry({
        id: "panel-mcp-js",
        name: "@deepseek-ai/dsh-mcp-client",
        config: { serverName: "jsrow", transport: "stdio", command: { __jsExpr: "process.env.CMD" } }
      }),
    /!!js/
  );
  pass("manager-model converters, YAML parser, and migration guards work");
}

// ── 2. 宿主能力探测：0.2.0 / 0.2.2 / 0.2.3 精确区分 ───────────────────────────
const dir = await mkdtemp(join(tmpdir(), "dsh-panel-manager-"));
try {
  await writeFile(join(dir, "cordis.patch.yml"), "[]\n");

  // 2a. DSH 0.2.0/0.2.1：无 mcpManager
  {
    const ctx020 = new Context();
    ctx020.baseUrl = pathToFileURL(dir).href + "/";
    ctx020.provide("loader", { entries: function* () {} });
    ctx020.provide("tools", { schemas: () => [] });
    const gw020 = new McpManagerGateway(ctx020);
    const listed = await gw020.list();
    assert.equal(listed.capabilities.hasManager, false);
    assert.equal(listed.capabilities.managerWritable, false);
    assert.equal(listed.capabilities.managerSupportsNativeOAuth, false);
    assert.equal(listed.capabilities.managerSupportsToolLoading, false);
    assert.equal(listed.capabilities.clientSupportsNativeOAuth, false);
    assert.equal(listed.capabilities.defaultCreateTarget, "client");
    gw020.dispose();
  }

  // 2b. DSH 0.2.2：有 mcpManager（无 startAuthorization/signOut）且有 credentials.modifyRecord
  {
    const servers022 = {};
    const ctx022 = new Context();
    ctx022.baseUrl = pathToFileURL(dir).href + "/";
    ctx022.provide("loader", { entries: function* () {} });
    ctx022.provide("tools", { schemas: () => [] });
    ctx022.provide("credentials", {
      resolve: async () => undefined,
      readRecord: async () => undefined,
      modifyRecord: async () => {},
      deleteRecord: async () => {}
    });
    ctx022.provide("settings", createFakeSettings(servers022));
    ctx022.provide("mcpManager", {
      list: () => [],
      probe: async () => ({ ok: true, toolNames: [] }),
      restart: async () => {}
    });
    const gw022 = new McpManagerGateway(ctx022);
    const listed = await gw022.list();
    assert.equal(listed.capabilities.hasManager, true);
    assert.equal(listed.capabilities.managerWritable, true);
    assert.equal(listed.capabilities.managerSupportsNativeOAuth, false, "0.2.2 不得误报 manager 原生 OAuth");
    assert.equal(listed.capabilities.clientSupportsNativeOAuth, false, "0.2.2 不得误报 client 原生 OAuth");
    assert.equal(listed.capabilities.managerSupportsToolLoading, false, "0.2.2 不得误报 toolLoading");

    // 0.2.2 上普通保存省略 toolLoading / catalogDescriptionMaxLength，显式传 on-demand 或 oauth 时直接拒绝
    await gw022.save({
      targetSource: "manager",
      input: {
        serverName: "compat022",
        transport: "streamable-http",
        url: "https://compat.example.com/mcp"
      }
    });
    assert.equal("toolLoading" in servers022.compat022, false, "0.2.2 正常保存不得写入 toolLoading");
    assert.equal("catalogDescriptionMaxLength" in servers022.compat022, false);
    await assert.rejects(
      () =>
        gw022.save({
          targetSource: "manager",
          input: {
            serverName: "bad022od",
            transport: "streamable-http",
            url: "https://compat.example.com/mcp",
            toolLoading: "on-demand"
          }
        }),
      /0\.2\.3|toolLoading/
    );
    await assert.rejects(
      () =>
        gw022.save({
          targetSource: "manager",
          input: {
            serverName: "bad022oa",
            transport: "streamable-http",
            url: "https://compat.example.com/mcp",
            oauth: { credentialKey: "mcp-client/bad022oa" }
          }
        }),
      /0\.2\.3|原生 oauth|原生 OAuth/i
    );
    gw022.dispose();
  }
  pass("capability detection cleanly separates DSH 0.2.0, 0.2.2, and 0.2.3+");

  // ── 3. DSH 0.2.3 完整集成：CRUD、插件只读项、probe/restart、原生 OAuth、迁移 ──
  const managerServers = {
    existing: {
      transport: "streamable-http",
      url: "https://existing.example.com/mcp",
      headers: { "X-Api-Key": "secret-1" }
    }
  };
  const runtimeEntries = new Map([
    [
      "existing",
      { name: "existing", configured: true, status: { state: "connected" } }
    ],
    [
      "plugin-db",
      { name: "plugin-db", configured: true, status: { state: "connected" } }
    ]
  ]);
  const calls = { probe: [], restart: [], startAuth: [], cancelAuth: [], signOut: [] };
  let attemptSeq = 0;

  const ctx = new Context();
  ctx.baseUrl = pathToFileURL(dir).href + "/";
  ctx.provide("loader", { entries: function* () {} });
  ctx.provide("tools", {
    schemas: () => [
      { name: "mcp__existing__ping", description: "Ping" },
      { name: "mcp__plugin-db__query", description: "Query" }
    ]
  });
  ctx.provide("credentials", {
    resolve: async () => undefined,
    readRecord: async () => undefined,
    modifyRecord: async () => {},
    deleteRecord: async () => {}
  });
  ctx.provide("settings", createFakeSettings(managerServers));
  ctx.provide("mcpManager", {
    list: () => [...runtimeEntries.values()],
    probe: async (name) => {
      calls.probe.push(name);
      return { ok: true, toolNames: ["mcp__" + name + "__ping"] };
    },
    restart: async (name) => {
      calls.restart.push(name);
    },
    startAuthorization: async (name) => {
      calls.startAuth.push(name);
      const id = "att-" + (++attemptSeq);
      const initial = { id, phase: "starting" };
      runtimeEntries.set(name, {
        name,
        configured: true,
        status: { state: "waiting-authorization", reason: "missing" },
        authorization: initial
      });
      setTimeout(() => {
        runtimeEntries.set(name, {
          name,
          configured: true,
          status: { state: "waiting-authorization", reason: "missing" },
          authorization: {
            id,
            phase: "waiting-browser",
            authorizationUrl: "https://auth.example.com/authorize?flow=" + name
          }
        });
        ctx.emit("mcp-manager/status", name);
      }, 30);
      return initial;
    },
    cancelAuthorization: async (name, attemptId) => {
      calls.cancelAuth.push({ name, attemptId });
      runtimeEntries.set(name, {
        name,
        configured: true,
        status: { state: "waiting-authorization", reason: "cancelled" },
        authorization: { id: attemptId, phase: "cancelled" }
      });
      ctx.emit("mcp-manager/status", name);
    },
    signOut: async (name) => {
      calls.signOut.push(name);
      runtimeEntries.set(name, {
        name,
        configured: true,
        status: { state: "waiting-authorization", reason: "signed-out" }
      });
      ctx.emit("mcp-manager/status", name);
    }
  });

  const gw = new McpManagerGateway(ctx);

  // 3a. list() 合并 manager 配置项 + 插件注册只读项 + 独立 client 行，通过 wire schema 校验
  await gw.save({
    targetSource: "client",
    input: { serverName: "legacy-client", transport: "stdio", command: "node", args: ["server.js"] },
    enabled: false
  });
  const listed = await gw.list();
  mcpListResultSchema.parse(listed);
  assert.equal(listed.capabilities.hasManager, true);
  assert.equal(listed.capabilities.managerWritable, true);
  assert.equal(listed.capabilities.managerSupportsNativeOAuth, true);
  assert.equal(listed.capabilities.managerSupportsToolLoading, true);
  assert.equal(listed.capabilities.clientSupportsNativeOAuth, true);
  assert.equal(listed.capabilities.defaultCreateTarget, "manager");
  const existingView = listed.servers.find((s) => s.serverName === "existing");
  const pluginView = listed.servers.find((s) => s.serverName === "plugin-db");
  const clientView = listed.servers.find((s) => s.serverName === "legacy-client");
  assert.equal(existingView?.source, "manager");
  assert.equal(existingView?.readOnly, undefined);
  assert.equal(pluginView?.source, "manager");
  assert.equal(pluginView?.readOnly, true);
  assert.equal(pluginView?.registeredByPlugin, true);
  assert.equal(clientView?.source, "client");
  pass("gateway.list merges manager config, plugin-registered read-only, and client rows");

  // 3b. 跨源重名校验 & 插件只读项写保护
  await assert.rejects(
    () => gw.save({ targetSource: "client", input: { serverName: "existing", transport: "stdio", command: "node" } }),
    /已存在/
  );
  await assert.rejects(
    () => gw.setEnabled({ serverName: "plugin-db", source: "manager", enabled: false }),
    /只读|插件/
  );
  await assert.rejects(
    () => gw.removeServer({ serverName: "plugin-db", source: "manager" }),
    /只读|插件/
  );
  pass("cross-source duplicate names and read-only plugin servers are protected");

  // 3c. manager 默认创建（不传 targetSource 也统一写入官方 manager）、编辑、改名（保留密钥）、开关、原文编辑、probe、restart、删除
  const created = await gw.save({
    input: {
      serverName: "figma",
      transport: "streamable-http",
      url: "https://mcp.figma.com/mcp",
      toolLoading: "on-demand",
      catalogDescriptionMaxLength: 90,
      oauth: { credentialKey: "mcp-client/figma", scope: "files:read" }
    }
  });
  assert.equal(created.server.source, "manager");
  assert.equal(created.server.toolLoading, "on-demand");
  assert.equal(managerServers.figma.toolLoading, "on-demand");
  assert.equal(managerServers.figma.catalogDescriptionMaxLength, 90);
  assert.equal(managerServers.figma.oauth.credentialKey, "mcp-client/figma");

  // 编辑 existing 并改名：保留未触碰的 X-Api-Key
  await gw.save({
    previousSource: "manager",
    previousServerName: "existing",
    input: {
      serverName: "existing-renamed",
      transport: "streamable-http",
      url: "https://existing2.example.com/mcp",
      headers: {}
    }
  });
  assert.equal(managerServers.existing, undefined);
  assert.equal(managerServers["existing-renamed"].headers["X-Api-Key"], "secret-1");

  // setEnabled
  const toggledOff = await gw.setEnabled({ serverName: "existing-renamed", source: "manager", enabled: false });
  assert.equal(toggledOff.server.enabled, false);
  assert.equal(managerServers["existing-renamed"].enabled, false);
  const toggledOn = await gw.setEnabled({ serverName: "existing-renamed", source: "manager", enabled: true });
  assert.equal(toggledOn.server.enabled, true);

  // readRaw / writeRaw
  const rawMgr = await gw.readRaw({ serverName: "existing-renamed", source: "manager" });
  assert.match(rawMgr.text, /existing2\.example\.com/);
  await gw.writeRaw({
    serverName: "existing-renamed",
    source: "manager",
    text: rawMgr.text.replace("existing2.example.com", "existing3.example.com")
  });
  assert.equal(managerServers["existing-renamed"].url, "https://existing3.example.com/mcp");

  // probe & restart
  const probeOut = await gw.test({ serverName: "existing-renamed", source: "manager" });
  assert.equal(probeOut.ok, true);
  assert.deepEqual(calls.probe, ["existing-renamed"]);
  const restartOut = await gw.restart({ serverName: "existing-renamed", source: "manager" });
  assert.equal(restartOut.ok, true);
  assert.deepEqual(calls.restart, ["existing-renamed"]);
  await assert.rejects(() => gw.restart({ serverName: "legacy-client", source: "client" }), /dsh-mcp-manager|托管/);

  // removeServer
  await gw.removeServer({ serverName: "existing-renamed", source: "manager" });
  assert.equal(managerServers["existing-renamed"], undefined);
  pass("manager CRUD, rename secret preservation, raw YAML, probe, and restart all work");

  // 3d. manager 原生 OAuth 生命周期：startAuthorization -> poll(pending -> done/authorized) / cancel / signOut
  const oaStart = await gw.oauthStart({ serverName: "figma", source: "manager" });
  assert.equal(oaStart.mode, "native");
  assert.equal(oaStart.authUrl, "https://auth.example.com/authorize?flow=figma");
  assert.deepEqual(calls.startAuth, ["figma"]);

  const pollPending = await gw.oauthPoll({ flowId: oaStart.flowId });
  assert.equal(pollPending.status, "pending");
  assert.equal(pollPending.phase, "waiting-browser");

  // 模拟授权完成
  runtimeEntries.set("figma", {
    name: "figma",
    configured: true,
    status: { state: "connected" },
    authorization: { id: "att-1", phase: "authorized" }
  });
  const pollDone = await gw.oauthPoll({ flowId: oaStart.flowId });
  assert.equal(pollDone.status, "done");
  assert.equal(pollDone.phase, "authorized");

  // 再次启动并取消
  const oaStart2 = await gw.oauthStart({ serverName: "figma", source: "manager" });
  const cancelled = await gw.oauthCancel({ flowId: oaStart2.flowId, serverName: "figma", source: "manager" });
  assert.equal(cancelled.cancelled, true);
  assert.equal(calls.cancelAuth.length, 1);
  assert.equal(calls.cancelAuth[0].name, "figma");

  // signOut
  const signedOut = await gw.oauthDisconnect({ serverName: "figma", source: "manager" });
  assert.equal(signedOut.disconnected, true);
  assert.deepEqual(calls.signOut, ["figma"]);
  pass("manager native OAuth delegates start/poll/cancel/signOut cleanly (#104)");

  // 3e. 一键迁移：client -> dsh-mcp-manager（普通行成功；!!js 行失败且保留原行）
  const migRes = await gw.migrate({ action: "to-manager", serverName: "legacy-client", source: "client" });
  assert.equal(migRes.ok, true);
  assert.equal(migRes.server.source, "manager");
  assert.equal(managerServers["legacy-client"]?.command, "node");
  assert.equal((await readFile(join(dir, "cordis.patch.yml"), "utf8")).includes("legacy-client"), false, "迁移成功后应移除原 client 行");

  await gw.save({
    targetSource: "client",
    input: { serverName: "js-stay", transport: "stdio", command: { __jsExpr: "process.env.NODE_BIN" } },
    enabled: false
  });
  await assert.rejects(
    () => gw.migrate({ action: "to-manager", serverName: "js-stay", source: "client" }),
    /!!js/
  );
  assert.equal(
    (await readFile(join(dir, "cordis.patch.yml"), "utf8")).includes("js-stay"),
    true,
    "迁移失败时不得删掉原 client 行"
  );

  // 3f. 批量一键迁移（action: "all-to-manager"）：可迁条目全部迁入并删除旧行，!!js 条目安全保留并报告失败原因
  await gw.save({
    targetSource: "client",
    input: { serverName: "legacy-a", transport: "stdio", command: "npx", args: ["-y", "@test/a"] },
    enabled: true
  });
  await gw.save({
    targetSource: "client",
    input: { serverName: "legacy-b", transport: "streamable-http", url: "https://legacy-b.example.com/mcp", headers: { Authorization: "Bearer tok-b" } },
    enabled: false
  });
  const partialBatch = await gw.migrate({ action: "all-to-manager" });
  mcpMigrateResultSchema.parse(partialBatch);
  assert.equal(partialBatch.ok, false, "含不兼容 !!js 行时 ok 应为 false");
  assert.deepEqual(partialBatch.migrated.sort(), ["legacy-a", "legacy-b"]);
  assert.equal(partialBatch.failed.length, 1);
  assert.equal(partialBatch.failed[0].serverName, "js-stay");
  assert.match(partialBatch.failed[0].error, /!!js/);
  assert.equal(managerServers["legacy-a"]?.command, "npx");
  assert.equal(managerServers["legacy-b"]?.enabled, false);
  assert.equal(managerServers["legacy-b"]?.headers?.Authorization, "Bearer tok-b");
  const patchAfterPartial = await readFile(join(dir, "cordis.patch.yml"), "utf8");
  assert.equal(patchAfterPartial.includes("legacy-a"), false);
  assert.equal(patchAfterPartial.includes("legacy-b"), false);
  assert.equal(patchAfterPartial.includes("js-stay"), true, "不兼容条目必须保留在 cordis.patch.yml");

  // 清理不兼容行后再次添加一条并一键全量迁移 -> ok: true
  await gw.removeServer({ serverName: "js-stay", source: "client" });
  await gw.save({
    targetSource: "client",
    input: { serverName: "legacy-c", transport: "stdio", command: "node", args: ["c.js"] },
    enabled: true
  });
  const fullBatch = await gw.migrate({ action: "all-to-manager" });
  mcpMigrateResultSchema.parse(fullBatch);
  assert.equal(fullBatch.ok, true);
  assert.deepEqual(fullBatch.migrated, ["legacy-c"]);
  assert.deepEqual(fullBatch.failed, []);
  assert.equal(managerServers["legacy-c"]?.command, "node");
  assert.equal((await readFile(join(dir, "cordis.patch.yml"), "utf8")).includes("legacy-c"), false);

  gw.dispose();
  pass("one-click single and batch client-to-manager migration succeed safely and preserve !!js rows (#106)");
} finally {
  await rm(dir, { recursive: true, force: true });
}

// ── 4. DSH 0.3.0+ 官方连接器 `@deepseek-ai/dsh-mcp-manager/server` + `ctx.tools.getAll()` (#110 / #111) ──
const dir030 = await mkdtemp(join(tmpdir(), "dsh-mcp-030-"));
try {
  await writeFile(join(dir030, "cordis.patch.yml"), "[]\n", "utf8");

  // 4a. 离线解析 listManagerServerPatchRows：支持 insert + 顶层 disabled/config 覆写
  const offlineYaml = [
    "- insert:",
    "    - id: mcp-server-context7",
    "      name: '@deepseek-ai/dsh-mcp-manager/server'",
    "      config:",
    "        serverName: context7",
    "        transport: streamable-http",
    "        url: https://mcp.context7.com/mcp",
    "        toolLoading: on-demand",
    "    - id: mcp-server-local",
    "      name: '@deepseek-ai/dsh-mcp-manager/server'",
    "      config:",
    "        serverName: local",
    "        transport: stdio",
    "        command: npx",
    "- id: mcp-server-local",
    "  disabled: true",
    ""
  ].join("\n");
  const parsedRows = listManagerServerPatchRows(offlineYaml);
  assert.equal(parsedRows.length, 2);
  assert.equal(parsedRows[0].config?.serverName, "context7");
  assert.equal(parsedRows[0].config?.toolLoading, "on-demand");
  assert.equal(parsedRows[1].disabled, true);
  pass("listManagerServerPatchRows parses @deepseek-ai/dsh-mcp-manager/server rows and top-level overrides");

  // 4b. 纯函数校验：server-row 严禁写入 enabled，YAML 往返正常
  const rowCfg = inputToServerRowConfig(
    mcpServerInputSchema.parse({
      serverName: "docs",
      transport: "streamable-http",
      url: "https://docs.example.com/mcp",
      toolLoading: "on-demand"
    }),
    {},
    { supportsToolLoading: true, supportsNativeOAuth: true }
  );
  assert.equal(rowCfg.serverName, "docs");
  assert.equal("enabled" in rowCfg, false, "server-row config 不得含 enabled 字段");
  assert.equal(rowCfg.toolLoading, "on-demand");
  const yamlText = serverRowEntryText("docs", rowCfg);
  const parsedSrvRow = parseServerRowEntryText(yamlText);
  assert.equal(parsedSrvRow.name, "docs");
  assert.equal(parsedSrvRow.config.toolLoading, "on-demand");
  assert.throws(() => parseServerRowEntryText("serverName: docs\nenabled: false\ntransport: stdio\ncommand: node\n"), /enabled/);
  pass("server-row pure conversions strip/forbid enabled and round-trip YAML cleanly");

  // 4c. 完整 DSH 0.3.0 宿主模拟：configEditor + pluginManager + mcpManager + 仅有 tools.getAll()（无 view/schemas）
  const ctx = new Context();
  ctx.baseUrl = pathToFileURL(dir030 + "/").href;

  // 模拟 DSH 0.3.0 ToolsService：无 view()、无 schemas()，只有 getAll() / get() / restrict()
  const registeredTools = [
    { name: "mcp__context7__load_tools", description: "Load context7 tools on demand" },
    { name: "mcp__plugin-ondemand__load_tools", description: "Load plugin tools on demand" },
    { name: "mcp__linear__list_issues", description: "List issues" }
  ];
  const restrictions = [];
  ctx.provide("tools", {
    getAll: () => registeredTools.slice(),
    get: (name) => registeredTools.find((t) => t.name === name),
    restrict: ({ deny }) => {
      const rec = { deny: [...deny], disposed: false };
      restrictions.push(rec);
      return () => { rec.disposed = true; };
    }
  });

  // 模拟官方连接器已写入的 server 行（1 条启用 on-demand、1 条停用、1 条 bundle 继承只读删）
  const serverRowsStore = [
    {
      inserted: true,
      entry: {
        id: "mcp-server-context7",
        disabled: false,
        fiber: { state: 2 },
        options: {
          id: "mcp-server-context7",
          name: MCP_MANAGER_SERVER_PLUGIN_NAME,
          config: {
            serverName: "context7",
            transport: "streamable-http",
            url: "https://mcp.context7.com/mcp",
            headers: { Authorization: "Bearer ${credential:MCP_CONTEXT7_TOKEN}" },
            toolLoading: "on-demand"
          }
        }
      }
    },
    {
      inserted: true,
      entry: {
        id: "mcp-server-paused",
        disabled: true,
        fiber: undefined,
        options: {
          id: "mcp-server-paused",
          name: MCP_MANAGER_SERVER_PLUGIN_NAME,
          config: {
            serverName: "paused",
            transport: "stdio",
            command: "npx",
            args: ["-y", "@test/paused"]
          }
        }
      }
    },
    {
      inserted: false,
      entry: {
        id: "mcp-server-linear",
        disabled: false,
        fiber: { state: 2 },
        options: {
          id: "mcp-server-linear",
          name: MCP_MANAGER_SERVER_PLUGIN_NAME,
          config: {
            serverName: "linear",
            transport: "streamable-http",
            url: "https://mcp.linear.app/mcp",
            oauth: { credentialKey: "mcp-client/linear" }
          }
        }
      }
    }
  ];

  // 旧版 config.servers 中尚存 1 条条目（模拟从 v2.4.0 升上来的用户）
  const legacyDictServers = {
    "old-dict": {
      transport: "stdio",
      command: "node",
      args: ["old-dict.js"],
      enabled: false
    }
  };
  ctx.provide("settings", createFakeSettings(legacyDictServers));
  ctx.provide("loader", { entries: () => [{ id: "mcp-manager", options: { id: "mcp-manager", name: "@deepseek-ai/dsh-mcp-manager" } }] });

  const calls030 = { insert: [], editRow: [], remove: [], toggle: [], probe: [], restart: [], startAuth: [], signOut: [] };
  let failNextInsert = false;

  ctx.provide("configEditor", {
    configuration: () => serverRowsStore.map((item) => ({
      entry: item.entry,
      inherited: {},
      override: item.entry.options.config,
      inserted: item.inserted
    })),
    insert: async (row) => {
      calls030.insert.push(structuredClone(row));
      if (failNextInsert) {
        failNextInsert = false;
        throw new Error("simulated insert failure");
      }
      if ("enabled" in (row.config ?? {})) throw new Error('server-row schema refused "enabled"');
      if (serverRowsStore.some((s) => s.entry.options.id === row.id)) {
        throw new Error(`Configuration entry "${row.id}" already exists`);
      }
      serverRowsStore.push({
        inserted: true,
        entry: {
          id: row.id,
          disabled: false,
          fiber: { state: 2 },
          options: { id: row.id, name: row.name, config: structuredClone(row.config) }
        }
      });
    },
    editRow: async (targetEntry, change) => {
      const found = serverRowsStore.find((s) => s.entry === targetEntry || s.entry.options.id === targetEntry.options.id);
      if (!found) throw new Error("row not found");
      const next = change(structuredClone(found.entry.options.config), {});
      if ("enabled" in (next ?? {})) throw new Error('server-row schema refused "enabled"');
      calls030.editRow.push({ id: found.entry.options.id, config: structuredClone(next) });
      found.entry.options.config = structuredClone(next);
    },
    remove: async (targetEntry) => {
      const idx = serverRowsStore.findIndex((s) => s.entry === targetEntry || s.entry.options.id === targetEntry.options.id);
      if (idx < 0) throw new Error("row not found");
      if (!serverRowsStore[idx].inserted) throw new Error("not inserted by profile");
      calls030.remove.push(serverRowsStore[idx].entry.options.id);
      serverRowsStore.splice(idx, 1);
    }
  });

  ctx.provide("pluginManager", {
    setPluginEnabled: async (entryId, enabled) => {
      calls030.toggle.push({ entryId, enabled });
      const found = serverRowsStore.find((s) => s.entry.id === entryId || s.entry.options.id === entryId);
      if (!found) return { application: "failed", error: { diagnostic: "not found" } };
      found.entry.disabled = !enabled;
      found.entry.fiber = enabled ? { state: 2 } : undefined;
      return { application: "applied" };
    }
  });

  ctx.provide("credentials", {
    readRecord: async () => undefined,
    modifyRecord: async () => {},
    deleteRecord: async () => {}
  });

  // 模拟 mcpManager：启用的 server-row 自动出现在 list()（通过 register），再加上 1 个纯第三方插件注册的 on-demand 服务器
  ctx.provide("mcpManager", {
    list: () => {
      const items = [];
      for (const s of serverRowsStore) {
        if (s.entry.disabled) continue;
        const name = s.entry.options.config.serverName;
        items.push({ name, configured: true, status: { state: "connected", connectedAt: 1700000000000 } });
      }
      for (const [name, cfg] of Object.entries(legacyDictServers)) {
        items.push({ name, configured: true, status: { state: cfg.enabled === false ? "disabled" : "connected" } });
      }
      items.push({ name: "plugin-ondemand", configured: true, status: { state: "connected" } });
      return items;
    },
    probe: async (name) => {
      calls030.probe.push(name);
      return { ok: true, toolNames: ["search"] };
    },
    restart: async (name) => {
      calls030.restart.push(name);
    },
    startAuthorization: async (name) => {
      calls030.startAuth.push(name);
      return { id: "att-030", phase: "waiting-browser", authorizationUrl: "https://auth.example.com/" + name };
    },
    cancelAuthorization: async () => {},
    signOut: async (name) => {
      calls030.signOut.push(name);
    }
  });

  const gw030 = new McpManagerGateway(ctx);

  // 1) list() 能同时看见官方连接器（启用/停用/继承）、旧 config.servers 与第三方插件，且绝不重复
  const list030 = await gw030.list();
  mcpListResultSchema.parse(list030);
  assert.equal(list030.capabilities.managerSupportsServerRows, true);
  assert.equal(list030.capabilities.managerWritable, true);
  assert.equal(list030.capabilities.managerSupportsToolLoading, true);
  assert.equal(list030.capabilities.defaultCreateTarget, "manager");

  const c7 = list030.servers.find((s) => s.serverName === "context7");
  assert.equal(list030.servers.filter((s) => s.serverName === "context7").length, 1, "server-row 不得在 registeredByPlugin 中重复出现");
  assert.equal(c7?.source, "manager");
  assert.equal(c7?.managerKind, "server-row");
  assert.equal(c7?.entryId, "mcp-server-context7");
  assert.equal(c7?.readOnly, undefined);
  assert.equal(c7?.url, "https://mcp.context7.com/mcp");
  assert.equal(c7?.toolLoading, "on-demand", "Issue #111: 正确识别官方连接器行的 on-demand");
  assert.equal(c7?.toolCount, 1, "DSH 0.3.0 tools.getAll() 正确统计工具数");

  const paused = list030.servers.find((s) => s.serverName === "paused");
  assert.equal(paused?.managerKind, "server-row");
  assert.equal(paused?.enabled, false, "已停用的官方连接器行仍可见");
  assert.equal(paused?.runtimeStatus?.state, "disabled");

  const linear = list030.servers.find((s) => s.serverName === "linear");
  assert.equal(linear?.managerKind, "server-row");
  assert.equal(linear?.inherited, true);

  const pluginOd = list030.servers.find((s) => s.serverName === "plugin-ondemand");
  assert.equal(pluginOd?.managerKind, "registered");
  assert.equal(pluginOd?.readOnly, true);
  assert.equal(pluginOd?.toolLoading, "on-demand", "Issue #111: DSH 0.3.0 下仅靠 tools.getAll() 也能识别插件注册服的 on-demand");

  const oldDict = list030.servers.find((s) => s.serverName === "old-dict");
  assert.equal(oldDict?.managerKind, "servers-map");
  pass("DSH 0.3.0 list() discovers Official Connectors server-rows (on/off/inherited), config.servers, and plugin registrations without duplicates (#110 / #111)");

  // 2) listTools() 在无 tools.view() 的 DSH 0.3.0 上正常返回工具列表与 on-demand 模式
  const toolsC7 = await gw030.listTools({ serverName: "context7" });
  mcpToolsResultSchema.parse(toolsC7);
  assert.equal(toolsC7.connected, true);
  assert.equal(toolsC7.toolLoading, "on-demand");
  assert.equal(toolsC7.tools.length, 1);
  assert.equal(toolsC7.tools[0].name, "mcp__context7__load_tools");
  pass("DSH 0.3.0 listTools() works with tools.getAll() when tools.view() is absent");

  // 3) 新建默认写入官方连接器 `@deepseek-ai/dsh-mcp-manager/server` 行（与官方连接器同步）
  const added = await gw030.save({
    input: {
      serverName: "notion",
      transport: "streamable-http",
      url: "https://mcp.notion.com/mcp",
      toolLoading: "on-demand",
      oauth: { credentialKey: "mcp-client/notion" }
    }
  });
  assert.equal(added.server.source, "manager");
  assert.equal(added.server.managerKind, "server-row");
  assert.equal(added.server.entryId, "mcp-server-notion");
  assert.equal(calls030.insert.length, 1);
  assert.equal(calls030.insert[0].id, "mcp-server-notion");
  assert.equal(calls030.insert[0].name, MCP_MANAGER_SERVER_PLUGIN_NAME);
  assert.equal("enabled" in calls030.insert[0].config, false);
  assert.equal(calls030.insert[0].config.serverName, "notion");
  assert.equal(calls030.insert[0].config.toolLoading, "on-demand");

  // 编辑 context7（保留 ${credential:MCP_CONTEXT7_TOKEN}）
  await gw030.save({
    previousSource: "manager",
    previousServerName: "context7",
    previousEntryId: "mcp-server-context7",
    input: {
      serverName: "context7",
      transport: "streamable-http",
      url: "https://mcp.context7.com/v2",
      headers: {},
      toolLoading: "on-demand"
    }
  });
  const c7Stored = serverRowsStore.find((s) => s.entry.options.id === "mcp-server-context7");
  assert.equal(c7Stored.entry.options.config.url, "https://mcp.context7.com/v2");
  assert.equal(c7Stored.entry.options.config.headers.Authorization, "Bearer ${credential:MCP_CONTEXT7_TOKEN}");

  // 启停、改名（含失败自动回滚）、YAML 原文、删除（继承行受保护）、OAuth、probe/restart
  const offRes = await gw030.setEnabled({ serverName: "notion", entryId: "mcp-server-notion", enabled: false });
  assert.equal(offRes.server.enabled, false);
  assert.equal(calls030.toggle.at(-1).enabled, false);
  await assert.rejects(() => gw030.oauthStart({ serverName: "notion", source: "manager" }), /已停用/);
  await assert.rejects(() => gw030.restart({ serverName: "notion", source: "manager" }), /已停用/);

  const onRes = await gw030.setEnabled({ serverName: "notion", entryId: "mcp-server-notion", enabled: true });
  assert.equal(onRes.server.enabled, true);
  const authNotion = await gw030.oauthStart({ serverName: "notion", entryId: "mcp-server-notion" });
  assert.equal(authNotion.mode, "native");
  assert.equal(calls030.startAuth.at(-1), "notion");

  const rawC7 = await gw030.readRaw({ serverName: "context7", entryId: "mcp-server-context7" });
  assert.match(rawC7.text, /serverName: context7/);
  assert.equal(rawC7.text.includes("enabled:"), false);
  await gw030.writeRaw({
    serverName: "context7",
    entryId: "mcp-server-context7",
    text: rawC7.text.replace("/v2", "/v3")
  });
  assert.equal(c7Stored.entry.options.config.url, "https://mcp.context7.com/v3");

  // 继承行禁止删除与改名
  await assert.rejects(() => gw030.removeServer({ serverName: "linear", entryId: "mcp-server-linear" }), /继承/);
  await assert.rejects(
    () => gw030.save({
      previousSource: "manager",
      previousServerName: "linear",
      previousEntryId: "mcp-server-linear",
      input: { serverName: "linear2", transport: "streamable-http", url: "https://mcp.linear.app/mcp" }
    }),
    /继承/
  );

  // 改名失败时自动回滚恢复旧行
  failNextInsert = true;
  await assert.rejects(
    () => gw030.save({
      previousSource: "manager",
      previousServerName: "notion",
      previousEntryId: "mcp-server-notion",
      input: { serverName: "notion-renamed", transport: "streamable-http", url: "https://mcp.notion.com/mcp" }
    }),
    /simulated insert failure/
  );
  assert.equal(serverRowsStore.some((s) => s.entry.options.id === "mcp-server-notion"), true, "改名失败必须自动回滚恢复旧行");

  // 正常删除
  await gw030.removeServer({ serverName: "notion", entryId: "mcp-server-notion" });
  assert.equal(serverRowsStore.some((s) => s.entry.options.id === "mcp-server-notion"), false);
  pass("DSH 0.3.0 server-row create/edit/toggle/raw/OAuth/rename-rollback/inherited-guard/delete all work (#110)");

  // 4) 一键迁移：旧 client 行 -> server-row & 旧 config.servers -> server-row（含失败回滚）
  await gw030.save({
    targetSource: "client",
    input: { serverName: "legacy-to-conn", transport: "stdio", command: "node", args: ["a.js"] },
    enabled: false
  });
  const migClient = await gw030.migrate({ action: "all-to-manager" });
  mcpMigrateResultSchema.parse(migClient);
  assert.equal(migClient.ok, true);
  assert.deepEqual(migClient.migrated, ["legacy-to-conn"]);
  const migratedConn = serverRowsStore.find((s) => s.entry.options.id === "mcp-server-legacy-to-conn");
  assert.ok(migratedConn);
  assert.equal(migratedConn.entry.disabled, true, "迁移停用的旧行后应保持停用状态");

  // config.servers -> server-row 失败回滚
  failNextInsert = true;
  await assert.rejects(() => gw030.migrate({ action: "to-server-row", serverName: "old-dict" }), /simulated insert failure/);
  assert.ok(legacyDictServers["old-dict"], "config.servers 迁移失败必须自动回滚保留原字典项");

  // config.servers -> server-row 成功迁移
  const migDict = await gw030.migrate({ action: "all-to-server-row" });
  mcpMigrateResultSchema.parse(migDict);
  assert.equal(migDict.ok, true);
  assert.deepEqual(migDict.migrated, ["old-dict"]);
  assert.equal(legacyDictServers["old-dict"], undefined);
  const migratedDictRow = serverRowsStore.find((s) => s.entry.options.id === "mcp-server-old-dict");
  assert.ok(migratedDictRow);
  assert.equal(migratedDictRow.entry.disabled, true);
  pass("DSH 0.3.0 migrations (legacy client -> server-row & config.servers -> server-row with rollback) work");

  // 5) ToolFilterController 在 DSH 0.3.0（无 tools.view()）下正常限制并即时收口冷启动 on-demand
  const fakeAgentCtx = {
    tools: ctx.get("tools"),
    effect: () => () => {},
    plugin: (p) => {
      p.apply(fakeAgentCtx);
      return { dispose: () => {} };
    }
  };
  const tf = new ToolFilterController(ctx, emptyToolFilterPolicy(["mcp__cold-od__secret_tool", "mcp__linear__list_issues"]), {
    getServerLoadingModes: () => new Map([["cold-od", "on-demand"], ["linear", "eager"]])
  });
  tf.applyTo({ id: "agent-030", ctx: fakeAgentCtx });
  assert.equal(restrictions.length, 1);
  assert.deepEqual(restrictions[0].deny, ["mcp__cold-od__load_tools", "mcp__linear__list_issues"]);
  tf.dispose();
  gw030.dispose();
  pass("ToolFilterController works on DSH 0.3.0 tools.getAll() with instant cold-boot on-demand fail-closed");

  // 6) #113：ManagerSource.serverLoadingMap() 走纯内存快路径（configEditor.entries + mcpManager.entries），
  //    绝不在 tools/change 热路径触发 configEditor.configuration() 或 settings.describe()
  {
    let configCalls = 0;
    let describeCalls = 0;
    const liveServerRow = {
      id: "mcp-server-fast-row",
      disabled: false,
      fiber: { state: 2, effectiveConfig: { serverName: "fast-row", toolLoading: "on-demand" } },
      options: {
        id: "mcp-server-fast-row",
        name: MCP_MANAGER_SERVER_PLUGIN_NAME,
        config: { serverName: "fast-row", transport: "streamable-http", url: "https://fast.example.com/mcp", toolLoading: "on-demand" }
      }
    };
    const liveDict = {
      "fast-dict": { transport: "stdio", command: "node", toolLoading: "on-demand" },
      "fast-eager": { transport: "stdio", command: "node", toolLoading: "eager" }
    };
    const fastCtx = new Context();
    fastCtx.provide("loader", { entries: () => [liveServerRow] });
    fastCtx.provide("tools", { getAll: () => [] });
    fastCtx.provide("configEditor", {
      entries: () => [liveServerRow],
      configuration: () => {
        configCalls += 1;
        throw new Error("serverLoadingMap must not call expensive configEditor.configuration()");
      }
    });
    fastCtx.provide("settings", {
      describe: () => {
        describeCalls += 1;
        throw new Error("serverLoadingMap must not call expensive settings.describe()");
      }
    });
    fastCtx.provide("mcpManager", {
      entries: () => ({ ...liveDict, "fast-row": { transport: "streamable-http", url: "https://fast.example.com/mcp", toolLoading: liveServerRow.fiber.effectiveConfig.toolLoading } }),
      list: () => [
        { name: "fast-row", configured: true, status: { state: "connected" } },
        { name: "fast-dict", configured: true, status: { state: "connected" } },
        { name: "fast-eager", configured: true, status: { state: "connected" } }
      ]
    });
    const fastSrc = new ManagerSource(fastCtx);
    const m1 = fastSrc.serverLoadingMap();
    assert.equal(configCalls, 0, "serverLoadingMap 不得调用 configEditor.configuration()");
    assert.equal(describeCalls, 0, "serverLoadingMap 不得调用 settings.describe()");
    assert.equal(m1.get("fast-row"), "on-demand");
    assert.equal(m1.get("fast-dict"), "on-demand");
    assert.equal(m1.get("fast-eager"), "eager");

    // 内存配置变更后下一次读取立即反映新模式
    liveServerRow.fiber.effectiveConfig.toolLoading = "eager";
    liveServerRow.options.config.toolLoading = "eager";
    liveDict["fast-eager"].toolLoading = "on-demand";
    const m2 = fastSrc.serverLoadingMap();
    assert.equal(configCalls, 0);
    assert.equal(describeCalls, 0);
    assert.equal(m2.get("fast-row"), "eager");
    assert.equal(m2.get("fast-eager"), "on-demand");
    pass("ManagerSource.serverLoadingMap reads live in-memory entries without calling configuration() or settings.describe() (#113)");
  }
} finally {
  await rm(dir030, { recursive: true, force: true });
}

console.log("\n" + passed + " passed, 0 failed");
console.log("ALL MCP MANAGER TESTS PASSED");
