/**
 * dsh-skill-mcp-panel —— DSH 官方 `@deepseek-ai/dsh-mcp-manager` 条目的纯数据转换。
 *
 * 兼容 DSH 0.2.2 与 0.2.3：
 *   - `config.servers` 映射以 serverName 为键；
 *   - 值只能是普通字符串，密钥用 `${credential:REF}` 模板，不接受 !!js；
 *   - 启停是条目里的 `enabled: false`，不是行上的 `disabled`；
 *   - 0.2.3 新增 `toolLoading: 'eager' | 'on-demand'` 与原生 `oauth: { credentialKey, clientId?, scope? }`；
 *   - 运行时状态保留完整的 `McpManagedServerStatus`（含 waiting-credentials / waiting-authorization / reconnecting / failed）。
 */
import { parseDocument, stringify } from "yaml";
import {
  MCP_MANAGER_PLUGIN_NAME,
  MCP_MANAGER_SERVER_PLUGIN_NAME,
  MCP_PLUGIN_NAME,
  MCP_SERVER_ROW_ID_PREFIX,
  isJsExprValue,
  type PatchRow
} from "../patch-editor.js";
import {
  DEFAULT_RECONNECT,
  DEFAULT_TOOL_CALL_TIMEOUT_MS,
  SERVER_NAME_RE,
  assertNoOAuthHeaderConflict,
  configFromPatchRow,
  expressionToDisplay,
  formatWireScalar,
  loaderToolNameFor,
  mergeSecretPatch,
  normalizeOAuthConfig,
  patchRowToView,
  rowEnabled,
  type McpManagerKind,
  type McpOAuthConfig,
  type McpRuntimeStatusView,
  type McpServerInput,
  type McpServerView
} from "./model.js";
import type { McpFiberPhase } from "./status.js";
import type { McpProbeResult } from "./probe.js";

export const MANAGER_PLUGIN_NAME = MCP_MANAGER_PLUGIN_NAME;
export const MANAGER_SERVER_PLUGIN_NAME = MCP_MANAGER_SERVER_PLUGIN_NAME;
export const MANAGER_SOURCE = "manager" as const;

export function serverRowIdForName(name: string): string {
  return MCP_SERVER_ROW_ID_PREFIX + name;
}

export type ManagerEntry = Record<string, unknown>;

/** 表单会写回的键；其余（enabled、startupTimeoutMs、closeTimeoutMs…）编辑时原样保留。 */
const MODELED_KEYS = new Set([
  "transport",
  "command",
  "args",
  "env",
  "cwd",
  "url",
  "headers",
  "oauth",
  "toolLoading",
  "catalogDescriptionMaxLength",
  "toolCallTimeoutMs",
  "reconnect"
]);

/** manager 运行状态（McpManagedServerStatus.state）→ 卡片圆点用的阶段；未列出的按「无状态」。 */
const PHASE_OF_STATE: Record<string, McpFiberPhase> = {
  connected: "active",
  connecting: "loading",
  reconnecting: "loading",
  "waiting-credentials": "pending",
  "waiting-authorization": "pending",
  failed: "failed",
  closed: null,
  disabled: null
};

const KNOWN_RUNTIME_STATES = new Set([
  "connected",
  "connecting",
  "reconnecting",
  "waiting-credentials",
  "waiting-authorization",
  "disabled",
  "failed",
  "closed"
]);

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

export function managerEntryEnabled(entry: ManagerEntry): boolean {
  return entry.enabled !== false;
}

/** 把 DSH `McpManagedServerStatus` 规范化成给前端展示的 `McpRuntimeStatusView`。 */
export function runtimeStatusOf(status: unknown): McpRuntimeStatusView | undefined {
  const obj = asRecord(status);
  if (obj === undefined || typeof obj.state !== "string") return undefined;
  const state = KNOWN_RUNTIME_STATES.has(obj.state)
    ? (obj.state as McpRuntimeStatusView["state"])
    : "unknown";
  const out: McpRuntimeStatusView = { state };
  if (typeof obj.reason === "string" && obj.reason !== "") out.reason = obj.reason;
  if (typeof obj.lastError === "string" && obj.lastError !== "") out.lastError = obj.lastError;
  else if (state === "failed" && obj.reason === "cleanup") {
    const cleanup = asRecord(obj.result);
    if (typeof cleanup?.cleanupError === "string" && cleanup.cleanupError !== "") out.lastError = cleanup.cleanupError;
  }
  if (typeof obj.attempt === "number" && Number.isFinite(obj.attempt)) out.attempt = obj.attempt;
  if (typeof obj.maxAttempts === "number" && Number.isFinite(obj.maxAttempts)) out.maxAttempts = obj.maxAttempts;
  if (typeof obj.nextRetryAtMs === "number" && Number.isFinite(obj.nextRetryAtMs)) out.nextRetryAtMs = obj.nextRetryAtMs;
  if (typeof obj.connectedAt === "number" && Number.isFinite(obj.connectedAt)) out.connectedAt = obj.connectedAt;
  return out;
}

