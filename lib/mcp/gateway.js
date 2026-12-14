/**
 * dsh-skill-mcp-panel —— MCP 宿主统一网关（skillMcpPanel）。
 *
 * 编排三大子模块：
 *   - `ManagerSource`：官方 `@deepseek-ai/dsh-mcp-manager`（`config.servers` + 插件注册只读服 + 0.2.3 原生 OAuth）；
 *   - `ClientSource`：独立 `@deepseek-ai/dsh-mcp-client` 行（Profile 层 + `$DSH_HOME` 全局层，Issue #84）；
 *   - `McpOAuthService`：原生 / 兼容双轨 OAuth 状态机（单飞 poll、可取消、无全局泄漏，Issue #104）。
 */
import { TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol";
import { resolveDshHome } from "../host-paths.js";
import { emptyToolFilterPolicy, loadToolFilterPolicy, normalizeToolNames, normalizeWorkspaceKey, profileDirOf, saveToolFilterPolicy } from "../tool-filter.js";
import { deleteMcpGroup, loadMcpGroups, upsertMcpGroup } from "./groups.js";
import { loadOAuthStore } from "../oauth.js";
import { MCP_MANAGER_SERVER_PLUGIN_NAME, MCP_PLUGIN_NAME, isManagedRow } from "../patch-editor.js";
import { describeSchemaError, loaderToolNameFor, normalizeOAuthConfig, rowEnabled, serverNameOfRow } from "./model.js";
import { clientRowToManagerEntry, clientRowToServerRowConfig } from "./manager-model.js";
import { ClientSource } from "./client-source.js";
import { ManagerSource } from "./manager-source.js";
import { McpOAuthService } from "./oauth-service.js";
import { locatorOfRow, resolvePatchRow } from "./rows.js";
import { listKnownTools } from "./status.js";
import { mcpGroupDeletePayloadSchema, mcpGroupSavePayloadSchema, mcpMigratePayloadSchema, mcpOAuthCancelPayloadSchema, mcpOAuthPollPayloadSchema, mcpOAuthServerPayloadSchema, mcpOAuthStartPayloadSchema, mcpRawReadPayloadSchema, mcpRawWritePayloadSchema, mcpRemovePayloadSchema, mcpRestartPayloadSchema, mcpSavePayloadSchema, mcpSetEnabledPayloadSchema, mcpTestPayloadSchema, mcpToolFilterPayloadSchema, mcpToolsPayloadSchema } from "./wire.js";
import { probeMcpServer } from "./probe.js";
function stripUndefined(value) {
    if (Array.isArray(value))
        return value.map((item) => stripUndefined(item));
    if (value !== null && typeof value === "object") {
        const out = {};
        for (const [key, item] of Object.entries(value)) {
            if (item === undefined)
                continue;
            out[key] = stripUndefined(item);
        }
        return out;
    }
    return value;
}
const MANAGED_ROW_IDS = new Set();
/**
 * handler 内校验 payload：失败抛「字段：原因」的中文错误。
 * 网关边界的 codec 是宽松 schema（见 wire.ts），校验必须在这里做，
 * 否则失败会退化成宿主那句泛化的 `failed boundary validation`。
 */
function parseWirePayload(schema, raw, label) {
    const result = schema.safeParse(raw);
    if (result.success)
        return result.data;
    throw new Error(label + "：" + describeSchemaError(result.error));
}
export class McpManagerGateway extends TypertRemoteService {
    toolFilter;
    fetchImpl = fetch;
    managerSource;
    clientSource;
    oauthService;
    cachedLoadingModes = new Map();
    onConfigChangedCallback;
    constructor(ctx, toolFilter) {
        super(ctx, "skillMcpPanel");
        this.toolFilter = toolFilter;
        this.managerSource = new ManagerSource(ctx);
        this.clientSource = new ClientSource(ctx, () => this.dshHomeOf());
        this.oauthService = new McpOAuthService(ctx, this.clientSource, this.managerSource, () => this.dshHomeOf(), () => this.fetchImpl);
    }
    get oauthScheduler() {
        return this.oauthService.getScheduler();
    }
    set oauthScheduler(scheduler) {
        this.oauthService.setScheduler(scheduler);
    }
    setOAuthScheduler(scheduler) {
        this.oauthService.setScheduler(scheduler);
    }
    setOnConfigChanged(callback) {
        this.onConfigChangedCallback = callback;
    }
    notifyConfigChanged() {
        void this.refreshServerLoadingCache().then(() => {
            this.onConfigChangedCallback?.();
            this.toolFilter?.syncAll?.();
        });
    }
    get C() {
        return this.ctx;
    }
    dshHomeOf() {
        try {
            const profileHome = typeof this.C?.get === "function" ? this.C.get("profileContext")?.home : undefined;
            if (typeof profileHome === "string" && profileHome.trim() !== "")
                return profileHome;
        }
        catch {
            // fall back to resolveDshHome()
        }
        return resolveDshHome();
    }
    patchPath() {
        return this.clientSource.profilePatchPath();
    }
    async readRows() {
        const profile = await this.clientSource.readLayerStrict("profile");
        return {
            path: profile.path,
            raw: profile.raw,
            managed: profile.managed,
            all: profile.all,
            foreign: profile.foreign
        };
    }
    serverNameOf(row) {
        return serverNameOfRow(row);
    }
    resolveRow(rows, ref) {
        return resolvePatchRow(rows, ref, "gateway");
    }
    locatorOf(row) {
        return locatorOfRow(row);
    }
    configInputFromRow(row) {
        return this.clientSource.configInputFromRow(row);
    }
    /** 刷新并返回全源 serverName → toolLoading 映射（供 ToolFilterController 识别 on-demand）。 */
    async refreshServerLoadingCache() {
        const [clientMap, managerMap] = await Promise.all([
            this.clientSource.serverLoadingMap().catch(() => new Map()),
            Promise.resolve(this.managerSource.serverLoadingMap())
        ]);
        const merged = new Map(clientMap);
        for (const [name, mode] of managerMap)
            merged.set(name, mode);
        this.cachedLoadingModes = merged;
        return merged;
    }
    /** 同步快照：供 ToolFilterController 在 tools/change 同步回调内直接读取。 */
    serverLoadingMapSync() {
        const merged = new Map(this.cachedLoadingModes);
        for (const [name, mode] of this.managerSource.serverLoadingMap()) {
            merged.set(name, mode);
        }
        return merged;
    }
    filterMcpNames(raw) {
        return normalizeToolNames(Array.isArray(raw) ? raw.filter((v) => typeof v === "string" && v.startsWith("mcp__")) : []);
    }
    livePolicy() {
        const policy = this.toolFilter?.policyOf?.();
        if (policy !== null && typeof policy === "object" && Array.isArray(policy.deny))
            return policy;
        const deny = this.liveDeny();
        if (deny !== undefined)
            return emptyToolFilterPolicy(deny);
        return undefined;
    }
    liveSessionOverrides() {
        const map = this.toolFilter?.sessionOverridesObject?.();
        return map !== null && typeof map === "object" ? map : {};
    }
    applyLivePolicy(policy) {
        if (this.toolFilter === undefined)
            return;
        if (typeof this.toolFilter.setPolicy === "function")
            this.toolFilter.setPolicy(policy);
        else if (typeof this.toolFilter.setDeny === "function")
            this.toolFilter.setDeny(policy.deny);
    }
    resolveTargetSource(ref) {
        if (ref.source !== undefined)
            return ref.source;
        if (ref.entryId !== undefined && this.managerSource.hasServerRowById(ref.entryId))
            return "manager";
        if (ref.entryId !== undefined || ref.layer !== undefined)
            return "client";
        if (ref.serverName !== undefined && this.managerSource.hasServer(ref.serverName))
            return "manager";
        return "client";
    }
    async clientOAuthForRow(row, legacyStore) {
        const cfg = row.config ?? {};
        if (cfg.transport !== "streamable-http")
            return undefined;
        const name = serverNameOfRow(row);
        if (name === undefined)
            return undefined;
        const headerKeys = cfg.headers !== null && typeof cfg.headers === "object" && !Array.isArray(cfg.headers)
            ? Object.keys(cfg.headers)
            : [];
        const oauthConfig = normalizeOAuthConfig(cfg.oauth);
        const store = legacyStore ?? (oauthConfig === undefined ? await loadOAuthStore(this.dshHomeOf()).catch(() => ({})) : undefined);
        return this.oauthService.clientOAuthSummary(name, headerKeys, oauthConfig, store);
    }
    /** 列出全部 MCP 服务器（dsh-mcp-manager + Profile 层 + $DSH_HOME 全局层）与宿主能力。 */
    async list() {
        const capabilities = this.managerSource.capabilities();
        const [summary, managerServers, oauthStore] = await Promise.all([
            this.clientSource.readAll(),
            this.managerSource.list((key) => this.oauthService.readNativeGrantHint(key)),
            loadOAuthStore(this.dshHomeOf()).catch(() => ({}))
        ]);
        const profileForeign = summary.profile.foreign.entries.filter((entry) => entry.name !== MCP_PLUGIN_NAME && entry.name !== MCP_MANAGER_SERVER_PLUGIN_NAME);
        const patch = {
            path: summary.profile.path,
            ok: summary.profile.ok,
            error: summary.profile.error,
            foreign: profileForeign
        };
        const homePatch = summary.home.path !== ""
            ? {
                path: summary.home.path,
                exists: summary.home.exists,
                ok: summary.home.ok,
                error: summary.home.error
            }
            : undefined;
        const clientServers = [];
        for (const located of summary.rows) {
            const oauth = await this.clientOAuthForRow(located.row, oauthStore);
            const view = this.clientSource.decorate(located.row, located.layer, true, rowEnabled(located.row), oauth);
            if (view !== undefined)
                clientServers.push(view);
        }
        const servers = [...managerServers, ...clientServers];
        // 同步刷新 toolLoading 缓存供 ToolFilterController 使用
        const nextCache = new Map();
        for (const s of clientServers) {
            nextCache.set(s.serverName, s.toolLoading === "on-demand" ? "on-demand" : "eager");
        }
        for (const s of managerServers) {
            nextCache.set(s.serverName, s.toolLoading === "on-demand" ? "on-demand" : "eager");
        }
        this.cachedLoadingModes = nextCache;
        return stripUndefined({
            servers,
            externalServers: [],
            patch,
            homePatch,
            capabilities
        });
    }
    /** 新建或编辑 MCP 服务器（自动路由 manager / client，跨源与跨层唯一性校验）。 */
    async save(rawPayload) {
        const payload = parseWirePayload(mcpSavePayloadSchema, rawPayload, "MCP 配置无效");
        const input = payload.input;
        const isEdit = payload.previousServerName !== undefined ||
            payload.previousEntryId !== undefined ||
            payload.previousSource !== undefined;
        let targetSource;
        if (isEdit) {
            targetSource = this.resolveTargetSource({
                source: payload.previousSource,
                serverName: payload.previousServerName ?? input.serverName,
                entryId: payload.previousEntryId,
                layer: payload.previousLayer
            });
        }
        else if (payload.targetSource !== undefined) {
            targetSource = payload.targetSource;
        }
        else {
            // 统一默认使用官方 dsh-mcp-manager 托管；仅在未启用 manager 的旧宿主（0.2.0/0.2.1）退回 client
            targetSource = this.managerSource.capabilities().managerWritable ? "manager" : "client";
        }
        if (targetSource === "manager") {
            const clientNames = await this.clientSource.allServerNames();
            const result = isEdit
                ? await this.managerSource.save(input, payload.previousServerName ?? input.serverName, clientNames, (key) => this.oauthService.readNativeGrantHint(key), payload.previousEntryId)
                : await this.managerSource.create(input, payload.enabled, clientNames, (key) => this.oauthService.readNativeGrantHint(key));
            this.notifyConfigChanged();
            return result;
        }
        const managerNames = this.managerSource.allServerNames();
        const result = await this.clientSource.save(input, {
            previousServerName: payload.previousServerName,
            previousEntryId: payload.previousEntryId,
            previousLayer: payload.previousLayer,
            enabled: payload.enabled,
            forbiddenExternalNames: managerNames,
            oauthSummaryFor: (row) => this.clientOAuthForRow(row)
        });
        this.notifyConfigChanged();
        return { server: result.server, reconciled: result.reconciled };
    }
    async removeServer(rawPayload) {
        const payload = parseWirePayload(mcpRemovePayloadSchema, rawPayload, "删除参数无效");
        const source = this.resolveTargetSource(payload);
        const result = source === "manager"
            ? await this.managerSource.remove(payload.serverName, payload.entryId)
            : await this.clientSource.remove({
                serverName: payload.serverName,
                entryId: payload.entryId,
                layer: payload.layer
            });
        this.notifyConfigChanged();
        return { ok: result.ok, reconciled: result.reconciled };
    }
    async setEnabled(rawPayload) {
        const payload = parseWirePayload(mcpSetEnabledPayloadSchema, rawPayload, "启用参数无效");
        const source = this.resolveTargetSource(payload);
        const result = source === "manager"
            ? await this.managerSource.setEnabled(payload.serverName, payload.enabled, (key) => this.oauthService.readNativeGrantHint(key), payload.entryId)
            : await this.clientSource.setEnabled({ serverName: payload.serverName, entryId: payload.entryId, layer: payload.layer }, payload.enabled, (row) => this.clientOAuthForRow(row));
        this.notifyConfigChanged();
        return result;
    }
    /** 重启单个 MCP 服务器（manager 走官方 mcpManager.restart()）。 */
    async restart(rawPayload) {
        const payload = parseWirePayload(mcpRestartPayloadSchema, rawPayload, "重启参数无效");
        const source = this.resolveTargetSource(payload);
        if (source !== "manager") {
            throw new Error("只有 dsh-mcp-manager 托管的服务器支持一键重启（独立 mcp-client 行可通过停用再启用重连）");
        }
        const server = await this.managerSource.restart(payload.serverName, (key) => this.oauthService.readNativeGrantHint(key), payload.entryId);
        return stripUndefined({ ok: true, server });
    }
    /** 一键迁移：单条/批量 cordis.patch.yml client 行或 config.servers → 官方托管 / 官方连接器行，或旧版 OAuth → 原生 OAuth。 */
    async migrate(rawPayload) {
        const payload = parseWirePayload(mcpMigratePayloadSchema, rawPayload, "迁移参数无效");
        if (payload.action === "oauth-to-native") {
            if (typeof payload.serverName !== "string" || payload.serverName === "") {
                throw new Error("迁移参数无效：缺少 serverName");
            }
            const res = await this.oauthService.migrateToNative({
                serverName: payload.serverName,
                entryId: payload.entryId,
                source: payload.source,
                layer: payload.layer
            });
            this.notifyConfigChanged();
            return stripUndefined(res);
        }
        const caps = this.managerSource.capabilities();
        if (!caps.managerWritable) {
            throw new Error("当前宿主未启用可写的官方 dsh-mcp-manager，无法迁移");
        }
        if (payload.action === "all-to-server-row") {
            if (!caps.managerSupportsServerRows) {
                throw new Error("当前宿主不支持官方连接器 @deepseek-ai/dsh-mcp-manager/server 行（需 DSH 0.3.0+）");
            }
            const snap = this.managerSource.snapshot();
            const names = snap !== undefined ? Object.keys(snap.entries) : [];
            if (names.length === 0) {
                return {
                    ok: true,
                    migrated: [],
                    failed: [],
                    message: "没有需要同步到官方连接器格式的 config.servers 条目"
                };
            }
            const migrated = [];
            const failed = [];
            for (const name of names) {
                try {
                    await this.managerSource.migrateDictEntryToServerRow(name, (key) => this.oauthService.readNativeGrantHint(key));
                    migrated.push(name);
                }
                catch (err) {
                    failed.push({
                        serverName: name,
                        error: err instanceof Error ? err.message : String(err)
                    });
                }
            }
            if (migrated.length > 0)
                this.notifyConfigChanged();
            const message = failed.length === 0
                ? "已将 " + migrated.length + " 台 MCP 服务器同步为官方连接器格式"
                : migrated.length > 0
                    ? "已同步 " + migrated.length + " 台为官方连接器格式，另有 " + failed.length + " 台未能自动同步（原配置已保留）"
                    : "同步未完成：" + failed.length + " 台未能转换为官方连接器格式（原配置已保留）";
            return {
                ok: failed.length === 0,
                migrated,
                failed,
                message
            };
        }
        if (payload.action === "to-server-row") {
            if (!caps.managerSupportsServerRows) {
                throw new Error("当前宿主不支持官方连接器 @deepseek-ai/dsh-mcp-manager/server 行（需 DSH 0.3.0+）");
            }
            if (typeof payload.serverName !== "string" || payload.serverName === "") {
                throw new Error("迁移参数无效：缺少 serverName");
            }
            const written = await this.managerSource.migrateDictEntryToServerRow(payload.serverName, (key) => this.oauthService.readNativeGrantHint(key));
            this.notifyConfigChanged();
            return {
                ok: true,
                server: written.server,
                message: '已将 "' + payload.serverName + '" 同步为官方连接器格式'
            };
        }
        if (payload.action === "all-to-manager") {
            const summary = await this.clientSource.readAll();
            if (summary.rows.length === 0) {
                return {
                    ok: true,
                    migrated: [],
                    failed: [],
                    message: "没有需要迁移的 cordis.patch.yml MCP 服务器"
                };
            }
            const migrated = [];
            const failed = [];
            const targetLabel = caps.managerSupportsServerRows ? "官方连接器托管" : "官方 dsh-mcp-manager";
            for (const located of summary.rows) {
                const entryId = typeof located.row.id === "string" ? located.row.id : undefined;
                const fallbackName = serverNameOfRow(located.row) ?? entryId ?? "unknown";
                try {
                    if (caps.managerSupportsServerRows) {
                        const { name, config, enabled } = clientRowToServerRowConfig(located.row, {
                            supportsToolLoading: caps.managerSupportsToolLoading,
                            supportsNativeOAuth: caps.managerSupportsNativeOAuth
                        });
                        await this.managerSource.migrateToServerRow(name, config, enabled, (key) => this.oauthService.readNativeGrantHint(key));
                        await this.clientSource.remove({
                            serverName: name,
                            entryId,
                            layer: located.layer
                        });
                        migrated.push(name);
                    }
                    else {
                        const { name, entry } = clientRowToManagerEntry(located.row, {
                            supportsToolLoading: caps.managerSupportsToolLoading,
                            supportsNativeOAuth: caps.managerSupportsNativeOAuth
                        });
                        // 先原子写入官方 manager（通过官方校验），成功后再删旧 client 行，失败绝不丢配置
                        await this.managerSource.migrateEntry(name, entry, (key) => this.oauthService.readNativeGrantHint(key));
                        await this.clientSource.remove({
                            serverName: name,
                            entryId,
                            layer: located.layer
                        });
                        migrated.push(name);
                    }
                }
                catch (err) {
                    failed.push(stripUndefined({
                        serverName: fallbackName,
                        layer: located.layer,
                        entryId,
                        error: err instanceof Error ? err.message : String(err)
                    }));
                }
            }
            if (migrated.length > 0)
                this.notifyConfigChanged();
            const message = failed.length === 0
                ? "已一键将 " + migrated.length + " 台 MCP 服务器迁移到" + targetLabel
                : migrated.length > 0
                    ? "已迁移 " + migrated.length + " 台到" + targetLabel + "，另有 " + failed.length + " 台需手动处理（原配置已保留）"
                    : "迁移未完成：" + failed.length + " 台配置与官方格式不兼容或重名（原配置已保留）";
            return {
                ok: failed.length === 0,
                migrated,
                failed,
                message
            };
        }
        // action === "to-manager"
        if (typeof payload.serverName !== "string" || payload.serverName === "") {
            throw new Error("迁移参数无效：缺少 serverName");
        }
        const target = await this.clientSource.resolveTarget({
            serverName: payload.serverName,
            entryId: payload.entryId,
            layer: payload.layer
        });
        if (caps.managerSupportsServerRows) {
            const { name, config, enabled } = clientRowToServerRowConfig(target.row, {
                supportsToolLoading: caps.managerSupportsToolLoading,
                supportsNativeOAuth: caps.managerSupportsNativeOAuth
            });
            const written = await this.managerSource.migrateToServerRow(name, config, enabled, (key) => this.oauthService.readNativeGrantHint(key));
            await this.clientSource.remove({
                serverName: name,
                entryId: typeof target.row.id === "string" ? target.row.id : undefined,
                layer: target.layer
            });
            this.notifyConfigChanged();
            return {
                ok: true,
                server: written.server,
                message: '已将 "' + name + '" 迁移到官方连接器托管'
            };
        }
        const { name, entry } = clientRowToManagerEntry(target.row, {
            supportsToolLoading: caps.managerSupportsToolLoading,
            supportsNativeOAuth: caps.managerSupportsNativeOAuth
        });
        // 先原子写入 manager（通过官方验证），成功后再删旧 client 行，避免迁移失败丢失配置
        const written = await this.managerSource.migrateEntry(name, entry, (key) => this.oauthService.readNativeGrantHint(key));
        await this.clientSource.remove({
            serverName: name,
            entryId: typeof target.row.id === "string" ? target.row.id : undefined,
            layer: target.layer
        });
        this.notifyConfigChanged();
        return {
            ok: true,
            server: written.server,
            message: '已将 "' + name + '" 迁移到官方 dsh-mcp-manager'
        };
    }
    async readRaw(rawPayload) {
        const payload = parseWirePayload(mcpRawReadPayloadSchema, rawPayload, "原文参数无效");
        const source = this.resolveTargetSource(payload);
        if (source === "manager") {
            return this.managerSource.readRaw(payload.serverName, payload.entryId);
        }
        return this.clientSource.readRaw({
            serverName: payload.serverName,
            entryId: payload.entryId,
            layer: payload.layer
        });
    }
    async writeRaw(rawPayload) {
        const payload = parseWirePayload(mcpRawWritePayloadSchema, rawPayload, "原文参数无效");
        const source = this.resolveTargetSource(payload);
        if (source === "manager") {
            const clientNames = await this.clientSource.allServerNames();
            const result = await this.managerSource.writeRaw(payload.serverName, payload.text, clientNames, (key) => this.oauthService.readNativeGrantHint(key), payload.entryId);
            this.notifyConfigChanged();
            return result;
        }
        const result = await this.clientSource.writeRaw({ serverName: payload.serverName, entryId: payload.entryId, layer: payload.layer }, payload.text, (row) => this.clientOAuthForRow(row));
        this.notifyConfigChanged();
        return result;
    }
    probeOptions() {
        return {
            dshHome: this.dshHomeOf(),
            resolveCredential: async (ref) => {
                try {
                    const svc = typeof this.C?.get === "function" ? this.C.get("credentials") : undefined;
                    if (svc && typeof svc.resolve === "function") {
                        const result = await svc.resolve(ref);
                        return typeof result?.value === "string" && result.value !== "" ? result.value : undefined;
                    }
                }
                catch {
                    // fall back to local credentials/env lookup inside probeMcpServer
                }
                return undefined;
            }
        };
    }
    async test(rawPayload) {
        const payload = parseWirePayload(mcpTestPayloadSchema, rawPayload, "测试参数无效");
        const opts = this.probeOptions();
        if (payload !== null && typeof payload === "object" && !("transport" in payload) && "serverName" in payload) {
            const ref = payload;
            const source = this.resolveTargetSource(ref);
            if (source === "manager") {
                const official = await this.managerSource.probe(ref.serverName, ref.entryId);
                if (official !== undefined)
                    return official;
                const fallbackInput = this.managerSource.entryToProbeInput(ref.serverName, ref.entryId);
                if (fallbackInput !== undefined)
                    return probeMcpServer(fallbackInput, opts);
                return { ok: false, tools: [], error: '无法探针测试 manager 服务器 "' + ref.serverName + '"' };
            }
            const target = await this.clientSource.resolveTarget({
                serverName: String(ref.serverName),
                entryId: typeof ref.entryId === "string" ? ref.entryId : undefined,
                layer: ref.layer
            });
            return probeMcpServer(this.clientSource.configInputFromRow(target.row), opts);
        }
        return probeMcpServer(payload, opts);
    }
    /**
     * 某个 MCP 服务器当前注册的工具（公开名 `mcp__<serverName>__<原始名>`）。
     * 只读工具注册表、不启动服务器：服务器还没连上时返回空列表，界面按「未连接」显示。
     */
    serverToolRows(serverName) {
        const prefix = "mcp__" + serverName + "__";
        const rows = [];
        for (const tool of listKnownTools(this.C)) {
            if (!tool.name.startsWith(prefix))
                continue;
            rows.push(stripUndefined({ name: tool.name, description: tool.description }));
        }
        rows.sort((a, b) => a.name.localeCompare(b.name));
        return rows;
    }
    liveDeny() {
        const names = this.toolFilter?.denyOf?.();
        return Array.isArray(names) ? [...names] : undefined;
    }
    /** 列出一个 MCP 服务器的工具，并标出 toolLoading 模式与禁用状态（Issue #44 / #105）。 */
    async listTools(rawPayload) {
        const payload = parseWirePayload(mcpToolsPayloadSchema, rawPayload, "工具查询参数无效");
        const tools = this.serverToolRows(payload.serverName);
        const deny = this.liveDeny() ?? (await loadToolFilterPolicy(this.dshHomeOf(), profileDirOf(this.C))).deny;
        const modes = await this.refreshServerLoadingCache();
        const loaderName = loaderToolNameFor(payload.serverName);
        const isOnDemand = modes.get(payload.serverName) === "on-demand" || tools.some((row) => row.name === loaderName);
        const prefix = "mcp__" + payload.serverName + "__";
        const loaderDisabled = isOnDemand &&
            deny.some((name) => name === loaderName || name === prefix + "*" || name.startsWith(prefix));
        return stripUndefined({
            serverName: payload.serverName,
            tools,
            disabled: deny.filter((name) => tools.some((row) => row.name === name)),
            connected: tools.length > 0,
            toolLoading: isOnDemand ? "on-demand" : "eager",
            loaderToolName: isOnDemand ? loaderName : undefined,
            loaderDisabled: isOnDemand ? loaderDisabled : undefined
        });
    }
    async evacuateForeign() {
        return this.clientSource.evacuateForeign();
    }
    async getToolFilter() {
        const policy = this.livePolicy() ?? (await loadToolFilterPolicy(this.dshHomeOf(), profileDirOf(this.C)));
        return {
            deny: [...policy.deny].sort(),
            applied: this.appliedAgentCount(),
            workspaces: policy.workspaces,
            roles: policy.roles,
            sessionOverrides: this.liveSessionOverrides()
        };
    }
    async setToolFilter(rawPayload) {
        const payload = parseWirePayload(mcpToolFilterPayloadSchema, rawPayload, "工具过滤参数无效");
        const current = this.livePolicy() ?? (await loadToolFilterPolicy(this.dshHomeOf(), profileDirOf(this.C)));
        const nextPolicy = {
            version: current.version,
            deny: [...current.deny],
            workspaces: { ...current.workspaces },
            roles: {
                subagentAllow: [...current.roles.subagentAllow],
                subagentDeny: [...current.roles.subagentDeny]
            }
        };
        const scopeKind = payload.scopeKind;
        if (scopeKind === "session") {
            const sessionId = typeof payload.scopeKey === "string" ? payload.scopeKey.trim() : "";
            if (sessionId === "")
                throw new Error("会话级工具覆盖缺少当前会话 ID");
            if (this.toolFilter !== undefined && typeof this.toolFilter.setSessionOverride === "function") {
                this.toolFilter.setSessionOverride(sessionId, {
                    deny: this.filterMcpNames(payload.deny),
                    allow: this.filterMcpNames(payload.allow)
                });
            }
            return {
                deny: nextPolicy.deny,
                applied: this.appliedAgentCount(),
                workspaces: nextPolicy.workspaces,
                roles: nextPolicy.roles,
                sessionOverrides: this.liveSessionOverrides()
            };
        }
        if (scopeKind === "workspace") {
            const wsKey = typeof payload.scopeKey === "string" ? normalizeWorkspaceKey(payload.scopeKey) : "";
            if (wsKey === "")
                throw new Error("工作区级工具覆盖缺少工作区路径");
            const wsDeny = this.filterMcpNames(payload.deny);
            if (wsDeny.length === 0)
                delete nextPolicy.workspaces[wsKey];
            else
                nextPolicy.workspaces[wsKey] = wsDeny;
        }
        else if (scopeKind === "subagent") {
            if (payload.roles !== undefined) {
                if (payload.roles.subagentAllow !== undefined)
                    nextPolicy.roles.subagentAllow = this.filterMcpNames(payload.roles.subagentAllow);
                if (payload.roles.subagentDeny !== undefined)
                    nextPolicy.roles.subagentDeny = this.filterMcpNames(payload.roles.subagentDeny);
            }
            else {
                if (payload.allow !== undefined)
                    nextPolicy.roles.subagentAllow = this.filterMcpNames(payload.allow);
                if (payload.deny !== undefined)
                    nextPolicy.roles.subagentDeny = this.filterMcpNames(payload.deny);
            }
        }
        else {
            if (payload.deny !== undefined)
                nextPolicy.deny = this.filterMcpNames(payload.deny);
            if (payload.workspaces !== undefined) {
                const nextWs = {};
                for (const [k, v] of Object.entries(payload.workspaces)) {
                    const wsKey = normalizeWorkspaceKey(k);
                    const list = this.filterMcpNames(v);
                    if (wsKey !== "" && list.length > 0)
                        nextWs[wsKey] = list;
                }
                nextPolicy.workspaces = nextWs;
            }
            if (payload.roles !== undefined) {
                nextPolicy.roles = {
                    subagentAllow: payload.roles.subagentAllow !== undefined ? this.filterMcpNames(payload.roles.subagentAllow) : nextPolicy.roles.subagentAllow,
                    subagentDeny: payload.roles.subagentDeny !== undefined ? this.filterMcpNames(payload.roles.subagentDeny) : nextPolicy.roles.subagentDeny
                };
            }
        }
        const saved = await saveToolFilterPolicy(this.dshHomeOf(), nextPolicy, profileDirOf(this.C));
        this.applyLivePolicy(saved);
        return {
            deny: saved.deny,
            applied: this.appliedAgentCount(),
            workspaces: saved.workspaces,
            roles: saved.roles,
            sessionOverrides: this.liveSessionOverrides()
        };
    }
    groupRowsResult(groups) {
        return {
            groups: Object.entries(groups).map(([id, g]) => ({ id, name: g.name, servers: g.servers }))
        };
    }
    async listGroups() {
        return this.groupRowsResult(await loadMcpGroups(this.dshHomeOf()));
    }
    async saveGroup(rawPayload) {
        const payload = parseWirePayload(mcpGroupSavePayloadSchema, rawPayload, "MCP 分组参数无效");
        const { groups } = await upsertMcpGroup(this.dshHomeOf(), payload);
        return this.groupRowsResult(groups);
    }
    async deleteGroup(rawPayload) {
        const payload = parseWirePayload(mcpGroupDeletePayloadSchema, rawPayload, "MCP 分组删除参数无效");
        return this.groupRowsResult(await deleteMcpGroup(this.dshHomeOf(), payload.id));
    }
    appliedAgentCount() {
        return this.toolFilter !== undefined && typeof this.toolFilter.activeCount === "function" ? this.toolFilter.activeCount() : 0;
    }
    async writeAuthHeader(serverName, value) {
        return (await this.clientSource.writeAuthHeader(serverName, value)).changed;
    }
    async syncAuthHeaderFromOAuth(serverName, record) {
        return this.oauthService.syncAuthHeaderFromOAuth(serverName, record);
    }
    async oauthStart(rawPayload) {
        const payload = parseWirePayload(mcpOAuthStartPayloadSchema, rawPayload, "OAuth 参数无效");
        return this.oauthService.start(payload);
    }
    async oauthPoll(rawPayload) {
        const payload = parseWirePayload(mcpOAuthPollPayloadSchema, rawPayload, "OAuth 轮询参数无效");
        return this.oauthService.poll(payload.flowId);
    }
    async oauthCancel(rawPayload) {
        const payload = parseWirePayload(mcpOAuthCancelPayloadSchema, rawPayload, "OAuth 取消参数无效");
        return this.oauthService.cancel(payload.flowId);
    }
    async oauthStatus(rawPayload) {
        const payload = parseWirePayload(mcpOAuthServerPayloadSchema, rawPayload, "OAuth 参数无效");
        return this.oauthService.status(payload);
    }
    async oauthRefresh(rawPayload) {
        const payload = parseWirePayload(mcpOAuthServerPayloadSchema, rawPayload, "OAuth 刷新参数无效");
        return this.oauthService.refresh(payload);
    }
    async oauthDisconnect(rawPayload) {
        const payload = parseWirePayload(mcpOAuthServerPayloadSchema, rawPayload, "OAuth 参数无效");
        return this.oauthService.disconnect(payload);
    }
    reload() {
        return this.list();
    }
    dispose() {
        this.oauthService.dispose();
    }
}
export { MANAGED_ROW_IDS, isManagedRow, MCP_PLUGIN_NAME };
