import assert from "node:assert/strict";
import { Context } from "@deepseek-ai/cordis";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { McpManagerGateway } from "../lib/mcp/gateway.js";
import { MCP_MANIFEST, mcpListResultSchema } from "../lib/mcp/wire.js";
import { saveOAuthRecord } from "../lib/oauth.js";

let passed = 0;
function pass(name) {
  passed += 1;
  console.log("PASS  " + name);
}

const dir = await mkdtemp(join(tmpdir(), "dsh-panel-gateway-"));
try {
  await writeFile(join(dir, "cordis.patch.yml"), "# profile\n[]\n");
  const ctx = new Context();
  ctx.baseUrl = pathToFileURL(dir).href + "/";
  ctx.provide("loader", {
    entries: function* () {
      yield { id: "panel-mcp-demo", disabled: true, fiber: undefined, options: { name: "@deepseek-ai/dsh-mcp-client" } };
    }
  });
  ctx.provide("tools", {
    schemas() {
      return [];
    }
  });
  const gateway = new McpManagerGateway(ctx);

  // 1. list empty
  const empty = await gateway.list();
  assert.equal(empty.patch.ok, true);
  assert.equal(empty.servers.length, 0);
  assert.equal(empty.externalServers.length, 0);
  pass("gateway lists empty patch");

  // 2. save disabled row (fake loader already reports matching entry)
  const saved = await gateway.save({
    input: { serverName: "demo", transport: "stdio", command: "node" },
    enabled: false
  });
  assert.equal(saved.server.serverName, "demo");
  assert.equal(saved.server.enabled, false);
  assert.equal(saved.server.toolCount, 0);
  assert.equal(saved.reconciled, true);
  const onDisk = await readFile(join(dir, "cordis.patch.yml"), "utf8");
  assert.match(onDisk, /panel-mcp-demo/);
  assert.match(onDisk, /serverName: demo/);
  pass("gateway save writes managed block and decorates row");

  // 3. list sees managed row
  const after = await gateway.list();
  assert.equal(after.servers.length, 1);
  assert.equal(after.servers[0].serverName, "demo");
  assert.equal(after.servers[0].fiberPhase, null);
  const parsed = mcpListResultSchema.parse(after);
  assert.equal(JSON.stringify(parsed).includes("undefined"), false);
  assert.equal(JSON.stringify(parsed).includes("url"), false); // stdio view must not carry undefined optional fields
  pass("gateway list validates at the Typert JSON boundary");

  // 4. 名称不合法：校验在 handler 里做，错误必须是「字段 + 原因」的人话，
  //    而不是宿主那句泛化的「wire field "payload" failed boundary validation」。
  await assert.rejects(
    () => gateway.save({ input: { serverName: "Windows MCP", transport: "stdio", command: "node" } }),
    (error) => {
      assert.match(String(error.message), /serverName/);
      assert.match(String(error.message), /字母、数字、下划线或连字符/);
      assert.doesNotMatch(String(error.message), /boundary validation/);
      return true;
    }
  );
  pass("gateway save rejects an illegal serverName with a readable message");

  // 5. 网关边界 codec 必须放行这份 payload（校验已下沉到 handler），
  //    否则非法名称仍然会在边界上被拒，用户又只能看到天书。
  const saveParam = MCP_MANIFEST.invocations.find((item) => item.method === "save").parameters[0];
  assert.equal(saveParam.codec.create().safeParse({ input: { serverName: "Windows MCP" } }).success, true);
  // 6. !!js 环境变量写法：写盘保留标签，读回仍是表达式（v2.1.5）
  const BT = String.fromCharCode(96);
  const EXPR = BT + "Bearer " + "${process.env.MCP_TOKEN}" + BT;
  const savedExpr = await gateway.save({
    input: {
      serverName: "expr",
      transport: "streamable-http",
      url: "https://example.com/mcp",
      headers: { Authorization: { __jsExpr: EXPR } }
    },
    enabled: false
  });
  assert.equal(savedExpr.server.headerKeys.includes("Authorization"), true);
  const exprOnDisk = await readFile(join(dir, "cordis.patch.yml"), "utf8");
  assert.equal(exprOnDisk.includes("Authorization: !!js '" + EXPR + "'"), true, "!!js tag must reach the file");
assert.equal(exprOnDisk.includes("\"`Bearer"), false, "expression must not degrade into a quoted literal");
  const exprList = await gateway.list();
  const exprRow = exprList.servers.find((server) => server.serverName === "expr");
  assert.equal(exprRow.url, "https://example.com/mcp");
  assert.deepEqual([...exprRow.headerKeys], ["Authorization"]);
  pass("gateway writes !!js expressions with their tag and reads them back");
  pass("gateway boundary codec defers payload validation to the handler");

  // 7.【#46】受管块里混进外来行：list 必须报给界面，save 不得把它折叠进 insert
  const mixedPath = join(dir, "cordis.patch.yml");
  const before = await readFile(mixedPath, "utf8");
  const beginMark = "# >>> dsh-skill-mcp-panel:mcp:begin";
  const endMark = "# <<< dsh-skill-mcp-panel:mcp:end";
  const blockBody = before.slice(before.indexOf(beginMark) + beginMark.length + 1, before.indexOf(endMark));
  const mixedText =
    before.slice(0, before.indexOf(beginMark) + beginMark.length) +
    "\n- id: ui-theme\n" +
    '  name: "@deepseek-ai/dsh-client-ui-theme"\n' +
    "  config:\n" +
    "    fontSize: 14\n" +
    blockBody +
    before.slice(before.indexOf(endMark));
  await writeFile(mixedPath, mixedText);

  const mixedList = await gateway.list();
  assert.equal(mixedList.patch.ok, true);
  assert.equal(
    mixedList.patch.foreign.some((entry) => entry.id === "ui-theme" && entry.managed === false),
    true,
    "块内外来行必须报给界面"
  );
  const mixedSave = await gateway.save({
    input: { serverName: "demo", transport: "stdio", command: "node" },
    enabled: false
  });
  assert.equal(mixedSave.server.serverName, "demo");
  const mixedOnDisk = await readFile(mixedPath, "utf8");
  assert.match(mixedOnDisk, /^- id: ui-theme$/m, "外来顶层行必须仍是顶层行");
  assert.equal(/- insert:[\s\S]*- id: ui-theme/.test(mixedOnDisk), false, "外来行不得被折叠进 insert");
  assert.equal(mcpListResultSchema.parse(await gateway.list()).patch.foreign.length >= 1, true);
  pass("gateway never folds foreign rows inside the managed block");

  // 8.【#45】OAuth 状态与断开：无记录时 connected=false；断开只删 Authorization 头
  const oauthBefore = await gateway.oauthStatus({ serverName: "expr" });
  assert.equal(oauthBefore.connected, false, "no OAuth record means not connected");
  assert.equal(oauthBefore.headerReady, false);
  const disconnected = await gateway.oauthDisconnect({ serverName: "expr" });
  assert.equal(disconnected.disconnected, true);
  const afterDisconnect = await readFile(join(dir, "cordis.patch.yml"), "utf8");
  assert.equal(afterDisconnect.includes("Authorization"), false, "disconnect must drop the header");
  assert.equal(afterDisconnect.includes("panel-mcp-expr"), true, "the row itself must survive");
  pass("gateway clears the OAuth header only");

  // 9. #67：块外的手写行和 panel-mcp-* 行都是普通 MCP 行。启停、表单、原文一视同仁，
  //    不迁进受管块，也不再标 orphan / external。
  await writeFile(join(dir, "cordis.patch.yml"), "# profile\n[]\n");
  await gateway.save({ input: { serverName: "alpha", transport: "stdio", command: "node" }, enabled: false });
  await gateway.save({ input: { serverName: "beta", transport: "stdio", command: "node" }, enabled: false });
  const blocked = await readFile(join(dir, "cordis.patch.yml"), "utf8");
  const withoutMarkers = blocked
    .split("\n")
    .filter((line) => !line.includes("dsh-skill-mcp-panel:mcp:begin") && !line.includes("dsh-skill-mcp-panel:mcp:end"))
    .join("\n")
    .replace("id: panel-mcp-beta", "id: custom-beta")
    .replace(/(id: custom-beta[\s\S]*?)([ \t]*)command: node\n/, "$1$2command: node\n$2maxInstructionBytes: 8000\n");
  await writeFile(join(dir, "cordis.patch.yml"), withoutMarkers);
  ctx.loader = {
    entries: function* () {
      yield { id: "panel-mcp-alpha", disabled: true, fiber: undefined, options: { name: "@deepseek-ai/dsh-mcp-client" } };
      yield { id: "custom-beta", disabled: true, fiber: undefined, options: { name: "@deepseek-ai/dsh-mcp-client" } };
    }
  };

  const taken = await gateway.list();
  assert.equal(taken.patch.ok, true);
  assert.equal(taken.externalServers.length, 0, "externalServers stays empty; every row is in servers");
  assert.equal(taken.servers.length, 2);
  const panelOwned = taken.servers.find((server) => server.serverName === "alpha");
  const handWritten = taken.servers.find((server) => server.serverName === "beta");
  assert.equal(panelOwned?.entryId, "panel-mcp-alpha");
  assert.equal(handWritten?.entryId, "custom-beta");
  assert.equal(panelOwned?.orphan, undefined);
  assert.equal(handWritten?.orphan, undefined);
  mcpListResultSchema.parse(taken);

  const raw = await gateway.readRaw({ serverName: "beta" });
  assert.equal(raw.entryId, "custom-beta");
  assert.match(raw.text, /maxInstructionBytes: 8000/);
  const written = await gateway.writeRaw({ serverName: "beta", text: raw.text.replace("maxInstructionBytes: 8000", "maxInstructionBytes: 4096") });
  assert.equal(written.server.serverName, "beta");
  const afterRaw = await readFile(join(dir, "cordis.patch.yml"), "utf8");
  assert.equal(afterRaw.includes("maxInstructionBytes: 4096"), true);
  assert.equal(afterRaw.includes("id: custom-beta"), true);
  assert.equal(afterRaw.includes("dsh-skill-mcp-panel:mcp:begin"), false, "raw edit must not create a managed block");
  assert.equal(afterRaw.startsWith("# profile\n"), true);

  const edited = await gateway.save({
    input: { serverName: "beta", transport: "stdio", command: "npx" },
    previousServerName: "beta",
    enabled: false
  });
  assert.equal(edited.server.serverName, "beta");
  assert.equal(edited.server.command, "npx");
  const afterForm = await readFile(join(dir, "cordis.patch.yml"), "utf8");
  assert.equal(afterForm.includes("id: custom-beta"), true, "form save keeps the hand-written id");
  assert.equal(afterForm.includes("maxInstructionBytes: 4096"), true, "form save keeps unmodeled fields");
  assert.equal(afterForm.includes("command: npx"), true);
  assert.equal(afterForm.includes("id: panel-mcp-alpha"), true, "editing beta must not drop alpha");
  assert.equal(afterForm.includes("dsh-skill-mcp-panel:mcp:begin"), false);

  await gateway.removeServer({ serverName: "beta" });
  const afterRemove = await readFile(join(dir, "cordis.patch.yml"), "utf8");
  assert.equal(afterRemove.includes("custom-beta"), false);
  assert.equal(afterRemove.includes("panel-mcp-alpha"), true);
  pass("gateway treats every mcp-client row as editable in place");

  // 10. !!js disabled 由宿主求值，当前可以是 false。不能等 loader 报 disabled === true，
  //     否则保存会空转到超时。卡片仍按停用，表达式留在文件里。
  const jsText = [
    "# profile",
    "- id: mcp-expr",
    "  name: '@deepseek-ai/dsh-mcp-client'",
    "  disabled: !!js process.env.OFF === '1'",
    "  config:",
    "    serverName: exprgate",
    "    transport: stdio",
    "    command: node",
    ""
  ].join("\n");
  await writeFile(join(dir, "cordis.patch.yml"), jsText);
  ctx.loader = {
    entries: function* () {
      yield { id: "mcp-expr", disabled: false, fiber: undefined, options: { name: "@deepseek-ai/dsh-mcp-client" } };
    }
  };
  const jsList = await gateway.list();
  assert.equal(jsList.patch.ok, true);
  assert.equal(jsList.servers.length, 1);
  assert.equal(jsList.servers[0].serverName, "exprgate");
  assert.equal(jsList.servers[0].enabled, false);
  const saveStarted = Date.now();
  const jsSaved = await gateway.save({
    input: { serverName: "exprgate", transport: "stdio", command: "npx" },
    previousServerName: "exprgate",
    enabled: true
  });
  assert.ok(Date.now() - saveStarted < 1000, "form save must not wait out the HMR timeout");
  assert.equal(jsSaved.server.enabled, false);
  assert.equal(jsSaved.reconciled, true);
  const jsOnDisk = await readFile(join(dir, "cordis.patch.yml"), "utf8");
  assert.match(jsOnDisk, /disabled: !!js /);
  assert.match(jsOnDisk, /process\.env\.OFF/);
  assert.equal(jsOnDisk.includes("command: npx"), true);
  assert.equal(jsOnDisk.includes("\ndisabled: true"), false);
  const exprRaw = await gateway.readRaw({ serverName: "exprgate" });
  const rawStarted = Date.now();
  const rawWritten = await gateway.writeRaw({
    serverName: "exprgate",
    text: exprRaw.text.replace("command: npx", "command: node")
  });
  assert.ok(Date.now() - rawStarted < 1000, "raw save must not wait out the HMR timeout");
  assert.equal(rawWritten.server.enabled, false);
  assert.equal(rawWritten.reconciled, true);
  const afterRawJs = await readFile(join(dir, "cordis.patch.yml"), "utf8");
  assert.match(afterRawJs, /disabled: !!js /);
  assert.match(afterRawJs, /process\.env\.OFF/);
  pass("gateway does not HMR-wait on a !!js disabled expression");

  // 11. 没有 id 的手写行：能开关，且只在文件里插/删 disabled，不补 id
  const handPatch = [
    "# hand written",
    "- name: '@deepseek-ai/dsh-mcp-client'",
    "  config:",
    "    serverName: hand",
    "    transport: stdio",
    "    command: node",
    ""
  ].join("\n");
  await writeFile(join(dir, "cordis.patch.yml"), handPatch);
  const handList = await gateway.list();
  assert.equal(handList.servers.length, 1);
  assert.equal(handList.servers[0].serverName, "hand");
  assert.equal(handList.servers[0].entryId, undefined);
  const handOff = await gateway.setEnabled({ serverName: "hand", enabled: false });
  assert.equal(handOff.server.enabled, false);
  const handText = await readFile(join(dir, "cordis.patch.yml"), "utf8");
  assert.match(handText, /command: node\n {2}disabled: true\n/);
  assert.equal(/^\s*id:/m.test(handText), false, "不得给手写行补 id");
  await gateway.setEnabled({ serverName: "hand", enabled: true });
  assert.equal(await readFile(join(dir, "cordis.patch.yml"), "utf8"), handPatch, "开关往返必须逐字节还原");
  pass("gateway toggles a row without an id");

  // 12. 重复 serverName：payload 带 entryId 时只动对应那一行；表单保存也按 entryId 定位
  const dupText = [
    "- id: mcp-first",
    "  name: '@deepseek-ai/dsh-mcp-client'",
    "  config:",
    "    serverName: same",
    "    transport: stdio",
    "    command: node",
    "- id: mcp-second",
    "  name: '@deepseek-ai/dsh-mcp-client'",
    "  config:",
    "    serverName: same",
    "    transport: stdio",
    "    command: node",
    ""
  ].join("\n");
  await writeFile(join(dir, "cordis.patch.yml"), dupText);
  const dupList = await gateway.list();
  assert.equal(dupList.servers.length, 2);
  const dupWithoutId = await gateway.setEnabled({ serverName: "same", enabled: false }).then(() => null, (error) => error);
  assert.ok(dupWithoutId !== null, "重复 serverName 不带 entryId 必须拒绝");
  assert.match(String(dupWithoutId.message), /entryId|--id|不唯一|多条/);
  const dupToggled = await gateway.setEnabled({ serverName: "same", entryId: "mcp-second", enabled: false });
  assert.equal(dupToggled.server.entryId, "mcp-second");
  const dupOnDisk = await readFile(join(dir, "cordis.patch.yml"), "utf8");
  const dupParts = dupOnDisk.split("- id: mcp-second");
  assert.equal(dupParts[0].includes("disabled: true"), false, "不能改到另一行");
  assert.equal(dupParts[1].includes("disabled: true"), true);
  const dupSaved = await gateway.save({
    input: { serverName: "same", transport: "stdio", command: "node2" },
    previousServerName: "same",
    previousEntryId: "mcp-second",
    enabled: false
  });
  assert.equal(dupSaved.server.entryId, "mcp-second");
  const dupAfterSave = await readFile(join(dir, "cordis.patch.yml"), "utf8");
  const dupAfterParts = dupAfterSave.split("- id: mcp-second");
  assert.equal(dupAfterParts[0].includes("command: node2"), false, "只改 entryId 指定的那一行");
  assert.equal(dupAfterParts[1].includes("command: node2"), true);
  assert.equal(dupAfterParts[1].includes("disabled: true"), true, "表单保存要保留原来的 disabled");
  pass("gateway addresses duplicated serverNames by entryId");

  // 13. !!js disabled：视图带 disabledExpr，界面据此禁用开关
  const jsExprPatch = [
    "- id: mcp-js",
    "  name: '@deepseek-ai/dsh-mcp-client'",
    "  disabled: !!js process.env.OFF === '1'",
    "  config:",
    "    serverName: jsexpr",
    "    transport: stdio",
    "    command: node",
    ""
  ].join("\n");
  await writeFile(join(dir, "cordis.patch.yml"), jsExprPatch);
  const jsExprList = await gateway.list();
  assert.equal(jsExprList.servers.length, 1);
  assert.equal(jsExprList.servers[0].enabled, false);
  assert.equal(jsExprList.servers[0].disabledExpr, true, "!!js disabled 必须标记给界面");
  assert.equal(mcpListResultSchema.parse(jsExprList).servers[0].disabledExpr, true);
  pass("gateway exposes disabledExpr for !!js rows");

  // 14. #93：gateway save/edit 保留 ${credential:REF}、expandTemplates 与 inject: [credentials]
  await writeFile(join(dir, "cordis.patch.yml"), "[]\n");
  const credSaved = await gateway.save({
    input: {
      serverName: "cred-srv",
      transport: "streamable-http",
      url: "https://${credential:HOST_SEG}/mcp",
      expandTemplates: true,
      headers: { Authorization: "Bearer ${credential:API_TOK}" }
    },
    enabled: false
  });
  assert.equal(credSaved.server.expandTemplates, true);
  const credPatch1 = await readFile(join(dir, "cordis.patch.yml"), "utf8");
  assert.equal(credPatch1.includes("!!js"), false, "${credential:...} must stay a plain string without !!js");
  assert.equal(credPatch1.includes("credentials"), true, "inject: [credentials] must be saved");
  const credEdited = await gateway.save({
    input: {
      serverName: "cred-srv",
      transport: "streamable-http",
      url: "https://updated.example.com/mcp",
      expandTemplates: true,
      headers: {}
    },
    previousServerName: "cred-srv",
    previousEntryId: credSaved.server.entryId,
    enabled: false
  });
  assert.equal(credEdited.server.expandTemplates, true);
  const credPatch2 = await readFile(join(dir, "cordis.patch.yml"), "utf8");
  assert.equal(credPatch2.includes("Bearer ${credential:API_TOK}"), true, "existing secret credential header must survive form save");
  assert.equal(credPatch2.includes("credentials"), true, "inject: [credentials] must survive form save");
  pass("gateway save and edit preserve credential templates and inject: [credentials] (#93)");

  // 15. #94：gateway.test 按 entryId 定位重复行，并用 ctx.credentials.resolve() 的 { value } 展开 ${credential:REF}
  const fixture = fileURLToPath(new URL("./mcp-server-fixture.mjs", import.meta.url));
  const testCtx = new Context();
  testCtx.baseUrl = pathToFileURL(dir).href + "/";
  testCtx.provide("loader", { entries: function* () {} });
  testCtx.provide("tools", { schemas: () => [] });
  testCtx.provide("credentials", {
    resolve: async (ref) => (ref === "FIXTURE_ARG" ? { value: fixture } : undefined)
  });
  const testProfileDir = join(dir, "profile-ctx");
  await mkdir(testProfileDir, { recursive: true });
  testCtx.provide("profileContext", { name: "custom-profile", dir: testProfileDir, patchPath: join(dir, "cordis.patch.yml") });
  const credGateway = new McpManagerGateway(testCtx);
  const dupTestPatch = [
    "- id: dup-bad",
    "  name: '@deepseek-ai/dsh-mcp-client'",
    "  config:",
    "    serverName: dupcred",
    "    transport: stdio",
    "    command: " + JSON.stringify(process.execPath),
    "    args: [" + JSON.stringify(fixture + ".missing") + "]",
    "- id: dup-good",
    "  name: '@deepseek-ai/dsh-mcp-client'",
    "  inject: [credentials]",
    "  config:",
    "    serverName: dupcred",
    "    transport: stdio",
    "    command: " + JSON.stringify(process.execPath),
    "    args: ['${credential:FIXTURE_ARG}']",
    "    expandTemplates: true",
    ""
  ].join("\n");
  await writeFile(join(dir, "cordis.patch.yml"), dupTestPatch);
  const testedSecond = await credGateway.test({ serverName: "dupcred", entryId: "dup-good" });
  assert.equal(testedSecond.ok, true, testedSecond.error);
  assert.equal(testedSecond.tools.length, 1);
  pass("gateway.test preserves entryId and expands ${credential:REF} via credentials service (#94)");

  // 16. #91：profileContext 存在时 setToolFilter 写入 <profileContext.dir>/.dsh-skill-mcp-panel/tool-filter.json
  await credGateway.setToolFilter({ deny: ["mcp__dupcred__hello"] });
  assert.equal(existsSync(join(testProfileDir, ".dsh-skill-mcp-panel", "tool-filter.json")), true);
  assert.deepEqual((await credGateway.getToolFilter()).deny, ["mcp__dupcred__hello"]);
  pass("gateway toolFilter uses active profileContext dir (#91)");

  // 17. #55：MCP 分组 CRUD 落盘 mcp-groups.json，且完全不改动 cordis.patch.yml；分层 tool-filter 支持 workspace/session/subagent
  const patchBeforeGroups = await readFile(join(dir, "cordis.patch.yml"), "utf8");
  const g1 = await credGateway.saveGroup({ name: "研发", servers: ["dupcred"] });
  assert.equal(g1.groups.length, 1);
  assert.equal(g1.groups[0].name, "研发");
  assert.deepEqual(g1.groups[0].servers, ["dupcred"]);
  assert.equal((await credGateway.listGroups()).groups.length, 1);
  assert.equal(await readFile(join(dir, "cordis.patch.yml"), "utf8"), patchBeforeGroups, "MCP 分组绝不能改写 cordis.patch.yml");
  await credGateway.deleteGroup({ id: g1.groups[0].id });
  assert.equal((await credGateway.listGroups()).groups.length, 0);

  const policyWrites = [];
  const sessionOverridesSet = [];
  credGateway.toolFilter = {
    policy: { version: 1, deny: [], workspaces: {}, roles: { subagentAllow: [], subagentDeny: [] } },
    policyOf() { return this.policy; },
    denyOf() { return this.policy.deny; },
    setPolicy(p) { this.policy = p; policyWrites.push(p); },
    setSessionOverride(id, o) { sessionOverridesSet.push({ id, o }); },
    sessionOverridesObject() { return Object.fromEntries(sessionOverridesSet.map((x) => [x.id, x.o])); },
    activeCount() { return 1; }
  };
  await credGateway.setToolFilter({ scopeKind: "workspace", scopeKey: "C:/ws/demo/", deny: ["mcp__dupcred__hello"] });
  await credGateway.setToolFilter({ scopeKind: "subagent", roles: { subagentAllow: ["mcp__dupcred__hello"], subagentDeny: ["mcp__dupcred__bye"] } });
  await credGateway.setToolFilter({ scopeKind: "session", scopeKey: "sess-9", deny: ["mcp__dupcred__tmp"], allow: ["mcp__dupcred__hello"] });
  const tfSnap = await credGateway.getToolFilter();
  assert.deepEqual(tfSnap.workspaces["C:/ws/demo"], ["mcp__dupcred__hello"]);
  assert.deepEqual(tfSnap.roles.subagentAllow, ["mcp__dupcred__hello"]);
  assert.deepEqual(tfSnap.sessionOverrides["sess-9"], { deny: ["mcp__dupcred__tmp"], allow: ["mcp__dupcred__hello"] });
  pass("gateway manages MCP groups without touching patch YAML and layers tool-filter scopes (#55)");

  // 18. #80：oauthRefresh 刷新令牌并更新 Authorization 头，不覆盖凭据模板，且保留 oauth 摘要在 list() 上
  const oauthHome = join(dir, "oauth-home");
  await mkdir(oauthHome, { recursive: true });
  await writeFile(join(dir, "cordis.patch.yml"), [
    "- id: panel-mcp-o1",
    "  name: '@deepseek-ai/dsh-mcp-client'",
    "  config:",
    "    serverName: oauthsrv",
    "    transport: streamable-http",
    "    url: https://mcp.example.com/mcp",
    "    headers:",
    "      Authorization: Bearer old-token",
    "- id: panel-mcp-o2",
    "  name: '@deepseek-ai/dsh-mcp-client'",
    "  config:",
    "    serverName: credauth",
    "    transport: streamable-http",
    "    url: https://cred.example.com/mcp",
    "    headers:",
    "      Authorization: Bearer ${credential:MY_SECRET}",
    ""
  ].join("\n"));
  await saveOAuthRecord(oauthHome, "oauthsrv", {
    accessToken: "old-token",
    refreshToken: "rt-old",
    tokenType: "Bearer",
    tokenEndpoint: "https://auth.example.com/token",
    clientId: "cid",
    expiresAt: Date.now() - 1000
  });
  await saveOAuthRecord(oauthHome, "credauth", {
    accessToken: "should-not-overwrite-template",
    refreshToken: "rt-c",
    tokenType: "Bearer",
    tokenEndpoint: "https://auth.example.com/token",
    clientId: "cid",
    expiresAt: Date.now() + 3600_000
  });
  credGateway.dshHomeOf = () => oauthHome;
  credGateway.fetchImpl = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ access_token: "fresh-token", refresh_token: "rt-fresh", token_type: "Bearer", expires_in: 3600 })
  });
  const refreshOut = await credGateway.oauthRefresh({ serverName: "oauthsrv" });
  assert.equal(refreshOut.ok, true);
  const patchAfterRefresh = await readFile(join(dir, "cordis.patch.yml"), "utf8");
  assert.equal(patchAfterRefresh.includes("Bearer fresh-token"), true, "Authorization header must update after refresh");
  await credGateway.syncAuthHeaderFromOAuth("credauth", { accessToken: "evil", tokenType: "Bearer" });
  const patchAfterTemplateGuard = await readFile(join(dir, "cordis.patch.yml"), "utf8");
  assert.equal(patchAfterTemplateGuard.includes("${credential:MY_SECRET}"), true, "must never overwrite ${credential:...} template header");
  const listWithOAuth = await credGateway.list();
  const oCard = listWithOAuth.servers.find((s) => s.serverName === "oauthsrv");
  assert.equal(oCard?.oauth?.connected, true);
  assert.equal(oCard?.oauth?.canRefresh, true);
  pass("gateway oauthRefresh hot-updates Authorization without overwriting templates (#80)");

  // 19. #84：多层 cordis.patch.yml（Profile 层 + $DSH_HOME 全局层）共存、按层启停编辑、全局层损坏不拖垮 Profile
  const homeLayerDir = join(dir, "home-layer");
  await mkdir(homeLayerDir, { recursive: true });
  await writeFile(join(dir, "cordis.patch.yml"), [
    "- id: panel-mcp-profonly",
    "  name: '@deepseek-ai/dsh-mcp-client'",
    "  config:",
    "    serverName: profonly",
    "    transport: stdio",
    "    command: node",
    ""
  ].join("\n"));
  await writeFile(join(homeLayerDir, "cordis.patch.yml"), [
    "- id: home-mcp-global",
    "  name: '@deepseek-ai/dsh-mcp-client'",
    "  config:",
    "    serverName: globalone",
    "    transport: stdio",
    "    command: npx",
    ""
  ].join("\n"));
  credGateway.dshHomeOf = () => homeLayerDir;
  const dualList = await credGateway.list();
  mcpListResultSchema.parse(dualList);
  assert.equal(dualList.homePatch?.ok, true);
  assert.equal(dualList.servers.find((s) => s.serverName === "profonly")?.layer, "profile");
  assert.equal(dualList.servers.find((s) => s.serverName === "globalone")?.layer, "home");
  await credGateway.setEnabled({ serverName: "globalone", layer: "home", enabled: false });
  assert.match(await readFile(join(homeLayerDir, "cordis.patch.yml"), "utf8"), /disabled: true/);
  assert.equal((await readFile(join(dir, "cordis.patch.yml"), "utf8")).includes("globalone"), false, "改全局层不能污染 profile patch");
  // 全局层损坏时只报 homePatch.ok = false，profile 列表仍完整可用
  await writeFile(join(homeLayerDir, "cordis.patch.yml"), "not: [valid: yaml\n");
  const brokenHomeList = await credGateway.list();
  assert.equal(brokenHomeList.patch.ok, true);
  assert.equal(brokenHomeList.homePatch?.ok, false);
  assert.equal(brokenHomeList.servers.some((s) => s.serverName === "profonly"), true);
  await writeFile(join(homeLayerDir, "cordis.patch.yml"), "[]\n");
  pass("gateway supports multi-layer profile + home cordis.patch.yml with isolated error reporting (#84)");

  // 20. #102：client 行的 toolLoading: on-demand / catalogDescriptionMaxLength 往返与 listTools 元数据
  const odSaved = await credGateway.save({
    input: {
      serverName: "ondemandsrv",
      transport: "streamable-http",
      url: "https://od.example.com/mcp",
      toolLoading: "on-demand",
      catalogDescriptionMaxLength: 96
    },
    enabled: false
  });
  assert.equal(odSaved.server.toolLoading, "on-demand");
  assert.equal(odSaved.server.catalogDescriptionMaxLength, 96);
  const odTools = await credGateway.listTools({ serverName: "ondemandsrv" });
  assert.equal(odTools.toolLoading, "on-demand");
  assert.equal(odTools.loaderToolName, "mcp__ondemandsrv__load_tools");
  pass("gateway persists toolLoading: on-demand and exposes loader metadata in listTools (#102)");

  // 21. #104：原生 client OAuth 完整闭环（单飞并发 poll、cancel 立即停服、DCR 换端口重注册 + client_secret、credentials.modifyRecord、oauth-to-native 迁移）
  const credRecords = new Map();
  const oauth23Dir = join(dir, "oauth23");
  await mkdir(oauth23Dir, { recursive: true });
  await writeFile(join(oauth23Dir, "cordis.patch.yml"), "[]\n");
  const ctx23 = new Context();
  ctx23.baseUrl = pathToFileURL(oauth23Dir).href + "/";
  ctx23.provide("loader", { entries: function* () {} });
  ctx23.provide("tools", { schemas: () => [] });
  ctx23.provide("credentials", {
    resolve: async () => undefined,
    readRecord: async (key) => credRecords.get(key),
    modifyRecord: async (key, fn) => {
      const next = await fn(credRecords.get(key));
      if (next === undefined) credRecords.delete(key);
      else credRecords.set(key, next);
    },
    deleteRecord: async (key) => { credRecords.delete(key); }
  });
  ctx23.provide("settings", {
    describe: () => ({ id: "mcp-manager", config: { servers: {} } }),
    mutate: async () => {}
  });
  ctx23.provide("mcpManager", {
    list: () => [],
    probe: async () => ({ ok: true, tools: [] }),
    restart: async () => {},
    startAuthorization: async () => {},
    cancelAuthorization: async () => {},
    signOut: async () => {}
  });

  const gw23 = new McpManagerGateway(ctx23);
  const gw23Home = join(oauth23Dir, "home");
  await mkdir(gw23Home, { recursive: true });
  gw23.dshHomeOf = () => gw23Home;

  // 21a. 拒绝同时配置 oauth 与 Authorization 头
  await assert.rejects(
    () =>
      gw23.save({
        targetSource: "client",
        input: {
          serverName: "badcombo",
          transport: "streamable-http",
          url: "https://native.example.com/mcp",
          headers: { Authorization: "Bearer nope" },
          oauth: { credentialKey: "mcp-client/badcombo" }
        },
        enabled: false
      }),
    /Authorization/i
  );

  // 21b. 保存原生 OAuth client 行，验证单飞并发 poll + DCR + client_secret + credentials.modifyRecord
  await gw23.save({
    targetSource: "client",
    input: {
      serverName: "nativecli",
      transport: "streamable-http",
      url: "https://native.example.com/mcp",
      oauth: { credentialKey: "mcp-client/nativecli" }
    },
    enabled: false
  });
  let tokenHits = 0;
  let lastTokenBody = "";
  const registeredRedirects = [];
  gw23.fetchImpl = async (url, init) => {
    const u = String(url);
    if (u.includes("/.well-known/oauth-protected-resource")) {
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          resource: "https://native.example.com/mcp",
          authorization_servers: ["https://auth.native.example.com"]
        })
      };
    }
    if (u.includes("/.well-known/oauth-authorization-server")) {
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          issuer: "https://auth.native.example.com",
          authorization_endpoint: "https://auth.native.example.com/authorize",
          token_endpoint: "https://auth.native.example.com/token",
          registration_endpoint: "https://auth.native.example.com/register"
        })
      };
    }
    if (u === "https://auth.native.example.com/register") {
      const body = JSON.parse(String(init?.body ?? "{}"));
      registeredRedirects.push(body.redirect_uris?.[0]);
      return {
        ok: true,
        status: 201,
        headers: new Headers(),
        json: async () => ({
          client_id: "dcr-client-" + registeredRedirects.length,
          client_secret: "dcr-secret-xyz"
        })
      };
    }
    if (u === "https://auth.native.example.com/token") {
      tokenHits += 1;
      lastTokenBody = String(init?.body ?? "");
      await new Promise((r) => setTimeout(r, 120));
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          access_token: "native-at-1",
          token_type: "Bearer",
          refresh_token: "native-rt-1",
          expires_in: 3600,
          scope: "mcp:read"
        })
      };
    }
    return { ok: false, status: 404, headers: new Headers(), json: async () => ({}), text: async () => "" };
  };

  const started = await gw23.oauthStart({ serverName: "nativecli", source: "client" });
  assert.equal(started.mode, "native");
  assert.equal(registeredRedirects.length, 1);
  const authParsed = new URL(started.authUrl);
  const stateParam = authParsed.searchParams.get("state");
  assert.ok(stateParam && stateParam.length >= 20, "state 必须为强随机值");

  // 触发本地回调
  const cbRes = await fetch(started.redirectUri + "?code=code-once&state=" + encodeURIComponent(stateParam));
  assert.equal(cbRes.status, 200);
  await new Promise((r) => setTimeout(r, 25));

  // 并发 3 次 oauthPoll，验证单飞保护确保 /token 只请求一次
  const [p1, p2, p3] = await Promise.all([
    gw23.oauthPoll({ flowId: started.flowId }),
    gw23.oauthPoll({ flowId: started.flowId }),
    gw23.oauthPoll({ flowId: started.flowId })
  ]);
  assert.equal(tokenHits, 1, "并发 oauthPoll 必须单飞，/token 只能调一次，实际 " + tokenHits);
  assert.match(lastTokenBody, /client_secret=dcr-secret-xyz/, "token 交换必须携带 DCR 返回的 client_secret");
  assert.equal([p1, p2, p3].some((p) => p.status === "failed"), false, "并发 poll 不得误判失败");
  assert.equal([p1, p2, p3].some((p) => p.status === "done" && p.phase === "authorized"), true, "并发 poll 中应有一路返回 done/authorized");

  // 验证 credentials.modifyRecord 写入了标准 DSH 0.2.3 mcp-oauth-grant 与 mcp-oauth-client 记录，且 patch 里没有明文 token
  const grantRec = credRecords.get("mcp-client/nativecli");
  assert.equal(grantRec?.kind, "grant");
  assert.equal(grantRec?.payload?.type, "mcp-oauth-grant");
  assert.equal(grantRec?.payload?.serverUrl, new URL("https://native.example.com/mcp").href);
  assert.equal(grantRec?.payload?.tokens?.access_token, "native-at-1");
  assert.ok(credRecords.has(grantRec?.payload?.clientKey), "必须同步写入 mcp-oauth-client 记录");
  assert.equal((await readFile(join(oauth23Dir, "cordis.patch.yml"), "utf8")).includes("native-at-1"), false, "明文令牌不得写入 cordis.patch.yml");

  // 21c. oauthCancel 立即关闭本地回调监听
  const started2 = await gw23.oauthStart({ serverName: "nativecli", source: "client" });
  const cancelRes = await gw23.oauthCancel({ flowId: started2.flowId, serverName: "nativecli", source: "client" });
  assert.equal(cancelRes.cancelled, true);
  await assert.rejects(() => gw23.oauthPoll({ flowId: started2.flowId }), /不存在|已经结束/);

  // 21d. 旧版 OAuth 行一键迁移到原生 OAuth (oauth-to-native) + DCR 换端口重新注册验证
  await gw23.save({
    targetSource: "client",
    input: {
      serverName: "legacymig",
      transport: "streamable-http",
      url: "https://native.example.com/mcp",
      headers: { Authorization: "Bearer old-legacy-token" }
    },
    enabled: false
  });
  await saveOAuthRecord(gw23Home, "legacymig", {
    accessToken: "old-legacy-token",
    refreshToken: "old-rt",
    tokenType: "Bearer",
    clientId: "stale-dcr-id",
    redirectUri: "http://127.0.0.1:11111/oauth/callback",
    serverUrl: "https://native.example.com/mcp",
    scope: "mcp:write"
  });
  // 先测旧版模式在新端口下必须重新走 DCR（不能复用绑定在 :11111 的旧 clientId）
  const beforeRegCount = registeredRedirects.length;
  const legacyFlow = await gw23.oauthStart({ serverName: "legacymig", source: "client" });
  assert.equal(registeredRedirects.length, beforeRegCount + 1, "端口变化后必须重新执行 DCR 注册");
  assert.equal(new URL(legacyFlow.authUrl).searchParams.get("client_id") !== "stale-dcr-id", true);
  await gw23.oauthCancel({ flowId: legacyFlow.flowId, serverName: "legacymig", source: "client" });

  // 再测一键迁移到原生 OAuth
  const migNative = await gw23.migrate({ action: "oauth-to-native", serverName: "legacymig", source: "client" });
  assert.equal(migNative.ok, true);
  assert.equal(migNative.server.oauthConfig?.credentialKey, "mcp-client/legacymig");
  assert.equal(migNative.server.oauthConfig?.scope, "mcp:write");
  const patchAfterMig = await readFile(join(oauth23Dir, "cordis.patch.yml"), "utf8");
  assert.equal(patchAfterMig.includes("old-legacy-token"), false, "迁移到原生 OAuth 后必须清除旧明文 Authorization 头");
  assert.match(patchAfterMig, /credentialKey: mcp-client\/legacymig/);
  gw23.dispose();
  pass("native client OAuth single-flight poll, cancel, DCR port re-registration, credentials grant, and migration work (#104)");

  // 22. #114：dshmarket overlay（ctx.baseUrl 指向 .dsh-market/）下优先按 profileContext.patchPath / configEditor.documentPath / profileContext.dir 定位 cordis.patch.yml，且文件缺失（ENOENT）按空配置层而非异常展示
  const marketProfileDir = join(dir, "market-profile");
  const marketOverlayDir = join(marketProfileDir, ".dsh-market");
  const marketHomeDir = join(dir, "market-home");
  await mkdir(marketOverlayDir, { recursive: true });
  await mkdir(marketHomeDir, { recursive: true });
  await writeFile(join(marketProfileDir, "cordis.patch.yml"), [
    "- id: panel-mcp-realprof",
    "  name: '@deepseek-ai/dsh-mcp-client'",
    "  config:",
    "    serverName: realprof",
    "    transport: stdio",
    "    command: node",
    ""
  ].join("\n"));

  // 22a. profileContext.patchPath 优先于 .dsh-market/ 的 baseUrl
  const marketCtx = new Context();
  marketCtx.baseUrl = pathToFileURL(marketOverlayDir).href + "/";
  marketCtx.provide("loader", { entries: function* () {} });
  marketCtx.provide("tools", { getAll: () => [] });
  marketCtx.provide("profileContext", {
    name: "desktop",
    home: marketHomeDir,
    dir: marketProfileDir,
    patchPath: join(marketProfileDir, "cordis.patch.yml")
  });
  const marketGw = new McpManagerGateway(marketCtx);
  assert.equal(marketGw.patchPath(), join(marketProfileDir, "cordis.patch.yml"));
  const marketList = await marketGw.list();
  assert.equal(marketList.patch.ok, true);
  assert.equal(marketList.patch.error, null);
  assert.equal(marketList.servers.some((s) => s.serverName === "realprof"), true);
  marketGw.dispose();

  // 22b. 无 patchPath 时回退 configEditor.documentPath，再回退 profileContext.dir
  const editorDocCtx = new Context();
  editorDocCtx.baseUrl = pathToFileURL(marketOverlayDir).href + "/";
  editorDocCtx.provide("loader", { entries: function* () {} });
  editorDocCtx.provide("tools", { getAll: () => [] });
  editorDocCtx.provide("configEditor", { documentPath: join(marketProfileDir, "cordis.patch.yml") });
  const editorDocGw = new McpManagerGateway(editorDocCtx);
  assert.equal(editorDocGw.patchPath(), join(marketProfileDir, "cordis.patch.yml"));
  assert.equal((await editorDocGw.list()).patch.ok, true);
  editorDocGw.dispose();

  const dirOnlyCtx = new Context();
  dirOnlyCtx.baseUrl = pathToFileURL(marketOverlayDir).href + "/";
  dirOnlyCtx.provide("loader", { entries: function* () {} });
  dirOnlyCtx.provide("tools", { getAll: () => [] });
  dirOnlyCtx.provide("profileContext", { name: "desktop", dir: marketProfileDir });
  const dirOnlyGw = new McpManagerGateway(dirOnlyCtx);
  assert.equal(dirOnlyGw.patchPath(), join(marketProfileDir, "cordis.patch.yml"));
  assert.equal((await dirOnlyGw.list()).servers.some((s) => s.serverName === "realprof"), true);
  dirOnlyGw.dispose();

  // 22c. 全新 profile 尚无 cordis.patch.yml（ENOENT）时 list() 返回 patch.ok=true 且空列表，首次写入自动创建；YAML 损坏时仍报 patch.ok=false
  const freshProfileDir = join(dir, "fresh-profile");
  await mkdir(freshProfileDir, { recursive: true });
  const freshCtx = new Context();
  freshCtx.baseUrl = pathToFileURL(marketOverlayDir).href + "/";
  freshCtx.provide("loader", { entries: function* () {} });
  freshCtx.provide("tools", { getAll: () => [] });
  freshCtx.provide("profileContext", {
    name: "fresh",
    home: marketHomeDir,
    dir: freshProfileDir,
    patchPath: join(freshProfileDir, "cordis.patch.yml")
  });
  const freshGw = new McpManagerGateway(freshCtx);
  const freshList = await freshGw.list();
  assert.equal(freshList.patch.ok, true, "缺失 cordis.patch.yml 不应报异常");
  assert.equal(freshList.patch.error, null);
  assert.equal(freshList.servers.length, 0);
  const createdFirst = await freshGw.save({
    targetSource: "client",
    input: { serverName: "firstsrv", transport: "stdio", command: "node" },
    enabled: false
  });
  assert.equal(createdFirst.server.serverName, "firstsrv");
  assert.equal(existsSync(join(freshProfileDir, "cordis.patch.yml")), true);
  // 损坏 YAML 必须继续报 patch.ok = false
  await writeFile(join(freshProfileDir, "cordis.patch.yml"), "broken: [yaml\n");
  const brokenFresh = await freshGw.list();
  assert.equal(brokenFresh.patch.ok, false, "YAML 语法错误仍必须暴露 patch.ok=false");
  assert.ok(brokenFresh.patch.error);
  freshGw.dispose();
  pass("profilePatchPath resolves via profileContext/configEditor under .dsh-market overlay and treats missing patch as empty (#114)");

} finally {
  await rm(dir, { recursive: true, force: true });
}

console.log("\n" + passed + " passed, 0 failed");
console.log("ALL MCP GATEWAY TESTS PASSED");
