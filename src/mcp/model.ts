/**
 * dsh-skill-mcp-panel —— MCP 服务器配置模型（统一 client / manager / 0.2.3 原生能力）。
 *
 * env/headers 的 null 是编辑语义：
 *   string / JsExprValue = 覆盖该 key，null = 删除该 key，不出现 = 保留旧值。
 * oauth 的 null 同样是编辑语义：
 *   object = 启用/更新 DSH 0.2.3 原生 OAuth 块，null = 清除原生 OAuth 块，undefined = 保留旧值。
 */
import { z } from "zod";
import { MANAGED_ROW_ID_PREFIX, MCP_PLUGIN_NAME, isJsExprValue } from "../patch-editor.js";
import type { JsExprValue, PatchRow } from "../patch-editor.js";

export const SERVER_NAME_RE = /^[A-Za-z0-9_-]{1,32}$/;
export const DEFAULT_TOOL_CALL_TIMEOUT_MS = 60000;
export const DEFAULT_TOOL_LOADING = "eager" as const;
export const DEFAULT_CATALOG_DESCRIPTION_MAX_LENGTH = 160;
export const MIN_CATALOG_DESCRIPTION_MAX_LENGTH = 4;
export const DEFAULT_OAUTH_REQUEST_TIMEOUT_MS = 10000;
export const DEFAULT_OAUTH_AUTHORIZATION_TIMEOUT_MS = 600000;
export const DEFAULT_RECONNECT = {
  enabled: true,
  initialDelayMs: 500,
  maxDelayMs: 30000,
  maxAttempts: 10
} as const;

export type McpServerSource = "client" | "manager";
export type McpManagerKind = "server-row" | "servers-map" | "registered";
export type McpPatchLayer = "profile" | "home";
export type McpToolLoading = "eager" | "on-demand";

/**
 * 单个配置值：普通字符串，或 !!js 表达式节点。
 *
 * DSH 的 cordis 配置层会在装载时对 !!js 求值（宿主 @deepseek-ai/cordis-plugin-loader），
 * 这是官方文档给的环境变量写法。面板把这层标签完整保留：读出来是标记对象，
 * 写回时仍是 !!js，中间不会降级成字面量字符串。
 */
export type WireScalar = string | JsExprValue;

/** 进阶写法前缀：值以 "!!js " 开头即原样透传成 JS 表达式（不解析、不重写）。 */
export const JS_EXPR_PREFIX = "!!js";

const jsExprSchema = z.object({ __jsExpr: z.string() });
const wireScalarSchema = z.union([z.string(), jsExprSchema]);

/**
 * 面板 / CLI 的统一写法：值里写 `${NAME}` 就是「读环境变量 NAME」。
 *
 * DSH 的 cordis 配置层没有 ${VAR} 字符串插值，唯一的机制是 YAML 的 !!js 表达式，
 * 所以这里把直觉写法格式化成 `!!js` + 反引号模板（`${process.env.NAME}`）再落盘。
 * 正则字面量与 src/client.ts 的 MCP_ENV_REF_RE 必须一致：浏览器束只能 require
 * 外壳种子词，无法 import 宿主模块（由 test-mcp-naming.mjs 交叉校验）。
 */
export const ENV_REF_RE = /\$\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}/g;

/** 反向：`!!js` 模板里的 ${process.env.NAME} 收回成 ${NAME}，页面看到的还是直觉写法。 */
const ENV_REF_FROM_EXPRESSION_RE = /\$\{process\.env\.([A-Za-z_][A-Za-z0-9_]*)\}/g;

/** 把 ${NAME} 改写成 ${process.env.NAME}；其它 ${...} 原样保留（用户可写任意 JS）。 */
export function envRefsToExpression(text: string): string {
  return text.replace(ENV_REF_RE, (_match, name: string) => "${process.env." + name + "}");
}

/**
 * `!!js` 表达式收回展示写法：只有「单层反引号模板且带 ${...}」才收，
 * 复杂表达式（含嵌套反引号、不含引用的模板）仍旧显示 `!!js 原文`。
 */
