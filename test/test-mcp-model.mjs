import assert from "node:assert/strict";
import {
  SERVER_NAME_RE,
  applyServerEdit,
  duplicateServerNames,
  mcpServerInputSchema,
  mergeSecretPatch,
  patchRowToView,
  rowEnabled,
  rowIdForServerName,
  serverNameFromRowId,
  serverNameOfRow,
  toOfficialConfig,
  toPatchRow,
  parseWireScalar,
  formatWireScalar,
  inputFromPatchRow
} from "../lib/mcp/model.js";

let passed = 0;
function pass(name) {
  passed += 1;
  console.log("PASS  " + name);
}
function expectThrow(name, fn, needle) {
  let threw = false;
  try {
    fn();
  } catch (error) {
    threw = true;
    if (needle !== undefined) assert.match(String(error?.message ?? error), needle);
  }
  assert.equal(threw, true, name + " should throw");
  pass(name);
}

// 1. stdio parse + defaults + official config
const stdio = mcpServerInputSchema.parse({ serverName: "github", transport: "stdio", command: "npx" });
assert.equal(stdio.args.length, 0);
assert.equal(stdio.cwd, "");
assert.equal(stdio.toolCallTimeoutMs, 60000);
assert.equal(stdio.failOnStartupError, false);
assert.deepEqual(stdio.reconnect, { enabled: true, initialDelayMs: 500, maxDelayMs: 30000, maxAttempts: 10 });
const official = toOfficialConfig(stdio);
assert.equal(official.transport, "stdio");
assert.deepEqual(official.args, []);
pass("stdio input parses with defaults and maps to official config");

// 2. http parse + headers
const http = mcpServerInputSchema.parse({ serverName: "web", transport: "streamable-http", url: "http://localhost:3000/mcp", headers: { Authorization: "Bearer x" } });
assert.equal(toOfficialConfig(http).headers.Authorization, "Bearer x");
pass("streamable-http input parses and maps headers");

// 3. invalid inputs
expectThrow("bad serverName rejected", () => mcpServerInputSchema.parse({ serverName: "bad/name", transport: "stdio", command: "npx" }), /serverName/);
expectThrow("missing command rejected", () => mcpServerInputSchema.parse({ serverName: "ok", transport: "stdio" }));
expectThrow("bad url rejected", () => mcpServerInputSchema.parse({ serverName: "ok", transport: "streamable-http", url: "not-url" }));

// 4. row id mapping
assert.equal(rowIdForServerName("github"), "panel-mcp-github");
assert.equal(serverNameFromRowId("panel-mcp-github"), "github");
assert.equal(serverNameFromRowId("other-row"), undefined);
pass("managed row id round-trips through serverName");

// 5. toPatchRow enabled/disabled
const enabledRow = toPatchRow(stdio, true);
assert.equal(enabledRow.disabled, undefined);
assert.equal(enabledRow.name, "@deepseek-ai/dsh-mcp-client");
const disabledRow = toPatchRow(stdio, false);
assert.equal(disabledRow.disabled, true);
pass("toPatchRow maps enabled flag to disabled row field");

// 6. patchRowToView redacts secrets
const secretRow = toPatchRow(mcpServerInputSchema.parse({
  serverName: "github",
  transport: "stdio",
  command: "npx",
  env: { GITHUB_TOKEN: "super-secret", FOO: "bar" }
}));
const view = patchRowToView(secretRow);
assert.deepEqual(view.envKeys.sort(), ["FOO", "GITHUB_TOKEN"]);
assert.equal(JSON.stringify(view).includes("super-secret"), false);
pass("patchRowToView redacts secret values");

const httpView = patchRowToView(toPatchRow(http));
assert.deepEqual(httpView.headerKeys, ["Authorization"]);
assert.equal(JSON.stringify(httpView).includes("Bearer x"), false);
pass("http view redacts header values");

