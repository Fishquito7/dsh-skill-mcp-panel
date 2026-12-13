/**
 * dsh-skill-mcp-panel —— MCP 行运行时状态读取（loader entry + 工具计数）。
 */
const FIBER_PHASE = {
    0: "pending",
    1: "loading",
    2: "active",
    3: "failed",
    4: null,
    5: "unloading"
};
export function fiberPhaseOf(state) {
    if (typeof state !== "number")
        return null;
    const phase = FIBER_PHASE[state];
    return phase === undefined ? null : phase;
}
export function getLoaderEntry(ctx, id) {
    const loader = ctx.loader;
    if (loader === undefined || typeof loader.entries !== "function")
        return undefined;
    for (const entry of loader.entries()) {
        if (entry.id === id)
            return entry;
    }
    return undefined;
}
export function loaderEntries(ctx) {
    const loader = ctx.loader;
    if (loader === undefined || typeof loader.entries !== "function")
        return [];
    return [...loader.entries()];
}
/**
 * 列出当前宿主已注册的工具定义（兼容 DSH 0.2.x `tools.view/schemas` 与 DSH 0.3.0+ `tools.getAll`）。
 * 宿主尚未挂载 root registry 时返回空数组而不抛错。
 */
export function listKnownTools(ctx, scope) {
    const tools = ctx?.tools;
    if (tools === undefined || tools === null)
        return [];
    // DSH 0.3.0+：ToolsService 移除了 view() / schemas()，改由 getAll(scope?) 返回 ToolDefinition[]
    if (typeof tools.getAll === "function") {
        let entries;
        try {
            entries = tools.getAll(undefined);
        }
        catch {
            if (scope !== undefined) {
                try {
                    entries = tools.getAll(scope);
                }
                catch {
                    entries = undefined;
                }
            }
        }
        if (Array.isArray(entries)) {
            const seen = new Set();
            const out = [];
            for (const def of entries) {
                const name = def?.name;
                if (typeof name !== "string" || name === "" || seen.has(name))
                    continue;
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
            const seen = new Set();
            const out = [];
            for (const name of view?.knownNames ?? []) {
                if (typeof name !== "string" || name === "" || seen.has(name))
                    continue;
                seen.add(name);
                const def = typeof view.visible?.get === "function" ? view.visible.get(name) : undefined;
                out.push({
                    name,
                    ...(typeof def?.description === "string" ? { description: def.description } : {})
                });
            }
            return out;
        }
        catch {
            // fall through to schemas()
        }
    }
    if (typeof tools.schemas === "function") {
        try {
            const schemas = tools.schemas();
            if (Array.isArray(schemas)) {
                const seen = new Set();
                const out = [];
                for (const schema of schemas) {
                    const name = schema?.name;
                    if (typeof name !== "string" || name === "" || seen.has(name))
                        continue;
                    seen.add(name);
                    out.push({
                        name,
                        ...(typeof schema?.description === "string" ? { description: schema.description } : {})
                    });
                }
                return out;
            }
        }
        catch {
            // ignore
        }
    }
    return [];
}
/** 判断某个工具名当前是否已在宿主工具注册表中注册（兼容 DSH 0.2.x 与 0.3.0+）。 */
export function hasRegisteredTool(ctx, toolName, scope) {
    const tools = ctx?.tools;
    if (tools === undefined || tools === null)
        return false;
    if (typeof tools.get === "function") {
        try {
            if (tools.get(toolName, undefined) !== undefined)
                return true;
        }
        catch {
            if (scope !== undefined) {
                try {
                    if (tools.get(toolName, scope) !== undefined)
                        return true;
                }
                catch {
                    // fall through
                }
            }
        }
    }
    return listKnownTools(ctx, scope).some((item) => item.name === toolName);
}
export function mcpToolCount(ctx, serverName) {
    const prefix = `mcp__${serverName}__`;
    return listKnownTools(ctx).filter((tool) => tool.name.startsWith(prefix)).length;
}
const delay = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
/**
 * 写入 patch 后轮询 loader，直到 entry 满足 predicate 或超时。
 * 默认 3s；每 200ms 查一次。
 */
export async function waitForLoaderState(ctx, id, predicate, timeoutMs = 3000) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
        const entry = getLoaderEntry(ctx, id);
        if (entry !== undefined && predicate(entry))
            return true;
        if (entry === undefined && predicate(undefined))
            return true;
        await delay(200);
    }
    return false;
}