export function expressionToDisplay(expression: string): string {
  const template = /^`([^`]*)`$/.exec(expression);
  if (template === null || !template[1].includes("${")) return expression;
  return template[1].replace(ENV_REF_FROM_EXPRESSION_RE, (_match, name: string) => "${" + name + "}");
}

/** 匹配 ${credential:REF} 凭据模板引用（#93）。 */
export const CREDENTIAL_REF_RE = /\$\{credential:([A-Za-z_][A-Za-z0-9_]*)\}/g;

/**
 * 文本形式 → wire 值，四种写法都认：
 *   1. `${NAME}` / `Bearer ${NAME}` —— 环境变量直觉写法，自动包成 !!js 模板字面量；
 *   2. `${credential:REF}` —— 凭据模板引用（expandTemplates 机制），保持纯字符串不包 !!js；
 *   3. 已经写好的反引号模板 —— 同样补 process.env，不动其余内容；
 *   4. `!!js <表达式>` —— 进阶逃生口，原样透传（不解析、不重写）。
 */
export function parseWireScalar(text: string): WireScalar {
  const raw = String(text);
  const trimmed = raw.trim();
  if (trimmed === JS_EXPR_PREFIX || trimmed.startsWith(JS_EXPR_PREFIX + " ")) {
    const expression = trimmed.slice(JS_EXPR_PREFIX.length).trim();
    return expression === "" ? raw : { __jsExpr: expression };
  }
  const isBacktickTemplate = trimmed.length > 1 && trimmed.startsWith("`") && trimmed.endsWith("`") && trimmed.includes("${");
  const hasEnvRef = new RegExp(ENV_REF_RE.source).test(raw) || raw.includes("${process.env.");
  if (!isBacktickTemplate && !hasEnvRef) return raw;
  if (trimmed.length > 1 && trimmed.startsWith("`") && trimmed.endsWith("`")) return { __jsExpr: envRefsToExpression(trimmed) };
  return { __jsExpr: "`" + envRefsToExpression(raw) + "`" };
}

/** wire 值 → 文本形式（页面回填、CLI 输出都用它）。 */
export function formatWireScalar(value: unknown): string {
  if (isJsExprValue(value)) {
    const display = expressionToDisplay(value.__jsExpr);
    return display === value.__jsExpr ? JS_EXPR_PREFIX + " " + value.__jsExpr : display;
  }
  return typeof value === "string" ? value : "";
}

/** 配置里的值 → wire 值（非法形状回退，坏行不炸整页）。 */
function asWireScalar(value: unknown, fallback: WireScalar = ""): WireScalar {
  if (typeof value === "string" || isJsExprValue(value)) return value;
  return fallback;
}

/** DSH 0.2.3 原生 OAuth 默认凭据键：`mcp-client/<serverName>`。 */
export function defaultCredentialKey(serverName: string): string {
  return "mcp-client/" + serverName;
}

/** DSH 0.2.3 on-demand 服务器的路由加载器工具名：`mcp__<serverName>__load_tools`。 */
export function loaderToolNameFor(serverName: string): string {
  return "mcp__" + serverName + "__load_tools";
}

/** DSH 0.2.3 原生 MCP OAuth 配置块 schema（Issue #104）。 */
export const mcpOAuthConfigSchema = z.object({
  credentialKey: z.string().regex(/^mcp-client\/.+/, "credentialKey 必须以 mcp-client/ 开头"),
  clientId: z.string().regex(/\S/, "clientId 不能为空白").optional(),
  scope: z.string().optional(),
  requestTimeoutMs: z.number().int().min(1).optional(),
  authorizationTimeoutMs: z.number().int().min(1).optional()
});

export type McpOAuthConfig = z.infer<typeof mcpOAuthConfigSchema>;

/** 检测 headers 映射中是否包含任意大小写的 Authorization 键（排除 null 删除标记）。 */
export function hasAuthorizationHeader(headers: unknown): boolean {
  if (headers === null || typeof headers !== "object" || Array.isArray(headers)) return false;
  for (const [key, value] of Object.entries(headers as Record<string, unknown>)) {
    if (key.toLowerCase() === "authorization" && value !== null && value !== undefined) return true;
  }
  return false;
}

/** 与 DSH 0.2.3 `hasOAuthWithAuthorizationHeader` 对齐：原生 oauth 与 Authorization 头互斥。 */
export function hasOAuthWithAuthorizationHeader(config: Record<string, unknown> | undefined): boolean {
  if (config === undefined || config === null) return false;
  if (config.oauth === undefined || config.oauth === null) return false;
  return hasAuthorizationHeader(config.headers);
}

/** 保存或写入前强拦截 oauth + Authorization 并存（Issue #104）。 */
export function assertNoOAuthHeaderConflict(config: Record<string, unknown> | undefined, label?: string): void {
  if (!hasOAuthWithAuthorizationHeader(config)) return;
  const prefix = label !== undefined && label !== "" ? label + "：" : "";
  throw new Error(
    prefix + "不能同时配置原生 oauth 与 Authorization 请求头（DSH 0.2.3 会拒绝加载此条目）。请移除 headers 中的 Authorization，或关闭原生 OAuth"
  );
}

/** 清理并规范化一个原生 OAuth 配置对象（省略空字符串与默认超时，保持 YAML 整洁）。 */
export function normalizeOAuthConfig(raw: unknown): McpOAuthConfig | undefined {
  if (raw === null || raw === undefined || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const src = raw as Record<string, unknown>;
  const credentialKey = typeof src.credentialKey === "string" ? src.credentialKey.trim() : "";
  if (!/^mcp-client\/.+/.test(credentialKey)) return undefined;
  const out: McpOAuthConfig = { credentialKey };
  if (typeof src.clientId === "string" && src.clientId.trim() !== "") out.clientId = src.clientId.trim();
  if (typeof src.scope === "string" && src.scope.trim() !== "") out.scope = src.scope.trim();
  if (typeof src.requestTimeoutMs === "number" && Number.isInteger(src.requestTimeoutMs) && src.requestTimeoutMs >= 1) {
    out.requestTimeoutMs = src.requestTimeoutMs;
  }
  if (typeof src.authorizationTimeoutMs === "number" && Number.isInteger(src.authorizationTimeoutMs) && src.authorizationTimeoutMs >= 1) {
    out.authorizationTimeoutMs = src.authorizationTimeoutMs;
  }
  return out;
}

/** 地址：普通字符串必须是合法 URL（允许含 ${credential:REF}）；!!js 表达式由宿主求值后自行负责。 */
const urlStringSchema = z.string().refine(
  (value) => z.string().url().safeParse(value.replace(CREDENTIAL_REF_RE, "cred_ref")).success,
  "服务器地址必须是合法 URL"
);
const urlSchema = z.union([urlStringSchema, jsExprSchema]);

/** 命令：普通字符串不能为空；!!js 表达式里写什么由用户决定。 */
const commandSchema = z.union([z.string().min(1, "命令不能为空"), jsExprSchema]);

/** 密钥表：值可以是字符串或 !!js 表达式，null 是编辑语义（删除该键）。 */
const secretMapSchema = z.record(z.string(), wireScalarSchema.nullable()).optional();
const serverNameSchema = z.string().regex(SERVER_NAME_RE, "serverName 只能包含 1-32 位字母、数字、下划线或连字符");
const toolLoadingSchema = z.enum(["eager", "on-demand"]).optional();
const catalogDescriptionMaxLengthSchema = z.number().int().min(MIN_CATALOG_DESCRIPTION_MAX_LENGTH, "摘要长度上限必须是大于等于 4 的整数").nullable().optional();
const reconnectSchema = z.object({
  enabled: z.boolean().default(DEFAULT_RECONNECT.enabled),
  initialDelayMs: z.number().int().min(1).default(DEFAULT_RECONNECT.initialDelayMs),
  maxDelayMs: z.number().int().min(1).default(DEFAULT_RECONNECT.maxDelayMs),
  maxAttempts: z.number().int().min(1).default(DEFAULT_RECONNECT.maxAttempts)
}).default({ ...DEFAULT_RECONNECT });

export const stdioServerSchema = z.object({
  serverName: serverNameSchema,
  transport: z.literal("stdio"),
  command: commandSchema,
  args: z.array(wireScalarSchema).default([]),
  env: secretMapSchema,
  cwd: wireScalarSchema.default(""),
  toolCallTimeoutMs: z.number().int().min(1).default(DEFAULT_TOOL_CALL_TIMEOUT_MS),
  failOnStartupError: z.boolean().default(false),
  expandTemplates: z.boolean().optional(),
  oauth: z.unknown().refine((v) => v === undefined || v === null, {
    message: "stdio 传输不支持 OAuth 配置（仅 streamable-http 支持）"
  }).optional(),
  toolLoading: toolLoadingSchema,
  catalogDescriptionMaxLength: catalogDescriptionMaxLengthSchema,
  reconnect: reconnectSchema
});

export const httpServerSchema = z.object({
  serverName: serverNameSchema,
  transport: z.literal("streamable-http"),
  url: urlSchema,
  headers: secretMapSchema,
  oauth: mcpOAuthConfigSchema.nullable().optional(),
  toolCallTimeoutMs: z.number().int().min(1).default(DEFAULT_TOOL_CALL_TIMEOUT_MS),
  failOnStartupError: z.boolean().default(false),
  expandTemplates: z.boolean().optional(),
  toolLoading: toolLoadingSchema,
  catalogDescriptionMaxLength: catalogDescriptionMaxLengthSchema,
  reconnect: reconnectSchema
});

export const mcpServerInputSchema = z.discriminatedUnion("transport", [stdioServerSchema, httpServerSchema]);

/**
 * 把 zod 的校验失败压成一行「字段：原因」。
 *
 * 网关边界（`codec.create().parse`）失败时宿主只回一句泛化的
 * `wire field "payload" failed boundary validation`，zod 的字段说明到不了前端，
 * 用户看到的就是天书（典型：名称里带空格）。所以字段校验放在 handler 里做，
 * 用这个函数生成可读错误，前端原样展示。
 */
export function describeSchemaError(error: unknown): string {
  const issues = (error as { issues?: unknown })?.issues;
  if (!Array.isArray(issues) || issues.length === 0) return String((error as { message?: unknown })?.message ?? error);
  return issues
    .map((issue: any) => {
      const path = Array.isArray(issue?.path) && issue.path.length > 0 ? issue.path.join(".") : "payload";
      return path + "：" + String(issue?.message ?? "无效");
    })
    .join("；");
}

export type McpServerInput = z.infer<typeof mcpServerInputSchema>;
export type McpTransport = McpServerInput["transport"];
export interface ReconnectConfig {
  enabled: boolean;
  initialDelayMs: number;
  maxDelayMs: number;
  maxAttempts: number;
}
export type SecretPatch = Record<string, WireScalar | null> | undefined;

/** 面板行 id ↔ serverName。 */
export function rowIdForServerName(serverName: string): string {
  return MANAGED_ROW_ID_PREFIX + serverName;
}

export function serverNameFromRowId(id: string | undefined): string | undefined {
  if (typeof id !== "string" || !id.startsWith(MANAGED_ROW_ID_PREFIX)) return undefined;
  const name = id.slice(MANAGED_ROW_ID_PREFIX.length);
  return SERVER_NAME_RE.test(name) ? name : undefined;
}

/**
 * 一条 MCP 行的 serverName。CLI、网关、面板用同一顺序：
 * 非空的 `config.serverName` 优先，没有时才退回 `panel-mcp-*` 的 id 后缀。
 * 反过来会让 list 印出的名字和 enable/disable/remove 对不上。
 */
export function serverNameOfRow(row: { id?: string; config?: { serverName?: unknown } } | undefined): string | undefined {
  const name = row?.config?.serverName;
  if (typeof name === "string" && name !== "") return name;
  return serverNameFromRowId(row?.id);
}

/** null = 删除，string = 覆盖；缺省 key 保留旧值。 */
export function mergeSecretPatch(previous: Record<string, WireScalar> | undefined, patch: SecretPatch): Record<string, WireScalar> {
  const merged: Record<string, WireScalar> = { ...(previous ?? {}) };
  for (const [key, value] of Object.entries(patch ?? {})) {
    if (value === null) delete merged[key];
    else merged[key] = value;
  }
  return merged;
}

function normalizeReconnect(input: McpServerInput): ReconnectConfig {
  return {
    enabled: input.reconnect.enabled,
    initialDelayMs: input.reconnect.initialDelayMs,
    maxDelayMs: input.reconnect.maxDelayMs,
    maxAttempts: input.reconnect.maxAttempts
  };
}

function hasCredentialRef(value: unknown): boolean {
  if (typeof value === "string") return new RegExp(CREDENTIAL_REF_RE.source).test(value);
  if (Array.isArray(value)) return value.some((item) => hasCredentialRef(item));
  if (value !== null && typeof value === "object" && !isJsExprValue(value)) {
    return Object.values(value as Record<string, unknown>).some((item) => hasCredentialRef(item));
  }
  return false;
}

function ensureInjectService(existing: unknown, service: string): unknown {
  if (Array.isArray(existing)) {
    return existing.includes(service) ? existing : [...existing, service];
  }
  if (typeof existing === "string" && existing !== "") {
    return existing === service ? [existing] : [existing, service];
  }
  if (existing !== null && typeof existing === "object") {
    const map = existing as Record<string, unknown>;
    return service in map ? map : { ...map, [service]: true };
  }
  return [service];
}

/** 面板输入 → 官方 @deepseek-ai/dsh-mcp-client 配置。 */
export function toOfficialConfig(input: McpServerInput): Record<string, unknown> {
  const common: Record<string, unknown> = {
    serverName: input.serverName,
    toolCallTimeoutMs: input.toolCallTimeoutMs,
    failOnStartupError: input.failOnStartupError,
    ...(input.expandTemplates === true ? { expandTemplates: true } : {}),
    // Issue #102：默认 eager 不落键，避免污染旧版本宿主或手工配置
    ...(input.toolLoading === "on-demand" ? { toolLoading: "on-demand" } : {}),
    ...(typeof input.catalogDescriptionMaxLength === "number"
      ? { catalogDescriptionMaxLength: input.catalogDescriptionMaxLength }
      : {}),
    reconnect: normalizeReconnect(input)
  };
  if (input.transport === "stdio") {
    const rawOAuth = (input as { oauth?: unknown }).oauth;
    if (rawOAuth !== undefined && rawOAuth !== null) {
      throw new Error("stdio 传输不支持 OAuth 配置（仅 streamable-http 支持）");
    }
    return {
      ...common,
      transport: "stdio",
      command: input.command,
      args: input.args,
      env: mergeSecretPatch({}, input.env),
      cwd: input.cwd
    };
  }
  const headers = mergeSecretPatch({}, input.headers);
  const oauth = input.oauth !== null && input.oauth !== undefined ? normalizeOAuthConfig(input.oauth) : undefined;
  const out: Record<string, unknown> = {
    ...common,
    transport: "streamable-http",
    url: input.url,
    headers,
    ...(oauth !== undefined ? { oauth } : {})
  };
  assertNoOAuthHeaderConflict(out, input.serverName);
  return out;
}

/** 面板输入 → cordis.patch.yml 行。 */
export function toPatchRow(input: McpServerInput, enabled = true): PatchRow {
  const config = toOfficialConfig(input);
  const needsCredentials = input.expandTemplates === true || hasCredentialRef(config) || config.oauth !== undefined;
  return {
    id: rowIdForServerName(input.serverName),
    name: MCP_PLUGIN_NAME,
    ...(enabled ? {} : { disabled: true }),
    ...(needsCredentials ? { inject: ["credentials"] } : {}),
    config
  };
}

/** 读取 patch 行中的 config（宽松，坏行返回 undefined）。 */
export function configFromPatchRow(row: PatchRow | undefined): Record<string, unknown> | undefined {
  if (row === undefined || row.name !== MCP_PLUGIN_NAME) return undefined;
  if (row.config === null || typeof row.config !== "object" || Array.isArray(row.config)) return undefined;
  return row.config as Record<string, unknown>;
}

export interface McpRuntimeStatusView {
  state:
    | "connected"
    | "connecting"
    | "reconnecting"
    | "waiting-credentials"
    | "waiting-authorization"
    | "disabled"
    | "failed"
    | "closed"
    | "unknown";
  reason?: string;
  lastError?: string;
  attempt?: number;
  maxAttempts?: number;
  nextRetryAtMs?: number;
  connectedAt?: number;
}

export interface McpServerView {
  source?: McpServerSource;
  managerKind?: McpManagerKind;
  inherited?: boolean;
  layer?: McpPatchLayer;
  readOnly?: boolean;
  registeredByPlugin?: boolean;
  serverName: string;
  transport: McpTransport | "unknown";
  enabled: boolean;
  /** `disabled` 是 `!!js` 表达式：开关由宿主求值，面板不能直接改，界面也不该给可点的开关。 */
  disabledExpr: boolean;
  entryId: string | undefined;
  // stdio
  command?: string;
  args?: string[];
  envKeys: string[];
  cwd?: string;
  // http
  url?: string;
  headerKeys: string[];
  toolCallTimeoutMs: number;
  failOnStartupError: boolean;
  expandTemplates?: boolean;
  toolLoading?: McpToolLoading;
  catalogDescriptionMaxLength?: number;
  loaderToolName?: string;
  oauthConfig?: McpOAuthConfig;
  reconnect: ReconnectConfig;
  runtimeStatus?: McpRuntimeStatusView;
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asStringArray(value: unknown): WireScalar[] {
  return Array.isArray(value) ? value.filter((item): item is WireScalar => typeof item === "string" || isJsExprValue(item)) : [];
}

function asNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function secretKeys(value: unknown): string[] {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return [];
  return Object.keys(value as Record<string, unknown>).filter((key) => typeof (value as Record<string, unknown>)[key] === "string" || isJsExprValue((value as Record<string, unknown>)[key]));
}

/**
 * 这一行在面板上算不算启用。
 * 缺省和 `disabled: false` 是启用；其它任何值都按停用展示：
 *   - `!!js` 由宿主求值，面板不知道结果，不能当成已启用；
 *   - `"true"` / `1` 这类手写值宿主多半也按真值处理，面板同样按停用显示，
 *     但绝不改写它们（表单保存原样保留）。
 */
export function rowEnabled(row: { disabled?: unknown } | undefined): boolean {
  const value = row?.disabled;
  return value === undefined || value === false;
}

/** patch 行 → 脱敏 view。密钥值不返回。 */
export function patchRowToView(row: PatchRow): McpServerView | undefined {
  const config = configFromPatchRow(row);
  if (config === undefined) return undefined;
  const serverName = asString(config.serverName);
  if (!SERVER_NAME_RE.test(serverName)) return undefined;
  const transport = config.transport === "streamable-http" ? "streamable-http" : config.transport === "stdio" ? "stdio" : "unknown";
  const reconnectRaw = config.reconnect !== null && typeof config.reconnect === "object" && !Array.isArray(config.reconnect) ? config.reconnect as Record<string, unknown> : {};
  const toolLoading: McpToolLoading = config.toolLoading === "on-demand" ? "on-demand" : "eager";
  const catalogDescriptionMaxLength =
    typeof config.catalogDescriptionMaxLength === "number" &&
    Number.isInteger(config.catalogDescriptionMaxLength) &&
    config.catalogDescriptionMaxLength >= MIN_CATALOG_DESCRIPTION_MAX_LENGTH
      ? config.catalogDescriptionMaxLength
      : undefined;
  const oauthConfig = transport === "streamable-http" ? normalizeOAuthConfig(config.oauth) : undefined;
  return {
    source: "client",
    serverName,
    transport,
    enabled: rowEnabled(row),
    disabledExpr: isJsExprValue(row.disabled),
    entryId: row.id,
    command: transport === "stdio" ? formatWireScalar(config.command) : undefined,
    args: transport === "stdio" ? asStringArray(config.args).map((item) => formatWireScalar(item)) : undefined,
    envKeys: transport === "stdio" ? secretKeys(config.env) : [],
    cwd: transport === "stdio" ? formatWireScalar(config.cwd) : undefined,
    url: transport === "streamable-http" ? formatWireScalar(config.url) : undefined,
    headerKeys: transport === "streamable-http" ? secretKeys(config.headers) : [],
    toolCallTimeoutMs: asNumber(config.toolCallTimeoutMs, DEFAULT_TOOL_CALL_TIMEOUT_MS),
    failOnStartupError: asBoolean(config.failOnStartupError, false),
    ...(config.expandTemplates === true ? { expandTemplates: true } : {}),
    toolLoading,
    ...(catalogDescriptionMaxLength !== undefined ? { catalogDescriptionMaxLength } : {}),
    ...(toolLoading === "on-demand" ? { loaderToolName: loaderToolNameFor(serverName) } : {}),
    ...(oauthConfig !== undefined ? { oauthConfig } : {}),
    reconnect: {
      enabled: asBoolean(reconnectRaw.enabled, DEFAULT_RECONNECT.enabled),
      initialDelayMs: asNumber(reconnectRaw.initialDelayMs, DEFAULT_RECONNECT.initialDelayMs),
      maxDelayMs: asNumber(reconnectRaw.maxDelayMs, DEFAULT_RECONNECT.maxDelayMs),
      maxAttempts: asNumber(reconnectRaw.maxAttempts, DEFAULT_RECONNECT.maxAttempts)
    }
  };
}

/** 在受管 + 外部行之间检测重复 serverName。返回重复名单。 */
export function duplicateServerNames(managedRows: PatchRow[], externalRows: PatchRow[]): string[] {
  const names = new Map<string, string[]>();
  const add = (rows: PatchRow[], owner: string) => {
    for (const row of rows) {
      const name = asString(row.config?.serverName);
      if (!SERVER_NAME_RE.test(name)) continue;
      const list = names.get(name) ?? [];
      list.push(owner);
      names.set(name, list);
    }
  };
  add(managedRows, "managed");
  add(externalRows, "external");
  return [...names.entries()].filter(([, owners]) => owners.length > 1).map(([name]) => name);
}

/** 从 patch 行读取完整输入（含 secret 值，仅供本机 test/编辑使用，不跨 RPC）。 */
export function inputFromPatchRow(row: PatchRow): McpServerInput {
  const config = configFromPatchRow(row) ?? {};
  const serverName = asString(config.serverName, serverNameFromRowId(row.id) ?? "");
  const toolLoading = config.toolLoading === "on-demand" ? ("on-demand" as const) : config.toolLoading === "eager" ? ("eager" as const) : undefined;
  const catalogDescriptionMaxLength =
    typeof config.catalogDescriptionMaxLength === "number" &&
    Number.isInteger(config.catalogDescriptionMaxLength) &&
    config.catalogDescriptionMaxLength >= MIN_CATALOG_DESCRIPTION_MAX_LENGTH
      ? config.catalogDescriptionMaxLength
      : undefined;
  const common = {
    serverName,
    toolCallTimeoutMs: asNumber(config.toolCallTimeoutMs, DEFAULT_TOOL_CALL_TIMEOUT_MS),
    failOnStartupError: asBoolean(config.failOnStartupError, false),
    ...(config.expandTemplates === true ? { expandTemplates: true } : {}),
    ...(toolLoading !== undefined ? { toolLoading } : {}),
    ...(catalogDescriptionMaxLength !== undefined ? { catalogDescriptionMaxLength } : {}),
    reconnect: {
      enabled: asBoolean((config.reconnect as any)?.enabled, DEFAULT_RECONNECT.enabled),
      initialDelayMs: asNumber((config.reconnect as any)?.initialDelayMs, DEFAULT_RECONNECT.initialDelayMs),
      maxDelayMs: asNumber((config.reconnect as any)?.maxDelayMs, DEFAULT_RECONNECT.maxDelayMs),
      maxAttempts: asNumber((config.reconnect as any)?.maxAttempts, DEFAULT_RECONNECT.maxAttempts)
    }
  };
  if (config.transport === "streamable-http") {
    const oauth = normalizeOAuthConfig(config.oauth);
    return mcpServerInputSchema.parse({
      ...common,
      transport: "streamable-http",
      url: asWireScalar(config.url),
      headers: config.headers as Record<string, WireScalar> | undefined,
      ...(oauth !== undefined ? { oauth } : {})
    });
  }
  return mcpServerInputSchema.parse({
    ...common,
    transport: "stdio",
    command: asWireScalar(config.command),
    args: asStringArray(config.args).map((item) => asWireScalar(item)),
    env: config.env as Record<string, WireScalar> | undefined,
    cwd: asWireScalar(config.cwd)
  });
}

/** 表单会写回的 config 键。其余键（如 maxInstructionBytes）在编辑时原样保留。 */
const MODELED_CONFIG_KEYS = new Set([
  "serverName",
  "transport",
  "command",
  "args",
  "env",
  "cwd",
  "url",
  "headers",
  "oauth",
  "toolCallTimeoutMs",
  "failOnStartupError",
  "expandTemplates",
  "toolLoading",
  "catalogDescriptionMaxLength",
  "reconnect"
]);

/**
 * 把编辑输入合并到旧 patch 行上。
 *
 * 保留输入中未出现的 secret key，也保留表单还没建模的 config / 顶层字段。
 * 手写 id（不是 `panel-mcp-<旧 serverName>`）保持不变，避免一次表单保存把行改名。
 * 面板自己按 serverName 生成的 id 仍随改名更新。
 */
export function applyServerEdit(previous: PatchRow | undefined, input: McpServerInput, enabled = true): PatchRow {
  if (previous === undefined) return toPatchRow(input, enabled);
  const oldConfig = configFromPatchRow(previous) ?? {};
  const oldEnv = oldConfig.env !== null && typeof oldConfig.env === "object" && !Array.isArray(oldConfig.env) ? oldConfig.env as Record<string, WireScalar> : undefined;
  const oldHeaders = oldConfig.headers !== null && typeof oldConfig.headers === "object" && !Array.isArray(oldConfig.headers) ? oldConfig.headers as Record<string, WireScalar> : undefined;
  const next = { ...input } as McpServerInput & {
    env?: Record<string, WireScalar | null>;
    headers?: Record<string, WireScalar | null>;
    oauth?: McpOAuthConfig | null;
  };
  if (next.transport === "stdio") next.env = mergeSecretPatch(oldEnv, next.env);
  if (next.transport === "streamable-http") {
    next.headers = mergeSecretPatch(oldHeaders, next.headers);
    if (next.oauth === undefined && oldConfig.oauth !== undefined) {
      const preservedOAuth = normalizeOAuthConfig(oldConfig.oauth);
      if (preservedOAuth !== undefined) next.oauth = preservedOAuth;
    }
  }
  // toolLoading / catalogDescriptionMaxLength：旧调用方未传（undefined）时保留原值；显式传 eager / null 则清除
  if (next.toolLoading === undefined && (oldConfig.toolLoading === "on-demand" || oldConfig.toolLoading === "eager")) {
    next.toolLoading = oldConfig.toolLoading;
  }
  if (
    next.catalogDescriptionMaxLength === undefined &&
    typeof oldConfig.catalogDescriptionMaxLength === "number" &&
    Number.isInteger(oldConfig.catalogDescriptionMaxLength) &&
    oldConfig.catalogDescriptionMaxLength >= MIN_CATALOG_DESCRIPTION_MAX_LENGTH
  ) {
    next.catalogDescriptionMaxLength = oldConfig.catalogDescriptionMaxLength;
  }
  const normalized = mcpServerInputSchema.parse(next);
  const row = toPatchRow(normalized, enabled);
  // disabled 不是表单字段：已有值（布尔 / !!js / 手写标量）一律原样保留。
  // 丢掉它会让这条服务器在表单保存后变回启用；!!js 表达式更会直接丢失。
  if (previous.disabled !== undefined) row.disabled = previous.disabled;
  const previousName = typeof oldConfig.serverName === "string" ? oldConfig.serverName : serverNameFromRowId(previous.id);
  if (typeof previous.id === "string" && previous.id !== rowIdForServerName(previousName ?? "")) row.id = previous.id;
  // 手写行可能本来就没有 id：不要借一次表单保存给它补一个 panel-mcp-* 的 id
  // （补了就从「用户自己的行」变成面板 id 的行，语义变了）。
  if (typeof previous.id !== "string") delete row.id;
  const config: Record<string, unknown> = { ...(row.config as Record<string, unknown>) };
  for (const [key, value] of Object.entries(oldConfig)) {
    if (!MODELED_CONFIG_KEYS.has(key)) config[key] = value;
  }
  row.config = config;
  assertNoOAuthHeaderConflict(config, normalized.serverName);
  for (const [key, value] of Object.entries(previous)) {
    if (key === "id" || key === "name" || key === "disabled" || key === "config" || key === "inject") continue;
    if (!(key in row)) row[key] = value;
  }
  if (previous.inject !== undefined) row.inject = previous.inject;
  else delete row.inject;
  if (config.expandTemplates === true || hasCredentialRef(config) || config.oauth !== undefined) {
    row.inject = ensureInjectService(row.inject, "credentials");
  }
  return row;
}