// 7. secret merge semantics
assert.deepEqual(mergeSecretPatch({ A: "1", B: "2" }, { B: null, C: "3" }), { A: "1", C: "3" });
assert.deepEqual(mergeSecretPatch(undefined, undefined), {});
pass("secret patch null deletes, string overrides, absent preserves");

// 8. edit preserves untouched secrets
const edited = applyServerEdit(secretRow, mcpServerInputSchema.parse({ serverName: "github", transport: "stdio", command: "npx", env: { GITHUB_TOKEN: null, FOO: "changed" } }), false);
const editedConfig = edited.config;
assert.equal(editedConfig.env.GITHUB_TOKEN, undefined);
assert.equal(editedConfig.env.FOO, "changed");
assert.equal(edited.disabled, true);
pass("applyServerEdit preserves/clears secrets by key");

// 9. duplicate detection across managed + external
const managed = [toPatchRow(mcpServerInputSchema.parse({ serverName: "dup", transport: "stdio", command: "npx" }))];
const external = [{ id: "external", name: "@deepseek-ai/dsh-mcp-client", config: { serverName: "dup", transport: "stdio", command: "npx" } }];
assert.deepEqual(duplicateServerNames(managed, external), ["dup"]);
assert.deepEqual(duplicateServerNames(managed, []), []);
pass("duplicateServerNames detects conflicts only across owners");

assert.equal(SERVER_NAME_RE.test("a_b-1"), true);
assert.equal(SERVER_NAME_RE.test("bad/name"), false);
pass("serverName regex matches official contract");

// 10. !!js 表达式：文本写法 <-> wire 值
assert.equal(parseWireScalar("Bearer sk-1"), "Bearer sk-1");
assert.deepEqual(parseWireScalar("!!js process.env.MCP_TOKEN"), { __jsExpr: "process.env.MCP_TOKEN" });
assert.deepEqual(parseWireScalar("  !!js   process.env.X  "), { __jsExpr: "process.env.X" });
assert.equal(parseWireScalar("!!js"), "!!js"); // 只有前缀、没有表达式：当普通值，别吞掉
assert.equal(formatWireScalar({ __jsExpr: "process.env.X" }), "!!js process.env.X");
assert.equal(formatWireScalar("plain"), "plain");
pass("!!js text form round-trips through parseWireScalar/formatWireScalar");

// 11. 带表达式的行能过 schema，并原样进入官方配置（由 DSH 装载时求值）
const BT = String.fromCharCode(96);
const EXPR = BT + "Bearer ${process.env.MCP_TOKEN}" + BT;
const withExpr = mcpServerInputSchema.parse({
  serverName: "web",
  transport: "streamable-http",
  url: "https://example.com/mcp",
  headers: { Authorization: { __jsExpr: EXPR } }
});
assert.deepEqual(toOfficialConfig(withExpr).headers.Authorization, { __jsExpr: EXPR });
const parsedExpr = mcpServerInputSchema.parse({ serverName: "ok", transport: "streamable-http", url: { __jsExpr: "process.env.MCP_URL" } });
assert.deepEqual(parsedExpr.url, { __jsExpr: "process.env.MCP_URL" });
pass("!!js values pass the schema and stay expressions in the official config");

// 12. patch 行 -> 视图 -> 输入：表达式不能退化，也不能丢掉密钥键
const rowWithExpr = toPatchRow(withExpr);
const exprView = patchRowToView(rowWithExpr);
assert.deepEqual(exprView.headerKeys, ["Authorization"]);
const backInput = inputFromPatchRow(rowWithExpr);
assert.deepEqual(backInput.headers.Authorization, { __jsExpr: EXPR });
pass("!!js expressions survive row -> view -> input round-trips");

