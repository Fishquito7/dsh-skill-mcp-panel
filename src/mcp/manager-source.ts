/**
 * dsh-skill-mcp-panel —— `@deepseek-ai/dsh-mcp-manager` 数据源（Issue #106 / #102 / #104）。
 *
 * 通过宿主公开服务读写 manager 托管的服务器：
 *   - `ctx.get("settings").describe()` / `.mutate()` 读写 `config.servers`（保留 revision 并发校验、锁与热 reconcile）；
 *   - `ctx.get("mcpManager").list()` / `.probe()` / `.restart()` 读取实时状态、探针测试、单服重启；
 *   - DSH 0.2.3+ 额外提供 `.startAuthorization()` / `.cancelAuthorization()` / `.signOut()` 原生 OAuth 能力；
 *   - 兼容 DSH 0.2.0 / 0.2.1（无 manager）与 0.2.2（无 toolLoading / 原生 oauth）。
 */
import { isJsExprValue } from "../patch-editor.js";
import {
  assertNoOAuthHeaderConflict,
  loaderToolNameFor,
  normalizeOAuthConfig,
  type McpOAuthConfig,
  type McpServerInput,
  type McpServerView,
  type McpToolLoading
} from "./model.js";
import {
  MANAGER_PLUGIN_NAME,
  MANAGER_SOURCE,
  inputToManagerEntry,
  managerEntryEnabled,
  managerEntryText,
  managerEntryToView,
  parseManagerEntryText,
  phaseOfManagerStatus,
  probeResultOf,
  registeredServerToView,
  runtimeStatusOf,
  type ManagerEntry
} from "./manager-model.js";
import { loaderEntries, mcpToolCount } from "./status.js";
import type { McpProbeResult } from "./probe.js";

export interface McpHostCapabilities {
  hasManager: boolean;
  managerWritable: boolean;
  managerSupportsToolLoading: boolean;
  managerSupportsNativeOAuth: boolean;
  clientSupportsNativeOAuth: boolean;
  defaultCreateTarget: "client" | "manager";
}

export interface ManagerSnapshot {
  ns: string;
  revision: unknown;
  entries: Record<string, ManagerEntry>;
  baseEntries: Record<string, ManagerEntry>;
  schema: unknown;
}

export interface ManagerRuntimeEntry {
  name: string;
  configured: boolean;
  status: any;
  authorization?: {
    id: string;
    phase: string;
    authorizationUrl?: string;
    lastError?: string;
  };
}

export interface NativeGrantHint {
  expiresAt?: number;
  hasRefreshToken?: boolean;
  updatedAt?: number;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function stripUndefined(value: any): any {
  if (Array.isArray(value)) return value.map((item) => stripUndefined(item));
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (item === undefined) continue;
      out[key] = stripUndefined(item);
    }
    return out;
  }
  return value;
}

function schemaContainsKey(schema: unknown, targetKey: string, depth = 0, seen = new Set<unknown>()): boolean {
  if (depth > 10 || schema === null || schema === undefined || typeof schema !== "object") return false;
  if (seen.has(schema)) return false;
  seen.add(schema);
  if (Array.isArray(schema)) {
    return schema.some((item) => schemaContainsKey(item, targetKey, depth + 1, seen));
  }
  const obj = schema as Record<string, unknown>;
  if (targetKey in obj) return true;
  for (const val of Object.values(obj)) {
    if (schemaContainsKey(val, targetKey, depth + 1, seen)) return true;
  }
  return false;
}