export function phaseOfManagerStatus(status: { state?: unknown } | undefined): McpFiberPhase {
  return typeof status?.state === "string" ? PHASE_OF_STATE[status.state] ?? null : null;
}

/** manager 条目 → 卡片 view（复用 mcp-client 行的脱敏 view，再换上来源与启停语义）。 */
export function managerEntryToView(name: string, entry: ManagerEntry): McpServerView | undefined {
  const view = patchRowToView({ name: MCP_PLUGIN_NAME, config: { ...entry, serverName: name, failOnStartupError: false } });
  if (view === undefined) return undefined;
  return {
    ...view,
    source: MANAGER_SOURCE,
    managerKind: "servers-map" as McpManagerKind,
    enabled: managerEntryEnabled(entry),
    entryId: undefined,
    layer: undefined
  };
}

/** 官方连接器 `@deepseek-ai/dsh-mcp-manager/server` 行 → 卡片 view（Issue #110）。 */
export function serverRowToView(params: {
  id: string;
  config: ManagerEntry;
  disabled?: unknown;
  inherited?: boolean;
}): McpServerView | undefined {
  const name = typeof params.config.serverName === "string" ? params.config.serverName : "";
  if (!SERVER_NAME_RE.test(name)) return undefined;
  const view = patchRowToView({
    id: params.id,
    name: MCP_PLUGIN_NAME,
    disabled: params.disabled,
    config: { ...params.config, serverName: name, failOnStartupError: false }
  });
  if (view === undefined) return undefined;
  return {
    ...view,
    source: MANAGER_SOURCE,
    managerKind: "server-row" as McpManagerKind,
    ...(params.inherited === true ? { inherited: true } : {}),
    entryId: params.id,
    layer: undefined
  };
}

/** 插件通过 `ctx.mcpManager.register()` 动态贡献的只读服务器视图。 */
export function registeredServerToView(
  name: string,
  status: unknown,
  authorization: unknown,
  toolCount: number,
  detectedOnDemand: boolean
): McpServerView | undefined {
  if (!SERVER_NAME_RE.test(name)) return undefined;
  const runtimeStatus = runtimeStatusOf(status);
  const authObj = asRecord(authorization);
  const hasOAuthSignals = authObj !== undefined || runtimeStatus?.state === "waiting-authorization";
  const toolLoading = detectedOnDemand ? ("on-demand" as const) : ("eager" as const);
  return {
    source: MANAGER_SOURCE,
    managerKind: "registered" as McpManagerKind,
    readOnly: true,
    registeredByPlugin: true,
    serverName: name,
    transport: hasOAuthSignals ? "streamable-http" : "unknown",
    enabled: runtimeStatus?.state !== "disabled",
    disabledExpr: false,
    entryId: undefined,
    envKeys: [],
    headerKeys: [],
    toolCallTimeoutMs: DEFAULT_TOOL_CALL_TIMEOUT_MS,
    failOnStartupError: false,
    toolLoading,
    ...(toolLoading === "on-demand" ? { loaderToolName: loaderToolNameFor(name) } : {}),
    reconnect: { ...DEFAULT_RECONNECT },
    ...(runtimeStatus !== undefined ? { runtimeStatus } : {})
  };
}

/**
 * 表单值 → manager 能接受的普通字符串。
 * 表单会把含 `${...}` 的值自动包成 !!js 反引号模板（mcp-client 行的写法），这里还原成原文；
 * 用户手写的 `!!js` 表达式 manager 无法求值，直接拒绝。
 */