// 13. stdio 的 command / args / cwd / env 同样支持 !!js，视图给回面板写法
const stdioExpr = mcpServerInputSchema.parse({
  serverName: "bot",
  transport: "stdio",
  command: { __jsExpr: "process.env.MCP_CMD" },
  args: ["-y", { __jsExpr: "process.env.MCP_PKG" }],
  cwd: { __jsExpr: "process.env.MCP_CWD" },
  env: { TOKEN: { __jsExpr: "process.env.TOKEN" } }
});
const stdioView = patchRowToView(toPatchRow(stdioExpr));
assert.equal(stdioView.command, "!!js process.env.MCP_CMD");
assert.deepEqual(stdioView.args, ["-y", "!!js process.env.MCP_PKG"]);
assert.equal(stdioView.cwd, "!!js process.env.MCP_CWD");
assert.deepEqual(stdioView.envKeys, ["TOKEN"]);
assert.deepEqual(inputFromPatchRow(toPatchRow(stdioExpr)).env.TOKEN, { __jsExpr: "process.env.TOKEN" });
pass("stdio command/args/cwd/env accept !!js and show the text form");

// 14. 编辑合并：没提到的表达式键保留，显式 null 仍然删除
const editedExpr = applyServerEdit(toPatchRow(withExpr), mcpServerInputSchema.parse({
  serverName: "web",
  transport: "streamable-http",
  url: "https://example.com/mcp",
  headers: { "X-Extra": "1" }
}));
assert.deepEqual(editedExpr.config.headers.Authorization, { __jsExpr: EXPR });
assert.equal(editedExpr.config.headers["X-Extra"], "1");
const clearedExpr = applyServerEdit(toPatchRow(withExpr), mcpServerInputSchema.parse({
  serverName: "web",
  transport: "streamable-http",
  url: "https://example.com/mcp",
  headers: { Authorization: null }
}));
assert.deepEqual(clearedExpr.config.headers, {});
pass("applyServerEdit keeps !!js secrets unless explicitly cleared");

// 14b. #67：手写 id 与表单没建模的字段在编辑后还在；面板自己的 id 仍随改名更新。
const handWritten = {
  id: "mcp-memory",
  name: "@deepseek-ai/dsh-mcp-client",
  note: "keep-me",
  config: {
    serverName: "memory",
    transport: "stdio",
    command: "npx",
    args: [],
    env: {},
    cwd: "",
    toolCallTimeoutMs: 60000,
    failOnStartupError: false,
    reconnect: { enabled: true, initialDelayMs: 500, maxDelayMs: 30000, maxAttempts: 10 },
    maxInstructionBytes: 8000
  }
};
const kept = applyServerEdit(handWritten, mcpServerInputSchema.parse({
  serverName: "memory",
  transport: "stdio",
  command: "node"
}), true);
assert.equal(kept.id, "mcp-memory");
assert.equal(kept.note, "keep-me");
assert.equal(kept.config.maxInstructionBytes, 8000);
assert.equal(kept.config.command, "node");
const renamedPanel = applyServerEdit(toPatchRow(stdio), mcpServerInputSchema.parse({
  serverName: "gh",
  transport: "stdio",
  command: "npx"
}), true);
assert.equal(renamedPanel.id, "panel-mcp-gh");
pass("applyServerEdit keeps hand-written ids and unmodeled fields");

const jsDisabled = {
  ...handWritten,
  disabled: { __jsExpr: "process.env.OFF === '1'" }
};
const keptExpr = applyServerEdit(jsDisabled, mcpServerInputSchema.parse({
  serverName: "memory",
  transport: "stdio",
  command: "node"
}), true);
assert.deepEqual(keptExpr.disabled, { __jsExpr: "process.env.OFF === '1'" });
const keptExprWhileDisabling = applyServerEdit(jsDisabled, mcpServerInputSchema.parse({
  serverName: "memory",
  transport: "stdio",
  command: "node"
}), false);
assert.deepEqual(keptExprWhileDisabling.disabled, { __jsExpr: "process.env.OFF === '1'" });
pass("applyServerEdit keeps a !!js disabled expression");