function detectOnDemandTool(ctx: any, serverName: string): boolean {
  try {
    const view = ctx?.tools?.view?.(undefined);
    const loaderName = loaderToolNameFor(serverName);
    const known = view?.knownNames;
    if (known instanceof Set) return known.has(loaderName);
    if (Array.isArray(known)) return known.includes(loaderName);
  } catch {
    // tools service unavailable
  }
  return false;
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class ManagerSource {
  constructor(private readonly ctx: any) {}

  private service(name: string): any {
    try {
      return typeof this.ctx?.get === "function" ? this.ctx.get(name) : undefined;
    } catch {
      return undefined;
    }
  }

  private mcpManagerService(): any {
    return this.service("mcpManager");
  }

  private settingsService(): any {
    return this.service("settings");
  }

  private managerLoaderNs(): string | undefined {
    const entries = loaderEntries(this.ctx);
    for (const entry of entries) {
      const pluginName = entry?.options?.name ?? entry?.name;
      if (pluginName === MANAGER_PLUGIN_NAME) {
        const id = entry?.options?.id ?? entry?.id;
        if (typeof id === "string" && id !== "") return id;
      }
    }
    return undefined;
  }

  /** 读取 dsh-mcp-manager 在 settings 服务中的当前快照（无 manager 或无 settings 时返回 undefined）。 */
  snapshot(): ManagerSnapshot | undefined {
    const settings = this.settingsService();
    if (settings === undefined || typeof settings.describe !== "function") return undefined;
    let rows: any[];
    try {
      const described = settings.describe();
      rows = Array.isArray(described) ? described : [];
    } catch {
      return undefined;
    }
    const loaderNs = this.managerLoaderNs();
    let desc = loaderNs !== undefined ? rows.find((row) => row?.ns === loaderNs) : undefined;
    if (desc === undefined) {
      desc = rows.find(
        (row) =>
          row?.plugin === MANAGER_PLUGIN_NAME ||
          row?.name === MANAGER_PLUGIN_NAME ||
          (loaderNs === undefined && row?.ns === "mcp-manager")
      );
    }
    if (desc === undefined || typeof desc.ns !== "string") return undefined;
    const rawValue = asRecord(desc.value);
    const rawServers = asRecord(rawValue?.servers) ?? {};
    const entries: Record<string, ManagerEntry> = {};
    for (const [k, v] of Object.entries(rawServers)) {
      const rec = asRecord(v);
      if (rec !== undefined) entries[k] = rec;
    }
    const rawBase = asRecord(desc.base);
    const rawBaseServers = asRecord(rawBase?.servers) ?? {};
    const baseEntries: Record<string, ManagerEntry> = {};
    for (const [k, v] of Object.entries(rawBaseServers)) {
      const rec = asRecord(v);
      if (rec !== undefined) baseEntries[k] = rec;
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
  runtimeMap(): Map<string, ManagerRuntimeEntry> {
    const out = new Map<string, ManagerRuntimeEntry>();
    const manager = this.mcpManagerService();
    if (manager === undefined || typeof manager.list !== "function") return out;
    try {
      const list = manager.list();
      if (!Array.isArray(list)) return out;
      for (const item of list) {
        if (item === null || typeof item !== "object" || typeof item.name !== "string") continue;
        out.set(item.name, {
          name: item.name,
          configured: item.configured === true,
          status: item.status,
          authorization: item.authorization
        });
      }
    } catch {
      // manager list unavailable
    }
    return out;
  }

  /** 探测当前宿主的 MCP 能力（精准区分 DSH 0.2.0 / 0.2.2 / 0.2.3+）。 */
  capabilities(): McpHostCapabilities {
    const manager = this.mcpManagerService();
    const settings = this.settingsService();
    const snap = this.snapshot();
    const hasManager = manager !== undefined || snap !== undefined;
    const managerWritable = snap !== undefined && typeof settings?.mutate === "function";
    const managerSupportsNativeOAuth =
      typeof manager?.startAuthorization === "function" && typeof manager?.signOut === "function";
    const managerSupportsToolLoading =
      managerSupportsNativeOAuth || (snap?.schema !== undefined && schemaContainsKey(snap.schema, "toolLoading"));

    const creds = this.service("credentials");
    const hasCredentialRecords =
      typeof creds?.readRecord === "function" &&
      typeof creds?.modifyRecord === "function" &&
      typeof creds?.deleteRecord === "function";
    const hasAuthorizationService = this.service("authorization") !== undefined;
    // DSH 0.2.2 已具备 credentials.readRecord/modifyRecord，但 dsh-mcp-client 尚未支持 oauth；
    // 有 manager 时以 managerSupportsNativeOAuth 为准（同版本发布），无 manager 时看 authorization 服务。
    const clientSupportsNativeOAuth =
      hasCredentialRecords && (manager !== undefined ? managerSupportsNativeOAuth : hasAuthorizationService);

    return {
      hasManager,
      managerWritable,
      managerSupportsToolLoading,
      managerSupportsNativeOAuth,
      clientSupportsNativeOAuth,
      defaultCreateTarget: managerWritable ? "manager" : "client"
    };
  }

  /** 是否存在指定名称的 manager 服务器（含插件注册）。 */
  hasServer(name: string): boolean {
    const snap = this.snapshot();
    if (snap !== undefined && Object.hasOwn(snap.entries, name)) return true;
    const runtime = this.runtimeMap().get(name);
    return runtime !== undefined && runtime.configured;
  }

  /** 是否属于可编辑的 `config.servers` 条目。 */
  hasConfiguredServer(name: string): boolean {
    const snap = this.snapshot();
    return snap !== undefined && Object.hasOwn(snap.entries, name);
  }

  /** 返回所有 manager 已知的 serverName（含插件注册）。 */
  allServerNames(): Set<string> {
    const names = new Set<string>();
    const snap = this.snapshot();
    if (snap !== undefined) {
      for (const name of Object.keys(snap.entries)) names.add(name);
    }
    for (const [name, item] of this.runtimeMap()) {
      if (item.configured) names.add(name);
    }
    return names;
  }

  /** 返回所有 manager 服务器的 toolLoading 模式映射，供 ToolFilterController 识别 on-demand。 */
  serverLoadingMap(): Map<string, McpToolLoading> {
    const out = new Map<string, McpToolLoading>();
    const snap = this.snapshot();
    if (snap !== undefined) {
      for (const [name, entry] of Object.entries(snap.entries)) {
        out.set(name, entry.toolLoading === "on-demand" ? "on-demand" : "eager");
      }
    }
    for (const [name, item] of this.runtimeMap()) {
      if (item.configured && !out.has(name)) {
        out.set(name, detectOnDemandTool(this.ctx, name) ? "on-demand" : "eager");
      }
    }
    return out;
  }

  private buildNativeOAuthSummary(
    oauthConfig: McpOAuthConfig | undefined,
    runtime: ManagerRuntimeEntry | undefined,
    grantHint: NativeGrantHint | undefined
  ) {
    const rtStatus = runtimeStatusOf(runtime?.status);
    const attempt = runtime?.authorization;
    if (oauthConfig === undefined && attempt === undefined && rtStatus?.state !== "waiting-authorization") {
      return undefined;
    }
    const waitingAuth = rtStatus?.state === "waiting-authorization";
    const expired = typeof grantHint?.expiresAt === "number" ? Date.now() >= grantHint.expiresAt : false;
    const connected =
      !waitingAuth &&
      (rtStatus?.state === "connected" || (grantHint !== undefined && !expired));
    const needsReauth = waitingAuth || attempt?.phase === "failed";
    return stripUndefined({
      mode: "native" as const,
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

  private decorateConfigured(
    name: string,
    entry: ManagerEntry,
    runtime: ManagerRuntimeEntry | undefined,
    grantHint?: NativeGrantHint
  ) {
    const base = managerEntryToView(name, entry);
    if (base === undefined) return undefined;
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

  /** 列出全部 manager 服务器（config.servers 可编辑条目 + 插件注册只读条目）。 */
  async list(readGrantHint?: (credentialKey: string) => Promise<NativeGrantHint | undefined>): Promise<any[]> {
    const snap = this.snapshot();
    const runtimeByName = this.runtimeMap();
    const out: any[] = [];
    const seen = new Set<string>();

    if (snap !== undefined) {
      for (const [name, entry] of Object.entries(snap.entries)) {
        seen.add(name);
        const oauthConfig = normalizeOAuthConfig(entry.oauth);
        const grantHint =
          oauthConfig !== undefined && readGrantHint !== undefined
            ? await readGrantHint(oauthConfig.credentialKey).catch(() => undefined)
            : undefined;
        const view = this.decorateConfigured(name, entry, runtimeByName.get(name), grantHint);
        if (view !== undefined) out.push(view);
      }
    }

    // 插件通过 ctx.mcpManager.register() 动态注册的只读服务器
    for (const [name, runtime] of runtimeByName) {
      if (!runtime.configured || seen.has(name)) continue;
      const toolCount = mcpToolCount(this.ctx, name);
      const base = registeredServerToView(
        name,
        runtime.status,
        runtime.authorization,
        toolCount,
        detectOnDemandTool(this.ctx, name)
      );
      if (base === undefined) continue;
      const oauth = this.buildNativeOAuthSummary(undefined, runtime, undefined);
      out.push(
        stripUndefined({
          ...base,
          managed: true,
          fiberPhase: phaseOfManagerStatus(runtime.status),
          toolCount,
          oauth
        })
      );
    }

    return out;
  }

  private async mutate(ops: Array<{ op: "set" | "unset"; path: string[]; value?: unknown }>): Promise<void> {
    const settings = this.settingsService();
    const snap = this.snapshot();
    if (snap === undefined || settings === undefined || typeof settings.mutate !== "function") {
      throw new Error("当前宿主未启用可写的 dsh-mcp-manager 设置服务");
    }
    await settings.mutate(snap.ns, ops, snap.revision);
  }

  private assertNameFree(name: string, snap: ManagerSnapshot, forbiddenNames: Set<string>, allowedName?: string): void {
    if (name === allowedName) return;
    if (Object.hasOwn(snap.entries, name)) {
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

  private assertEditable(name: string, snap: ManagerSnapshot): ManagerEntry {
    if (Object.hasOwn(snap.entries, name)) return snap.entries[name];
    const runtime = this.runtimeMap().get(name);
    if (runtime !== undefined && runtime.configured) {
      throw new Error('"' + name + '" 是插件通过 mcpManager.register() 动态注册的只读服务器，不能编辑或删除');
    }
    throw new Error('dsh-mcp-manager 中不存在服务器 "' + name + '"');
  }

  /** 在 dsh-mcp-manager 中新建一条服务器。 */
  async create(
    input: McpServerInput,
    enabled: boolean,
    forbiddenNames: Set<string>,
    readGrantHint?: (credentialKey: string) => Promise<NativeGrantHint | undefined>
  ) {
    const snap = this.snapshot();
    if (snap === undefined) throw new Error("当前宿主未挂载 dsh-mcp-manager");
    this.assertNameFree(input.serverName, snap, forbiddenNames);
    const caps = this.capabilities();
    const entry = inputToManagerEntry(input, {}, {
      supportsToolLoading: caps.managerSupportsToolLoading,
      supportsNativeOAuth: caps.managerSupportsNativeOAuth,
      enabled
    });
    await this.mutate([{ op: "set", path: ["servers", input.serverName], value: entry }]);
    const latest = this.snapshot()?.entries[input.serverName] ?? entry;
    const oauthConfig = normalizeOAuthConfig(latest.oauth);
    const grantHint =
      oauthConfig !== undefined && readGrantHint !== undefined
        ? await readGrantHint(oauthConfig.credentialKey).catch(() => undefined)
        : undefined;
    const server = this.decorateConfigured(input.serverName, latest, this.runtimeMap().get(input.serverName), grantHint);
    if (server === undefined) throw new Error("写入成功但生成的 manager 服务器视图无效");
    return { server, reconciled: true };
  }

  /** 编辑（或改名）一条已存在的 dsh-mcp-manager 服务器。 */
  async save(
    input: McpServerInput,
    previousName: string,
    forbiddenNames: Set<string>,
    readGrantHint?: (credentialKey: string) => Promise<NativeGrantHint | undefined>
  ) {
    const snap = this.snapshot();
    if (snap === undefined) throw new Error("当前宿主未挂载 dsh-mcp-manager");
    const previous = this.assertEditable(previousName, snap);
    this.assertNameFree(input.serverName, snap, forbiddenNames, previousName);
    const caps = this.capabilities();
    const entry = inputToManagerEntry(input, previous, {
      supportsToolLoading: caps.managerSupportsToolLoading,
      supportsNativeOAuth: caps.managerSupportsNativeOAuth
    });
    const ops: Array<{ op: "set" | "unset"; path: string[]; value?: unknown }> =
      input.serverName !== previousName
        ? [
            { op: "unset", path: ["servers", previousName] },
            { op: "set", path: ["servers", input.serverName], value: entry }
          ]
        : [{ op: "set", path: ["servers", previousName], value: entry }];
    await this.mutate(ops);
    const latest = this.snapshot()?.entries[input.serverName] ?? entry;
    const oauthConfig = normalizeOAuthConfig(latest.oauth);
    const grantHint =
      oauthConfig !== undefined && readGrantHint !== undefined
        ? await readGrantHint(oauthConfig.credentialKey).catch(() => undefined)
        : undefined;
    const server = this.decorateConfigured(input.serverName, latest, this.runtimeMap().get(input.serverName), grantHint);
    if (server === undefined) throw new Error("写入成功但生成的 manager 服务器视图无效");
    return { server, reconciled: true };
  }

  /** 启停一条 manager 服务器。 */
  async setEnabled(
    name: string,
    enabled: boolean,
    readGrantHint?: (credentialKey: string) => Promise<NativeGrantHint | undefined>
  ) {
    const snap = this.snapshot();
    if (snap === undefined) throw new Error("当前宿主未挂载 dsh-mcp-manager");
    const previous = this.assertEditable(name, snap);
    const baseEntry = snap.baseEntries[name];
    const op =
      !enabled || baseEntry?.enabled === false
        ? ({ op: "set" as const, path: ["servers", name, "enabled"], value: enabled })
        : ({ op: "unset" as const, path: ["servers", name, "enabled"] });
    await this.mutate([op]);
    const latest = this.snapshot()?.entries[name] ?? { ...previous, enabled };
    const oauthConfig = normalizeOAuthConfig(latest.oauth);
    const grantHint =
      oauthConfig !== undefined && readGrantHint !== undefined
        ? await readGrantHint(oauthConfig.credentialKey).catch(() => undefined)
        : undefined;
    const server = this.decorateConfigured(name, latest, this.runtimeMap().get(name), grantHint);
    if (server === undefined) throw new Error("写入成功但生成的 manager 服务器视图无效");
    return { server, reconciled: true };
  }

  /** 删除一条 manager 服务器。 */
  async remove(name: string) {
    const snap = this.snapshot();
    if (snap === undefined) throw new Error("当前宿主未挂载 dsh-mcp-manager");
    this.assertEditable(name, snap);
    await this.mutate([{ op: "unset", path: ["servers", name] }]);
    return { ok: true, reconciled: true };
  }

  /** 读出单条 manager 条目的 YAML 原文。 */
  readRaw(name: string) {
    const snap = this.snapshot();
    if (snap === undefined) throw new Error("当前宿主未挂载 dsh-mcp-manager");
    const entry = this.assertEditable(name, snap);
    return {
      serverName: name,
      source: MANAGER_SOURCE,
      text: managerEntryText(name, entry)
    };
  }

  /** 用 YAML 原文替换单条 manager 条目。 */
  async writeRaw(
    previousName: string,
    text: string,
    forbiddenNames: Set<string>,
    readGrantHint?: (credentialKey: string) => Promise<NativeGrantHint | undefined>
  ) {
    const snap = this.snapshot();
    if (snap === undefined) throw new Error("当前宿主未挂载 dsh-mcp-manager");
    this.assertEditable(previousName, snap);
    const { name, entry } = parseManagerEntryText(text);
    this.assertNameFree(name, snap, forbiddenNames, previousName);
    const caps = this.capabilities();
    if (entry.toolLoading === "on-demand" && !caps.managerSupportsToolLoading) {
      throw new Error("当前宿主的 dsh-mcp-manager 不支持 toolLoading（需升级到 DSH 0.2.3+）");
    }
    if (entry.oauth !== undefined && !caps.managerSupportsNativeOAuth) {
      throw new Error("当前宿主的 dsh-mcp-manager 不支持原生 oauth（需升级到 DSH 0.2.3+）");
    }
    assertNoOAuthHeaderConflict(entry, name);
    const ops: Array<{ op: "set" | "unset"; path: string[]; value?: unknown }> =
      name !== previousName
        ? [
            { op: "unset", path: ["servers", previousName] },
            { op: "set", path: ["servers", name], value: entry }
          ]
        : [{ op: "set", path: ["servers", name], value: entry }];
    await this.mutate(ops);
    const latest = this.snapshot()?.entries[name] ?? entry;
    const oauthConfig = normalizeOAuthConfig(latest.oauth);
    const grantHint =
      oauthConfig !== undefined && readGrantHint !== undefined
        ? await readGrantHint(oauthConfig.credentialKey).catch(() => undefined)
        : undefined;
    const server = this.decorateConfigured(name, latest, this.runtimeMap().get(name), grantHint);
    if (server === undefined) throw new Error("原文已写入，但生成的 manager 服务器视图无效");
    return { server, reconciled: true };
  }

  /** 一键迁移写入一条 manager 条目（原子校验，失败不删除原 client 行）。 */
  async migrateEntry(
    name: string,
    entry: ManagerEntry,
    readGrantHint?: (credentialKey: string) => Promise<NativeGrantHint | undefined>
  ) {
    const snap = this.snapshot();
    if (snap === undefined) throw new Error("当前宿主未挂载 dsh-mcp-manager");
    this.assertNameFree(name, snap, new Set());
    await this.mutate([{ op: "set", path: ["servers", name], value: entry }]);
    const latest = this.snapshot()?.entries[name] ?? entry;
    const oauthConfig = normalizeOAuthConfig(latest.oauth);
    const grantHint =
      oauthConfig !== undefined && readGrantHint !== undefined
        ? await readGrantHint(oauthConfig.credentialKey).catch(() => undefined)
        : undefined;
    const server = this.decorateConfigured(name, latest, this.runtimeMap().get(name), grantHint);
    if (server === undefined) throw new Error("迁移成功但生成的 manager 服务器视图无效");
    return { server, reconciled: true };
  }

  /** 为 manager 服务器写入或更新原生 oauth 块，并清除冲突的 Authorization 头（原子操作）。 */
  async enableNativeOAuth(
    name: string,
    oauth: McpOAuthConfig,
    readGrantHint?: (credentialKey: string) => Promise<NativeGrantHint | undefined>
  ) {
    const snap = this.snapshot();
    if (snap === undefined) throw new Error("当前宿主未挂载 dsh-mcp-manager");
    const prev = this.assertEditable(name, snap);
    if (prev.transport !== "streamable-http") {
      throw new Error("只有 streamable-http 服务器支持原生 OAuth");
    }
    const caps = this.capabilities();
    if (!caps.managerSupportsNativeOAuth) {
      throw new Error("当前宿主的 dsh-mcp-manager 不支持原生 OAuth（需 DSH 0.2.3+）");
    }
    const nextEntry: ManagerEntry = { ...prev, oauth };
    const prevHeaders = asRecord(prev.headers);
    if (prevHeaders !== undefined) {
      const cleaned: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(prevHeaders)) {
        if (k.toLowerCase() === "authorization") continue;
        cleaned[k] = v;
      }
      if (Object.keys(cleaned).length > 0) nextEntry.headers = cleaned;
      else delete nextEntry.headers;
    }
    assertNoOAuthHeaderConflict(nextEntry, name);
    await this.mutate([{ op: "set", path: ["servers", name], value: nextEntry }]);
    const latest = this.snapshot()?.entries[name] ?? nextEntry;
    const grantHint =
      readGrantHint !== undefined
        ? await readGrantHint(oauth.credentialKey).catch(() => undefined)
        : undefined;
    return this.decorateConfigured(name, latest, this.runtimeMap().get(name), grantHint);
  }

  /** 探针测试一条 manager 服务器（优先走官方 mcpManager.probe，免去面板自建 transport）。 */
  async probe(name: string): Promise<McpProbeResult | undefined> {
    const manager = this.mcpManagerService();
    if (manager === undefined || typeof manager.probe !== "function") return undefined;
    const result = await manager.probe(name);
    return probeResultOf(result);
  }

  /** 触发 manager 单服重启（重建连接与重连预算）。 */
  async restart(
    name: string,
    readGrantHint?: (credentialKey: string) => Promise<NativeGrantHint | undefined>
  ) {
    const manager = this.mcpManagerService();
    if (manager === undefined || typeof manager.restart !== "function") {
      throw new Error("当前宿主不支持 dsh-mcp-manager.restart()");
    }
    await manager.restart(name);
    const snap = this.snapshot();
    const entry = snap?.entries[name];
    const runtime = this.runtimeMap().get(name);
    if (entry !== undefined) {
      const oauthConfig = normalizeOAuthConfig(entry.oauth);
      const grantHint =
        oauthConfig !== undefined && readGrantHint !== undefined
          ? await readGrantHint(oauthConfig.credentialKey).catch(() => undefined)
          : undefined;
      return this.decorateConfigured(name, entry, runtime, grantHint);
    }
    if (runtime !== undefined && runtime.configured) {
      const toolCount = mcpToolCount(this.ctx, name);
      const base = registeredServerToView(
        name,
        runtime.status,
        runtime.authorization,
        toolCount,
        detectOnDemandTool(this.ctx, name)
      );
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

  /** DSH 0.2.3 原生 OAuth：启动授权并短暂等待 authorizationUrl 就绪（最多 3.5 秒）。 */
  async startAuthorization(name: string): Promise<{
    id: string;
    phase: string;
    authorizationUrl?: string;
    lastError?: string;
  }> {
    const manager = this.mcpManagerService();
    if (manager === undefined || typeof manager.startAuthorization !== "function") {
      throw new Error("当前宿主的 dsh-mcp-manager 不支持原生 OAuth 授权（需 DSH 0.2.3+）");
    }
    let attempt = await manager.startAuthorization(name);
    if (attempt?.phase !== "starting") return attempt;

    // 监听 mcp-manager/status 事件 + 短轮询，等 discovery 完成拿到 authorizationUrl（或快速终态）
    const deadline = Date.now() + 3500;
    let wake: (() => void) | undefined;
    const off =
      typeof this.ctx?.on === "function"
        ? this.ctx.on("mcp-manager/status", (changedName: string) => {
            if (changedName === name) wake?.();
          })
        : undefined;
    try {
      while (Date.now() < deadline) {
        const latest = this.runtimeMap().get(name)?.authorization;
        if (latest !== undefined && latest.id === attempt.id && latest.phase !== "starting") {
          return latest;
        }
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 60);
          wake = () => {
            clearTimeout(timer);
            resolve();
          };
        });
      }
    } finally {
      wake = undefined;
      if (typeof off === "function") {
        try {
          off();
        } catch {
          // ignore
        }
      }
    }
    return this.runtimeMap().get(name)?.authorization ?? attempt;
  }

  /** 读取 manager 当前原生 OAuth 尝试进度。 */
  pollAuthorization(name: string, attemptId: string): {
    status: "pending" | "done" | "failed" | "cancelled";
    phase: string;
    authUrl?: string;
    error?: string;
  } {
    const runtime = this.runtimeMap().get(name);
    const attempt = runtime?.authorization;
    if (attempt === undefined || (attemptId !== "" && attempt.id !== attemptId)) {
      const rtStatus = runtimeStatusOf(runtime?.status);
      if (rtStatus?.state === "connected") {
        return { status: "done", phase: "authorized" };
      }
      return { status: "failed", phase: "failed", error: "授权流程已结束或被新流程取代，请重试" };
    }
    if (attempt.phase === "authorized") return { status: "done", phase: "authorized" };
    if (attempt.phase === "cancelled") return { status: "cancelled", phase: "cancelled" };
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
  async cancelAuthorization(name: string, attemptId: string): Promise<boolean> {
    const manager = this.mcpManagerService();
    if (manager === undefined || typeof manager.cancelAuthorization !== "function") return false;
    await manager.cancelAuthorization(name, attemptId);
    return true;
  }

  /** 登出 manager 原生 OAuth（删除本地 grant 并安全重挂载）。 */
  async signOut(name: string): Promise<void> {
    const manager = this.mcpManagerService();
    if (manager === undefined || typeof manager.signOut !== "function") {
      throw new Error("当前宿主的 dsh-mcp-manager 不支持 signOut（需 DSH 0.2.3+）");
    }
    await manager.signOut(name);
  }

  /** 兼容测试：在非原生 OAuth 场景下把 manager 条目转成普通 McpServerInput 供本地探针使用。 */
  entryToProbeInput(name: string): McpServerInput | undefined {
    const snap = this.snapshot();
    const entry = snap?.entries[name];
    if (entry === undefined) return undefined;
    if (entry.transport === "streamable-http") {
      return {
        serverName: name,
        transport: "streamable-http",
        url: typeof entry.url === "string" ? entry.url : "",
        headers: asRecord(entry.headers) as Record<string, string> | undefined,
        expandTemplates: true,
        toolCallTimeoutMs: typeof entry.toolCallTimeoutMs === "number" ? entry.toolCallTimeoutMs : 60000,
        failOnStartupError: false,
        reconnect: { enabled: true, initialDelayMs: 500, maxDelayMs: 30000, maxAttempts: 10 }
      };
    }
    if (entry.transport === "stdio") {
      return {
        serverName: name,
        transport: "stdio",
        command: typeof entry.command === "string" ? entry.command : "",
        args: Array.isArray(entry.args) ? entry.args.filter((a): a is string => typeof a === "string") : [],
        env: asRecord(entry.env) as Record<string, string> | undefined,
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
  static hasUnsupportedExpression(entry: ManagerEntry): boolean {
    return isJsExprValue(entry);
  }
}

export { delay };