function plainScalar(value: unknown, label: string): string {
  if (!isJsExprValue(value)) return typeof value === "string" ? value : "";
  const text = expressionToDisplay(value.__jsExpr);
  if (text !== value.__jsExpr) return text;
  throw new Error(label + "：dsh-mcp-manager 不支持 !!js 表达式，密钥请写成 ${credential:名称}");
}

function plainMap(map: Record<string, unknown>, label: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(map)) out[key] = plainScalar(value, label + "." + key);
  return out;
}

function isEmptyValue(value: unknown): boolean {
  if (value === "") return true;
  if (Array.isArray(value)) return value.length === 0;
  const record = asRecord(value);
  return record !== undefined && Object.keys(record).length === 0;
}

/** 空字符串 / 空数组 / 空映射不写进文件：manager 的默认值就是它们。 */
function compact(entry: ManagerEntry): ManagerEntry {
  return Object.fromEntries(Object.entries(entry).filter(([, value]) => !isEmptyValue(value)));
}

function transportFields(input: McpServerInput, previous: ManagerEntry): ManagerEntry {
  if (input.transport === "streamable-http") {
    const headers = plainMap(mergeSecretPatch(asRecord(previous.headers) as any, input.headers), "headers");
    const oauthInput = input.oauth;
    const oauth: McpOAuthConfig | undefined =
      oauthInput === null
        ? undefined
        : oauthInput !== undefined
          ? normalizeOAuthConfig(oauthInput)
          : normalizeOAuthConfig(previous.oauth);
    const base = compact({ transport: input.transport, url: plainScalar(input.url, "url"), headers });
    if (oauth !== undefined) base.oauth = oauth;
    assertNoOAuthHeaderConflict(base, input.serverName);
    return base;
  }
  const env = plainMap(mergeSecretPatch(asRecord(previous.env) as any, input.env), "env");
  const args = input.args.map((arg, index) => plainScalar(arg, "args[" + index + "]"));
  return compact({ transport: input.transport, command: plainScalar(input.command, "command"), args, env, cwd: plainScalar(input.cwd, "cwd") });
}

function isDefaultReconnect(reconnect: McpServerInput["reconnect"] | undefined): boolean {
  if (reconnect === undefined) return true;
  return reconnect.enabled === DEFAULT_RECONNECT.enabled
    && reconnect.initialDelayMs === DEFAULT_RECONNECT.initialDelayMs
    && reconnect.maxDelayMs === DEFAULT_RECONNECT.maxDelayMs
    && reconnect.maxAttempts === DEFAULT_RECONNECT.maxAttempts;
}

/** 超时 / 重连 / 按需加载：原条目写过、或者改成了非默认值才落盘，避免给 0.2.2 写入不支持的键。 */
function tuningFields(
  input: McpServerInput,
  previous: ManagerEntry,
  options: { supportsToolLoading?: boolean } = {}
): ManagerEntry {
  const out: ManagerEntry = {};
  if ("toolCallTimeoutMs" in previous || (input.toolCallTimeoutMs !== undefined && input.toolCallTimeoutMs !== DEFAULT_TOOL_CALL_TIMEOUT_MS)) {
    out.toolCallTimeoutMs = input.toolCallTimeoutMs ?? DEFAULT_TOOL_CALL_TIMEOUT_MS;
  }
  if ("reconnect" in previous || !isDefaultReconnect(input.reconnect)) {
    out.reconnect = { ...(input.reconnect ?? DEFAULT_RECONNECT) };
  }
  if (input.toolLoading === "on-demand") {
    if (options.supportsToolLoading === false) {
      throw new Error("当前宿主的 dsh-mcp-manager 不支持 toolLoading（需升级到 DSH 0.2.3+）");
    }
    out.toolLoading = "on-demand";
  } else if (input.toolLoading === undefined && previous.toolLoading === "on-demand") {
    out.toolLoading = "on-demand";
  }
  if (typeof input.catalogDescriptionMaxLength === "number") {
    if (options.supportsToolLoading === false) {
      throw new Error("当前宿主的 dsh-mcp-manager 不支持 catalogDescriptionMaxLength（需升级到 DSH 0.2.3+）");
    }
    out.catalogDescriptionMaxLength = input.catalogDescriptionMaxLength;
  } else if (input.catalogDescriptionMaxLength === undefined && typeof previous.catalogDescriptionMaxLength === "number") {
    out.catalogDescriptionMaxLength = previous.catalogDescriptionMaxLength;
  }
  return out;
}

