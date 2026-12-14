/**
 * dsh-skill-mcp-panel —— `@deepseek-ai/dsh-mcp-manager` 统一数据源（Issue #106 / #102 / #104 / #110 / #111）。
 *
 * 完整覆盖官方 MCP 管理的三类形态：
 *   1. DSH 0.3.0+ 官方连接器行（`@deepseek-ai/dsh-mcp-manager/server`）：
 *      通过 `ctx.get("configEditor")` + `ctx.get("pluginManager")` 读写与启停，
 *      与 DSH 官方「连接器」页 1:1 双向同步；新建与迁移默认写入此格式。
 *   2. DSH 0.2.2+ `mcp-manager` 字典（`config.servers`）：
 *      通过 `ctx.get("settings").describe()` / `.mutate()` 读写（保留 revision 并发校验与热 reconcile）；
 *      DSH 0.3.0+ 支持一键将其转换为官方连接器行格式。
 *   3. 第三方插件经 `ctx.mcpManager.register()` 动态贡献的只读服务器：
 *      通过 `ctx.get("mcpManager").list()` 读取实时状态、探针测试与单服重启。
 *
 * 同时兼容 DSH 0.2.0 / 0.2.1（无 manager）、0.2.2（无 toolLoading / 原生 oauth）、
 * 0.2.3（`config.servers` + `toolLoading` + 原生 OAuth）与 0.3.0+（官方连接器 `server` 行 + `tools.getAll`）。
 */
