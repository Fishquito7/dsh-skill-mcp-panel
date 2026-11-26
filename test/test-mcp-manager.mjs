import assert from "node:assert/strict";
import { Context } from "@deepseek-ai/cordis";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { McpManagerGateway } from "../lib/mcp/gateway.js";
import { mcpServerInputSchema } from "../lib/mcp/model.js";
import {
  clientRowToManagerEntry,
  inputToManagerEntry,
  managerEntryText,
  managerEntryToView,
  parseManagerEntryText,
  phaseOfManagerStatus,
  registeredServerToView
} from "../lib/mcp/manager-model.js";
import { mcpListResultSchema, mcpMigrateResultSchema } from "../lib/mcp/wire.js";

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

console.log("\n" + passed + " passed, 0 failed");
console.log("ALL MCP MANAGER TESTS PASSED");