/**
 * 表单输入 + 旧条目 → 新条目。
 * env/headers 沿用面板的编辑语义（null 删键、缺省保留）；切换 transport 时旧传输的字段一并丢掉，
 * 否则 manager 的跨字段校验会拒绝（stdio 不许带 url/headers，http 不许带 command/env…）。
 */
export function inputToManagerEntry(
  input: McpServerInput,
  previous: ManagerEntry = {},
  options: { supportsToolLoading?: boolean; supportsNativeOAuth?: boolean; enabled?: boolean } = {}
): ManagerEntry {
  const kept = Object.fromEntries(Object.entries(previous).filter(([key]) => !MODELED_KEYS.has(key)));
  const entry: ManagerEntry = {
    ...transportFields(input, previous),
    ...tuningFields(input, previous, options),
    ...kept
  };
  if (entry.oauth !== undefined && options.supportsNativeOAuth === false) {
    throw new Error("当前宿主的 dsh-mcp-manager 不支持原生 oauth（需升级到 DSH 0.2.3+）");
  }
  if (options.enabled === false && !("enabled" in kept)) entry.enabled = false;
  return entry;
}

/**
 * 表单输入 + 旧行配置 → 官方连接器 `@deepseek-ai/dsh-mcp-manager/server` 的 `config` 对象。
 *
 * 与 `config.servers` 条目的两点差异（见官方 `@deepseek-ai/dsh-mcp-manager/server` schema）：
 *   1. 必须包含 `serverName`；
 *   2. 严禁包含 `enabled`（`enabled: z.never()`，启停由行本身的 `disabled` 控制）。
 */
export function inputToServerRowConfig(
  input: McpServerInput,
  previous: ManagerEntry = {},
  options: { supportsToolLoading?: boolean; supportsNativeOAuth?: boolean } = {}
): ManagerEntry {
  const prevWithoutSpecial = Object.fromEntries(
    Object.entries(previous).filter(([key]) => key !== "serverName" && key !== "enabled")
  );
  const entry = inputToManagerEntry(input, prevWithoutSpecial, options);
  delete entry.enabled;
  // dsh-mcp-manager 的 ServerEntrySchema 不含 catalogDescriptionMaxLength；仅在原行已显式写入时保留
  if (!("catalogDescriptionMaxLength" in prevWithoutSpecial)) {
    delete entry.catalogDescriptionMaxLength;
  }
  return {
    serverName: input.serverName,
    ...entry
  };
}

/** 把 `config.servers` 条目转换为 `@deepseek-ai/dsh-mcp-manager/server` 行配置（供 0.3.0+ 同步迁移到官方连接器）。 */
export function managerDictEntryToServerRowConfig(
  name: string,
  entry: ManagerEntry
): { name: string; config: ManagerEntry; enabled: boolean } {
  if (!SERVER_NAME_RE.test(name)) throw new Error("无效的 serverName：" + name);
  const enabled = managerEntryEnabled(entry);
  const cleaned: ManagerEntry = { serverName: name };
  for (const [key, value] of Object.entries(entry)) {
    if (key === "enabled" || key === "serverName") continue;
    if (value === undefined) continue;
    cleaned[key] = value;
  }
  assertNoOAuthHeaderConflict(cleaned, name);
  return { name, config: cleaned, enabled };
}

/** 把独立 `@deepseek-ai/dsh-mcp-client` 行转换为 `@deepseek-ai/dsh-mcp-manager/server` 行配置（0.3.0+ 一步迁移到官方连接器）。 */
export function clientRowToServerRowConfig(
  row: PatchRow,
  options: { supportsToolLoading?: boolean; supportsNativeOAuth?: boolean } = {}
): { name: string; config: ManagerEntry; enabled: boolean } {
  const { name, entry } = clientRowToManagerEntry(row, options);
  return managerDictEntryToServerRowConfig(name, entry);
}

/** 官方连接器 `server-row` 的 YAML 原文（以 `serverName` 开头，不含禁止键 `enabled`）。 */
export function serverRowEntryText(name: string, config: ManagerEntry): string {
  const cleaned: ManagerEntry = { serverName: name };
  for (const [key, value] of Object.entries(config)) {
    if (key === "serverName" || key === "enabled" || value === undefined) continue;
    cleaned[key] = value;
  }
  return stringify(cleaned, { indent: 2, lineWidth: 0 });
}

