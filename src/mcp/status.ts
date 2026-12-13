/**
 * dsh-skill-mcp-panel —— MCP 行运行时状态读取（loader entry + 工具计数）。
 */
const FIBER_PHASE: Record<number, string | null> = {
  0: "pending",
  1: "loading",
  2: "active",
  3: "failed",
  4: null,
  5: "unloading"
};

export type McpFiberPhase = "pending" | "loading" | "active" | "failed" | "unloading" | null;

export function fiberPhaseOf(state: number | undefined | null): McpFiberPhase {
  if (typeof state !== "number") return null;
  const phase = FIBER_PHASE[state];
  return phase === undefined ? null : phase as McpFiberPhase;
}

export function getLoaderEntry(ctx: any, id: string): any | undefined {
  const loader = (ctx as any).loader;
  if (loader === undefined || typeof loader.entries !== "function") return undefined;
  for (const entry of loader.entries()) {
    if (entry.id === id) return entry;
  }
  return undefined;
}

export function loaderEntries(ctx: any): any[] {
  const loader = (ctx as any).loader;
  if (loader === undefined || typeof loader.entries !== "function") return [];
  return [...loader.entries()];
}

export interface KnownToolEntry {
  name: string;
  description?: string;
}

/**
 * 列出当前宿主已注册的工具定义（兼容 DSH 0.2.x `tools.view/schemas` 与 DSH 0.3.0+ `tools.getAll`）。
 * 宿主尚未挂载 root registry 时返回空数组而不抛错。
 */
export function listKnownTools(ctx: any, scope?: unknown): KnownToolEntry[] {
  const tools = (ctx as any)?.tools;
  if (tools === undefined || tools === null) return [];

  // DSH 0.3.0+：ToolsService 移除了 view() / schemas()，改由 getAll(scope?) 返回 ToolDefinition[]
  if (typeof tools.getAll === "function") {
    let entries: readonly any[] | undefined;
    try {
      entries = tools.getAll(undefined);
    } catch {
      if (scope !== undefined) {
        try {
          entries = tools.getAll(scope);
        } catch {
          entries = undefined;
        }
      }
    }
    if (Array.isArray(entries)) {
      const seen = new Set<string>();
      const out: KnownToolEntry[] = [];
      for (const def of entries) {
        const name = def?.name;
        if (typeof name !== "string" || name === "" || seen.has(name)) continue;
        seen.add(name);
        out.push({
          name,
          ...(typeof def?.description === "string" ? { description: def.description } : {})
        });
      }
      return out;
    }
  }

  // DSH 0.2.x：tools.view(undefined) 返回 { knownNames, visible }
  if (typeof tools.view === "function") {
    try {
      const view = tools.view(undefined);
      const seen = new Set<string>();
      const out: KnownToolEntry[] = [];
      for (const name of view?.knownNames ?? []) {
        if (typeof name !== "string" || name === "" || seen.has(name)) continue;
        seen.add(name);
        const def = typeof view.visible?.get === "function" ? view.visible.get(name) : undefined;
        out.push({
          name,
          ...(typeof def?.description === "string" ? { description: def.description } : {})
        });
      }
      return out;
    } catch {
      // fall through to schemas()
    }
  }

  if (typeof tools.schemas === "function") {
    try {
      const schemas = tools.schemas();
      if (Array.isArray(schemas)) {
        const seen = new Set<string>();
        const out: KnownToolEntry[] = [];
        for (const schema of schemas) {
          const name = schema?.name;
          if (typeof name !== "string" || name === "" || seen.has(name)) continue;
          seen.add(name);
          out.push({
            name,
            ...(typeof schema?.description === "string" ? { description: schema.description } : {})
          });
        }
        return out;
      }
    } catch {
      // ignore
    }
  }

  return [];
}

/** 判断某个工具名当前是否已在宿主工具注册表中注册（兼容 DSH 0.2.x 与 0.3.0+）。 */
export function hasRegisteredTool(ctx: any, toolName: string, scope?: unknown): boolean {
  const tools = (ctx as any)?.tools;
  if (tools === undefined || tools === null) return false;
  if (typeof tools.get === "function") {
    try {
      if (tools.get(toolName, undefined) !== undefined) return true;
    } catch {
      if (scope !== undefined) {
        try {
          if (tools.get(toolName, scope) !== undefined) return true;
        } catch {
          // fall through
        }
      }
    }
  }
  return listKnownTools(ctx, scope).some((item) => item.name === toolName);
}

export function mcpToolCount(ctx: any, serverName: string): number {
  const prefix = `mcp__${serverName}__`;
  return listKnownTools(ctx).filter((tool) => tool.name.startsWith(prefix)).length;
}

const delay = (ms: number) => new Promise<void>((resolvePromise) => setTimeout(resolvePromise, ms));

/**
 * 写入 patch 后轮询 loader，直到 entry 满足 predicate 或超时。
 * 默认 3s；每 200ms 查一次。
 */
export async function waitForLoaderState(ctx: any, id: string, predicate: (entry: any) => boolean, timeoutMs = 3000): Promise<boolean> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const entry = getLoaderEntry(ctx, id);
    if (entry !== undefined && predicate(entry)) return true;
    if (entry === undefined && predicate(undefined)) return true;
    await delay(200);
  }
  return false;
}
