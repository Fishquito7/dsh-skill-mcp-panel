/**
 * dsh-skill-mcp-panel —— 统一 MCP OAuth 服务引擎（Issue #45 / #80 / #104）。
 *
 * 彻底重构原 gateway.ts 中散落的全局 OAUTH_FLOWS 状态机，统一三条路径：
 *   1. native-manager（DSH 0.2.3+ dsh-mcp-manager 原生 OAuth）：
 *      全权委托 `ctx.mcpManager.startAuthorization / cancelAuthorization / signOut`，
 *      通过 `mcp-manager/status` 追踪阶段（starting → waiting-browser → exchanging → committing → authorized）；
 *   2. native-client（DSH 0.2.3+ 独立 dsh-mcp-client + config.oauth）：
 *      执行 loopback PKCE，并按 DSH 0.2.3 `GrantSchema` / `ClientRecordSchema` 格式原子写入
 *      `ctx.credentials.modifyRecord`，触发宿主 `credentials/record-updated` 热重连，不写明文头、不写 oauth.json；
 *   3. legacy（DSH 0.2.0–0.2.2 无原生 OAuth 的独立 dsh-mcp-client 行）：
 *      走 `oauth.json` + `OAuthRefreshScheduler` + `headers.Authorization`，并在宿主具备原生能力时提示一键迁移。
 *
 * 修复的关键历史缺陷：
 *   - 实例级 flows 生命周期与 dispose() 回收（无模块全局泄漏）；
 *   - 单飞 poll：exchanging 期间直接返回 pending，根除重复 exchangeCode 导致 invalid_grant；
 *   - 真正可取消（oauthCancel）与同服重登自动清理旧 loopback 端口；
 *   - 动态注册（DCR）端口变更不再复用绑定旧端口的 client_id，并保存/透传可选 client_secret；
 *   - 密码学随机 state / flowId + 采纳 401 WWW-Authenticate 的 scope 挑战。
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { isJsExprValue } from "../patch-editor.js";
import { authorizationHeader, buildAuthorizationUrl, createPkce, discoverMetadataDetailed, discoveryFailureMessage, exchangeCodeDetailed, isExpired, loadOAuthStore, normalizeServerUrl, redactOAuthText, refreshTokens, registerClient, removeOAuthRecord, saveOAuthRecord, startLoopbackServer } from "../oauth.js";
import { OAuthRefreshScheduler } from "../oauth-scheduler.js";
import { defaultCredentialKey, normalizeOAuthConfig, serverNameOfRow } from "./model.js";
import { waitForLoaderState } from "./status.js";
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
function asRecord(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value)
        ? value
        : undefined;
}
function computeNativeClientKey(credentialKeyStr, serverUrl, issuer, redirectUri, configuredClientId, configuredScope) {
    const slash = credentialKeyStr.indexOf("/");
    const scope = slash > 0 ? credentialKeyStr.slice(0, slash) : "mcp-client";
    const id = slash > 0 ? credentialKeyStr.slice(slash + 1) : credentialKeyStr;
    const digest = createHash("sha256")
        .update(JSON.stringify([serverUrl, issuer, redirectUri, configuredClientId, configuredScope]))
        .digest("hex");
    return scope + "/" + id + "-client-" + digest;
}
function wrapGrantRecord(payload) {
    return { kind: "grant", payload: JSON.parse(JSON.stringify(payload)) };
}
export class McpOAuthService {
    ctx;
    clientSource;
    managerSource;
    getDshHome;
    getFetchImpl;
    flows = new Map();
    scheduler;
    constructor(ctx, clientSource, managerSource, getDshHome, getFetchImpl) {
        this.ctx = ctx;
        this.clientSource = clientSource;
        this.managerSource = managerSource;
        this.getDshHome = getDshHome;
        this.getFetchImpl = getFetchImpl;
    }
    setScheduler(scheduler) {
        this.scheduler = scheduler;
    }
    getScheduler() {
        return this.scheduler;
    }
    getOrCreateScheduler() {
        if (this.scheduler !== undefined)
            return this.scheduler;
        const created = new OAuthRefreshScheduler({
            dshHome: this.getDshHome(),
            fetchImpl: this.getFetchImpl(),
            onTokenRefreshed: (serverName, record) => this.syncAuthHeaderFromOAuth(serverName, record),
            logger: this.ctx?.logger
        });
        this.scheduler = created;
        return created;
    }
    credentialsService() {
        try {
            return typeof this.ctx?.get === "function" ? this.ctx.get("credentials") : undefined;
        }
        catch {
            return undefined;
        }
    }
    /** 读取 DSH 0.2.3 原生凭据仓库中的 mcp-oauth-grant 摘要（仅元数据，不泄密）。 */
    async readNativeGrantHint(credentialKey) {
        const creds = this.credentialsService();
        if (creds === undefined || typeof creds.readRecord !== "function")
            return undefined;
        try {
            const record = await creds.readRecord(credentialKey);
            if (record?.kind !== "grant")
                return undefined;
            const payload = asRecord(record.payload);
            if (payload?.type !== "mcp-oauth-grant")
                return undefined;
            const tokens = asRecord(payload.tokens);
            return {
                expiresAt: typeof payload.expiresAt === "number" ? payload.expiresAt : undefined,
                hasRefreshToken: typeof tokens?.refresh_token === "string" && tokens.refresh_token !== "",
                grant: payload
            };
        }
        catch {
            return undefined;
        }
    }
    /** 为独立 client 行构建卡片用 OAuth 摘要（兼容原生 oauth 与旧版 oauth.json）。 */
    async clientOAuthSummary(serverName, headerKeys, oauthConfig, legacyStore) {
        const caps = this.managerSource.capabilities();
        if (oauthConfig !== undefined) {
            const hint = await this.readNativeGrantHint(oauthConfig.credentialKey);
            const expired = typeof hint?.expiresAt === "number" ? Date.now() >= hint.expiresAt : false;
            const connected = hint !== undefined && !expired;
            return stripUndefined({
                mode: "native",
                connected,
                credentialKey: oauthConfig.credentialKey,
                clientId: oauthConfig.clientId,
                scope: oauthConfig.scope,
                expiresAt: hint !== undefined ? (hint.expiresAt ?? null) : null,
                expired,
                needsReauth: hint === undefined || (expired && hint.hasRefreshToken !== true) ? true : undefined,
                authorizationReason: hint === undefined ? "missing" : expired ? "expired" : undefined,
                canRefresh: hint?.hasRefreshToken === true ? true : undefined
            });
        }
        const record = legacyStore?.[serverName];
        if (record === null || typeof record !== "object")
            return undefined;
        const hasAuthHeader = headerKeys.some((k) => k.toLowerCase() === "authorization");
        return stripUndefined({
            mode: "legacy",
            connected: hasAuthHeader,
            expiresAt: typeof record.expiresAt === "number" ? record.expiresAt : null,
            expired: isExpired(record),
            needsReauth: record.needsReauth === true ? true : undefined,
            refreshError: typeof record.refreshError === "string" ? record.refreshError : undefined,
            canRefresh: typeof record.refreshToken === "string" &&
                record.refreshToken !== "" &&
                typeof record.tokenEndpoint === "string" &&
                record.tokenEndpoint !== "",
            canMigrateToNative: caps.clientSupportsNativeOAuth ? true : undefined,
            updatedAt: typeof record.updatedAt === "number" ? record.updatedAt : undefined
        });
    }
    /** 自动刷新后热同步 Authorization 头（跳过 manager、原生 oauth 行、凭据模板与 !!js）。 */
    async syncAuthHeaderFromOAuth(serverName, record) {
        if (this.managerSource.hasConfiguredServer(serverName))
            return false;
        const found = await this.clientSource.findByServerName(serverName);
        if (found === undefined)
            return false;
        const cfg = found.row.config ?? {};
        if (cfg.oauth !== undefined)
            return false;
        const existing = cfg.headers?.Authorization;
        if (isJsExprValue(existing))
            return false;
        if (typeof existing === "string" && /\$\{[^}]+\}/.test(existing))
            return false;
        const nextHeader = authorizationHeader(record);
        if (existing === nextHeader)
            return false;
        const result = await this.clientSource.writeAuthHeader(serverName, nextHeader, found.layer);
        if (result.changed && typeof found.row.id === "string") {
            await waitForLoaderState(this.ctx, found.row.id, (entry) => entry !== undefined).catch(() => { });
        }
        return result.changed;
    }
    flowServerKey(ref) {
        return (ref.source ?? "auto") + ":" + (ref.layer ?? "auto") + ":" + ref.serverName;
    }
    async abortFlow(flow) {
        this.flows.delete(flow.flowId);
        if (flow.kind === "native-manager") {
            await this.managerSource.cancelAuthorization(flow.serverName, flow.attemptId).catch(() => { });
            return;
        }
        if (flow.status === "pending" || flow.status === "exchanging") {
            flow.status = "cancelled";
            flow.phase = "cancelled";
        }
        await flow.loopback.close().catch(() => { });
    }
    async cancelPreviousForServer(serverKey) {
        const stale = [...this.flows.values()].filter((item) => item.serverKey === serverKey);
        for (const flow of stale)
            await this.abortFlow(flow);
    }
    resolveSourceKind(ref) {
        if (ref.source !== undefined)
            return ref.source;
        if (ref.entryId !== undefined && this.managerSource.hasServerRowById(ref.entryId))
            return "manager";
        if (ref.entryId !== undefined || ref.layer !== undefined)
            return "client";
        if (this.managerSource.hasServer(ref.serverName))
            return "manager";
        return "client";
    }
    /** 启动一次 OAuth 登录流程。 */
    async start(payload) {
        const source = this.resolveSourceKind(payload);
        const serverKey = this.flowServerKey({ ...payload, source });
        await this.cancelPreviousForServer(serverKey);
        if (source === "manager") {
            return this.startManagerNative(payload.serverName, serverKey, payload.timeoutSeconds, payload.entryId);
        }
        return this.startClientFlow(payload, serverKey);
    }
    async startManagerNative(serverName, serverKey, timeoutSeconds, entryId) {
        const caps = this.managerSource.capabilities();
        if (!caps.managerSupportsNativeOAuth) {
            throw new Error("当前宿主的 dsh-mcp-manager 尚不支持原生 OAuth（需升级到 DSH 0.2.3+，或改用 Bearer 令牌 / 独立 mcp-client 行）");
        }
        const editable = this.managerSource.getEditableConfig(serverName, entryId);
        if (editable !== undefined) {
            if (editable.kind === "server-row" && editable.row.isDisabled) {
                throw new Error('服务器 "' + editable.row.serverName + '" 当前已停用，请先启用后再发起 OAuth 授权');
            }
            if (editable.entry.transport !== "streamable-http") {
                throw new Error("只有 streamable-http 的服务器能用 OAuth 登录（stdio 由本地进程自己管凭据）");
            }
            if (normalizeOAuthConfig(editable.entry.oauth) === undefined) {
                throw new Error("该 dsh-mcp-manager 服务器尚未开启原生 OAuth 配置，请先在编辑页中启用 OAuth 并保存");
            }
        }
        const targetName = editable?.kind === "server-row" ? editable.row.serverName : serverName;
        const attempt = await this.managerSource.startAuthorization(targetName);
        if (attempt.phase === "failed") {
            throw new Error(attempt.lastError ?? "启动原生 OAuth 授权失败");
        }
        const flowId = "mgr-" + randomUUID();
        const flow = {
            kind: "native-manager",
            flowId,
            serverKey,
            serverName: targetName,
            attemptId: attempt.id,
            startedAt: Date.now()
        };
        this.flows.set(flowId, flow);
        return {
            flowId,
            authUrl: attempt.authorizationUrl ?? "",
            redirectUri: "",
            expiresInSeconds: Math.max(30, Math.min(900, Number(timeoutSeconds ?? 600))),
            mode: "native",
            phase: attempt.phase
        };
    }
    async startClientFlow(payload, serverKey) {
        const target = await this.clientSource.resolveTarget({
            serverName: payload.serverName,
            entryId: payload.entryId,
            layer: payload.layer
        });
        const config = target.row.config ?? {};
        if (config.transport !== "streamable-http" || typeof config.url !== "string" || config.url === "") {
            throw new Error("只有 streamable-http 的服务器能用 OAuth 登录（stdio 由本地进程自己管凭据）");
        }
        const oauthConfig = normalizeOAuthConfig(config.oauth);
        const creds = this.credentialsService();
        const useNativeClient = oauthConfig !== undefined &&
            typeof creds?.readRecord === "function" &&
            typeof creds?.modifyRecord === "function";
        if (oauthConfig !== undefined && !useNativeClient) {
            throw new Error("该服务器已配置原生 oauth 块，但当前宿主缺少 credentials.modifyRecord 服务，无法写入原生凭据");
        }
        const fetchImpl = this.getFetchImpl();
        const discovery = await discoverMetadataDetailed(config.url, fetchImpl, { probeChallenge: true });
        const metadata = discovery.metadata;
        if (metadata === undefined)
            throw new Error(discoveryFailureMessage(discovery.attempts));
        const configuredUrl = normalizeServerUrl(config.url);
        const resource = typeof discovery.resource === "string" && discovery.resource !== "" ? discovery.resource : configuredUrl;
        const grantServerUrl = new URL(config.url).href;
        const issuer = typeof metadata.issuer === "string" && metadata.issuer.trim() !== ""
            ? metadata.issuer.trim()
            : new URL(metadata.token_endpoint).origin;
        const state = randomBytes(32).toString("base64url");
        const { verifier, challenge } = createPkce();
        const timeoutMs = Math.max(30, Math.min(900, Number(payload.timeoutSeconds ?? 300))) * 1000;
        const loopback = await startLoopbackServer(state, timeoutMs);
        try {
            const configuredClientId = payload.clientId ?? oauthConfig?.clientId;
            const previous = useNativeClient ? undefined : (await loadOAuthStore(this.getDshHome()))[payload.serverName];
            let clientId = configuredClientId;
            let clientSecret;
            let clientInfo;
            if (clientId !== undefined && clientId !== "") {
                clientInfo = { client_id: clientId, issuer };
            }
            else if (previous !== undefined &&
                typeof previous.clientId === "string" &&
                previous.clientId !== "" &&
                previous.redirectUri === loopback.redirectUri &&
                previous.serverUrl === resource) {
                // 仅当 redirectUri 与 serverUrl 完全一致时复用旧动态客户端，避免端口变化引发 redirect_uri_mismatch
                clientId = previous.clientId;
                clientSecret = typeof previous.clientSecret === "string" ? previous.clientSecret : undefined;
                clientInfo = { client_id: clientId, ...(clientSecret ? { client_secret: clientSecret } : {}), issuer };
            }
            else if (typeof metadata.registration_endpoint === "string" && metadata.registration_endpoint !== "") {
                const reg = await registerClient(metadata, loopback.redirectUri, fetchImpl);
                if (reg !== undefined && typeof reg.client_id === "string" && reg.client_id !== "") {
                    clientId = reg.client_id;
                    clientSecret = typeof reg.client_secret === "string" && reg.client_secret !== "" ? reg.client_secret : undefined;
                    clientInfo = { ...reg, issuer };
                }
            }
            else if (typeof previous?.clientId === "string" && previous.clientId !== "") {
                // 无动态注册端点时才回退旧 clientId
                clientId = previous.clientId;
                clientSecret = typeof previous.clientSecret === "string" ? previous.clientSecret : undefined;
                clientInfo = { client_id: clientId, ...(clientSecret ? { client_secret: clientSecret } : {}), issuer };
            }
            if (typeof clientId !== "string" || clientId === "") {
                throw new Error("拿不到 client_id：服务器既不支持动态注册，也没有指定 clientId");
            }
            const effectiveScope = payload.scope ?? oauthConfig?.scope ?? discovery.challengeScope;
            const authUrl = buildAuthorizationUrl(metadata, clientId, loopback.redirectUri, challenge, state, effectiveScope, resource);
            const flowId = (useNativeClient ? "cli-" : "leg-") + randomUUID();
            const flow = {
                kind: useNativeClient ? "native-client" : "legacy",
                flowId,
                serverKey,
                serverName: payload.serverName,
                layer: target.layer,
                entryId: typeof target.row.id === "string" ? target.row.id : undefined,
                oauthConfig,
                state,
                clientId,
                clientSecret,
                clientInfo,
                metadata,
                issuer,
                redirectUri: loopback.redirectUri,
                verifier,
                resource,
                grantServerUrl,
                status: "pending",
                phase: "waiting-browser",
                startedAt: Date.now(),
                loopback
            };
            this.flows.set(flowId, flow);
            loopback.waitForCode().then((result) => {
                if (flow.status !== "pending")
                    return;
                flow.code = result.code;
            }, (error) => {
                if (flow.status !== "pending")
                    return;
                flow.status = "failed";
                flow.phase = "failed";
                flow.error = error instanceof Error ? error.message : String(error);
            });
            return {
                flowId,
                authUrl,
                redirectUri: loopback.redirectUri,
                expiresInSeconds: Math.round(timeoutMs / 1000),
                mode: useNativeClient ? "native" : "legacy",
                phase: "waiting-browser"
            };
        }
        catch (error) {
            await loopback.close().catch(() => { });
            throw error;
        }
    }
    /** 轮询一次 OAuth 流程（单飞保护：exchanging 期间绝不重复 exchangeCode）。 */
    async poll(flowId) {
        const flow = this.flows.get(flowId);
        if (flow === undefined)
            throw new Error("这次登录流程不存在或已经结束，请重新点一次登录");
        if (flow.kind === "native-manager") {
            const state = this.managerSource.pollAuthorization(flow.serverName, flow.attemptId);
            if (state.status !== "pending")
                this.flows.delete(flowId);
            return stripUndefined({
                status: state.status,
                phase: state.phase,
                authUrl: state.authUrl,
                serverName: flow.serverName,
                error: state.error
            });
        }
        if (flow.status === "cancelled") {
            this.flows.delete(flowId);
            await flow.loopback.close().catch(() => { });
            return { status: "cancelled", phase: "cancelled", serverName: flow.serverName };
        }
        if (flow.status === "failed") {
            this.flows.delete(flowId);
            await flow.loopback.close().catch(() => { });
            return { status: "failed", phase: "failed", error: flow.error ?? "授权失败", serverName: flow.serverName };
        }
        if (flow.status === "exchanging") {
            return { status: "pending", phase: "exchanging", serverName: flow.serverName };
        }
        if (flow.status === "done") {
            this.flows.delete(flowId);
            return stripUndefined({
                status: "done",
                phase: "authorized",
                serverName: flow.serverName,
                expiresAt: flow.expiresAt ?? null,
                header: flow.header
            });
        }
        if (flow.code === undefined) {
            return { status: "pending", phase: flow.phase, serverName: flow.serverName };
        }
        flow.status = "exchanging";
        flow.phase = "exchanging";
        try {
            const { tokens, raw } = await exchangeCodeDetailed(flow.metadata, flow.clientId, flow.code, flow.verifier, flow.redirectUri, flow.resource, this.getFetchImpl(), flow.clientSecret);
            if (flow.status === "cancelled") {
                this.flows.delete(flowId);
                await flow.loopback.close().catch(() => { });
                return { status: "cancelled", phase: "cancelled", serverName: flow.serverName };
            }
            if (flow.kind === "native-client" && flow.oauthConfig !== undefined) {
                await this.commitNativeClientGrant(flow, tokens, raw);
                flow.status = "done";
                flow.phase = "authorized";
                flow.expiresAt = tokens.expiresAt ?? null;
                await flow.loopback.close().catch(() => { });
                this.flows.delete(flowId);
                return {
                    status: "done",
                    phase: "authorized",
                    serverName: flow.serverName,
                    expiresAt: flow.expiresAt
                };
            }
            // legacy 模式：落盘 oauth.json + 同步 Authorization 头
            const now = Date.now();
            const record = stripUndefined({
                ...tokens,
                clientId: flow.clientId,
                clientSecret: flow.clientSecret,
                redirectUri: flow.redirectUri,
                serverUrl: flow.resource,
                resource: flow.resource,
                tokenEndpoint: flow.metadata.token_endpoint,
                obtainedAt: now,
                updatedAt: now
            });
            await saveOAuthRecord(this.getDshHome(), flow.serverName, record);
            this.scheduler?.schedule(flow.serverName, record);
            const header = authorizationHeader(tokens);
            await this.clientSource.writeAuthHeader(flow.serverName, header, flow.layer);
            flow.status = "done";
            flow.phase = "authorized";
            flow.expiresAt = tokens.expiresAt ?? null;
            flow.header = header;
            await flow.loopback.close().catch(() => { });
            const found = await this.clientSource.findByServerName(flow.serverName, flow.layer);
            if (found !== undefined && typeof found.row.id === "string") {
                await waitForLoaderState(this.ctx, found.row.id, (entry) => entry !== undefined).catch(() => { });
            }
            this.flows.delete(flowId);
            return {
                status: "done",
                phase: "authorized",
                serverName: flow.serverName,
                expiresAt: flow.expiresAt,
                header
            };
        }
        catch (error) {
            flow.status = "failed";
            flow.phase = "failed";
            flow.error = redactOAuthText(error instanceof Error ? error.message : String(error));
            await flow.loopback.close().catch(() => { });
            this.flows.delete(flowId);
            return { status: "failed", phase: "failed", error: flow.error, serverName: flow.serverName };
        }
    }
    /** 按 DSH 0.2.3 `ClientRecordSchema` + `GrantSchema` 写入原生凭据仓库。 */
    async commitNativeClientGrant(flow, tokens, rawTokens) {
        const creds = this.credentialsService();
        if (creds === undefined || typeof creds.modifyRecord !== "function" || flow.oauthConfig === undefined) {
            throw new Error("宿主 credentials 服务不可用，无法写入原生 OAuth 凭据");
        }
        const clientKey = computeNativeClientKey(flow.oauthConfig.credentialKey, flow.grantServerUrl, flow.issuer, flow.redirectUri, flow.oauthConfig.clientId, flow.oauthConfig.scope);
        const clientInfo = flow.clientInfo ?? { client_id: flow.clientId };
        await creds.modifyRecord(clientKey, () => Promise.resolve(wrapGrantRecord({
            version: 1,
            type: "mcp-oauth-client",
            issuer: flow.issuer,
            information: clientInfo
        })));
        const oauthTokens = stripUndefined({
            access_token: typeof rawTokens?.access_token === "string" ? rawTokens.access_token : tokens.accessToken,
            token_type: typeof rawTokens?.token_type === "string" ? rawTokens.token_type : tokens.tokenType ?? "Bearer",
            expires_in: typeof rawTokens?.expires_in === "number" ? rawTokens.expires_in : undefined,
            scope: typeof rawTokens?.scope === "string" ? rawTokens.scope : tokens.scope,
            refresh_token: typeof rawTokens?.refresh_token === "string" ? rawTokens.refresh_token : tokens.refreshToken
        });
        const grantPayload = stripUndefined({
            version: 1,
            type: "mcp-oauth-grant",
            id: randomUUID(),
            serverUrl: flow.grantServerUrl,
            issuer: flow.issuer,
            clientKey,
            clientId: flow.clientId,
            configuredClientId: flow.oauthConfig.clientId,
            configuredScope: flow.oauthConfig.scope,
            resource: flow.resource,
            metadata: flow.metadata,
            tokens: oauthTokens,
            expiresAt: typeof tokens.expiresAt === "number" ? tokens.expiresAt : undefined
        });
        await creds.modifyRecord(flow.oauthConfig.credentialKey, () => Promise.resolve(wrapGrantRecord(grantPayload)));
    }
    /** 取消一次进行中的 OAuth 登录并立即回收资源。 */
    async cancel(flowId) {
        const flow = this.flows.get(flowId);
        if (flow === undefined)
            return { cancelled: false };
        await this.abortFlow(flow);
        return { cancelled: true };
    }
    /** 查询服务器 OAuth 状态（兼容 native-manager / native-client / legacy）。 */
    async status(ref) {
        const source = this.resolveSourceKind(ref);
        if (source === "manager") {
            const editable = this.managerSource.getEditableConfig(ref.serverName, ref.entryId);
            const targetName = editable?.kind === "server-row" ? editable.row.serverName : ref.serverName;
            const oauthConfig = normalizeOAuthConfig(editable?.entry?.oauth);
            const runtime = this.managerSource.runtimeMap().get(targetName);
            const hint = oauthConfig !== undefined ? await this.readNativeGrantHint(oauthConfig.credentialKey) : undefined;
            const waitingAuth = runtime?.status?.state === "waiting-authorization";
            const expired = typeof hint?.expiresAt === "number" ? Date.now() >= hint.expiresAt : false;
            const connected = !waitingAuth && (runtime?.status?.state === "connected" || (hint !== undefined && !expired));
            return stripUndefined({
                mode: "native",
                connected,
                headerReady: hint !== undefined,
                credentialKey: oauthConfig?.credentialKey,
                expiresAt: hint !== undefined ? (hint.expiresAt ?? null) : null,
                expired,
                needsReauth: waitingAuth || (oauthConfig !== undefined && hint === undefined) ? true : undefined,
                authorizationReason: waitingAuth && typeof runtime?.status?.reason === "string" ? runtime.status.reason : undefined,
                refreshError: runtime?.authorization?.lastError,
                canRefresh: hint?.hasRefreshToken === true ? true : undefined
            });
        }
        const found = await this.clientSource.findByServerName(ref.serverName, ref.layer);
        const config = found?.row.config ?? {};
        const oauthConfig = normalizeOAuthConfig(config.oauth);
        if (oauthConfig !== undefined) {
            const hint = await this.readNativeGrantHint(oauthConfig.credentialKey);
            const expired = typeof hint?.expiresAt === "number" ? Date.now() >= hint.expiresAt : false;
            return stripUndefined({
                mode: "native",
                connected: hint !== undefined && !expired,
                headerReady: hint !== undefined,
                credentialKey: oauthConfig.credentialKey,
                expiresAt: hint !== undefined ? (hint.expiresAt ?? null) : null,
                expired,
                needsReauth: hint === undefined || (expired && hint.hasRefreshToken !== true) ? true : undefined,
                authorizationReason: hint === undefined ? "missing" : expired ? "expired" : undefined,
                canRefresh: hint?.hasRefreshToken === true ? true : undefined
            });
        }
        const store = await loadOAuthStore(this.getDshHome());
        const record = store[ref.serverName];
        if (record === undefined) {
            return { mode: "legacy", connected: false, headerReady: false, expiresAt: null, expired: false };
        }
        const headers = asRecord(config.headers) ?? {};
        const authHeader = Object.entries(headers).find(([k]) => k.toLowerCase() === "authorization")?.[1];
        const caps = this.managerSource.capabilities();
        return stripUndefined({
            mode: "legacy",
            connected: typeof authHeader === "string" && authHeader.indexOf("Bearer ") === 0,
            headerReady: typeof record.accessToken === "string",
            expiresAt: typeof record.expiresAt === "number" ? record.expiresAt : null,
            expired: isExpired(record),
            needsReauth: record.needsReauth === true ? true : undefined,
            refreshError: typeof record.refreshError === "string" ? record.refreshError : undefined,
            canRefresh: typeof record.refreshToken === "string" &&
                record.refreshToken !== "" &&
                typeof record.tokenEndpoint === "string" &&
                record.tokenEndpoint !== "",
            canMigrateToNative: caps.clientSupportsNativeOAuth ? true : undefined,
            updatedAt: typeof record.updatedAt === "number" ? record.updatedAt : undefined
        });
    }
    /** 手动刷新令牌（原生 OAuth 经 credentials.modifyRecord 刷新，旧版走 OAuthRefreshScheduler）。 */
    async refresh(ref) {
        const source = this.resolveSourceKind(ref);
        let nativeKey;
        if (source === "manager") {
            const editable = this.managerSource.getEditableConfig(ref.serverName, ref.entryId);
            nativeKey = normalizeOAuthConfig(editable?.entry?.oauth)?.credentialKey;
        }
        else {
            const found = await this.clientSource.findByServerName(ref.serverName, ref.layer);
            nativeKey = normalizeOAuthConfig(found?.row.config?.oauth)?.credentialKey;
        }
        if (nativeKey !== undefined) {
            return this.refreshNativeGrant(ref.serverName, nativeKey);
        }
        const res = await this.getOrCreateScheduler().refreshServer(ref.serverName, { force: true });
        return stripUndefined({
            ok: res.ok,
            serverName: ref.serverName,
            expiresAt: res.expiresAt ?? null,
            syncedFromDisk: res.syncedFromDisk,
            needsReauth: res.needsReauth,
            error: res.error
        });
    }
    async refreshNativeGrant(serverName, credentialKey) {
        const creds = this.credentialsService();
        if (creds === undefined || typeof creds.readRecord !== "function" || typeof creds.modifyRecord !== "function") {
            return { ok: false, serverName, error: "当前宿主缺少 credentials.modifyRecord，无法手动刷新原生令牌" };
        }
        const hint = await this.readNativeGrantHint(credentialKey);
        const grant = hint?.grant;
        if (grant === undefined) {
            return { ok: false, serverName, needsReauth: true, error: "尚未授权或授权记录已缺失，请点击登录" };
        }
        const refreshToken = grant.tokens?.refresh_token;
        const tokenEndpoint = grant.metadata?.token_endpoint;
        if (typeof refreshToken !== "string" || refreshToken === "") {
            return { ok: false, serverName, needsReauth: true, error: "授权服务器未提供 refresh_token，过期后需重新登录" };
        }
        if (typeof tokenEndpoint !== "string" || tokenEndpoint === "") {
            return { ok: false, serverName, needsReauth: false, error: "缺少 token_endpoint 元数据，DSH 会在需要时自动刷新" };
        }
        let clientSecret;
        if (typeof grant.clientKey === "string") {
            try {
                const clientRec = await creds.readRecord(grant.clientKey);
                const secret = clientRec?.payload?.information?.client_secret;
                if (typeof secret === "string" && secret !== "")
                    clientSecret = secret;
            }
            catch {
                // ignore missing client secret
            }
        }
        try {
            const refreshed = await refreshTokens({ token_endpoint: tokenEndpoint }, grant.clientId ?? "", refreshToken, grant.resource, this.getFetchImpl(), clientSecret);
            const nextExpiresAt = typeof refreshed.expiresAt === "number" ? refreshed.expiresAt : undefined;
            await creds.modifyRecord(credentialKey, (current) => {
                if (current?.kind !== "grant" || current?.payload?.type !== "mcp-oauth-grant")
                    return Promise.resolve(undefined);
                const cur = current.payload;
                const nextTokens = stripUndefined({
                    ...cur.tokens,
                    access_token: refreshed.accessToken,
                    token_type: refreshed.tokenType ?? cur.tokens?.token_type ?? "Bearer",
                    refresh_token: refreshed.refreshToken ?? cur.tokens?.refresh_token,
                    scope: refreshed.scope ?? cur.tokens?.scope,
                    expires_in: nextExpiresAt !== undefined ? Math.max(1, Math.round((nextExpiresAt - Date.now()) / 1000)) : cur.tokens?.expires_in
                });
                const nextGrant = stripUndefined({ ...cur, tokens: nextTokens, expiresAt: nextExpiresAt });
                return Promise.resolve(wrapGrantRecord(nextGrant));
            });
            return { ok: true, serverName, expiresAt: nextExpiresAt ?? null };
        }
        catch (error) {
            return stripUndefined({
                ok: false,
                serverName,
                needsReauth: error?.permanent === true ? true : false,
                error: redactOAuthText(String(error?.message ?? error))
            });
        }
    }
    /** 断开 OAuth（native-manager 走 signOut，native-client 删 grant 记录，legacy 清头与 oauth.json）。 */
    async disconnect(ref) {
        const source = this.resolveSourceKind(ref);
        await this.cancelPreviousForServer(this.flowServerKey({ ...ref, source }));
        this.scheduler?.unschedule(ref.serverName);
        if (source === "manager") {
            const editable = this.managerSource.getEditableConfig(ref.serverName, ref.entryId);
            const targetName = editable?.kind === "server-row" ? editable.row.serverName : ref.serverName;
            if (editable?.kind === "server-row" && editable.row.isDisabled) {
                const oauthConfig = normalizeOAuthConfig(editable.entry.oauth);
                if (oauthConfig !== undefined) {
                    const creds = this.credentialsService();
                    if (creds !== undefined && typeof creds.deleteRecord === "function") {
                        await creds.deleteRecord(oauthConfig.credentialKey);
                    }
                }
            }
            else if (this.managerSource.capabilities().managerSupportsNativeOAuth) {
                await this.managerSource.signOut(targetName);
            }
            await removeOAuthRecord(this.getDshHome(), targetName).catch(() => { });
            return { disconnected: true, serverName: targetName };
        }
        const found = await this.clientSource.findByServerName(ref.serverName, ref.layer);
        const oauthConfig = normalizeOAuthConfig(found?.row.config?.oauth);
        if (oauthConfig !== undefined) {
            const creds = this.credentialsService();
            if (creds !== undefined && typeof creds.deleteRecord === "function") {
                await creds.deleteRecord(oauthConfig.credentialKey);
            }
            await removeOAuthRecord(this.getDshHome(), ref.serverName).catch(() => { });
            return { disconnected: true, serverName: ref.serverName };
        }
        await this.clientSource.writeAuthHeader(ref.serverName, undefined, ref.layer);
        await removeOAuthRecord(this.getDshHome(), ref.serverName);
        if (found !== undefined && typeof found.row.id === "string") {
            await waitForLoaderState(this.ctx, found.row.id, (entry) => entry !== undefined).catch(() => { });
        }
        return { disconnected: true, serverName: ref.serverName };
    }
    /** 一键把旧版面板 OAuth（明文 Authorization + oauth.json）迁移到 DSH 0.2.3 原生 OAuth 块。 */
    async migrateToNative(ref) {
        const source = this.resolveSourceKind(ref);
        const caps = this.managerSource.capabilities();
        const store = await loadOAuthStore(this.getDshHome()).catch(() => ({}));
        const oldRec = store[ref.serverName];
        const oauthConfig = {
            credentialKey: defaultCredentialKey(ref.serverName),
            ...(typeof oldRec?.scope === "string" && oldRec.scope.trim() !== "" ? { scope: oldRec.scope.trim() } : {})
        };
        if (source === "manager") {
            if (!caps.managerSupportsNativeOAuth) {
                throw new Error("当前宿主的 dsh-mcp-manager 不支持原生 OAuth（需升级到 DSH 0.2.3+）");
            }
            const server = await this.managerSource.enableNativeOAuth(ref.serverName, oauthConfig, (key) => this.readNativeGrantHint(key), ref.entryId);
            this.scheduler?.unschedule(ref.serverName);
            await removeOAuthRecord(this.getDshHome(), ref.serverName).catch(() => { });
            return {
                ok: true,
                server,
                message: "已迁移到 DSH 原生 OAuth（已清除旧 Authorization 头），请点击「OAuth 登录」完成一次原生授权"
            };
        }
        if (!caps.clientSupportsNativeOAuth) {
            throw new Error("当前宿主版本不支持独立 dsh-mcp-client 的原生 OAuth（需升级到 DSH 0.2.3+）");
        }
        const server = await this.clientSource.enableNativeOAuth({ serverName: ref.serverName, entryId: ref.entryId, layer: ref.layer }, oauthConfig, async (row) => this.clientOAuthSummary(serverNameOfRow(row) ?? ref.serverName, [], normalizeOAuthConfig(row.config?.oauth)));
        this.scheduler?.unschedule(ref.serverName);
        await removeOAuthRecord(this.getDshHome(), ref.serverName).catch(() => { });
        return {
            ok: true,
            server,
            message: "已迁移到 DSH 原生 OAuth（已清除明文 Authorization 头并补齐 inject: [credentials]），请点击「OAuth 登录」完成一次原生授权"
        };
    }
    /** 插件卸载时清理所有未完成的 loopback 回调服务器，防止端口与句柄泄漏。 */
    dispose() {
        const active = [...this.flows.values()];
        this.flows.clear();
        for (const flow of active) {
            if (flow.kind === "native-manager") {
                void this.managerSource.cancelAuthorization(flow.serverName, flow.attemptId).catch(() => { });
            }
            else {
                flow.status = "cancelled";
                void flow.loopback.close().catch(() => { });
            }
        }
    }
}
