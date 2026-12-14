/**
 * dsh-skill-mcp-panel —— MCP 单工具禁用与作用域分层（Issue #44, #55, #62, #91, #105）。
 *
 * 目标：让用户能按 MCP 工具名直接从**模型可见的工具清单**里藏掉多余的工具
 * （省去几千到几万 token 的工具 schema 上下文，不是运行时抛错拒调），
 * 并在不改 `cordis.patch.yml` 的前提下支持多层覆盖（#55）：
 *   1. 全局默认（global）：持久化的 Profile 级基线禁用集；
 *   2. 工作区覆盖（workspaces[cwd]）：命中当前会话工作区时追加禁用集；
 *   3. 当前会话覆盖（sessionOverrides，纯内存，会话结束后自动清理）：支持临时追加或放行；
 *   4. 子代理例外（roles.subagentAllow / roles.subagentDeny）：为子代理/协作代理放行或额外禁用。
 *
 * DSH 0.2.3 on-demand 加载模式防护（Issue #105）：
 *   当某台服务器采用 `toolLoading: "on-demand"` 时，DSH 只在全局工具注册表中注册一个
 *   `mcp__<server>__load_tools` 路由加载器，单工具名不在 `restrictableNames` 里；
 *   直接丢弃未知工具名会导致禁用规则被 `load_tools` 静默绕过。
 *   控制器会按服务器模式或运行时 `load_tools` 检测自动收口：只要存在指向该 on-demand 服务器的
 *   禁用规则（且未被当前作用域显式放行 `load_tools`），就自动拒绝 `mcp__<server>__load_tools`
 *   （DSH 在加载器不可见时会同步隐藏 `mcp:<server>:tools` 提示词目录，确保零泄漏与 fail-closed）。
 *
 * 生效优先级：
 *   effective = ((global ∪ workspace ∪ sessionDeny) \ sessionAllow)
 *   若 agent 为 subagent（origin === "subagent" 或 delegationDepth > 0）：
 *     effective = (effective \ roles.subagentAllow) ∪ roles.subagentDeny
 *
 * 配置持久化于 `<profileDir>/.dsh-skill-mcp-panel/tool-filter.json`（Profile 隔离，#91）。
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { writeFileAtomic } from "./fs-utils.js";
import { groupsRoot } from "./groups.js";

const TOOL_FILTER_VERSION = 1;
const PROFILE_DATA_DIR = ".dsh-skill-mcp-panel";
const MCP_TOOL_NAME_RE = /^mcp__([A-Za-z0-9_-]{1,32})__(.+)$/;

export type McpToolLoadingMode = "eager" | "on-demand";
export type ServerLoadingResolver = () => ReadonlyMap<string, McpToolLoadingMode>;
/** 单轮同步/重算批次内的共享上下文：只在同一轮同步执行期间复用一次服务器加载模式，防止 N 个 Agent 重复解析配置（Issue #113）。 */
type ToolFilterSyncBatch = {
  active: boolean;
  modes?: ReadonlyMap<string, McpToolLoadingMode>;
};

export interface ToolFilterRoles {
  subagentAllow: string[];
  subagentDeny: string[];
}

export interface ToolFilterPolicy {
  version: number;
  deny: string[];
  workspaces: Record<string, string[]>;
  roles: ToolFilterRoles;
}

export interface SessionToolOverride {
  deny: string[];
  allow: string[];
}

export interface OnDemandExpansionResult {
  /** 最终传入 `ctx.tools.restrict({ deny })` 的已知工具名集合（已去重排序）。 */
  usable: string[];
  /** 因目标服务器为 on-demand 而收口升级到 `mcp__<server>__load_tools` 的条目。 */
  escalated: Array<{ serverName: string; loaderName: string; triggers: string[] }>;
  /** 目标服务器已知为 on-demand 但加载器尚未注册（冷启动 fail-closed 等待 tools/change）。 */
  pendingOnDemand: Array<{ serverName: string; loaderName: string; triggers: string[] }>;
  /** 既不在当前工具表、也不属于 on-demand 服务器的未知工具名（例如未连接的 eager 服务器）。 */
  unknown: string[];
}

/** 解析公开 MCP 工具名 `mcp__<serverName>__<toolName>`（支持 `*` 通配）。 */
export function parseMcpToolName(name: string): { serverName: string; toolName: string } | undefined {
  const match = MCP_TOOL_NAME_RE.exec(name);
  if (match === null) return undefined;
  return { serverName: match[1], toolName: match[2] };
}