assert.equal(rowEnabled({ disabled: { __jsExpr: "process.env.OFF === '1'" } }), false);
assert.equal(rowEnabled({ disabled: true }), false);
assert.equal(rowEnabled({ disabled: false }), true);
assert.equal(rowEnabled({}), true);
const jsView = patchRowToView(jsDisabled);
assert.equal(jsView.enabled, false);
assert.equal(jsView.serverName, "memory");
pass("!!js disabled is not shown as enabled");

assert.equal(serverNameOfRow({ id: "panel-mcp-alpha", config: { serverName: "beta" } }), "beta");
assert.equal(serverNameOfRow({ id: "panel-mcp-alpha", config: { serverName: "" } }), "alpha");
assert.equal(serverNameOfRow({ id: "mcp-memory", config: { serverName: "memory" } }), "memory");
pass("serverNameOfRow prefers config.serverName over the panel-mcp id suffix");

// 15. ${NAME} 直觉写法：面板/CLI 的统一入口，保存时格式化成 !!js 模板
assert.deepEqual(parseWireScalar("${MCP_TOKEN}"), { __jsExpr: BT + "${process.env.MCP_TOKEN}" + BT });
assert.deepEqual(parseWireScalar("Bearer ${MCP_TOKEN}"), { __jsExpr: BT + "Bearer ${process.env.MCP_TOKEN}" + BT });
assert.deepEqual(parseWireScalar("${MCP_TOKEN} / ${OTHER_ONE}"), { __jsExpr: BT + "${process.env.MCP_TOKEN} / ${process.env.OTHER_ONE}" + BT });
// 已经写了 process.env 的不要重复加前缀
assert.deepEqual(parseWireScalar("${process.env.MCP_TOKEN}"), { __jsExpr: BT + "${process.env.MCP_TOKEN}" + BT });
// 已经写成反引号模板的：只补 process.env，不重新包一层
assert.deepEqual(parseWireScalar(BT + "Bearer ${MCP_TOKEN}" + BT), { __jsExpr: BT + "Bearer ${process.env.MCP_TOKEN}" + BT });
// 复杂表达式留给进阶写法
assert.equal(parseWireScalar("no refs here"), "no refs here");
pass("${NAME} is formatted into a !!js template literal");

// 16. 反向：!!js 模板收回成 ${NAME}，页面看到的还是直觉写法
assert.equal(formatWireScalar({ __jsExpr: BT + "Bearer ${process.env.MCP_TOKEN}" + BT }), "Bearer ${MCP_TOKEN}");
assert.equal(formatWireScalar({ __jsExpr: BT + "${process.env.A}-${process.env.B}" + BT }), "${A}-${B}");
// 复杂表达式保持 !!js 原文（不猜、不重写）
assert.equal(formatWireScalar({ __jsExpr: "process.env.A + \"-x\"" }), "!!js process.env.A + \"-x\"");
assert.equal(formatWireScalar({ __jsExpr: BT + "plain template" + BT }), "!!js " + BT + "plain template" + BT);
pass("!!js templates collapse back to the ${NAME} display form");

// 17. 往返稳定：编辑表单里回填什么，保存回去就是什么
for (const text of ["Bearer ${MCP_TOKEN}", "${A}", "C:/projects/${NAME}/bin"]) {
  assert.equal(formatWireScalar(parseWireScalar(text)), text, "round-trip failed for " + text);
}
pass("${NAME} values survive a display round-trip");

// 18. 非布尔 disabled：显示为停用，但表单保存必须原样保留（不能悄悄变回启用）
const plainInput = (serverName, command) => mcpServerInputSchema.parse({ serverName, transport: "stdio", command });
const stringDisabledRow = {
  id: "mcp-x",
  name: "@deepseek-ai/dsh-mcp-client",
  disabled: "true",
  config: { serverName: "x", transport: "stdio", command: "node" }
};
assert.equal(rowEnabled(stringDisabledRow), false, "手写 disabled 值按停用展示");
assert.equal(patchRowToView(stringDisabledRow).disabledExpr, false, "只有 !!js 才标记为表达式");
const stringEdited = applyServerEdit(stringDisabledRow, plainInput("x", "node2"), true);
assert.equal(stringEdited.disabled, "true", "非布尔 disabled 不能被表单保存丢掉");
pass("non-boolean disabled is shown as stopped but preserved");

