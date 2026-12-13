/**
 * dsh-skill-mcp-panel —— skillMcpPanel Typert wire manifest。
 *
 * 与 src/client.ts 的 CONTRIBUTION 保持 1:1 严格对齐（由 test-client-contribution.mjs 守卫）。
 */
import { z } from "zod";
import { strictCodec } from "../codec.js";
import { mcpOAuthConfigSchema, mcpServerInputSchema } from "./model.js";
/**
 * 网关边界用的宽松 payload schema：只要求能拿到一个 JSON 值，字段校验全部交给
 * handler（各自 parse 一次严格 schema，返回可读的中文错误）。
 */
const boundaryPayloadSchema = z.unknown();
const fiberPhaseSchema = z.enum(["pending", "loading", "active", "failed", "unloading"]).nullable();
const serverSourceSchema = z.enum(["client", "manager"]);
const managerKindSchema = z.enum(["server-row", "servers-map", "registered"]);
const patchLayerSchema = z.enum(["profile", "home"]);
const toolLoadingSchema = z.enum(["eager", "on-demand"]);
const reconnectViewSchema = z.object({
    enabled: z.boolean(),
    initialDelayMs: z.number(),
    maxDelayMs: z.number(),
    maxAttempts: z.number()
});
export const mcpRuntimeStatusSchema = z.object({
    state: z.enum([
        "connected",
        "connecting",
        "reconnecting",
        "waiting-credentials",
        "waiting-authorization",
        "disabled",
        "failed",
        "closed",
        "unknown"
    ]),
    reason: z.string().optional(),
    lastError: z.string().optional(),
    attempt: z.number().int().nonnegative().optional(),
    maxAttempts: z.number().int().nonnegative().optional(),
    nextRetryAtMs: z.number().optional(),
    connectedAt: z.number().optional()
});
export const mcpServerOAuthSummarySchema = z.object({
    mode: z.enum(["native", "legacy"]).optional(),
    connected: z.boolean(),
    credentialKey: z.string().optional(),
    clientId: z.string().optional(),
    scope: z.string().optional(),
    expiresAt: z.number().nullable().optional(),
    expired: z.boolean().optional(),
    needsReauth: z.boolean().optional(),
    authorizationReason: z.string().optional(),
    attemptPhase: z.string().optional(),
    authorizationUrl: z.string().optional(),
    refreshError: z.string().optional(),
    canRefresh: z.boolean().optional(),
    canMigrateToNative: z.boolean().optional(),
    updatedAt: z.number().optional()
});
export const mcpServerViewSchema = z.object({
    source: serverSourceSchema.default("client"),
    managerKind: managerKindSchema.optional(),
    inherited: z.boolean().optional(),
    layer: patchLayerSchema.optional(),
    readOnly: z.boolean().optional(),
    registeredByPlugin: z.boolean().optional(),
    serverName: z.string(),
    transport: z.enum(["stdio", "streamable-http", "unknown"]),
    enabled: z.boolean(),
    /** `disabled` 是 !!js 表达式：开关由宿主求值，界面应禁用开关并说明原因。 */
    disabledExpr: z.boolean().default(false),
    entryId: z.string().optional(),
    command: z.string().optional(),
    args: z.array(z.string()).optional(),
    envKeys: z.array(z.string()),
    cwd: z.string().optional(),
    url: z.string().optional(),
    headerKeys: z.array(z.string()),
    toolCallTimeoutMs: z.number(),
    failOnStartupError: z.boolean(),
    expandTemplates: z.boolean().optional(),
    toolLoading: toolLoadingSchema.optional(),
    catalogDescriptionMaxLength: z.number().int().min(4).optional(),
    loaderToolName: z.string().optional(),
    oauthConfig: mcpOAuthConfigSchema.optional(),
    reconnect: reconnectViewSchema,
    managed: z.boolean().default(true),
    /** 历史字段。保留可选避免旧客户端解析失败。 */
    orphan: z.boolean().optional(),
    fiberPhase: fiberPhaseSchema,
    runtimeStatus: mcpRuntimeStatusSchema.optional(),
    toolCount: z.number().int().nonnegative(),
    oauth: mcpServerOAuthSummarySchema.optional()
});
export const mcpCapabilitiesSchema = z.object({
    hasManager: z.boolean(),
    managerWritable: z.boolean(),
    managerSupportsServerRows: z.boolean().optional(),
    managerSupportsToolLoading: z.boolean(),
    managerSupportsNativeOAuth: z.boolean(),
    clientSupportsNativeOAuth: z.boolean(),
    defaultCreateTarget: serverSourceSchema
});
export const mcpListResultSchema = z.object({
    servers: z.array(mcpServerViewSchema),
    /** 历史字段。全部 MCP 行都在 servers 里，这里始终是空数组。 */
    externalServers: z.array(mcpServerViewSchema),
    patch: z.object({
        path: z.string(),
        ok: z.boolean(),
        error: z.string().nullable(),
        foreign: z.array(z.object({
            id: z.string().optional(),
            name: z.string().optional(),
            managed: z.boolean()
        }))
    }),
    homePatch: z
        .object({
        path: z.string(),
        exists: z.boolean(),
        ok: z.boolean(),
        error: z.string().nullable()
    })
        .optional(),
    capabilities: mcpCapabilitiesSchema.optional()
});
/** 把受管块里的外来顶层行搬到块外（#46 后续）：返回搬走的条数。 */
export const mcpEvacuateResultSchema = z.object({
    moved: z.number().int().nonnegative()
});
export const mcpSavePayloadSchema = z.object({
    input: mcpServerInputSchema,
    previousServerName: z.string().optional(),
    /** 被编辑行的 entryId：serverName 重复时用它唯一定位（手写行可能没有 id）。 */
    previousEntryId: z.string().optional(),
    previousSource: serverSourceSchema.optional(),
    previousLayer: patchLayerSchema.optional(),
    /** 新建时目标存储位置：省略时按宿主能力/兼容默认决定。 */
    targetSource: serverSourceSchema.optional(),
    enabled: z.boolean().default(true)
});
export const mcpSaveResultSchema = z.object({
    server: mcpServerViewSchema,
    reconciled: z.boolean()
});
/** 读出一条 MCP 行的原文（字节与 cordis.patch.yml 中该 entry 一致，或 manager 的单映射 YAML）。 */
export const mcpRawReadPayloadSchema = z.object({
    serverName: z.string(),
    entryId: z.string().optional(),
    source: serverSourceSchema.optional(),
    layer: patchLayerSchema.optional()
});
export const mcpRawReadResultSchema = z.object({
    serverName: z.string(),
    entryId: z.string().optional(),
    source: serverSourceSchema.optional(),
    layer: patchLayerSchema.optional(),
    text: z.string()
});
/** 用原文替换同一条 MCP 行。 */
export const mcpRawWritePayloadSchema = z.object({
    serverName: z.string(),
    entryId: z.string().optional(),
    source: serverSourceSchema.optional(),
    layer: patchLayerSchema.optional(),
    text: z.string()
});
export const mcpRemovePayloadSchema = z.object({
    serverName: z.string(),
    entryId: z.string().optional(),
    source: serverSourceSchema.optional(),
    layer: patchLayerSchema.optional()
});
export const mcpRemoveResultSchema = z.object({
    ok: z.boolean()
});
export const mcpSetEnabledPayloadSchema = z.object({
    serverName: z.string(),
    entryId: z.string().optional(),
    source: serverSourceSchema.optional(),
    layer: patchLayerSchema.optional(),
    enabled: z.boolean()
});
export const mcpRestartPayloadSchema = z.object({
    serverName: z.string(),
    entryId: z.string().optional(),
    source: serverSourceSchema.optional(),
    layer: patchLayerSchema.optional()
});
export const mcpRestartResultSchema = z.object({
    ok: z.boolean(),
    server: mcpServerViewSchema.optional()
});
export const mcpMigratePayloadSchema = z.object({
    action: z.enum(["to-manager", "all-to-manager", "to-server-row", "all-to-server-row", "oauth-to-native"]),
    serverName: z.string().optional(),
    entryId: z.string().optional(),
    source: serverSourceSchema.optional(),
    layer: patchLayerSchema.optional()
});
export const mcpMigrateResultSchema = z.object({
    ok: z.boolean(),
    server: mcpServerViewSchema.optional(),
    message: z.string().optional(),
    migrated: z.array(z.string()).optional(),
    failed: z
        .array(z.object({
        serverName: z.string(),
        layer: patchLayerSchema.optional(),
        entryId: z.string().optional(),
        error: z.string()
    }))
        .optional()
});
export const mcpTestPayloadSchema = z.union([
    mcpServerInputSchema,
    z.object({
        serverName: z.string(),
        entryId: z.string().optional(),
        source: serverSourceSchema.optional(),
        layer: patchLayerSchema.optional()
    })
]);
const mcpToolSchema = z.object({
    name: z.string(),
    description: z.string().optional()
});
export const mcpTestResultSchema = z.object({
    ok: z.boolean(),
    tools: z.array(mcpToolSchema),
    error: z.string().optional()
});
/** 单工具禁用（Issue #44 / #105）：按服务器列出工具、读写禁用列表。 */
export const mcpToolsPayloadSchema = z.object({
    serverName: z.string(),
    source: serverSourceSchema.optional(),
    layer: patchLayerSchema.optional(),
    entryId: z.string().optional()
});
export const mcpToolsResultSchema = z.object({
    serverName: z.string(),
    tools: z.array(z.object({
        name: z.string(),
        description: z.string().optional()
    })),
    disabled: z.array(z.string()),
    connected: z.boolean(),
    toolLoading: toolLoadingSchema.optional(),
    loaderToolName: z.string().optional(),
    loaderDisabled: z.boolean().optional()
});
export const mcpToolFilterPayloadSchema = z.object({
    deny: z.array(z.string()).optional(),
    scopeKind: z.enum(["global", "workspace", "session", "subagent"]).optional(),
    scopeKey: z.string().optional(),
    allow: z.array(z.string()).optional(),
    workspaces: z.record(z.string(), z.array(z.string())).optional(),
    roles: z
        .object({
        subagentAllow: z.array(z.string()).optional(),
        subagentDeny: z.array(z.string()).optional()
    })
        .optional()
});
export const mcpToolFilterResultSchema = z.object({
    deny: z.array(z.string()),
    applied: z.number().int().nonnegative(),
    workspaces: z.record(z.string(), z.array(z.string())).optional(),
    roles: z
        .object({
        subagentAllow: z.array(z.string()),
        subagentDeny: z.array(z.string())
    })
        .optional(),
    sessionOverrides: z
        .record(z.string(), z.object({
        deny: z.array(z.string()),
        allow: z.array(z.string())
    }))
        .optional()
});
/** MCP 服务器分组（Issue #55，存于 mcp-groups.json，不改 cordis.patch.yml）。 */
export const mcpGroupRowSchema = z.object({
    id: z.string(),
    name: z.string(),
    servers: z.array(z.string())
});
export const mcpGroupsResultSchema = z.object({
    groups: z.array(mcpGroupRowSchema)
});
export const mcpGroupSavePayloadSchema = z.object({
    id: z.string().optional(),
    name: z.string().min(1),
    servers: z.array(z.string()).optional()
});
export const mcpGroupDeletePayloadSchema = z.object({
    id: z.string().min(1)
});
/** MCP OAuth 登录（Issue #45 / #80 / #104）：开始 / 轮询 / 取消 / 状态 / 刷新 / 断开。 */
export const mcpOAuthStartPayloadSchema = z.object({
    serverName: z.string(),
    entryId: z.string().optional(),
    source: serverSourceSchema.optional(),
    layer: patchLayerSchema.optional(),
    scope: z.string().optional(),
    clientId: z.string().optional(),
    timeoutSeconds: z.number().optional()
});
export const mcpOAuthStartResultSchema = z.object({
    flowId: z.string(),
    authUrl: z.string(),
    redirectUri: z.string(),
    expiresInSeconds: z.number(),
    mode: z.enum(["native", "legacy"]).optional(),
    phase: z.string().optional()
});
export const mcpOAuthPollPayloadSchema = z.object({ flowId: z.string() });
export const mcpOAuthPollResultSchema = z.object({
    status: z.enum(["pending", "done", "failed", "cancelled"]),
    phase: z.string().optional(),
    authUrl: z.string().optional(),
    serverName: z.string(),
    error: z.string().optional(),
    expiresAt: z.number().nullable().optional(),
    header: z.string().optional()
});
export const mcpOAuthCancelPayloadSchema = z.object({ flowId: z.string() });
export const mcpOAuthCancelResultSchema = z.object({ cancelled: z.boolean() });
export const mcpOAuthServerPayloadSchema = z.object({
    serverName: z.string(),
    entryId: z.string().optional(),
    source: serverSourceSchema.optional(),
    layer: patchLayerSchema.optional()
});
export const mcpOAuthStatusResultSchema = z.object({
    mode: z.enum(["native", "legacy"]).optional(),
    connected: z.boolean(),
    headerReady: z.boolean(),
    credentialKey: z.string().optional(),
    expiresAt: z.number().nullable(),
    expired: z.boolean(),
    needsReauth: z.boolean().optional(),
    authorizationReason: z.string().optional(),
    refreshError: z.string().optional(),
    canRefresh: z.boolean().optional(),
    canMigrateToNative: z.boolean().optional(),
    updatedAt: z.number().optional()
});
export const mcpOAuthRefreshResultSchema = z.object({
    ok: z.boolean(),
    serverName: z.string(),
    expiresAt: z.number().nullable().optional(),
    syncedFromDisk: z.boolean().optional(),
    needsReauth: z.boolean().optional(),
    error: z.string().optional()
});
export const mcpOAuthDisconnectResultSchema = z.object({
    disconnected: z.boolean(),
    serverName: z.string()
});
export const MCP_MANIFEST = {
    package: "dsh-skill-mcp-panel",
    face: "host",
    schemas: [],
    invocations: [
        {
            id: "dsh-skill-mcp-panel#skillMcpPanel/list",
            service: "skillMcpPanel",
            namespace: "skillMcpPanel",
            method: "list",
            invocation: { kind: "direct" },
            parameters: [],
            result: strictCodec("dsh-skill-mcp-panel#McpListResult", mcpListResultSchema)
        },
        {
            id: "dsh-skill-mcp-panel#skillMcpPanel/save",
            service: "skillMcpPanel",
            namespace: "skillMcpPanel",
            method: "save",
            invocation: { kind: "direct" },
            parameters: [
                { name: "payload", wire: "payload", source: "json", codec: strictCodec("dsh-skill-mcp-panel#McpSavePayload", boundaryPayloadSchema) }
            ],
            result: strictCodec("dsh-skill-mcp-panel#McpSaveResult", mcpSaveResultSchema)
        },
        {
            id: "dsh-skill-mcp-panel#skillMcpPanel/removeServer",
            service: "skillMcpPanel",
            namespace: "skillMcpPanel",
            method: "removeServer",
            invocation: { kind: "direct" },
            parameters: [
                { name: "payload", wire: "payload", source: "json", codec: strictCodec("dsh-skill-mcp-panel#McpRemovePayload", boundaryPayloadSchema) }
            ],
            result: strictCodec("dsh-skill-mcp-panel#McpRemoveResult", mcpRemoveResultSchema)
        },
        {
            id: "dsh-skill-mcp-panel#skillMcpPanel/setEnabled",
            service: "skillMcpPanel",
            namespace: "skillMcpPanel",
            method: "setEnabled",
            invocation: { kind: "direct" },
            parameters: [
                { name: "payload", wire: "payload", source: "json", codec: strictCodec("dsh-skill-mcp-panel#McpSetEnabledPayload", boundaryPayloadSchema) }
            ],
            result: strictCodec("dsh-skill-mcp-panel#McpSaveResult", mcpSaveResultSchema)
        },
        {
            id: "dsh-skill-mcp-panel#skillMcpPanel/restart",
            service: "skillMcpPanel",
            namespace: "skillMcpPanel",
            method: "restart",
            invocation: { kind: "direct" },
            parameters: [
                { name: "payload", wire: "payload", source: "json", codec: strictCodec("dsh-skill-mcp-panel#McpRestartPayload", boundaryPayloadSchema) }
            ],
            result: strictCodec("dsh-skill-mcp-panel#McpRestartResult", mcpRestartResultSchema)
        },
        {
            id: "dsh-skill-mcp-panel#skillMcpPanel/migrate",
            service: "skillMcpPanel",
            namespace: "skillMcpPanel",
            method: "migrate",
            invocation: { kind: "direct" },
            parameters: [
                { name: "payload", wire: "payload", source: "json", codec: strictCodec("dsh-skill-mcp-panel#McpMigratePayload", boundaryPayloadSchema) }
            ],
            result: strictCodec("dsh-skill-mcp-panel#McpMigrateResult", mcpMigrateResultSchema)
        },
        {
            id: "dsh-skill-mcp-panel#skillMcpPanel/readRaw",
            service: "skillMcpPanel",
            namespace: "skillMcpPanel",
            method: "readRaw",
            invocation: { kind: "direct" },
            parameters: [
                { name: "payload", wire: "payload", source: "json", codec: strictCodec("dsh-skill-mcp-panel#McpRawReadPayload", boundaryPayloadSchema) }
            ],
            result: strictCodec("dsh-skill-mcp-panel#McpRawReadResult", mcpRawReadResultSchema)
        },
        {
            id: "dsh-skill-mcp-panel#skillMcpPanel/writeRaw",
            service: "skillMcpPanel",
            namespace: "skillMcpPanel",
            method: "writeRaw",
            invocation: { kind: "direct" },
            parameters: [
                { name: "payload", wire: "payload", source: "json", codec: strictCodec("dsh-skill-mcp-panel#McpRawWritePayload", boundaryPayloadSchema) }
            ],
            result: strictCodec("dsh-skill-mcp-panel#McpSaveResult", mcpSaveResultSchema)
        },
        {
            id: "dsh-skill-mcp-panel#skillMcpPanel/test",
            service: "skillMcpPanel",
            namespace: "skillMcpPanel",
            method: "test",
            invocation: { kind: "direct" },
            parameters: [
                { name: "payload", wire: "payload", source: "json", codec: strictCodec("dsh-skill-mcp-panel#McpTestPayload", boundaryPayloadSchema) }
            ],
            result: strictCodec("dsh-skill-mcp-panel#McpTestResult", mcpTestResultSchema)
        },
        {
            id: "dsh-skill-mcp-panel#skillMcpPanel/reload",
            service: "skillMcpPanel",
            namespace: "skillMcpPanel",
            method: "reload",
            invocation: { kind: "direct" },
            parameters: [],
            result: strictCodec("dsh-skill-mcp-panel#McpListResult", mcpListResultSchema)
        },
        {
            id: "dsh-skill-mcp-panel#skillMcpPanel/listTools",
            service: "skillMcpPanel",
            namespace: "skillMcpPanel",
            method: "listTools",
            invocation: { kind: "direct" },
            parameters: [
                { name: "payload", wire: "payload", source: "json", codec: strictCodec("dsh-skill-mcp-panel#McpToolsPayload", boundaryPayloadSchema) }
            ],
            result: strictCodec("dsh-skill-mcp-panel#McpToolsResult", mcpToolsResultSchema)
        },
        {
            id: "dsh-skill-mcp-panel#skillMcpPanel/getToolFilter",
            service: "skillMcpPanel",
            namespace: "skillMcpPanel",
            method: "getToolFilter",
            invocation: { kind: "direct" },
            parameters: [],
            result: strictCodec("dsh-skill-mcp-panel#McpToolFilterResult", mcpToolFilterResultSchema)
        },
        {
            id: "dsh-skill-mcp-panel#skillMcpPanel/setToolFilter",
            service: "skillMcpPanel",
            namespace: "skillMcpPanel",
            method: "setToolFilter",
            invocation: { kind: "direct" },
            parameters: [
                { name: "payload", wire: "payload", source: "json", codec: strictCodec("dsh-skill-mcp-panel#McpToolFilterPayload", boundaryPayloadSchema) }
            ],
            result: strictCodec("dsh-skill-mcp-panel#McpToolFilterResult", mcpToolFilterResultSchema)
        },
        {
            id: "dsh-skill-mcp-panel#skillMcpPanel/evacuateForeign",
            service: "skillMcpPanel",
            namespace: "skillMcpPanel",
            method: "evacuateForeign",
            invocation: { kind: "direct" },
            parameters: [],
            result: strictCodec("dsh-skill-mcp-panel#McpEvacuateResult", mcpEvacuateResultSchema)
        },
        {
            id: "dsh-skill-mcp-panel#skillMcpPanel/oauthStart",
            service: "skillMcpPanel",
            namespace: "skillMcpPanel",
            method: "oauthStart",
            invocation: { kind: "direct" },
            parameters: [
                { name: "payload", wire: "payload", source: "json", codec: strictCodec("dsh-skill-mcp-panel#McpOAuthStartPayload", boundaryPayloadSchema) }
            ],
            result: strictCodec("dsh-skill-mcp-panel#McpOAuthStartResult", mcpOAuthStartResultSchema)
        },
        {
            id: "dsh-skill-mcp-panel#skillMcpPanel/oauthPoll",
            service: "skillMcpPanel",
            namespace: "skillMcpPanel",
            method: "oauthPoll",
            invocation: { kind: "direct" },
            parameters: [
                { name: "payload", wire: "payload", source: "json", codec: strictCodec("dsh-skill-mcp-panel#McpOAuthPollPayload", boundaryPayloadSchema) }
            ],
            result: strictCodec("dsh-skill-mcp-panel#McpOAuthPollResult", mcpOAuthPollResultSchema)
        },
        {
            id: "dsh-skill-mcp-panel#skillMcpPanel/oauthCancel",
            service: "skillMcpPanel",
            namespace: "skillMcpPanel",
            method: "oauthCancel",
            invocation: { kind: "direct" },
            parameters: [
                { name: "payload", wire: "payload", source: "json", codec: strictCodec("dsh-skill-mcp-panel#McpOAuthCancelPayload", boundaryPayloadSchema) }
            ],
            result: strictCodec("dsh-skill-mcp-panel#McpOAuthCancelResult", mcpOAuthCancelResultSchema)
        },
        {
            id: "dsh-skill-mcp-panel#skillMcpPanel/oauthStatus",
            service: "skillMcpPanel",
            namespace: "skillMcpPanel",
            method: "oauthStatus",
            invocation: { kind: "direct" },
            parameters: [
                { name: "payload", wire: "payload", source: "json", codec: strictCodec("dsh-skill-mcp-panel#McpOAuthServerPayload", boundaryPayloadSchema) }
            ],
            result: strictCodec("dsh-skill-mcp-panel#McpOAuthStatusResult", mcpOAuthStatusResultSchema)
        },
        {
            id: "dsh-skill-mcp-panel#skillMcpPanel/oauthRefresh",
            service: "skillMcpPanel",
            namespace: "skillMcpPanel",
            method: "oauthRefresh",
            invocation: { kind: "direct" },
            parameters: [
                { name: "payload", wire: "payload", source: "json", codec: strictCodec("dsh-skill-mcp-panel#McpOAuthServerPayload", boundaryPayloadSchema) }
            ],
            result: strictCodec("dsh-skill-mcp-panel#McpOAuthRefreshResult", mcpOAuthRefreshResultSchema)
        },
        {
            id: "dsh-skill-mcp-panel#skillMcpPanel/oauthDisconnect",
            service: "skillMcpPanel",
            namespace: "skillMcpPanel",
            method: "oauthDisconnect",
            invocation: { kind: "direct" },
            parameters: [
                { name: "payload", wire: "payload", source: "json", codec: strictCodec("dsh-skill-mcp-panel#McpOAuthServerPayload", boundaryPayloadSchema) }
            ],
            result: strictCodec("dsh-skill-mcp-panel#McpOAuthDisconnectResult", mcpOAuthDisconnectResultSchema)
        },
        {
            id: "dsh-skill-mcp-panel#skillMcpPanel/listGroups",
            service: "skillMcpPanel",
            namespace: "skillMcpPanel",
            method: "listGroups",
            invocation: { kind: "direct" },
            parameters: [],
            result: strictCodec("dsh-skill-mcp-panel#McpGroupsResult", mcpGroupsResultSchema)
        },
        {
            id: "dsh-skill-mcp-panel#skillMcpPanel/saveGroup",
            service: "skillMcpPanel",
            namespace: "skillMcpPanel",
            method: "saveGroup",
            invocation: { kind: "direct" },
            parameters: [
                { name: "payload", wire: "payload", source: "json", codec: strictCodec("dsh-skill-mcp-panel#McpGroupSavePayload", boundaryPayloadSchema) }
            ],
            result: strictCodec("dsh-skill-mcp-panel#McpGroupsResult", mcpGroupsResultSchema)
        },
        {
            id: "dsh-skill-mcp-panel#skillMcpPanel/deleteGroup",
            service: "skillMcpPanel",
            namespace: "skillMcpPanel",
            method: "deleteGroup",
            invocation: { kind: "direct" },
            parameters: [
                { name: "payload", wire: "payload", source: "json", codec: strictCodec("dsh-skill-mcp-panel#McpGroupDeletePayload", boundaryPayloadSchema) }
            ],
            result: strictCodec("dsh-skill-mcp-panel#McpGroupsResult", mcpGroupsResultSchema)
        }
    ],
    model: { services: [], events: [], objects: [] }
};
