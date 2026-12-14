/**
 * dsh-skill-mcp-panel —— 独立 `@deepseek-ai/dsh-mcp-client` 行数据源（支持 Profile + $DSH_HOME 双层，Issue #84）。
 *
 * 职责：
 *   - 读写当前 Profile 的 `cordis.patch.yml`（layer = "profile"）；
 *   - 只读感知并支持原地编辑/启停/删除 `$DSH_HOME/cordis.patch.yml` 全局层（layer = "home"），
 *     且全局层解析失败不会拖垮 Profile 层的正常展示；
 *   - 维护跨层 serverName 唯一性检查、原生 OAuth 凭据迁移与 loader 热同步等待。
 */
import { stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";
import { resolveDshHome } from "../host-paths.js";
import {
  MCP_PLUGIN_NAME,
  isJsExprValue,
  readMcpEntryText,
  removeMcpEntry,
  replaceMcpEntryText,
  replaceMcpEntryWithRow,
  setEntryDisabled,
  writeEvacuatedForeign,
  writeManagedRows,
  type PatchRow
} from "../patch-editor.js";
import {
  applyServerEdit,
  assertNoOAuthHeaderConflict,
  inputFromPatchRow,
  normalizeOAuthConfig,
  patchRowToView,
  rowEnabled,
  serverNameOfRow,
  type McpOAuthConfig,
  type McpPatchLayer,
  type McpServerInput,
  type McpToolLoading
} from "./model.js";
import { locatorOfRow, readPatchRows, resolvePatchRow } from "./rows.js";
import { fiberPhaseOf, getLoaderEntry, mcpToolCount, waitForLoaderState } from "./status.js";

export interface LayerReadResult {
  layer: McpPatchLayer;
  path: string;
  exists: boolean;
  ok: boolean;
  error: string | null;
  raw: string;
  managed: PatchRow[];
  all: PatchRow[];
  foreign: { entries: { id?: string; name?: string; managed: boolean }[] };
}

export interface LocatedClientRow {
  row: PatchRow;
  layer: McpPatchLayer;
  path: string;
}

export interface ClientPatchSummary {
  profile: LayerReadResult;
  home: LayerReadResult;
  rows: LocatedClientRow[];
}

function sameFilePath(a: string, b: string): boolean {
  const ra = resolve(a);
  const rb = resolve(b);
  return process.platform === "win32" ? ra.toLowerCase() === rb.toLowerCase() : ra === rb;
}

async function fileExists(path: string): Promise<boolean> {
  try {
    const info = await stat(path);
    return info.isFile();
  } catch {
    return false;
  }
}

function isNotFoundError(error: unknown): boolean {
  return error !== null && typeof error === "object" && (error as { code?: unknown }).code === "ENOENT";
}

function emptyLayerResult(layer: McpPatchLayer, path: string): LayerReadResult {
  return {
    layer,
    path,
    exists: false,
    ok: true,
    error: null,
    raw: "",
    managed: [],
    all: [],
    foreign: { entries: [] }
  };
}

/**
 * 布尔 `disabled` 等 loader 跟上。`!!js` 由宿主求值，结果可以不是 true，
 * 这种行写完即结束，卡片仍按停用展示，表达式留在文件里。
 */
export async function reconcileClientToggle(ctx: any, id: string | undefined, disabled: unknown): Promise<boolean> {
  if (typeof id !== "string" || id === "") return false;
  if (isJsExprValue(disabled)) return true;
  return disabled === true
    ? await waitForLoaderState(ctx, id, (entry) => entry !== undefined && entry.disabled === true)
    : await waitForLoaderState(ctx, id, (entry) => entry !== undefined && entry.disabled !== true);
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

export class ClientSource {
  constructor(
    private readonly ctx: any,
    private readonly dshHomeResolver: () => string = () => resolveDshHome()
  ) {}

  private service(name: string): any {
    try {
      return typeof this.ctx?.get === "function" ? this.ctx.get(name) : undefined;
    } catch {
      return undefined;
    }
  }

  profilePatchPath(): string {
    // 1. 优先读宿主 `profileContext.patchPath`（DSH 0.2.x / 0.3.x 权威路径，也是 dsh-config-editor 的依据），
    //    避免经由 dshmarket 的 `.dsh-market/hot-1.yml` overlay 挂载时 `ctx.baseUrl` 指向子目录导致 ENOENT（Issue #114）。
    const profileContext = this.service("profileContext");
    const explicitPatch = profileContext?.patchPath;
    if (typeof explicitPatch === "string" && explicitPatch.trim() !== "") {
      return explicitPatch;
    }
    const editorDoc = this.service("configEditor")?.documentPath;
    if (typeof editorDoc === "string" && editorDoc.trim() !== "") {
      return editorDoc;
    }
    const profileDir = profileContext?.dir;
    if (typeof profileDir === "string" && profileDir.trim() !== "") {
      return join(profileDir, "cordis.patch.yml");
    }
    const base = this.ctx?.baseUrl;
    if (typeof base === "string" && base.length > 0) {
      try {
        const url = new URL(base);
        if (url.protocol === "file:") return join(fileURLToPath(url), "cordis.patch.yml");
      } catch {
        // fall through to package-location fallback
      }
    }
    const packageDir = fileURLToPath(new URL("../../", import.meta.url));
    return join(resolve(packageDir, "../.."), "cordis.patch.yml");
  }

  homePatchPath(): string | undefined {
    const home = this.dshHomeResolver();
    if (typeof home !== "string" || home.trim() === "") return undefined;
    const candidate = join(home, "cordis.patch.yml");
    if (sameFilePath(candidate, this.profilePatchPath())) return undefined;
    return candidate;
  }

  async readProfileLayer(): Promise<LayerReadResult> {
    const path = this.profilePatchPath();
    try {
      const data = await readPatchRows(path);
      return {
        layer: "profile",
        path,
        exists: true,
        ok: true,
        error: null,
        raw: data.raw,
        managed: data.managed,
        all: data.all,
        foreign: data.foreign
      };
    } catch (error) {
      if (isNotFoundError(error)) return emptyLayerResult("profile", path);
      const exists = await fileExists(path);
      return {
        layer: "profile",
        path,
        exists,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        raw: "",
        managed: [],
        all: [],
        foreign: { entries: [] }
      };
    }
  }

  async readHomeLayer(): Promise<LayerReadResult> {
    const path = this.homePatchPath();
    if (path === undefined) return emptyLayerResult("home", "");
    try {
      const data = await readPatchRows(path);
      return {
        layer: "home",
        path,
        exists: true,
        ok: true,
        error: null,
        raw: data.raw,
        managed: data.managed,
        all: data.all,
        foreign: data.foreign
      };
    } catch (error) {
      if (isNotFoundError(error)) return emptyLayerResult("home", path);
      const exists = await fileExists(path);
      return {
        layer: "home",
        path,
        exists,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        raw: "",
        managed: [],
        all: [],
        foreign: { entries: [] }
      };
    }
  }

  async readAll(): Promise<ClientPatchSummary> {
    const [profile, home] = await Promise.all([this.readProfileLayer(), this.readHomeLayer()]);
    const rows: LocatedClientRow[] = [
      ...profile.all.map((row) => ({ row, layer: "profile" as const, path: profile.path })),
      ...home.all.map((row) => ({ row, layer: "home" as const, path: home.path }))
    ];
    return { profile, home, rows };
  }

  /** 读取单层并失败时直接抛错（用于写操作前强一致性校验）。 */
  async readLayerStrict(layer: McpPatchLayer): Promise<LayerReadResult> {
    const result = layer === "home" ? await this.readHomeLayer() : await this.readProfileLayer();
    if (!result.ok) throw new Error(result.error ?? "读取 cordis.patch.yml 失败");
    if (layer === "home" && result.path === "") throw new Error("未配置独立的全局层 cordis.patch.yml");
    return result;
  }

  /** 定位唯一目标行（显式 layer 优先；缺省时先找 profile，再回退 home）。 */
  async resolveTarget(ref: {
    serverName?: string;
    entryId?: string;
    layer?: McpPatchLayer;
  }): Promise<LocatedClientRow & { layerData: LayerReadResult }> {
    if (ref.layer !== undefined) {
      const layerData = await this.readLayerStrict(ref.layer);
      const row = resolvePatchRow(layerData.all, { serverName: ref.serverName, entryId: ref.entryId }, "gateway");
      return { row, layer: ref.layer, path: layerData.path, layerData };
    }
    const profile = await this.readLayerStrict("profile");
    try {
      const row = resolvePatchRow(profile.all, { serverName: ref.serverName, entryId: ref.entryId }, "gateway");
      return { row, layer: "profile", path: profile.path, layerData: profile };
    } catch (profileError) {
      const home = await this.readHomeLayer();
      if (home.ok && home.all.length > 0) {
        try {
          const row = resolvePatchRow(home.all, { serverName: ref.serverName, entryId: ref.entryId }, "gateway");
          return { row, layer: "home", path: home.path, layerData: home };
        } catch {
          // fall through to profile error
        }
      }
      throw profileError;
    }
  }

  /** 按名称快速查找一行（优先 profile，再 home）；用于 OAuth / 自动刷新。 */
  async findByServerName(serverName: string, layer?: McpPatchLayer): Promise<LocatedClientRow | undefined> {
    if (layer !== undefined) {
      const data = layer === "home" ? await this.readHomeLayer() : await this.readProfileLayer();
      if (!data.ok) return undefined;
      const row = data.all.find((item) => serverNameOfRow(item) === serverName);
      return row === undefined ? undefined : { row, layer, path: data.path };
    }
    const all = await this.readAll();
    const inProfile = all.profile.all.find((item) => serverNameOfRow(item) === serverName);
    if (inProfile !== undefined) return { row: inProfile, layer: "profile", path: all.profile.path };
    const inHome = all.home.all.find((item) => serverNameOfRow(item) === serverName);
    if (inHome !== undefined) return { row: inHome, layer: "home", path: all.home.path };
    return undefined;
  }

  /** 返回全部 client 行的 serverName 集合（可排除某一条自身）。 */
  async allServerNames(exclude?: { layer: McpPatchLayer; row: PatchRow }): Promise<Set<string>> {
    const summary = await this.readAll();
    const names = new Set<string>();
    for (const item of summary.rows) {
      if (exclude !== undefined && item.layer === exclude.layer && item.row === exclude.row) continue;
      const name = serverNameOfRow(item.row);
      if (name !== undefined) names.add(name);
    }
    return names;
  }

  /** 返回所有 client 行的 toolLoading 模式映射，供 ToolFilterController 识别 on-demand。 */
  async serverLoadingMap(): Promise<Map<string, McpToolLoading>> {
    const out = new Map<string, McpToolLoading>();
    const summary = await this.readAll();
    // home 先入，profile 覆盖（与 DSH 层合并优先级一致）
    for (const row of summary.home.all) {
      const name = serverNameOfRow(row);
      if (name !== undefined) out.set(name, (row.config as any)?.toolLoading === "on-demand" ? "on-demand" : "eager");
    }
    for (const row of summary.profile.all) {
      const name = serverNameOfRow(row);
      if (name !== undefined) out.set(name, (row.config as any)?.toolLoading === "on-demand" ? "on-demand" : "eager");
    }
    return out;
  }

  decorate(
    row: PatchRow,
    layer: McpPatchLayer,
    managed: boolean,
    enabled: boolean,
    oauthSummary?: Record<string, unknown>
  ) {
    const view: any = patchRowToView(row);
    if (view === undefined) return undefined;
    const entry = typeof row.id === "string" ? getLoaderEntry(this.ctx, row.id) : undefined;
    const fiberPhase = fiberPhaseOf(entry?.fiber?.state);
    return stripUndefined({
      ...view,
      source: "client",
      layer,
      enabled,
      managed,
      fiberPhase,
      toolCount: mcpToolCount(this.ctx, view.serverName),
      oauth: oauthSummary
    });
  }

  /** 创建或编辑一条 dsh-mcp-client 行（支持跨层与跨源重名校验）。 */
  async save(
    input: McpServerInput,
    options: {
      previousServerName?: string;
      previousEntryId?: string;
      previousLayer?: McpPatchLayer;
      enabled: boolean;
      forbiddenExternalNames?: Set<string>;
      oauthSummaryFor?: (row: PatchRow) => Promise<Record<string, unknown> | undefined> | Record<string, unknown> | undefined;
    }
  ) {
    let targetLayer: McpPatchLayer = options.previousLayer ?? "profile";
    let layerData: LayerReadResult;
    let previous: PatchRow | undefined;

    if (options.previousServerName !== undefined || options.previousEntryId !== undefined) {
      const resolved = await this.resolveTarget({
        serverName: options.previousServerName,
        entryId: options.previousEntryId,
        layer: options.previousLayer
      });
      targetLayer = resolved.layer;
      layerData = resolved.layerData;
      previous = resolved.row;
    } else {
      layerData = await this.readLayerStrict(targetLayer);
      const same = layerData.all.filter((row) => serverNameOfRow(row) === input.serverName);
      if (same.length > 1) {
        throw new Error('serverName "' + input.serverName + '" 对应多条 MCP 行，可编辑的卡片带 entryId，请从卡片进入');
      }
      previous = same[0];
    }

    const previousName = previous !== undefined ? serverNameOfRow(previous) : undefined;
    // 本层重名检查
    for (const row of layerData.all) {
      if (row === previous) continue;
      if (serverNameOfRow(row) !== input.serverName) continue;
      if (previous !== undefined && previousName === input.serverName) continue;
      throw new Error('serverName "' + input.serverName + '" 已存在（' + String(row.id ?? "未命名行") + "）");
    }
    // 另一层 / manager 跨源重名检查（仅新建或改名时拦截，保留原有历史重名行可编辑修复）
    const isCreateOrRename = previous === undefined || previousName !== input.serverName;
    if (isCreateOrRename) {
      const otherLayer = targetLayer === "profile" ? await this.readHomeLayer() : await this.readProfileLayer();
      if (otherLayer.ok && otherLayer.all.some((row) => serverNameOfRow(row) === input.serverName)) {
        const layerLabel = targetLayer === "profile" ? "全局层 ($DSH_HOME/cordis.patch.yml)" : "当前 Profile";
        throw new Error('serverName "' + input.serverName + '" 已存在于' + layerLabel);
      }
      if (options.forbiddenExternalNames?.has(input.serverName)) {
        throw new Error('serverName "' + input.serverName + '" 已存在于 dsh-mcp-manager，请换一个名称');
      }
    }

    const enabled = previous !== undefined ? rowEnabled(previous) : options.enabled;
    const nextRow = applyServerEdit(previous, input, enabled);
    const shownEnabled = rowEnabled(nextRow);

    if (previous === undefined) {
      if (layerData.all.some((row) => row.id === nextRow.id)) {
        throw new Error('id "' + String(nextRow.id) + '" 已存在');
      }
      const nextRows = [...layerData.managed, nextRow];
      nextRows.sort((a, b) => String(a.config?.serverName ?? "").localeCompare(String(b.config?.serverName ?? "")));
      await writeManagedRows(layerData.path, nextRows);
    } else {
      await replaceMcpEntryWithRow(layerData.path, locatorOfRow(previous), nextRow);
    }

    const reconciled = await reconcileClientToggle(this.ctx, nextRow.id, nextRow.disabled);
    const oauthSummary = options.oauthSummaryFor !== undefined ? await options.oauthSummaryFor(nextRow) : undefined;
    const server = this.decorate(nextRow, targetLayer, true, shownEnabled, oauthSummary);
    if (server === undefined) throw new Error("写入成功但生成的 MCP 行无效");
    return { server, reconciled, row: nextRow, layer: targetLayer };
  }

  async remove(ref: { serverName?: string; entryId?: string; layer?: McpPatchLayer }) {
    const target = await this.resolveTarget(ref);
    await removeMcpEntry(target.path, locatorOfRow(target.row));
    const reconciled =
      typeof target.row.id === "string"
        ? await waitForLoaderState(this.ctx, target.row.id, (entry) => entry === undefined)
        : false;
    return { ok: true, reconciled, removedRow: target.row, layer: target.layer };
  }

  async setEnabled(
    ref: { serverName?: string; entryId?: string; layer?: McpPatchLayer },
    enabled: boolean,
    oauthSummaryFor?: (row: PatchRow) => Promise<Record<string, unknown> | undefined> | Record<string, unknown> | undefined
  ) {
    const target = await this.resolveTarget(ref);
    await setEntryDisabled(target.path, locatorOfRow(target.row), !enabled);
    const nextRow: PatchRow = { ...target.row };
    if (enabled) delete nextRow.disabled;
    else nextRow.disabled = true;
    const reconciled = await reconcileClientToggle(this.ctx, target.row.id, nextRow.disabled);
    const oauthSummary = oauthSummaryFor !== undefined ? await oauthSummaryFor(nextRow) : undefined;
    const server = this.decorate(nextRow, target.layer, true, enabled, oauthSummary);
    if (server === undefined) throw new Error("写入成功但生成的 MCP 行无效");
    return { server, reconciled };
  }

  async readRaw(ref: { serverName?: string; entryId?: string; layer?: McpPatchLayer }) {
    const target = await this.resolveTarget(ref);
    return {
      serverName: serverNameOfRow(target.row) ?? ref.serverName ?? "",
      ...(typeof target.row.id === "string" ? { entryId: target.row.id } : {}),
      source: "client" as const,
      layer: target.layer,
      text: readMcpEntryText(target.layerData.raw, locatorOfRow(target.row))
    };
  }

  async writeRaw(
    ref: { serverName?: string; entryId?: string; layer?: McpPatchLayer },
    text: string,
    oauthSummaryFor?: (row: PatchRow) => Promise<Record<string, unknown> | undefined> | Record<string, unknown> | undefined
  ) {
    const target = await this.resolveTarget(ref);
    const written = await replaceMcpEntryText(target.path, locatorOfRow(target.row), text);
    const enabled = rowEnabled(written.row);
    const reconciled = await reconcileClientToggle(this.ctx, written.row.id, written.row.disabled);
    const oauthSummary = oauthSummaryFor !== undefined ? await oauthSummaryFor(written.row) : undefined;
    const server = this.decorate(written.row, target.layer, true, enabled, oauthSummary);
    if (server === undefined) throw new Error("原文已写入，但生成的 MCP 行无效");
    return { server, reconciled };
  }

  /** 为某条 client 行写入或清除 Authorization 头（保留其余字段与所在位置）。 */
  async writeAuthHeader(
    serverName: string,
    value: string | undefined,
    layer?: McpPatchLayer
  ): Promise<{ changed: boolean; row?: PatchRow; layer?: McpPatchLayer }> {
    const found = await this.findByServerName(serverName, layer);
    if (found === undefined) return { changed: false };
    const config: any = { ...(found.row.config ?? {}) };
    // 已有原生 oauth 块时绝不写 Authorization 头（防止违反 DSH 0.2.3 互斥规则）
    if (value !== undefined && config.oauth !== undefined) return { changed: false, row: found.row, layer: found.layer };
    const headers: Record<string, any> =
      config.headers !== null && typeof config.headers === "object" && !Array.isArray(config.headers)
        ? { ...config.headers }
        : {};
    if (value === undefined && !Object.keys(headers).some((k) => k.toLowerCase() === "authorization")) {
      return { changed: false, row: found.row, layer: found.layer };
    }
    if (value !== undefined && headers.Authorization === value) {
      return { changed: false, row: found.row, layer: found.layer };
    }
    if (value === undefined) {
      for (const key of Object.keys(headers)) {
        if (key.toLowerCase() === "authorization") delete headers[key];
      }
    } else {
      headers.Authorization = value;
    }
    const nextConfig = { ...config };
    if (Object.keys(headers).length === 0) delete nextConfig.headers;
    else nextConfig.headers = headers;
    const nextRow = { ...found.row, config: nextConfig };
    await replaceMcpEntryWithRow(found.path, locatorOfRow(found.row), nextRow);
    return { changed: true, row: nextRow, layer: found.layer };
  }

  /** 为独立 client 行开启原生 OAuth 块并移除冲突的 Authorization 头 + 补齐 inject: [credentials]。 */
  async enableNativeOAuth(
    ref: { serverName?: string; entryId?: string; layer?: McpPatchLayer },
    oauth: McpOAuthConfig,
    oauthSummaryFor?: (row: PatchRow) => Promise<Record<string, unknown> | undefined> | Record<string, unknown> | undefined
  ) {
    const target = await this.resolveTarget(ref);
    const config: any = { ...(target.row.config ?? {}) };
    if (config.transport !== "streamable-http") {
      throw new Error("只有 streamable-http 服务器支持原生 OAuth");
    }
    const headers: Record<string, any> =
      config.headers !== null && typeof config.headers === "object" && !Array.isArray(config.headers)
        ? { ...config.headers }
        : {};
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === "authorization") delete headers[key];
    }
    const nextConfig: Record<string, unknown> = {
      ...config,
      oauth: normalizeOAuthConfig(oauth)
    };
    if (Object.keys(headers).length === 0) delete nextConfig.headers;
    else nextConfig.headers = headers;
    assertNoOAuthHeaderConflict(nextConfig, serverNameOfRow(target.row));

    const nextRow: PatchRow = { ...target.row, config: nextConfig };
    const existingInject = nextRow.inject;
    if (Array.isArray(existingInject)) {
      if (!existingInject.includes("credentials")) nextRow.inject = [...existingInject, "credentials"];
    } else if (typeof existingInject === "string" && existingInject !== "") {
      nextRow.inject = existingInject === "credentials" ? [existingInject] : [existingInject, "credentials"];
    } else if (existingInject !== null && typeof existingInject === "object") {
      nextRow.inject = { ...(existingInject as Record<string, unknown>), credentials: true };
    } else {
      nextRow.inject = ["credentials"];
    }
    await replaceMcpEntryWithRow(target.path, locatorOfRow(target.row), nextRow);
    await reconcileClientToggle(this.ctx, nextRow.id, nextRow.disabled);
    const oauthSummary = oauthSummaryFor !== undefined ? await oauthSummaryFor(nextRow) : undefined;
    return this.decorate(nextRow, target.layer, true, rowEnabled(nextRow), oauthSummary);
  }

  async evacuateForeign() {
    const result = await writeEvacuatedForeign(this.profilePatchPath());
    return { moved: result.moved };
  }

  configInputFromRow(row: PatchRow): McpServerInput {
    return inputFromPatchRow(row);
  }
}

export { MCP_PLUGIN_NAME };