// 19. 手写行没有 id：表单保存不得凭空补 panel-mcp-* id
const noIdRow = {
  name: "@deepseek-ai/dsh-mcp-client",
  config: { serverName: "hand", transport: "stdio", command: "node" }
};
const noIdEdited = applyServerEdit(noIdRow, plainInput("hand", "node2"), true);
assert.equal(noIdEdited.id, undefined, "没有 id 的行保存后仍然没有 id");
assert.equal(noIdEdited.config.command, "node2");
pass("a row without an id does not gain one on form save");

// 20. !!js disabled 在视图里标记出来，界面据此禁用开关
const jsFlag = patchRowToView({
  id: "r",
  name: "@deepseek-ai/dsh-mcp-client",
  disabled: { __jsExpr: "process.env.OFF === '1'" },
  config: { serverName: "r", transport: "stdio", command: "node" }
});
assert.equal(jsFlag.disabledExpr, true);
assert.equal(jsFlag.enabled, false);
pass("!!js disabled is exposed as disabledExpr for the UI");

// 21. #93：${credential:REF} 不得被裹进 !!js，URL 含模板可通过校验，inject 与 expandTemplates 完整保留
assert.equal(parseWireScalar("Bearer ${credential:MY_TOKEN}"), "Bearer ${credential:MY_TOKEN}");
assert.equal(parseWireScalar("https://example.com/${credential:PATH_KEY}/mcp"), "https://example.com/${credential:PATH_KEY}/mcp");
assert.deepEqual(parseWireScalar("Bearer ${MY_ENV}"), { __jsExpr: "`Bearer ${process.env.MY_ENV}`" });
const credNewInput = mcpServerInputSchema.parse({
  serverName: "cred",
  transport: "streamable-http",
  url: "https://${credential:HOST}/mcp?k=${credential:QUERY_KEY}",
  expandTemplates: true,
  headers: { Authorization: "Bearer ${credential:API_KEY}" }
});
const credNewRow = toPatchRow(credNewInput);
assert.deepEqual(credNewRow.inject, ["credentials"]);
assert.equal(credNewRow.config.expandTemplates, true);
assert.equal(credNewRow.config.headers.Authorization, "Bearer ${credential:API_KEY}");
const credView = patchRowToView(credNewRow);
assert.equal(credView.expandTemplates, true);
assert.deepEqual(inputFromPatchRow(credNewRow).expandTemplates, true);

// 22. #93：带 inject: [credentials, logger] 与密文头的旧行经表单编辑后，inject 与密文模板原样保留
const prevCredRow = {
  id: "panel-mcp-cred",
  name: "@deepseek-ai/dsh-mcp-client",
  inject: ["logger", "credentials"],
  config: {
    serverName: "cred",
    transport: "streamable-http",
    url: "https://old.example.com/mcp",
    expandTemplates: true,
    headers: { Authorization: "Bearer ${credential:SECRET_TOKEN}" }
  }
};
const editedCredRow = applyServerEdit(prevCredRow, {
  serverName: "cred",
  transport: "streamable-http",
  url: "https://new.example.com/mcp",
  expandTemplates: true,
  headers: {}
});
assert.deepEqual(editedCredRow.inject, ["logger", "credentials"]);
assert.equal(editedCredRow.config.expandTemplates, true);
assert.equal(editedCredRow.config.headers.Authorization, "Bearer ${credential:SECRET_TOKEN}");
pass("${credential:REF}, expandTemplates and inject are preserved without !!js wrapping (#93)");