/** 解析官方连接器 `server-row` 原文 YAML（支持裸 config 映射，也兼容单键 `serverName: { ... }` 写法）。 */
export function parseServerRowEntryText(text: string): { name: string; config: ManagerEntry } {
  const doc = parseDocument(text, { logLevel: "silent" });
  const problem = doc.errors[0] ?? doc.warnings[0];
  if (problem !== undefined) throw new Error("原文解析失败：" + String(problem.message ?? problem));
  const value = asRecord(doc.toJS());
  if (value === undefined) throw new Error("原文必须是 YAML 映射对象");
  let name = "";
  let config: ManagerEntry;
  if (typeof value.serverName === "string") {
    name = value.serverName.trim();
    config = { ...value };
  } else {
    const keys = Object.keys(value);
    const nested = keys.length === 1 ? asRecord(value[keys[0]]) : undefined;
    if (nested === undefined) throw new Error("原文必须包含 serverName 字段");
    name = typeof nested.serverName === "string" && nested.serverName.trim() !== "" ? nested.serverName.trim() : keys[0];
    config = { ...nested };
  }
  if (!SERVER_NAME_RE.test(name)) throw new Error("服务器名只能包含 1-32 位字母、数字、下划线或连字符");
  if ("enabled" in config) {
    throw new Error("官方连接器 server 行不允许配置 enabled 字段，请使用列表开关启停");
  }
  config.serverName = name;
  assertNoOAuthHeaderConflict(config, name);
  return { name, config };
}

/**
 * 把一条独立的 `@deepseek-ai/dsh-mcp-client` 行转换为 `dsh-mcp-manager` 的 `config.servers` 条目（Issue #106 一键迁移）。
 * 含无法自动转换的 `!!js` 表达式（如 disabled 表达式或任意 JS 逻辑）会明确拒绝并说明原因。
 */