/** DSH 0.2.3 on-demand 服务器的路由加载器公开工具名。 */
export function loaderToolNameFor(serverName: string): string {
  return "mcp__" + serverName + "__load_tools";
}

export function normalizeToolNames(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (trimmed === "" || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out.sort();
}

export function normalizeWorkspaceKey(raw: string): string {
  const unified = String(raw ?? "").trim().replace(/\\/g, "/");
  if (unified === "") return "";
  if (unified === "/") return "/";
  const stripped = unified.replace(/\/+$/, "");
  return /^[a-zA-Z]:$/.test(stripped) ? stripped + "/" : stripped;
}

function workspaceLookupKey(raw: string): string {
  const norm = normalizeWorkspaceKey(raw);
  return /^[a-zA-Z]:\//.test(norm) ? norm[0].toLowerCase() + norm.slice(1) : norm;
}

export function emptyToolFilterPolicy(deny: string[] = []): ToolFilterPolicy {
  return {
    version: TOOL_FILTER_VERSION,
    deny: normalizeToolNames(deny),
    workspaces: {},
    roles: { subagentAllow: [], subagentDeny: [] }
  };
}

export function normalizeToolFilterPolicy(raw: any): ToolFilterPolicy {
  if (Array.isArray(raw)) return emptyToolFilterPolicy(raw);
  if (raw === null || typeof raw !== "object") return emptyToolFilterPolicy([]);
  const workspaces: Record<string, string[]> = {};
  if (raw.workspaces !== null && typeof raw.workspaces === "object" && !Array.isArray(raw.workspaces)) {
    for (const [k, v] of Object.entries(raw.workspaces as Record<string, unknown>)) {
      const key = normalizeWorkspaceKey(k);
      const list = normalizeToolNames(v);
      if (key !== "" && list.length > 0) workspaces[key] = list;
    }
  }
  const rolesRaw = raw.roles !== null && typeof raw.roles === "object" ? raw.roles : {};
  return {
    version: TOOL_FILTER_VERSION,
    deny: normalizeToolNames(raw.deny),
    workspaces,
    roles: {
      subagentAllow: normalizeToolNames(rolesRaw.subagentAllow),
      subagentDeny: normalizeToolNames(rolesRaw.subagentDeny)
    }
  };
}

/** 当前禁用工具列表的文件位置（Profile 隔离不可用时的 legacy 全局路径）。 */
export function toolFilterFile(dshHome: string): string {
  return join(groupsRoot(dshHome), "tool-filter.json");
}

/** 按 Profile 根目录定位 tool-filter.json。 */
export function profileToolFilterFile(profileDir: string): string {
  return join(profileDir, PROFILE_DATA_DIR, "tool-filter.json");
}

/** 从宿主 ctx 提取 Profile 目录。 */
export function profileDirOf(ctx: any): string | undefined {
  try {
    const profile = typeof ctx?.get === "function" ? ctx.get("profileContext") : undefined;
    const dir = profile?.dir;
    return typeof dir === "string" && dir !== "" ? dir : undefined;
  } catch {
    return undefined;
  }
}

function resolveToolFilterPath(dshHome: string, profileDir?: string): string {
  return typeof profileDir === "string" && profileDir !== ""
    ? profileToolFilterFile(profileDir)
    : toolFilterFile(dshHome);
}

function parseToolFilterPolicyPayload(raw: string): ToolFilterPolicy | undefined {
  const parsed: any = JSON.parse(raw);
  if (parsed !== null && typeof parsed === "object" && Array.isArray(parsed.deny)) {
    return normalizeToolFilterPolicy(parsed);
  }
  return undefined;
}

/** 读取完整工具过滤策略；Profile 首次缺失时懒迁移旧全局配置 (#91)。 */
export async function loadToolFilterPolicy(dshHome: string, profileDir?: string): Promise<ToolFilterPolicy> {
  const target = resolveToolFilterPath(dshHome, profileDir);
  try {
    const raw = await readFile(target, "utf8");
    return parseToolFilterPolicyPayload(raw) ?? emptyToolFilterPolicy([]);
  } catch (error: any) {
    if (error?.code !== "ENOENT" || typeof profileDir !== "string" || profileDir === "") {
      return emptyToolFilterPolicy([]);
    }
  }
  try {
    const legacyRaw = await readFile(toolFilterFile(dshHome), "utf8");
    const migrated = parseToolFilterPolicyPayload(legacyRaw);
    if (migrated === undefined) return emptyToolFilterPolicy([]);
    await writeFileAtomic(target, JSON.stringify(migrated, null, 2) + "\n").catch(() => {});
    return migrated;
  } catch {
    return emptyToolFilterPolicy([]);
  }
}

/** 原子写入完整工具过滤策略（写到当前 profile 目录；无 profileContext 时退回 dshHome）。 */
export async function saveToolFilterPolicy(dshHome: string, policy: ToolFilterPolicy, profileDir?: string): Promise<ToolFilterPolicy> {
  const normalized = normalizeToolFilterPolicy(policy);
  const path = resolveToolFilterPath(dshHome, profileDir);
  await writeFileAtomic(path, JSON.stringify(normalized, null, 2) + "\n");
  return normalized;
}

/** 兼容入口：只读全局基线 `deny` 数组。 */
export async function loadToolFilter(dshHome: string, profileDir?: string): Promise<string[]> {
  return (await loadToolFilterPolicy(dshHome, profileDir)).deny;
}

/** 兼容入口：写全局 `deny` 时保留已保存的 `workspaces` 与 `roles` 覆盖层。 */
export async function saveToolFilter(dshHome: string, deny: string[], profileDir?: string): Promise<void> {
  const current = await loadToolFilterPolicy(dshHome, profileDir);
  await saveToolFilterPolicy(dshHome, { ...current, deny: normalizeToolNames(deny) }, profileDir);
}

/** 从 agent 对象判断是否为子代理（subagent / teammate）。 */
export function isSubagentAgent(agent: any): boolean {
  const header = agent?.session?.header;
  if (header?.origin === "subagent") return true;
  if (typeof header?.delegationDepth === "number" && header.delegationDepth > 0) return true;
  if (agent?.origin === "subagent") return true;
  return false;
}

/** 读取 agent 关联的工作区路径（用于匹配 workspace 层）。 */
export function agentWorkspaceOf(agent: any): string | undefined {
  const raw = agent?.session?.header?.cwd ?? agent?.cwd ?? agent?.workspace;
  return typeof raw === "string" && raw.trim() !== "" ? raw : undefined;
}

/** 读取 agent 关联的会话 ID。 */
export function agentSessionIdOf(agent: any): string | undefined {
  const raw = agent?.session?.header?.id ?? agent?.session?.id ?? agent?.sessionId;
  return typeof raw === "string" && raw !== "" ? raw : undefined;
}

function agentParentSessionIdOf(agent: any): string | undefined {
  const raw = agent?.session?.header?.parentSession;
  return typeof raw === "string" && raw !== "" ? raw : undefined;
}

function deleteServerWildcard(denySet: Set<string>, allowedName: string): void {
  const parsed = parseMcpToolName(allowedName);
  if (parsed === undefined || parsed.toolName !== "*") return;
  const prefix = "mcp__" + parsed.serverName + "__";
  for (const item of [...denySet]) {
    if (item.startsWith(prefix)) denySet.delete(item);
  }
}

/** 计算某个 agent 显式放行的 on-demand 加载器集合（用于避免全局旧单工具禁用规则覆盖会话/子代理的显式放行）。 */
function resolveAllowedLoaders(
  policy: ToolFilterPolicy,
  sessionOverrides: Map<string, SessionToolOverride>,
  agent: any
): Set<string> {
  const allowed = new Set<string>();
  const sessionId = agentSessionIdOf(agent);
  const parentId = agentParentSessionIdOf(agent);
  const override =
    (sessionId !== undefined ? sessionOverrides.get(sessionId) : undefined) ??
    (parentId !== undefined ? sessionOverrides.get(parentId) : undefined);

  const allowName = (name: string) => {
    const parsed = parseMcpToolName(name);
    if (parsed === undefined) return;
    if (parsed.toolName === "load_tools" || parsed.toolName === "*") {
      allowed.add(loaderToolNameFor(parsed.serverName));
    }
  };
  const revokeName = (name: string) => {
    const parsed = parseMcpToolName(name);
    if (parsed === undefined) return;
    if (parsed.toolName === "load_tools" || parsed.toolName === "*") {
      allowed.delete(loaderToolNameFor(parsed.serverName));
    }
  };

  if (override !== undefined) {
    for (const name of override.allow) allowName(name);
    for (const name of override.deny) revokeName(name);
  }
  if (isSubagentAgent(agent)) {
    for (const name of policy.roles.subagentAllow) allowName(name);
    for (const name of policy.roles.subagentDeny) revokeName(name);
  }
  return allowed;
}

/** 计算某个 agent 在全部作用域叠加后实际应生效的禁用列表。 */
export function resolveEffectiveDeny(
  policy: ToolFilterPolicy,
  sessionOverrides: Map<string, SessionToolOverride>,
  agent: any
): string[] {
  const denySet = new Set<string>(policy.deny);
  const cwd = agentWorkspaceOf(agent);
  if (cwd !== undefined) {
    const targetKey = workspaceLookupKey(cwd);
    for (const [wsKey, wsDeny] of Object.entries(policy.workspaces)) {
      if (workspaceLookupKey(wsKey) === targetKey) {
        for (const name of wsDeny) denySet.add(name);
      }
    }
  }

  const sessionId = agentSessionIdOf(agent);
  const parentId = agentParentSessionIdOf(agent);
  const override =
    (sessionId !== undefined ? sessionOverrides.get(sessionId) : undefined) ??
    (parentId !== undefined ? sessionOverrides.get(parentId) : undefined);
  if (override !== undefined) {
    for (const name of override.deny) denySet.add(name);
    for (const name of override.allow) {
      denySet.delete(name);
      deleteServerWildcard(denySet, name);
    }
  }

  if (isSubagentAgent(agent)) {
    for (const name of policy.roles.subagentAllow) {
      denySet.delete(name);
      deleteServerWildcard(denySet, name);
    }
    for (const name of policy.roles.subagentDeny) denySet.add(name);
  }

  return [...denySet].sort();
}

/**
 * 把逻辑禁用列表展开为可传给 `ctx.tools.restrict({ deny })` 的最终工具名集合（Issue #105）：
 *   1. 精确命中 `restrictableNames` 的工具直接加入；
 *   2. `mcp__<server>__*` 通配规则展开为该服务器当前所有已知工具（含 `load_tools`）；
 *   3. 目标服务器为 `on-demand`（配置标明或注册表中存在 `mcp__<server>__load_tools`）时，
 *      任何单工具禁用规则若未被显式放行 `load_tools`，一律收口升级为禁用 `mcp__<server>__load_tools`；
 *      若 `load_tools` 尚未注册（冷启动），记入 `pendingOnDemand` 等 `tools/change` 到达后立即补施。
 */
export function expandDenyForOnDemand(
  effectiveDeny: readonly string[],
  restrictableNames: ReadonlySet<string>,
  serverModes?: ReadonlyMap<string, McpToolLoadingMode>,
  allowedLoaders?: ReadonlySet<string>,
  options?: { acceptUnknownNames?: boolean }
): OnDemandExpansionResult {
  const acceptUnknown = options?.acceptUnknownNames === true;
  const usable = new Set<string>();
  const escalatedMap = new Map<string, { serverName: string; loaderName: string; triggers: string[] }>();
  const pendingMap = new Map<string, { serverName: string; loaderName: string; triggers: string[] }>();
  const unknown: string[] = [];

  for (const name of effectiveDeny) {
    const parsed = parseMcpToolName(name);
    if (parsed === undefined) {
      if (restrictableNames.has(name) || acceptUnknown) usable.add(name);
      else unknown.push(name);
      continue;
    }

    const { serverName, toolName } = parsed;
    const prefix = "mcp__" + serverName + "__";
    const loaderName = loaderToolNameFor(serverName);
    const loaderKnown = restrictableNames.has(loaderName);
    const isOnDemand = serverModes?.get(serverName) === "on-demand" || loaderKnown;

    if (toolName === "*") {
      let matchedAny = false;
      for (const candidate of restrictableNames) {
        if (candidate.startsWith(prefix)) {
          usable.add(candidate);
          matchedAny = true;
        }
      }
      if (isOnDemand) {
        if (loaderKnown || acceptUnknown) {
          usable.add(loaderName);
          matchedAny = true;
        } else if (!matchedAny) {
          const entry = pendingMap.get(serverName) ?? { serverName, loaderName, triggers: [] };
          entry.triggers.push(name);
          pendingMap.set(serverName, entry);
        }
      } else if (!matchedAny) {
        unknown.push(name);
      }
      continue;
    }

    if (restrictableNames.has(name)) {
      usable.add(name);
      continue;
    }

    if (isOnDemand) {
      // 若当前作用域显式放行了该服务器的 load_tools，则不再用低优先级单工具规则收口禁用加载器
      if (allowedLoaders?.has(loaderName) && name !== loaderName) continue;
      if (loaderKnown || acceptUnknown) {
        usable.add(loaderName);
        if (name !== loaderName) {
          const entry = escalatedMap.get(serverName) ?? { serverName, loaderName, triggers: [] };
          entry.triggers.push(name);
          escalatedMap.set(serverName, entry);
        }
      } else {
        const entry = pendingMap.get(serverName) ?? { serverName, loaderName, triggers: [] };
        entry.triggers.push(name);
        pendingMap.set(serverName, entry);
      }
      continue;
    }

    if (acceptUnknown) usable.add(name);
    else unknown.push(name);
  }

  return {
    usable: [...usable].sort(),
    escalated: [...escalatedMap.values()],
    pendingOnDemand: [...pendingMap.values()],
    unknown: unknown.sort()
  };
}

/** 把错误整理成一行日志文本。 */
function errorText(error: unknown): string {
  if (error !== null && typeof error === "object" && "message" in error) return String((error as { message: unknown }).message);
  return String(error);
}

function warnOf(ctx: any, message: string): void {
  const line = "[tool-filter] " + message;
  try {
    const logger = typeof ctx?.get === "function" ? ctx.get("logger") : undefined;
    if (logger !== null && typeof logger === "object" && typeof logger.warn === "function") {
      logger.warn(line);
      return;
    }
  } catch {
    // logger 不可用
  }
  try {
    if (typeof console !== "undefined" && typeof console.warn === "function") console.warn(line);
  } catch {
    // 忽略
  }
}

function debugOf(ctx: any, message: string): void {
  const line = "[tool-filter] " + message;
  try {
    const logger = typeof ctx?.get === "function" ? ctx.get("logger") : undefined;
    if (logger !== null && typeof logger === "object" && typeof logger.debug === "function") {
      logger.debug(line);
    }
  } catch {
    // logger 不可用
  }
}

/** 一个 agent 上挂着的过滤插件：纤维 + 重新施加 / 切换限制集合的回调。 */
interface MountedFilter {
  fiber: any;
  holder: {
    sync: (batch?: ToolFilterSyncBatch) => void;
    setDeny: (next: string[], allowedLoaders?: ReadonlySet<string>, batch?: ToolFilterSyncBatch) => void;
  };
}

export interface ToolFilterControllerOptions {
  getServerLoadingModes?: ServerLoadingResolver;
}

/**
 * 把作用域策略动态施加到每一个 agent。
 * 每个 agent 根据自身 workspace / session / subagent 角色计算 effectiveDeny，
 * 通过 `holder.setDeny(next)` 原位更新，避免频繁卸载重挂导致 flicker 或重入。
 */
export class ToolFilterController {
  ctx: any;
  policy: ToolFilterPolicy;
  sessionOverrides: Map<string, SessionToolOverride> = new Map();
  mounted: Map<string, MountedFilter> = new Map();
  /** 正在挂载的 agent：挂载途中 restrict() 会同步 emit tools/change，必须挡住重入。 */
  mounting: Set<string> = new Set();
  /** 已输出过的去重诊断签名，避免反复刷屏。 */
  loggedDiagnostics: Set<string> = new Set();
  private serverLoadingResolver: ServerLoadingResolver | undefined;
  /** tools/change 的重入守卫。 */
  syncing = false;
  disposed = false;

  constructor(ctx: any, initial: string[] | ToolFilterPolicy, options?: ToolFilterControllerOptions) {
    this.ctx = ctx;
    this.policy = normalizeToolFilterPolicy(initial);
    this.serverLoadingResolver = options?.getServerLoadingModes;
  }

  setServerLoadingResolver(resolver: ServerLoadingResolver | undefined): void {
    this.serverLoadingResolver = resolver;
    this.syncAll();
  }

  private currentServerModes(): ReadonlyMap<string, McpToolLoadingMode> | undefined {
    if (this.serverLoadingResolver === undefined) return undefined;
    try {
      return this.serverLoadingResolver();
    } catch {
      return undefined;
    }
  }

  private reportDiagnostics(c: any, result: OnDemandExpansionResult): void {
    for (const item of result.escalated) {
      const key = "esc:" + item.serverName + ":" + item.triggers.slice().sort().join(",");
      if (this.loggedDiagnostics.has(key)) continue;
      this.loggedDiagnostics.add(key);
      warnOf(
        c,
        '服务器 "' +
          item.serverName +
          '" 为 on-demand 按需加载模式，无法仅禁用单个工具（' +
          item.triggers.join("、") +
          "），已自动收口禁用路由加载器 " +
          item.loaderName +
          "（同时隐藏 mcp:" +
          item.serverName +
          ":tools 目录）"
      );
    }
    for (const item of result.pendingOnDemand) {
      const key = "pend:" + item.serverName + ":" + item.triggers.slice().sort().join(",");
      if (this.loggedDiagnostics.has(key)) continue;
      this.loggedDiagnostics.add(key);
      debugOf(
        c,
        'on-demand 服务器 "' +
          item.serverName +
          '" 尚未注册 ' +
          item.loaderName +
          "，已保持过滤器挂载，待连接后立即收口禁用"
      );
    }
  }

  /** 兼容旧调用方直接读 `controller.deny`。 */
  get deny(): string[] {
    return this.policy.deny;
  }

  pluginFor(
    initialDeny: string[],
    initialAllowedLoaders?: ReadonlySet<string>,
    initialBatch?: ToolFilterSyncBatch
  ): {
    plugin: any;
    holder: {
      sync: (batch?: ToolFilterSyncBatch) => void;
      setDeny: (next: string[], allowedLoaders?: ReadonlySet<string>, batch?: ToolFilterSyncBatch) => void;
    };
  } {
    const controller = this;
    let activeDeny = initialDeny.slice();
    let activeAllowedLoaders: ReadonlySet<string> | undefined = initialAllowedLoaders;
    const holder: {
      sync: (batch?: ToolFilterSyncBatch) => void;
      setDeny: (next: string[], allowedLoaders?: ReadonlySet<string>, batch?: ToolFilterSyncBatch) => void;
    } = {
      sync: () => {},
      setDeny: (next: string[], allowedLoaders?: ReadonlySet<string>) => {
        activeDeny = next.slice();
        activeAllowedLoaders = allowedLoaders;
      }
    };
    return {
      holder,
      plugin: {
        name: "dsh-skill-mcp-panel:tool-filter",
        inject: ["tools"],
        apply(c: any) {
          let undo: (() => void) | undefined;
          let applied: string | null = null;
          let live = true;
          let inside = false;
          const sync = (batch?: ToolFilterSyncBatch) => {
            if (!live || inside) return;
            inside = true;
            try {
              syncOnce(batch);
            } finally {
              inside = false;
            }
          };
          const syncOnce = (batch?: ToolFilterSyncBatch) => {
            let known = new Set<string>();
            let acceptUnknownNames = false;
            try {
              if (typeof c.tools?.view === "function") {
                known = new Set<string>(c.tools.view(undefined).restrictableNames);
              } else if (typeof c.tools?.getAll === "function") {
                // DSH 0.3.0+：ToolsService 移除 view()，改为 getAll()，且 restrict({ deny }) 原生接受任意工具名（含冷启动前与 PTC 绑定工具）。
                acceptUnknownNames = true;
                try {
                  for (const def of c.tools.getAll(undefined) ?? []) {
                    if (typeof def?.name === "string" && def.name !== "") known.add(def.name);
                  }
                } catch {
                  // unscoped root 可能尚未加载或按 agent 作用域挂载；acceptUnknownNames=true 下仍可直接下发精准 deny
                }
              } else {
                throw new Error("tools 服务缺少 view() / getAll()");
              }
            } catch (error) {
              warnOf(c, "读取可限制工具列表失败：" + errorText(error));
              return;
            }
            const activeBatch = batch?.active === true ? batch : undefined;
            const modes =
              activeDeny.length === 0
                ? undefined
                : (activeBatch?.modes ?? controller.currentServerModes());
            if (activeBatch !== undefined && modes !== undefined) activeBatch.modes = modes;
            const expanded = expandDenyForOnDemand(
              activeDeny,
              known,
              modes,
              activeAllowedLoaders,
              { acceptUnknownNames }
            );
            controller.reportDiagnostics(c, expanded);
            const usable = expanded.usable;
            const signature = usable.join("\u0000");
            if (signature === applied) return;
            // 本插件自身的 undo() / restrict() 会同步触发根上下文的 tools/change（仅改变本 agent 私有作用域）；
            // 置位 controller.syncing 阻止新会话挂载（含 Cordis 异步 apply）时扇出触发全部其它 agent 的 syncAll()（Issue #113）。
            const prevSyncing = controller.syncing;
            controller.syncing = true;
            try {
              if (undo !== undefined) {
                try {
                  undo();
                } catch (error) {
                  warnOf(c, "撤销上一轮限制失败：" + errorText(error));
                }
                undo = undefined;
                applied = null;
              }
              if (usable.length === 0) {
                applied = "";
                return;
              }
              try {
                undo = c.tools.restrict({ deny: usable });
                applied = signature;
              } catch (error) {
                warnOf(c, "施加工具限制失败：" + errorText(error));
                undo = undefined;
                applied = null;
              }
            } finally {
              controller.syncing = prevSyncing;
            }
          };
          holder.sync = sync;
          holder.setDeny = (next: string[], allowedLoaders?: ReadonlySet<string>, batch?: ToolFilterSyncBatch) => {
            activeDeny = next.slice();
            activeAllowedLoaders = allowedLoaders;
            sync(batch);
          };
          try {
            c.effect(() => () => {
              live = false;
              holder.sync = () => {};
              holder.setDeny = () => {};
            });
          } catch {
            // 极简宿主无 effect
          }
          sync(initialBatch);
        }
      }
    };
  }

  /** 对所有已挂载的 agent 补一轮限制。 */
  syncAll(): void {
    if (this.disposed || this.syncing) return;
    this.syncing = true;
    const batch: ToolFilterSyncBatch = { active: true };
    try {
      for (const entry of [...this.mounted.values()]) {
        try {
          entry.holder.sync(batch);
        } catch (error) {
          warnOf(this.ctx, "重新施加工具限制失败：" + errorText(error));
        }
      }
    } finally {
      batch.active = false;
      this.syncing = false;
    }
  }

  /** 按 agent 作用域计算有效禁用集并挂载或原位更新。 */
  applyTo(agent: any, batch?: ToolFilterSyncBatch): void {
    if (this.disposed || agent === null || typeof agent !== "object") return;
    const id = typeof agent.id === "string" ? agent.id : undefined;
    if (id === undefined || this.mounting.has(id)) return;
    const effective = resolveEffectiveDeny(this.policy, this.sessionOverrides, agent);
    const allowedLoaders = resolveAllowedLoaders(this.policy, this.sessionOverrides, agent);
    const mounted = this.mounted.get(id);
    if (mounted !== undefined) {
      const prevSyncing = this.syncing;
      this.syncing = true;
      try {
        if (effective.length === 0) {
          this.mounted.delete(id);
          mounted.fiber?.dispose?.();
        } else {
          mounted.holder.setDeny(effective, allowedLoaders, batch);
        }
      } catch (error) {
        warnOf(this.ctx, "更新工具限制失败（agent " + id + "）：" + errorText(error));
      } finally {
        this.syncing = prevSyncing;
      }
      return;
    }
    if (effective.length === 0) return;
    const scopeCtx = agent.ctx;
    if (scopeCtx === undefined || typeof scopeCtx.plugin !== "function") return;
    this.mounting.add(id);
    const prevSyncing = this.syncing;
    this.syncing = true;
    try {
      const { plugin, holder } = this.pluginFor(effective, allowedLoaders, batch);
      const fiber = scopeCtx.plugin(plugin);
      this.mounted.set(id, { fiber, holder });
    } catch (error) {
      warnOf(this.ctx, "挂载工具过滤插件失败（agent " + id + "）：" + errorText(error));
    } finally {
      this.syncing = prevSyncing;
      this.mounting.delete(id);
    }
  }

  /** 对全部已知 agent 重新计算并施加/更新限制。 */
  reapply(): void {
    if (this.disposed) return;
    const batch: ToolFilterSyncBatch = { active: true };
    try {
      for (const agent of this.listAgents()) this.applyTo(agent, batch);
    } finally {
      batch.active = false;
    }
  }

  /** agent 销毁后清账，并在无其它同会话 agent 存活时清理会话级内存覆盖。 */
  release(id: string, agent?: any): void {
    this.mounted.delete(id);
    const sessionId = agentSessionIdOf(agent);
    if (sessionId !== undefined && this.sessionOverrides.has(sessionId)) {
      const stillAlive = this.listAgents().some((other) => other?.id !== id && agentSessionIdOf(other) === sessionId);
      if (!stillAlive) this.sessionOverrides.delete(sessionId);
    }
  }

  /** 更新完整持久策略（global / workspaces / roles）并立即重算每个 agent。 */
  setPolicy(nextPolicy: ToolFilterPolicy): void {
    this.policy = normalizeToolFilterPolicy(nextPolicy);
    this.loggedDiagnostics.clear();
    this.reapply();
  }

  /** 更新某个会话的内存覆盖并立即重算每个 agent（override 为空则清除该会话覆盖）。 */
  setSessionOverride(sessionId: string, override: { deny?: string[]; allow?: string[] } | undefined): void {
    if (typeof sessionId !== "string" || sessionId === "") return;
    const deny = normalizeToolNames(override?.deny);
    const allow = normalizeToolNames(override?.allow);
    if (deny.length === 0 && allow.length === 0) {
      this.sessionOverrides.delete(sessionId);
    } else {
      this.sessionOverrides.set(sessionId, { deny, allow });
    }
    this.reapply();
  }

  /** 兼容入口：仅更新全局禁用列表，保留已有的工作区与角色覆盖。 */
  setDeny(deny: string[]): void {
    this.policy = { ...this.policy, deny: normalizeToolNames(deny) };
    this.loggedDiagnostics.clear();
    this.reapply();
  }

  unmountAll(): void {
    const prevSyncing = this.syncing;
    this.syncing = true;
    try {
      for (const [id, entry] of [...this.mounted.entries()]) {
        this.mounted.delete(id);
        try {
          entry.fiber?.dispose?.();
        } catch (error) {
          warnOf(this.ctx, "卸载工具过滤插件失败（agent " + id + "）：" + errorText(error));
        }
      }
    } finally {
      this.syncing = prevSyncing;
    }
  }

  listAgents(): any[] {
    try {
      const agents = this.ctx.get("agents");
      const rows = agents?.list?.();
      return Array.isArray(rows) ? rows : [];
    } catch {
      return [];
    }
  }

  activeCount(): number {
    return this.mounted.size;
  }

  denyOf(): string[] {
    return this.policy.deny;
  }

  policyOf(): ToolFilterPolicy {
    return this.policy;
  }

  sessionOverridesObject(): Record<string, SessionToolOverride> {
    const out: Record<string, SessionToolOverride> = {};
    for (const [id, val] of this.sessionOverrides.entries()) out[id] = val;
    return out;
  }

  dispose(): void {
    this.disposed = true;
    this.sessionOverrides.clear();
    this.loggedDiagnostics.clear();
    this.unmountAll();
  }
}

export function attachToolFilter(
  ctx: any,
  initial: string[] | ToolFilterPolicy,
  options?: ToolFilterControllerOptions
): ToolFilterController {
  const controller = new ToolFilterController(ctx, initial, options);
  const offCreated = ctx.on("agent/created", (payload: any) => {
    controller.applyTo(payload?.agent);
  });
  const offDisposed = ctx.on("agent/disposed", (payload: any) => {
    const agent = payload?.agent;
    if (typeof agent?.id === "string") controller.release(agent.id, agent);
  });
  const offTools = ctx.on("tools/change", () => controller.syncAll());
  const offManagerStatus =
    typeof ctx.on === "function"
      ? ctx.on("mcp-manager/status", (payload: any) => {
          if (payload !== undefined) controller.syncAll();
        })
      : undefined;
  controller.reapply();
  const originalDispose = controller.dispose.bind(controller);
  controller.dispose = () => {
    for (const off of [offCreated, offDisposed, offTools, offManagerStatus]) {
      if (typeof off === "function") {
        try {
          off();
        } catch {
          // 忽略
        }
      }
    }
    originalDispose();
  };
  return controller;
}