// 23. #102：toolLoading 与 catalogDescriptionMaxLength 默认省略 eager、保留 on-demand、拒绝越界值
const eagerDefault = mcpServerInputSchema.parse({ serverName: "eager1", transport: "stdio", command: "node" });
assert.equal(eagerDefault.toolLoading, undefined);
assert.equal(patchRowToView(toPatchRow(eagerDefault)).toolLoading, "eager");
assert.equal("toolLoading" in toOfficialConfig(eagerDefault), false, "默认 eager 不得污染 YAML");
const onDemand = mcpServerInputSchema.parse({
  serverName: "od1",
  transport: "streamable-http",
  url: "https://od.example.com/mcp",
  toolLoading: "on-demand",
  catalogDescriptionMaxLength: 96
});
const odOfficial = toOfficialConfig(onDemand);
assert.equal(odOfficial.toolLoading, "on-demand");
assert.equal(odOfficial.catalogDescriptionMaxLength, 96);
const odRow = toPatchRow(onDemand);
const odView = patchRowToView(odRow);
assert.equal(odView.toolLoading, "on-demand");
assert.equal(odView.catalogDescriptionMaxLength, 96);
expectThrow(
  "catalogDescriptionMaxLength < 4 rejected",
  () => mcpServerInputSchema.parse({ serverName: "badlen", transport: "stdio", command: "node", catalogDescriptionMaxLength: 3 })
);
pass("toolLoading and catalogDescriptionMaxLength parse, omit defaults, and validate bounds (#102)");

// 24. #104：原生 oauth schema、inject 自动补全，以及 oauth + Authorization 冲突拦截
const nativeOAuthInput = mcpServerInputSchema.parse({
  serverName: "oa_native",
  transport: "streamable-http",
  url: "https://oauth.example.com/mcp",
  oauth: { credentialKey: "mcp-client/oa_native", clientId: "cid-1", scope: "read write" }
});
const nativeOAuthRow = toPatchRow(nativeOAuthInput);
assert.deepEqual(nativeOAuthRow.inject, ["credentials"], "原生 OAuth 行必须自动注入 credentials 服务");
assert.deepEqual(nativeOAuthRow.config.oauth, { credentialKey: "mcp-client/oa_native", clientId: "cid-1", scope: "read write" });
assert.deepEqual(patchRowToView(nativeOAuthRow).oauthConfig, { credentialKey: "mcp-client/oa_native", clientId: "cid-1", scope: "read write" });
expectThrow(
  "oauth on stdio rejected",
  () => toOfficialConfig(mcpServerInputSchema.parse({ serverName: "badstdio", transport: "stdio", command: "node", oauth: { credentialKey: "mcp-client/badstdio" } })),
  /stdio|OAuth|HTTP/i
);
expectThrow(
  "oauth with Authorization header rejected in toOfficialConfig",
  () => toOfficialConfig(mcpServerInputSchema.parse({
    serverName: "conflict1",
    transport: "streamable-http",
    url: "https://c.example.com/mcp",
    headers: { authorization: "Bearer abc" },
    oauth: { credentialKey: "mcp-client/conflict1" }
  })),
  /Authorization/i
);
expectThrow(
  "bad oauth credentialKey rejected",
  () => mcpServerInputSchema.parse({
    serverName: "badkey",
    transport: "streamable-http",
    url: "https://c.example.com/mcp",
    oauth: { credentialKey: "wrong-prefix/badkey" }
  }),
  /credentialKey|mcp-client/i
);
// 清除 oauth (oauth: null) 后可重新设置 Authorization 头
const clearedOAuth = applyServerEdit(nativeOAuthRow, mcpServerInputSchema.parse({
  serverName: "oa_native",
  transport: "streamable-http",
  url: "https://oauth.example.com/mcp",
  headers: { Authorization: "Bearer manual" },
  oauth: null
}));
assert.equal(clearedOAuth.config.oauth, undefined);
assert.equal(clearedOAuth.config.headers.Authorization, "Bearer manual");
pass("native oauth config, credentials inject, and Authorization conflict guard work (#104)");

console.log("\n" + passed + " passed, 0 failed");
console.log("ALL MCP MODEL TESTS PASSED");