export function clientRowToManagerEntry(
  row: PatchRow,
  options: { supportsToolLoading?: boolean; supportsNativeOAuth?: boolean } = {}
): { name: string; entry: ManagerEntry } {
  if (isJsExprValue(row.disabled)) {
    throw new Error("该行的 disabled 是 !!js 表达式，无法自动迁移到 dsh-mcp-manager");
  }
  const config = configFromPatchRow(row);
  if (config === undefined) throw new Error("无效的 dsh-mcp-client 配置行");
  const name = typeof config.serverName === "string" ? config.serverName : "";
  if (!SERVER_NAME_RE.test(name)) throw new Error("无效的 serverName：" + name);
  const transport = config.transport === "streamable-http" ? "streamable-http" : config.transport === "stdio" ? "stdio" : undefined;
  if (transport === undefined) throw new Error("不支持的 transport：" + String(config.transport));

  const convertValue = (val: unknown, label: string): string => {
    if (isJsExprValue(val)) {
      const display = formatWireScalar(val);
      throw new Error(label + ' 使用了 !!js 环境变量写法（' + display + "），dsh-mcp-manager 只支持普通字符串或 ${credential:REF} 凭据模板，请先替换为 ${credential:名称} 后再迁移");
    }
    return typeof val === "string" ? val : "";
  };

  const entry: ManagerEntry = { transport };
  if (!rowEnabled(row)) entry.enabled = false;

  if (transport === "stdio") {
    const command = convertValue(config.command, "command");
    if (command === "") throw new Error("stdio 服务器缺少 command");
    entry.command = command;
    if (Array.isArray(config.args) && config.args.length > 0) {
      entry.args = config.args.map((arg, i) => convertValue(arg, "args[" + i + "]"));
    }
    const envRaw = asRecord(config.env);
    if (envRaw !== undefined && Object.keys(envRaw).length > 0) {
      const env: Record<string, string> = {};
      for (const [k, v] of Object.entries(envRaw)) env[k] = convertValue(v, "env." + k);
      entry.env = env;
    }
    const cwd = convertValue(config.cwd, "cwd");
    if (cwd !== "") entry.cwd = cwd;
  } else {
    const url = convertValue(config.url, "url");
    if (url === "") throw new Error("streamable-http 服务器缺少 url");
    entry.url = url;
    const headersRaw = asRecord(config.headers);
    if (headersRaw !== undefined && Object.keys(headersRaw).length > 0) {
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(headersRaw)) headers[k] = convertValue(v, "headers." + k);
      entry.headers = headers;
    }
    const oauth = normalizeOAuthConfig(config.oauth);
    if (oauth !== undefined) {
      if (options.supportsNativeOAuth === false) {
        throw new Error("当前宿主的 dsh-mcp-manager 不支持原生 oauth（需 DSH 0.2.3+）");
      }
      entry.oauth = oauth;
    }
    assertNoOAuthHeaderConflict(entry, name);
  }

  if (typeof config.toolCallTimeoutMs === "number" && config.toolCallTimeoutMs !== DEFAULT_TOOL_CALL_TIMEOUT_MS) {
    entry.toolCallTimeoutMs = config.toolCallTimeoutMs;
  }
  if (typeof config.startupTimeoutMs === "number" && Number.isFinite(config.startupTimeoutMs) && config.startupTimeoutMs >= 1) {
    entry.startupTimeoutMs = config.startupTimeoutMs;
  }
  if (typeof config.closeTimeoutMs === "number" && Number.isFinite(config.closeTimeoutMs) && config.closeTimeoutMs >= 1) {
    entry.closeTimeoutMs = config.closeTimeoutMs;
  }
  const reconnect = asRecord(config.reconnect);
  if (reconnect !== undefined) {
    const norm = {
      enabled: typeof reconnect.enabled === "boolean" ? reconnect.enabled : DEFAULT_RECONNECT.enabled,
      initialDelayMs: typeof reconnect.initialDelayMs === "number" ? reconnect.initialDelayMs : DEFAULT_RECONNECT.initialDelayMs,
      maxDelayMs: typeof reconnect.maxDelayMs === "number" ? reconnect.maxDelayMs : DEFAULT_RECONNECT.maxDelayMs,
      maxAttempts: typeof reconnect.maxAttempts === "number" ? reconnect.maxAttempts : DEFAULT_RECONNECT.maxAttempts
    };
    if (!isDefaultReconnect(norm)) entry.reconnect = norm;
  }
  if (config.toolLoading === "on-demand") {
    if (options.supportsToolLoading === false) {
      throw new Error("当前宿主的 dsh-mcp-manager 不支持 toolLoading（需 DSH 0.2.3+）");
    }
    entry.toolLoading = "on-demand";
  }
  return { name, entry };
}

/** 原文编辑的文本：只含这一台服务器的 `名字: 配置` 映射。 */
export function managerEntryText(name: string, entry: ManagerEntry): string {
  return stringify({ [name]: entry }, { indent: 2, lineWidth: 0 });
}

/** 解析原文编辑提交的文本；字段合法性校验 + oauth/Authorization 冲突拦截。 */
export function parseManagerEntryText(text: string): { name: string; entry: ManagerEntry } {
  const doc = parseDocument(text, { logLevel: "silent" });
  const problem = doc.errors[0] ?? doc.warnings[0];
  if (problem !== undefined) throw new Error("原文解析失败：" + String(problem.message ?? problem));
  const value = asRecord(doc.toJS());
  const names = value === undefined ? [] : Object.keys(value);
  if (value === undefined || names.length !== 1) throw new Error("原文必须是恰好一个「服务器名: 配置」映射");
  const name = names[0];
  if (!SERVER_NAME_RE.test(name)) throw new Error("服务器名只能包含 1-32 位字母、数字、下划线或连字符");
  const entry = asRecord(value[name]);
  if (entry === undefined) throw new Error('服务器 "' + name + '" 的配置必须是映射');
  assertNoOAuthHeaderConflict(entry, name);
  return { name, entry };
}

/** manager.probe() 的结果 → 面板「测试连接」的结果形状。 */
export function probeResultOf(result: any): McpProbeResult {
  if (result?.ok === true) {
    const names: unknown[] = Array.isArray(result.toolNames) ? result.toolNames : [];
    return { ok: true, tools: names.filter((name): name is string => typeof name === "string").map((name) => ({ name })) };
  }
  const stage = typeof result?.stage === "string" ? result.stage + "：" : "";
  return { ok: false, tools: [], error: stage + String(result?.message ?? "测试失败") };
}