import { MCP_SERVER_ROW_ID_PREFIX, isJsExprValue } from "../patch-editor.js";
import { assertNoOAuthHeaderConflict, loaderToolNameFor, normalizeOAuthConfig } from "./model.js";
import { MANAGER_PLUGIN_NAME, MANAGER_SERVER_PLUGIN_NAME, MANAGER_SOURCE, inputToManagerEntry, inputToServerRowConfig, managerDictEntryToServerRowConfig, managerEntryText, managerEntryToView, parseManagerEntryText, parseServerRowEntryText, phaseOfManagerStatus, probeResultOf, registeredServerToView, runtimeStatusOf, serverRowEntryText, serverRowIdForName, serverRowToView } from "./manager-model.js";
import { fiberPhaseOf, hasRegisteredTool, loaderEntries, mcpToolCount } from "./status.js";
function asRecord(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value)
        ? value
        : undefined;
}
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
function schemaContainsKey(schema, targetKey, depth = 0, seen = new Set()) {
    if (depth > 10 || schema === null || schema === undefined || typeof schema !== "object")
        return false;
    if (seen.has(schema))
        return false;
    seen.add(schema);
    if (Array.isArray(schema)) {
        return schema.some((item) => schemaContainsKey(item, targetKey, depth + 1, seen));
    }
    const obj = schema;
    if (targetKey in obj)
        return true;
    for (const val of Object.values(obj)) {
        if (schemaContainsKey(val, targetKey, depth + 1, seen))
            return true;
    }
    return false;
}
function detectOnDemandTool(ctx, serverName) {
    return hasRegisteredTool(ctx, loaderToolNameFor(serverName));
}
function serverNameFromServerRow(id, config) {
    if (typeof config.serverName === "string" && config.serverName.trim() !== "") {
        return config.serverName.trim();
    }
    if (id.startsWith(MCP_SERVER_ROW_ID_PREFIX) && id.length > MCP_SERVER_ROW_ID_PREFIX.length) {
        return id.slice(MCP_SERVER_ROW_ID_PREFIX.length);
    }
    return id;
}
function describePluginSwitchRefusal(result) {
    const application = result?.application;
    if (application === undefined || application === "applied" || application === "restart-required") {
        return undefined;
    }
    if (application === "overridden") {
        return "该服务器的启停被全局层（$DSH_HOME/cordis.patch.yml）或命令行覆盖，请到对应配置层修改";
    }
    const diag = result?.error?.diagnostic ?? result?.error?.message ?? result?.error?.code;
    return typeof diag === "string" && diag !== "" ? diag : "插件管理器未能应用开关变更";
}
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export class ManagerSource {
    ctx;
    constructor(ctx) {
        this.ctx = ctx;
    }
    service(name) {
        try {
            return typeof this.ctx?.get === "function" ? this.ctx.get(name) : undefined;
        }
        catch {
            return undefined;
        }
    }
    mcpManagerService() {
        return this.service("mcpManager");
    }
    settingsService() {
        return this.service("settings");
    }
    configEditorService() {
        return this.service("configEditor");
    }
    pluginManagerService() {
        return this.service("pluginManager");
    }
    hasWritableServerRowServices() {
        const manager = this.mcpManagerService();
        const editor = this.configEditorService();
        const plugins = this.pluginManagerService();
        return (manager !== undefined &&
            typeof editor?.configuration === "function" &&
            typeof editor?.insert === "function" &&
            typeof editor?.editRow === "function" &&
            typeof editor?.remove === "function" &&
            typeof plugins?.setPluginEnabled === "function");
    }
    managerLoaderNs() {
        const entries = loaderEntries(this.ctx);
        for (const entry of entries) {
            const pluginName = entry?.options?.name ?? entry?.name;
            if (pluginName === MANAGER_PLUGIN_NAME) {
                const id = entry?.options?.id ?? entry?.id;
                if (typeof id === "string" && id !== "")
                    return id;
            }
        }
        return undefined;
    }
    /** 读取组合中所有官方连接器 `@deepseek-ai/dsh-mcp-manager/server` 行（含停用、失败与继承行）。 */
    serverRows() {
        const editor = this.configEditorService();
        const writable = this.hasWritableServerRowServices();
        const out = [];
        if (editor !== undefined && typeof editor.configuration === "function") {
            let rows;
            try {
                const listed = editor.configuration();
                rows = Array.isArray(listed) ? listed : [];
            }
            catch {
                rows = [];
            }
            for (const item of rows) {
                const entry = item?.entry;
                const opts = entry?.options;
                if (opts?.name !== MANAGER_SERVER_PLUGIN_NAME)
                    continue;
                const id = typeof opts?.id === "string" && opts.id !== "" ? opts.id : typeof entry?.id === "string" ? entry.id : "";
                if (id === "")
                    continue;
                const entryKey = typeof entry?.id === "string" && entry.id !== "" ? entry.id : id;
                const config = asRecord(opts?.config) ?? {};
                const serverName = serverNameFromServerRow(id, config);
                const rawDisabled = opts?.disabled;
                const isDisabled = entry?.disabled === true;
                const disabled = isJsExprValue(rawDisabled) ? rawDisabled : isDisabled ? true : undefined;
                out.push({
                    entry,
                    id,
                    entryKey,
                    serverName,
                    config,
                    disabled,
                    isDisabled,
                    inherited: item?.inserted === false,
                    fiberState: typeof entry?.fiber?.state === "number" ? entry.fiber.state : undefined,
                    writable
                });
            }
            return out;
        }
        // 兜底：无 configEditor 时从 loader.entries() 识别只读 server 行
        for (const entry of loaderEntries(this.ctx)) {
            const opts = entry?.options;
            if (opts?.name !== MANAGER_SERVER_PLUGIN_NAME)
                continue;
            const id = typeof opts?.id === "string" && opts.id !== "" ? opts.id : typeof entry?.id === "string" ? entry.id : "";
            if (id === "")
                continue;
            const entryKey = typeof entry?.id === "string" && entry.id !== "" ? entry.id : id;
            const config = asRecord(opts?.config) ?? {};
            const serverName = serverNameFromServerRow(id, config);
            const rawDisabled = opts?.disabled;
            const isDisabled = entry?.disabled === true;
            const disabled = isJsExprValue(rawDisabled) ? rawDisabled : isDisabled ? true : undefined;
            out.push({
                entry,
                id,
                entryKey,
                serverName,
                config,
                disabled,
                isDisabled,
                inherited: false,
                fiberState: typeof entry?.fiber?.state === "number" ? entry.fiber.state : undefined,
                writable: false
            });
        }
        return out;
    }
    /** 按 entryId 或 serverName 查找一条官方连接器 server 行。 */
    findServerRow(name, entryId) {
        const rows = this.serverRows();
        if (typeof entryId === "string" && entryId !== "") {
            const byId = rows.find((row) => row.id === entryId);
            if (byId !== undefined)
                return byId;
        }
        if (typeof name === "string" && name !== "") {
            const byName = rows.find((row) => row.serverName === name);
            if (byName !== undefined)
                return byName;
        }
        return undefined;
    }
    /** 是否存在指定 entryId 的官方连接器 server 行（供 gateway / oauth 精准路由）。 */
    hasServerRowById(entryId) {
        if (typeof entryId !== "string" || entryId === "")
            return false;
        return this.serverRows().some((row) => row.id === entryId);
    }
    /** 读取 dsh-mcp-manager 在 settings 服务中的当前快照（无 manager 或无 settings 时返回 undefined）。 */
    snapshot() {
        const settings = this.settingsService();
        if (settings === undefined || typeof settings.describe !== "function")
            return undefined;
        let rows;
        try {
            const described = settings.describe();
            rows = Array.isArray(described) ? described : [];
        }
        catch {
            return undefined;
        }
        const loaderNs = this.managerLoaderNs();
        let desc = loaderNs !== undefined ? rows.find((row) => row?.ns === loaderNs) : undefined;
        if (desc === undefined) {
            desc = rows.find((row) => row?.plugin === MANAGER_PLUGIN_NAME ||
                row?.name === MANAGER_PLUGIN_NAME ||
                (loaderNs === undefined && row?.ns === "mcp-manager"));
        }
        if (desc === undefined || typeof desc.ns !== "string")
            return undefined;
        const rawValue = asRecord(desc.value);
        const rawServers = asRecord(rawValue?.servers) ?? {};
        const entries = {};
        for (const [k, v] of Object.entries(rawServers)) {
            const rec = asRecord(v);
            if (rec !== undefined)
                entries[k] = rec;
        }
        const rawBase = asRecord(desc.base);
        const rawBaseServers = asRecord(rawBase?.servers) ?? {};
        const baseEntries = {};
        for (const [k, v] of Object.entries(rawBaseServers)) {
            const rec = asRecord(v);
            if (rec !== undefined)
                baseEntries[k] = rec;
        }
        return {
            ns: desc.ns,
            revision: desc.revision,
            entries,
            baseEntries,
            schema: desc.schema
        };
    }
    /** 读取 mcpManager.list() 的实时运行时状态映射。 */
    runtimeMap() {
        const out = new Map();
        const manager = this.mcpManagerService();
        if (manager === undefined || typeof manager.list !== "function")
            return out;
        try {
            const list = manager.list();
            if (!Array.isArray(list))
                return out;
            for (const item of list) {
                if (item === null || typeof item !== "object" || typeof item.name !== "string")
                    continue;
                out.set(item.name, {
                    name: item.name,
                    configured: item.configured === true,
                    status: item.status,
                    authorization: item.authorization
                });
            }
        }
        catch {
            // manager list unavailable
        }
        return out;
    }
    /** 探测当前宿主的 MCP 能力（精准区分 DSH 0.2.0 / 0.2.2 / 0.2.3 / 0.3.0+）。 */
    capabilities() {
        const manager = this.mcpManagerService();
        const settings = this.settingsService();
        const snap = this.snapshot();
        const managerSupportsServerRows = this.hasWritableServerRowServices();
        const hasSettingsWritable = snap !== undefined && typeof settings?.mutate === "function";
        const hasManager = manager !== undefined || snap !== undefined || this.serverRows().length > 0;
        const managerWritable = managerSupportsServerRows || hasSettingsWritable;
        const managerSupportsNativeOAuth = typeof manager?.startAuthorization === "function" && typeof manager?.signOut === "function";
        const managerSupportsToolLoading = managerSupportsNativeOAuth ||
            managerSupportsServerRows ||
            (snap?.schema !== undefined && schemaContainsKey(snap.schema, "toolLoading"));
        const creds = this.service("credentials");
        const hasCredentialRecords = typeof creds?.readRecord === "function" &&
            typeof creds?.modifyRecord === "function" &&
            typeof creds?.deleteRecord === "function";
        const hasAuthorizationService = this.service("authorization") !== undefined;
        // DSH 0.2.2 已具备 credentials.readRecord/modifyRecord，但 dsh-mcp-client 尚未支持 oauth；
        // 有 manager 时以 managerSupportsNativeOAuth 为准（同版本发布），无 manager 时看 authorization 服务。
        const clientSupportsNativeOAuth = hasCredentialRecords && (manager !== undefined ? managerSupportsNativeOAuth : hasAuthorizationService);
        return {
            hasManager,
            managerWritable,
            managerSupportsServerRows,
            managerSupportsToolLoading,
            managerSupportsNativeOAuth,
            clientSupportsNativeOAuth,
            defaultCreateTarget: managerWritable ? "manager" : "client"
        };
    }
    /** 是否存在指定名称或 entryId 的 manager 服务器（含 server-row、config.servers、插件注册）。 */
    hasServer(name, entryId) {
        if (this.findServerRow(name, entryId) !== undefined)
            return true;
        if (typeof name !== "string" || name === "")
            return false;
        const snap = this.snapshot();
        if (snap !== undefined && Object.hasOwn(snap.entries, name))
            return true;
        const runtime = this.runtimeMap().get(name);
        return runtime !== undefined && runtime.configured;
    }
    /** 是否属于可编辑的 manager 配置（官方连接器 `server-row` 或 `config.servers`）。 */
    hasConfiguredServer(name, entryId) {
        if (this.findServerRow(name, entryId) !== undefined)
            return true;
        const snap = this.snapshot();
        return snap !== undefined && Object.hasOwn(snap.entries, name);
    }
    /** 统一读取可编辑条目的配置对象（供 OAuth、探针回退等模块复用）。 */
    getEditableConfig(name, entryId) {
        const row = this.findServerRow(name, entryId);
        if (row !== undefined)
            return { kind: "server-row", row, entry: row.config };
        const snap = this.snapshot();
        if (snap !== undefined && Object.hasOwn(snap.entries, name)) {
            return { kind: "servers-map", name, entry: snap.entries[name] };
        }
        return undefined;
    }
    /** 返回所有 manager 已知的 serverName（含 server-row、config.servers 与插件注册）。 */
    allServerNames() {
        const names = new Set();
        for (const row of this.serverRows())
            names.add(row.serverName);
        const snap = this.snapshot();
        if (snap !== undefined) {
            for (const name of Object.keys(snap.entries))
                names.add(name);
        }
        for (const [name, item] of this.runtimeMap()) {
            if (item.configured)
                names.add(name);
        }
        return names;
    }
    /**
     * 纯内存读取官方连接器 `@deepseek-ai/dsh-mcp-manager/server` 行的 toolLoading（Issue #113）。
     * 避免调用 `configEditor.configuration()` 触发全盘 bundle/profile/home YAML 同步解析与 structuredClone。
     */
    readServerRowLoadingModesInMemory() {
        const modes = new Map();
        const editor = this.configEditorService();
        let editorEntries;
        if (editor !== undefined && typeof editor.entries === "function") {
            try {
                const listed = editor.entries();
                if (Array.isArray(listed))
                    editorEntries = listed;
            }
            catch {
                editorEntries = undefined;
            }
        }
        const seenEntries = new Set();
        let foundServerRow = false;
        const scan = (entries) => {
            for (const entry of entries) {
                if (entry === null || typeof entry !== "object" || seenEntries.has(entry))
                    continue;
                seenEntries.add(entry);
                const opts = entry?.options;
                if (opts?.name !== MANAGER_SERVER_PLUGIN_NAME)
                    continue;
                foundServerRow = true;
                const id = typeof opts?.id === "string" && opts.id !== ""
                    ? opts.id
                    : typeof entry?.id === "string"
                        ? entry.id
                        : "";
                if (id === "")
                    continue;
                const effective = asRecord(entry?.fiber?.effectiveConfig);
                const raw = asRecord(opts?.config);
                const serverName = serverNameFromServerRow(id, effective ?? raw ?? {});
                const loading = effective?.toolLoading ?? raw?.toolLoading;
                modes.set(serverName, loading === "on-demand" ? "on-demand" : "eager");
            }
        };
        if (editorEntries !== undefined)
            scan(editorEntries);
        scan(loaderEntries(this.ctx));
        // 真实 DSH（0.2.2 / 0.2.3 / 0.3.0+）的 ConfigEditor 均提供纯内存 entries()，
        // 无 configEditor.configuration() 时也不存在未覆盖行；仅在只模拟了 configuration() 的测试替身中回退。
        const known = editorEntries !== undefined ||
            foundServerRow ||
            editor === undefined ||
            typeof editor.configuration !== "function";
        return { known, modes };
    }
    /**
     * 纯内存读取 `dsh-mcp-manager` 的 config.servers 与 registrations（Issue #113）。
     * 避免在 `tools/change` 同步热路径里调用 `settings.describe()` 触发全量表单投影与二次磁盘读取。
     */
    readManagerEntriesInMemory() {
        const collectRecords = (raw) => {
            const rec = asRecord(raw);
            if (rec === undefined)
                return undefined;
            const out = {};
            for (const [k, v] of Object.entries(rec)) {
                const entry = asRecord(v);
                if (entry !== undefined)
                    out[k] = entry;
            }
            return out;
        };
        const manager = this.mcpManagerService();
        if (manager !== undefined) {
            try {
                if (typeof manager.entries === "function") {
                    const out = collectRecords(manager.entries());
                    if (out !== undefined)
                        return out;
                }
            }
            catch {
                // fall through
            }
            try {
                const serversField = manager.config?.servers;
                const resolved = typeof serversField?.get === "function" ? serversField.get() : serversField;
                const out = collectRecords(resolved);
                if (out !== undefined)
                    return out;
            }
            catch {
                // fall through
            }
        }
        for (const entry of loaderEntries(this.ctx)) {
            const pluginName = entry?.options?.name ?? entry?.name;
            if (pluginName !== MANAGER_PLUGIN_NAME)
                continue;
            const effectiveServers = entry?.fiber?.effectiveConfig?.servers;
            const resolvedEffective = typeof effectiveServers?.get === "function" ? effectiveServers.get() : effectiveServers;
            const out = collectRecords(resolvedEffective) ?? collectRecords(entry?.options?.config?.servers);
            if (out !== undefined)
                return out;
        }
        return undefined;
    }
    /** 返回所有 manager 服务器的 toolLoading 模式映射，供 ToolFilterController 识别 on-demand。 */
    serverLoadingMap() {
        const out = new Map();
        const rowModes = this.readServerRowLoadingModesInMemory();
        if (rowModes.known) {
            for (const [name, mode] of rowModes.modes)
                out.set(name, mode);
        }
        else {
            for (const row of this.serverRows()) {
                out.set(row.serverName, row.config.toolLoading === "on-demand" ? "on-demand" : "eager");
            }
        }
        const memEntries = this.readManagerEntriesInMemory();
        if (memEntries !== undefined) {
            for (const [name, entry] of Object.entries(memEntries)) {
                if (!out.has(name)) {
                    out.set(name, entry.toolLoading === "on-demand" ? "on-demand" : "eager");
                }
            }
        }
        else {
            const snap = this.snapshot();
            if (snap !== undefined) {
                for (const [name, entry] of Object.entries(snap.entries)) {
                    if (!out.has(name)) {
                        out.set(name, entry.toolLoading === "on-demand" ? "on-demand" : "eager");
                    }
                }
            }
        }
        for (const [name, item] of this.runtimeMap()) {
            if (item.configured && !out.has(name)) {
                out.set(name, detectOnDemandTool(this.ctx, name) ? "on-demand" : "eager");
            }
        }
        return out;
    }
    buildNativeOAuthSummary(oauthConfig, runtime, grantHint) {
        const rtStatus = runtimeStatusOf(runtime?.status);
        const attempt = runtime?.authorization;
        if (oauthConfig === undefined && attempt === undefined && rtStatus?.state !== "waiting-authorization") {
            return undefined;
        }
        const waitingAuth = rtStatus?.state === "waiting-authorization";
        const expired = typeof grantHint?.expiresAt === "number" ? Date.now() >= grantHint.expiresAt : false;
        const connected = !waitingAuth &&
            (rtStatus?.state === "connected" || (grantHint !== undefined && !expired));
        const needsReauth = waitingAuth || attempt?.phase === "failed";
        return stripUndefined({
            mode: "native",
            connected,
            credentialKey: oauthConfig?.credentialKey,
            clientId: oauthConfig?.clientId,
            scope: oauthConfig?.scope,
            expiresAt: grantHint !== undefined ? (grantHint.expiresAt ?? null) : null,
            expired,
            needsReauth: needsReauth ? true : undefined,
            authorizationReason: waitingAuth ? rtStatus?.reason : undefined,
            attemptPhase: attempt?.phase,
            authorizationUrl: attempt?.authorizationUrl,
            refreshError: attempt?.lastError ?? (waitingAuth ? rtStatus?.lastError : undefined),
            canRefresh: grantHint?.hasRefreshToken === true ? true : undefined,
            updatedAt: grantHint?.updatedAt
        });
    }
    decorateConfigured(name, entry, runtime, grantHint) {
        const base = managerEntryToView(name, entry);
        if (base === undefined)
            return undefined;
        const rtStatus = runtimeStatusOf(runtime?.status);
        const fiberPhase = phaseOfManagerStatus(runtime?.status);
        const oauth = this.buildNativeOAuthSummary(base.oauthConfig, runtime, grantHint);
        return stripUndefined({
            ...base,
            managed: true,
            fiberPhase,
            runtimeStatus: rtStatus,
            toolCount: mcpToolCount(this.ctx, name),
            oauth
        });
    }
    decorateServerRow(row, runtime, grantHint) {
        const base = serverRowToView({
            id: row.id,
            config: row.config,
            disabled: row.disabled,
            inherited: row.inherited
        });
        if (base === undefined)
            return undefined;
        let rtStatus = row.isDisabled ? { state: "disabled" } : runtimeStatusOf(runtime?.status);
        let fiberPhase = row.isDisabled ? null : phaseOfManagerStatus(runtime?.status);
        if (!row.isDisabled && rtStatus === undefined) {
            if (row.fiberState === 3) {
                rtStatus = { state: "failed", reason: "load", lastError: "服务器行未能正常启动，请检查配置或名称是否冲突" };
                fiberPhase = "failed";
            }
            else {
                fiberPhase = fiberPhaseOf(row.fiberState);
            }
        }
        const oauth = this.buildNativeOAuthSummary(base.oauthConfig, row.isDisabled ? undefined : runtime, grantHint);
        return stripUndefined({
            ...base,
            ...(row.writable ? {} : { readOnly: true }),
            managed: true,
            fiberPhase,
            runtimeStatus: rtStatus,
            toolCount: mcpToolCount(this.ctx, row.serverName),
            oauth
        });
    }
    /** 列出全部 manager 服务器（官方连接器 server 行 + config.servers 可编辑条目 + 插件注册只读条目）。 */
    async list(readGrantHint) {
        const serverRows = this.serverRows();
        const snap = this.snapshot();
        const runtimeByName = this.runtimeMap();
        const out = [];
        const seen = new Set();
        // 1. DSH 0.3.0+ 官方连接器 `@deepseek-ai/dsh-mcp-manager/server` 行（优先展示，与官方连接器同步）
        for (const row of serverRows) {
            seen.add(row.serverName);
            const oauthConfig = normalizeOAuthConfig(row.config.oauth);
            const grantHint = oauthConfig !== undefined && readGrantHint !== undefined
                ? await readGrantHint(oauthConfig.credentialKey).catch(() => undefined)
                : undefined;
            const view = this.decorateServerRow(row, runtimeByName.get(row.serverName), grantHint);
            if (view !== undefined)
                out.push(view);
        }
        // 2. DSH 0.2.2+ `mcp-manager.config.servers` 字典条目
        if (snap !== undefined) {
            for (const [name, entry] of Object.entries(snap.entries)) {
                seen.add(name);
                const oauthConfig = normalizeOAuthConfig(entry.oauth);
                const grantHint = oauthConfig !== undefined && readGrantHint !== undefined
                    ? await readGrantHint(oauthConfig.credentialKey).catch(() => undefined)
                    : undefined;
                const view = this.decorateConfigured(name, entry, runtimeByName.get(name), grantHint);
                if (view !== undefined)
                    out.push(view);
            }
        }
        // 3. 第三方插件通过 ctx.mcpManager.register() 动态注册的只读服务器（排除已由 server-row 呈现的条目）
        for (const [name, runtime] of runtimeByName) {
            if (!runtime.configured || seen.has(name))
                continue;
            const toolCount = mcpToolCount(this.ctx, name);
            const base = registeredServerToView(name, runtime.status, runtime.authorization, toolCount, detectOnDemandTool(this.ctx, name));
            if (base === undefined)
                continue;
            const oauth = this.buildNativeOAuthSummary(undefined, runtime, undefined);
            out.push(stripUndefined({
                ...base,
                managed: true,
                fiberPhase: phaseOfManagerStatus(runtime.status),
                toolCount,
                oauth
            }));
        }
        return out;
    }
    async mutate(ops) {
        const settings = this.settingsService();
        const snap = this.snapshot();
        if (snap === undefined || settings === undefined || typeof settings.mutate !== "function") {
            throw new Error("当前宿主未启用可写的 dsh-mcp-manager 设置服务");
        }
        await settings.mutate(snap.ns, ops, snap.revision);
    }
    assertNameFree(name, snap, forbiddenNames, allowedName) {
        if (name === allowedName)
            return;
        if (this.serverRows().some((row) => row.serverName === name)) {
            throw new Error('serverName "' + name + '" 已存在于官方连接器（@deepseek-ai/dsh-mcp-manager/server）');
        }
        if (snap !== undefined && Object.hasOwn(snap.entries, name)) {
            throw new Error('serverName "' + name + '" 已存在于 dsh-mcp-manager');
        }
        const runtime = this.runtimeMap().get(name);
        if (runtime !== undefined && runtime.configured) {
            throw new Error('serverName "' + name + '" 已被插件通过 mcpManager.register() 注册，请换一个名称');
        }
        if (forbiddenNames.has(name)) {
            throw new Error('serverName "' + name + '" 已存在于独立 dsh-mcp-client 配置行，请先改名或迁移');
        }
    }
    assertDictEditable(name, snap) {
        if (snap !== undefined && Object.hasOwn(snap.entries, name))
            return snap.entries[name];
        const runtime = this.runtimeMap().get(name);
        if (runtime !== undefined && runtime.configured) {
            throw new Error('"' + name + '" 是插件通过 mcpManager.register() 动态注册的只读服务器，不能编辑或删除');
        }
        throw new Error('dsh-mcp-manager 中不存在服务器 "' + name + '"');
    }
    async toggleServerRowEntry(entryKey, enabled) {
        const plugins = this.pluginManagerService();
        if (plugins === undefined || typeof plugins.setPluginEnabled !== "function") {
            throw new Error("当前宿主未启用 pluginManager，无法切换官方连接器行启停");
        }
        const res = await plugins.setPluginEnabled(entryKey, enabled);
        const refusal = describePluginSwitchRefusal(res);
        if (refusal !== undefined)
            throw new Error(refusal);
        return res?.application !== "restart-required";
    }
    async insertServerRow(name, config, enabled, readGrantHint) {
        const editor = this.configEditorService();
        if (editor === undefined || typeof editor.insert !== "function") {
            throw new Error("当前宿主未启用 configEditor.insert()，无法写入官方连接器行");
        }
        const id = serverRowIdForName(name);
        if (this.serverRows().some((row) => row.id === id)) {
            throw new Error('配置行 id "' + id + '" 已存在于当前 profile');
        }
        await editor.insert({ id, name: MANAGER_SERVER_PLUGIN_NAME, config });
        let reconciled = true;
        if (!enabled) {
            const inserted = this.findServerRow(name, id);
            if (inserted !== undefined) {
                reconciled = await this.toggleServerRowEntry(inserted.entryKey, false);
            }
        }
        const fresh = this.findServerRow(name, id);
        const oauthConfig = normalizeOAuthConfig((fresh?.config ?? config).oauth);
        const grantHint = oauthConfig !== undefined && readGrantHint !== undefined
            ? await readGrantHint(oauthConfig.credentialKey).catch(() => undefined)
            : undefined;
        const server = fresh !== undefined
            ? this.decorateServerRow(fresh, this.runtimeMap().get(name), grantHint)
            : this.decorateServerRow({
                entry: undefined,
                id,
                entryKey: id,
                serverName: name,
                config,
                disabled: enabled ? undefined : true,
                isDisabled: !enabled,
                inherited: false,
                writable: true
            }, this.runtimeMap().get(name), grantHint);
        if (server === undefined)
            throw new Error("写入成功但生成的官方连接器服务器视图无效");
        return { server, reconciled };
    }
    async replaceServerRowConfig(existing, nextName, nextConfig, readGrantHint) {
        const editor = this.configEditorService();
        if (editor === undefined || typeof editor.editRow !== "function") {
            throw new Error("当前宿主未启用 configEditor.editRow()，无法编辑官方连接器行");
        }
        if (nextName === existing.serverName) {
            await editor.editRow(existing.entry, () => nextConfig);
            const fresh = this.findServerRow(nextName, existing.id);
            const oauthConfig = normalizeOAuthConfig((fresh?.config ?? nextConfig).oauth);
            const grantHint = oauthConfig !== undefined && readGrantHint !== undefined
                ? await readGrantHint(oauthConfig.credentialKey).catch(() => undefined)
                : undefined;
            const server = fresh !== undefined
                ? this.decorateServerRow(fresh, this.runtimeMap().get(nextName), grantHint)
                : this.decorateServerRow({ ...existing, config: nextConfig }, this.runtimeMap().get(nextName), grantHint);
            if (server === undefined)
                throw new Error("保存成功但生成的官方连接器服务器视图无效");
            return { server, reconciled: true };
        }
        // 改名：仅允许改名 profile 自己插入的行，先删旧行再插新行，失败时自动回滚恢复旧行
        if (existing.inherited) {
            throw new Error('"' + existing.serverName + '" 来自 bundle 或全局层继承，不能改名，只能原地编辑配置');
        }
        if (typeof editor.remove !== "function" || typeof editor.insert !== "function") {
            throw new Error("当前宿主不支持改名官方连接器行");
        }
        const nextId = serverRowIdForName(nextName);
        if (nextId !== existing.id && this.serverRows().some((row) => row.id === nextId)) {
            throw new Error('配置行 id "' + nextId + '" 已存在');
        }
        const wasDisabled = existing.isDisabled;
        const oldId = existing.id;
        const oldConfig = existing.config;
        await editor.remove(existing.entry);
        try {
            return await this.insertServerRow(nextName, nextConfig, !wasDisabled, readGrantHint);
        }
        catch (error) {
            // 尽量恢复旧行，避免改名失败丢失配置
            try {
                await editor.insert({ id: oldId, name: MANAGER_SERVER_PLUGIN_NAME, config: oldConfig });
                if (wasDisabled) {
                    const restored = this.findServerRow(existing.serverName, oldId);
                    if (restored !== undefined)
                        await this.toggleServerRowEntry(restored.entryKey, false);
                }
            }
            catch {
                // ignore rollback failure; throw original error
            }
            throw error;
        }
    }
    /** 在官方托管中新建一条服务器（DSH 0.3.0+ 默认写入官方连接器 `server` 行，0.2.2/0.2.3 写入 `config.servers`）。 */
    async create(input, enabled, forbiddenNames, readGrantHint) {
        const caps = this.capabilities();
        const snap = this.snapshot();
        this.assertNameFree(input.serverName, snap, forbiddenNames);
        if (caps.managerSupportsServerRows) {
            const config = inputToServerRowConfig(input, {}, {
                supportsToolLoading: caps.managerSupportsToolLoading,
                supportsNativeOAuth: caps.managerSupportsNativeOAuth
            });
            return this.insertServerRow(input.serverName, config, enabled, readGrantHint);
        }
        if (snap === undefined)
            throw new Error("当前宿主未挂载 dsh-mcp-manager");
        const entry = inputToManagerEntry(input, {}, {
            supportsToolLoading: caps.managerSupportsToolLoading,
            supportsNativeOAuth: caps.managerSupportsNativeOAuth,
            enabled
        });
        await this.mutate([{ op: "set", path: ["servers", input.serverName], value: entry }]);
        const latest = this.snapshot()?.entries[input.serverName] ?? entry;
        const oauthConfig = normalizeOAuthConfig(latest.oauth);
        const grantHint = oauthConfig !== undefined && readGrantHint !== undefined
            ? await readGrantHint(oauthConfig.credentialKey).catch(() => undefined)
            : undefined;
        const server = this.decorateConfigured(input.serverName, latest, this.runtimeMap().get(input.serverName), grantHint);
        if (server === undefined)
            throw new Error("写入成功但生成的 manager 服务器视图无效");
        return { server, reconciled: true };
    }
    /** 编辑（或改名）一条已存在的官方托管服务器（自动区分 `server-row` 与 `config.servers`）。 */
    async save(input, previousName, forbiddenNames, readGrantHint, previousEntryId) {
        const caps = this.capabilities();
        const snap = this.snapshot();
        const existingRow = this.findServerRow(previousName, previousEntryId);
        if (existingRow !== undefined) {
            if (!existingRow.writable) {
                throw new Error('"' + existingRow.serverName + '" 当前为只读服务器行（宿主未启用 configEditor）');
            }
            this.assertNameFree(input.serverName, snap, forbiddenNames, existingRow.serverName);
            const nextConfig = inputToServerRowConfig(input, existingRow.config, {
                supportsToolLoading: caps.managerSupportsToolLoading,
                supportsNativeOAuth: caps.managerSupportsNativeOAuth
            });
            return this.replaceServerRowConfig(existingRow, input.serverName, nextConfig, readGrantHint);
        }
        if (snap === undefined)
            throw new Error("当前宿主未挂载 dsh-mcp-manager");
        const previous = this.assertDictEditable(previousName, snap);
        this.assertNameFree(input.serverName, snap, forbiddenNames, previousName);
        const entry = inputToManagerEntry(input, previous, {
            supportsToolLoading: caps.managerSupportsToolLoading,
            supportsNativeOAuth: caps.managerSupportsNativeOAuth
        });
        const ops = input.serverName !== previousName
            ? [
                { op: "unset", path: ["servers", previousName] },
                { op: "set", path: ["servers", input.serverName], value: entry }
            ]
            : [{ op: "set", path: ["servers", previousName], value: entry }];
        await this.mutate(ops);
        const latest = this.snapshot()?.entries[input.serverName] ?? entry;
        const oauthConfig = normalizeOAuthConfig(latest.oauth);
        const grantHint = oauthConfig !== undefined && readGrantHint !== undefined
            ? await readGrantHint(oauthConfig.credentialKey).catch(() => undefined)
            : undefined;
        const server = this.decorateConfigured(input.serverName, latest, this.runtimeMap().get(input.serverName), grantHint);
        if (server === undefined)
            throw new Error("写入成功但生成的 manager 服务器视图无效");
        return { server, reconciled: true };
    }
    /** 启停一条官方托管服务器（`server-row` 走 `pluginManager.setPluginEnabled`，`config.servers` 走 `settings.mutate`）。 */
    async setEnabled(name, enabled, readGrantHint, entryId) {
        const existingRow = this.findServerRow(name, entryId);
        if (existingRow !== undefined) {
            if (!existingRow.writable) {
                throw new Error('"' + existingRow.serverName + '" 当前为只读服务器行，无法切换启停');
            }
            const reconciled = await this.toggleServerRowEntry(existingRow.entryKey, enabled);
            const fresh = this.findServerRow(existingRow.serverName, existingRow.id);
            const target = fresh ?? { ...existingRow, isDisabled: !enabled, disabled: enabled ? undefined : true };
            const oauthConfig = normalizeOAuthConfig(target.config.oauth);
            const grantHint = oauthConfig !== undefined && readGrantHint !== undefined
                ? await readGrantHint(oauthConfig.credentialKey).catch(() => undefined)
                : undefined;
            const server = this.decorateServerRow(target, this.runtimeMap().get(target.serverName), grantHint);
            if (server === undefined)
                throw new Error("开关已更新，但生成的官方连接器服务器视图无效");
            return { server, reconciled };
        }
        const snap = this.snapshot();
        if (snap === undefined)
            throw new Error("当前宿主未挂载 dsh-mcp-manager");
        const previous = this.assertDictEditable(name, snap);
        const baseEntry = snap.baseEntries[name];
        const op = !enabled || baseEntry?.enabled === false
            ? ({ op: "set", path: ["servers", name, "enabled"], value: enabled })
            : ({ op: "unset", path: ["servers", name, "enabled"] });
        await this.mutate([op]);
        const latest = this.snapshot()?.entries[name] ?? { ...previous, enabled };
        const oauthConfig = normalizeOAuthConfig(latest.oauth);
        const grantHint = oauthConfig !== undefined && readGrantHint !== undefined
            ? await readGrantHint(oauthConfig.credentialKey).catch(() => undefined)
            : undefined;
        const server = this.decorateConfigured(name, latest, this.runtimeMap().get(name), grantHint);
        if (server === undefined)
            throw new Error("写入成功但生成的 manager 服务器视图无效");
        return { server, reconciled: true };
    }
    /** 删除一条官方托管服务器。 */
    async remove(name, entryId) {
        const existingRow = this.findServerRow(name, entryId);
        if (existingRow !== undefined) {
            if (existingRow.inherited) {
                throw new Error('"' + existingRow.serverName + '" 由 bundle 或全局层继承，不能删除，请改为停用');
            }
            const editor = this.configEditorService();
            if (editor === undefined || typeof editor.remove !== "function") {
                throw new Error("当前宿主未启用 configEditor.remove()，无法删除官方连接器行");
            }
            await editor.remove(existingRow.entry);
            return { ok: true, reconciled: true };
        }
        const snap = this.snapshot();
        if (snap === undefined)
            throw new Error("当前宿主未挂载 dsh-mcp-manager");
        this.assertDictEditable(name, snap);
        await this.mutate([{ op: "unset", path: ["servers", name] }]);
        return { ok: true, reconciled: true };
    }
    /** 读出单条官方托管条目的 YAML 原文。 */
    readRaw(name, entryId) {
        const existingRow = this.findServerRow(name, entryId);
        if (existingRow !== undefined) {
            return {
                serverName: existingRow.serverName,
                entryId: existingRow.id,
                source: MANAGER_SOURCE,
                text: serverRowEntryText(existingRow.serverName, existingRow.config)
            };
        }
        const snap = this.snapshot();
        if (snap === undefined)
            throw new Error("当前宿主未挂载 dsh-mcp-manager");
        const entry = this.assertDictEditable(name, snap);
        return {
            serverName: name,
            source: MANAGER_SOURCE,
            text: managerEntryText(name, entry)
        };
    }
    /** 用 YAML 原文替换单条官方托管条目。 */
    async writeRaw(previousName, text, forbiddenNames, readGrantHint, previousEntryId) {
        const caps = this.capabilities();
        const snap = this.snapshot();
        const existingRow = this.findServerRow(previousName, previousEntryId);
        if (existingRow !== undefined) {
            if (!existingRow.writable) {
                throw new Error('"' + existingRow.serverName + '" 当前为只读服务器行，无法保存原文');
            }
            const { name, config } = parseServerRowEntryText(text);
            this.assertNameFree(name, snap, forbiddenNames, existingRow.serverName);
            if (config.toolLoading === "on-demand" && !caps.managerSupportsToolLoading) {
                throw new Error("当前宿主的 dsh-mcp-manager 不支持 toolLoading（需升级到 DSH 0.2.3+）");
            }
            if (config.oauth !== undefined && !caps.managerSupportsNativeOAuth) {
                throw new Error("当前宿主的 dsh-mcp-manager 不支持原生 oauth（需升级到 DSH 0.2.3+）");
            }
            return this.replaceServerRowConfig(existingRow, name, config, readGrantHint);
        }
        if (snap === undefined)
            throw new Error("当前宿主未挂载 dsh-mcp-manager");
        this.assertDictEditable(previousName, snap);
        const { name, entry } = parseManagerEntryText(text);
        this.assertNameFree(name, snap, forbiddenNames, previousName);
        if (entry.toolLoading === "on-demand" && !caps.managerSupportsToolLoading) {
            throw new Error("当前宿主的 dsh-mcp-manager 不支持 toolLoading（需升级到 DSH 0.2.3+）");
        }
        if (entry.oauth !== undefined && !caps.managerSupportsNativeOAuth) {
            throw new Error("当前宿主的 dsh-mcp-manager 不支持原生 oauth（需升级到 DSH 0.2.3+）");
        }
        assertNoOAuthHeaderConflict(entry, name);
        const ops = name !== previousName
            ? [
                { op: "unset", path: ["servers", previousName] },
                { op: "set", path: ["servers", name], value: entry }
            ]
            : [{ op: "set", path: ["servers", name], value: entry }];
        await this.mutate(ops);
        const latest = this.snapshot()?.entries[name] ?? entry;
        const oauthConfig = normalizeOAuthConfig(latest.oauth);
        const grantHint = oauthConfig !== undefined && readGrantHint !== undefined
            ? await readGrantHint(oauthConfig.credentialKey).catch(() => undefined)
            : undefined;
        const server = this.decorateConfigured(name, latest, this.runtimeMap().get(name), grantHint);
        if (server === undefined)
            throw new Error("原文已写入，但生成的 manager 服务器视图无效");
        return { server, reconciled: true };
    }
    /** 一键迁移：写入一条 `config.servers` 条目（0.2.2/0.2.3 使用；原子校验，失败不删除原 client 行）。 */
    async migrateEntry(name, entry, readGrantHint) {
        const snap = this.snapshot();
        if (snap === undefined)
            throw new Error("当前宿主未挂载 dsh-mcp-manager");
        this.assertNameFree(name, snap, new Set());
        await this.mutate([{ op: "set", path: ["servers", name], value: entry }]);
        const latest = this.snapshot()?.entries[name] ?? entry;
        const oauthConfig = normalizeOAuthConfig(latest.oauth);
        const grantHint = oauthConfig !== undefined && readGrantHint !== undefined
            ? await readGrantHint(oauthConfig.credentialKey).catch(() => undefined)
            : undefined;
        const server = this.decorateConfigured(name, latest, this.runtimeMap().get(name), grantHint);
        if (server === undefined)
            throw new Error("迁移成功但生成的 manager 服务器视图无效");
        return { server, reconciled: true };
    }
    /** 一键迁移：写入一条官方连接器 `@deepseek-ai/dsh-mcp-manager/server` 行（0.3.0+ 使用）。 */
    async migrateToServerRow(name, config, enabled, readGrantHint) {
        const caps = this.capabilities();
        if (!caps.managerSupportsServerRows) {
            throw new Error("当前宿主不支持官方连接器 @deepseek-ai/dsh-mcp-manager/server 行（需 DSH 0.3.0+）");
        }
        const snap = this.snapshot();
        this.assertNameFree(name, snap, new Set());
        return this.insertServerRow(name, config, enabled, readGrantHint);
    }
    /** 一键迁移：把一条 `config.servers` 字典条目无损转换为官方连接器 `server` 行（失败自动回滚）。 */
    async migrateDictEntryToServerRow(name, readGrantHint) {
        const caps = this.capabilities();
        if (!caps.managerSupportsServerRows) {
            throw new Error("当前宿主不支持官方连接器 @deepseek-ai/dsh-mcp-manager/server 行（需 DSH 0.3.0+）");
        }
        const snap = this.snapshot();
        if (snap === undefined || !Object.hasOwn(snap.entries, name)) {
            throw new Error('dsh-mcp-manager.config.servers 中不存在服务器 "' + name + '"');
        }
        const prevEntry = snap.entries[name];
        const { config, enabled } = managerDictEntryToServerRowConfig(name, prevEntry);
        const id = serverRowIdForName(name);
        if (this.serverRows().some((row) => row.serverName === name || row.id === id)) {
            throw new Error('官方连接器中已存在同名服务器或行 "' + name + '"');
        }
        // mcpManager 禁止 config.servers 与 server-row 同时占用同一 serverName，因此先移除字典项再插入 server 行，失败自动回滚。
        await this.mutate([{ op: "unset", path: ["servers", name] }]);
        try {
            return await this.insertServerRow(name, config, enabled, readGrantHint);
        }
        catch (error) {
            try {
                await this.mutate([{ op: "set", path: ["servers", name], value: prevEntry }]);
            }
            catch {
                // ignore rollback failure; throw original error
            }
            throw error;
        }
    }
    /** 为官方托管服务器写入或更新原生 oauth 块，并清除冲突的 Authorization 头（原子操作）。 */
    async enableNativeOAuth(name, oauth, readGrantHint, entryId) {
        const caps = this.capabilities();
        if (!caps.managerSupportsNativeOAuth) {
            throw new Error("当前宿主的 dsh-mcp-manager 不支持原生 OAuth（需 DSH 0.2.3+）");
        }
        const existingRow = this.findServerRow(name, entryId);
        if (existingRow !== undefined) {
            if (!existingRow.writable) {
                throw new Error('"' + existingRow.serverName + '" 当前为只读服务器行，无法写入原生 OAuth');
            }
            if (existingRow.config.transport !== "streamable-http") {
                throw new Error("只有 streamable-http 服务器支持原生 OAuth");
            }
            const nextConfig = { ...existingRow.config, serverName: existingRow.serverName, oauth };
            delete nextConfig.enabled;
            const prevHeaders = asRecord(existingRow.config.headers);
            if (prevHeaders !== undefined) {
                const cleaned = {};
                for (const [k, v] of Object.entries(prevHeaders)) {
                    if (k.toLowerCase() === "authorization")
                        continue;
                    cleaned[k] = v;
                }
                if (Object.keys(cleaned).length > 0)
                    nextConfig.headers = cleaned;
                else
                    delete nextConfig.headers;
            }
            assertNoOAuthHeaderConflict(nextConfig, existingRow.serverName);
            const saved = await this.replaceServerRowConfig(existingRow, existingRow.serverName, nextConfig, readGrantHint);
            return saved.server;
        }
        const snap = this.snapshot();
        if (snap === undefined)
            throw new Error("当前宿主未挂载 dsh-mcp-manager");
        const prev = this.assertDictEditable(name, snap);
        if (prev.transport !== "streamable-http") {
            throw new Error("只有 streamable-http 服务器支持原生 OAuth");
        }
        const nextEntry = { ...prev, oauth };
        const prevHeaders = asRecord(prev.headers);
        if (prevHeaders !== undefined) {
            const cleaned = {};
            for (const [k, v] of Object.entries(prevHeaders)) {
                if (k.toLowerCase() === "authorization")
                    continue;
                cleaned[k] = v;
            }
            if (Object.keys(cleaned).length > 0)
                nextEntry.headers = cleaned;
            else
                delete nextEntry.headers;
        }
        assertNoOAuthHeaderConflict(nextEntry, name);
        await this.mutate([{ op: "set", path: ["servers", name], value: nextEntry }]);
        const latest = this.snapshot()?.entries[name] ?? nextEntry;
        const grantHint = readGrantHint !== undefined
            ? await readGrantHint(oauth.credentialKey).catch(() => undefined)
            : undefined;
        return this.decorateConfigured(name, latest, this.runtimeMap().get(name), grantHint);
    }
    /** 探针测试一条 manager 服务器（优先走官方 mcpManager.probe；已停用的 server-row 交由调用方回退本地探针）。 */
    async probe(name, entryId) {
        const existingRow = this.findServerRow(name, entryId);
        if (existingRow?.isDisabled === true)
            return undefined;
        const manager = this.mcpManagerService();
        if (manager === undefined || typeof manager.probe !== "function")
            return undefined;
        const result = await manager.probe(name);
        return probeResultOf(result);
    }
    /** 触发 manager 单服重启（重建连接与重连预算）。 */
    async restart(name, readGrantHint, entryId) {
        const existingRow = this.findServerRow(name, entryId);
        if (existingRow?.isDisabled === true) {
            throw new Error('服务器 "' + existingRow.serverName + '" 当前已停用，请先启用后再重启');
        }
        const manager = this.mcpManagerService();
        if (manager === undefined || typeof manager.restart !== "function") {
            throw new Error("当前宿主不支持 dsh-mcp-manager.restart()");
        }
        const targetName = existingRow?.serverName ?? name;
        await manager.restart(targetName);
        const runtime = this.runtimeMap().get(targetName);
        if (existingRow !== undefined) {
            const fresh = this.findServerRow(targetName, existingRow.id) ?? existingRow;
            const oauthConfig = normalizeOAuthConfig(fresh.config.oauth);
            const grantHint = oauthConfig !== undefined && readGrantHint !== undefined
                ? await readGrantHint(oauthConfig.credentialKey).catch(() => undefined)
                : undefined;
            return this.decorateServerRow(fresh, runtime, grantHint);
        }
        const snap = this.snapshot();
        const entry = snap?.entries[targetName];
        if (entry !== undefined) {
            const oauthConfig = normalizeOAuthConfig(entry.oauth);
            const grantHint = oauthConfig !== undefined && readGrantHint !== undefined
                ? await readGrantHint(oauthConfig.credentialKey).catch(() => undefined)
                : undefined;
            return this.decorateConfigured(targetName, entry, runtime, grantHint);
        }
        if (runtime !== undefined && runtime.configured) {
            const toolCount = mcpToolCount(this.ctx, targetName);
            const base = registeredServerToView(targetName, runtime.status, runtime.authorization, toolCount, detectOnDemandTool(this.ctx, targetName));
            return base === undefined
                ? undefined
                : stripUndefined({
                    ...base,
                    managed: true,
                    fiberPhase: phaseOfManagerStatus(runtime.status),
                    toolCount
                });
        }
        return undefined;
    }
    /** DSH 0.2.3+ 原生 OAuth：启动授权并短暂等待 authorizationUrl 就绪（最多 3.5 秒）。 */
    async startAuthorization(name) {
        const manager = this.mcpManagerService();
        if (manager === undefined || typeof manager.startAuthorization !== "function") {
            throw new Error("当前宿主的 dsh-mcp-manager 不支持原生 OAuth 授权（需 DSH 0.2.3+）");
        }
        let attempt = await manager.startAuthorization(name);
        if (attempt?.phase !== "starting")
            return attempt;
        // 监听 mcp-manager/status 事件 + 短轮询，等 discovery 完成拿到 authorizationUrl（或快速终态）
        const deadline = Date.now() + 3500;
        let wake;
        const off = typeof this.ctx?.on === "function"
            ? this.ctx.on("mcp-manager/status", (changedName) => {
                if (changedName === name)
                    wake?.();
            })
            : undefined;
        try {
            while (Date.now() < deadline) {
                const latest = this.runtimeMap().get(name)?.authorization;
                if (latest !== undefined && latest.id === attempt.id && latest.phase !== "starting") {
                    return latest;
                }
                await new Promise((resolve) => {
                    const timer = setTimeout(resolve, 60);
                    wake = () => {
                        clearTimeout(timer);
                        resolve();
                    };
                });
            }
        }
        finally {
            wake = undefined;
            if (typeof off === "function") {
                try {
                    off();
                }
                catch {
                    // ignore
                }
            }
        }
        return this.runtimeMap().get(name)?.authorization ?? attempt;
    }
    /** 读取 manager 当前原生 OAuth 尝试进度。 */
    pollAuthorization(name, attemptId) {
        const runtime = this.runtimeMap().get(name);
        const attempt = runtime?.authorization;
        if (attempt === undefined || (attemptId !== "" && attempt.id !== attemptId)) {
            const rtStatus = runtimeStatusOf(runtime?.status);
            if (rtStatus?.state === "connected") {
                return { status: "done", phase: "authorized" };
            }
            return { status: "failed", phase: "failed", error: "授权流程已结束或被新流程取代，请重试" };
        }
        if (attempt.phase === "authorized")
            return { status: "done", phase: "authorized" };
        if (attempt.phase === "cancelled")
            return { status: "cancelled", phase: "cancelled" };
        if (attempt.phase === "failed") {
            return { status: "failed", phase: "failed", error: attempt.lastError ?? "授权失败" };
        }
        return {
            status: "pending",
            phase: attempt.phase,
            ...(typeof attempt.authorizationUrl === "string" ? { authUrl: attempt.authorizationUrl } : {})
        };
    }
    /** 取消一次正在进行的 manager 原生 OAuth 尝试。 */
    async cancelAuthorization(name, attemptId) {
        const manager = this.mcpManagerService();
        if (manager === undefined || typeof manager.cancelAuthorization !== "function")
            return false;
        await manager.cancelAuthorization(name, attemptId);
        return true;
    }
    /** 登出 manager 原生 OAuth（删除本地 grant 并安全重挂载）。 */
    async signOut(name) {
        const manager = this.mcpManagerService();
        if (manager === undefined || typeof manager.signOut !== "function") {
            throw new Error("当前宿主的 dsh-mcp-manager 不支持 signOut（需 DSH 0.2.3+）");
        }
        await manager.signOut(name);
    }
    /** 兼容测试与停用行探针：把 manager 条目（含 server-row）转成普通 McpServerInput 供本地探针使用。 */
    entryToProbeInput(name, entryId) {
        const found = this.getEditableConfig(name, entryId);
        const entry = found?.entry;
        if (entry === undefined)
            return undefined;
        const serverName = found?.kind === "server-row" ? found.row.serverName : name;
        if (entry.transport === "streamable-http") {
            return {
                serverName,
                transport: "streamable-http",
                url: typeof entry.url === "string" ? entry.url : "",
                headers: asRecord(entry.headers),
                expandTemplates: true,
                toolCallTimeoutMs: typeof entry.toolCallTimeoutMs === "number" ? entry.toolCallTimeoutMs : 60000,
                failOnStartupError: false,
                reconnect: { enabled: true, initialDelayMs: 500, maxDelayMs: 30000, maxAttempts: 10 }
            };
        }
        if (entry.transport === "stdio") {
            return {
                serverName,
                transport: "stdio",
                command: typeof entry.command === "string" ? entry.command : "",
                args: Array.isArray(entry.args) ? entry.args.filter((a) => typeof a === "string") : [],
                env: asRecord(entry.env),
                cwd: typeof entry.cwd === "string" ? entry.cwd : "",
                expandTemplates: true,
                toolCallTimeoutMs: typeof entry.toolCallTimeoutMs === "number" ? entry.toolCallTimeoutMs : 60000,
                failOnStartupError: false,
                reconnect: { enabled: true, initialDelayMs: 500, maxDelayMs: 30000, maxAttempts: 10 }
            };
        }
        return undefined;
    }
    /** 仅供内部校验是否包含 manager 不支持的表达式。 */
    static hasUnsupportedExpression(entry) {
        return isJsExprValue(entry);
    }
}
export { delay };
