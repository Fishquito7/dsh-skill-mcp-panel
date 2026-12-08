/**
 * 渲染级回归：把 lib/client.js 当成浏览器束跑起来，用一个会真正更新状态的 react 桩
 * 渲染 SkillsSection / McpSection，然后模拟点击（切工作区、切分组/来源、批量勾选、
 * 迁移、删除+撤销、打开目录、MCP 页签、#46 通知）。这些路径 test-panel-slots.mjs 不覆盖。
 *
 * 用法：node test-panel-render.mjs [lib/client.js 路径]
 */
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const bundlePath = process.argv[2] ?? fileURLToPath(new URL("../lib/client.js", import.meta.url));
const source = readFileSync(bundlePath, "utf8");

let captured = null;
const styleTags = [];
// document 桩：Issue #82 的「点外部 / Esc 关闭」要在 document 上挂/摘监听，
// 所以这里维护一份监听表，用 dispatchDocument 手动派发（渲染桩没有真实事件循环）。
const documentListeners = new Map();
const documentStub = {
  querySelector: () => null,
  createElement: () => ({ dataset: {}, textContent: "" }),
  head: { appendChild: (tag) => styleTags.push(tag) },
  addEventListener: (type, listener) => {
    if (!documentListeners.has(type)) documentListeners.set(type, new Set());
    documentListeners.get(type).add(listener);
  },
  removeEventListener: (type, listener) => {
    const set = documentListeners.get(type);
    if (set !== undefined) set.delete(listener);
  }
};
const dispatchDocument = (type, event) => {
  const set = documentListeners.get(type);
  if (set === undefined) return;
  for (const listener of [...set]) listener(event);
};
const store = new Map();
const localStorageStub = {
  getItem: (key) => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => store.set(key, value)
};
const clipboardWrites = [];
const navigatorStub = { clipboard: { writeText: async (text) => { clipboardWrites.push(text); } } };
// 视口桩：组件用 window.matchMedia("(max-width:820px)") 判断窄屏（Issue #71）。
// 默认宽屏 = 三栏；setViewportNarrow 同时通知 change 监听者，模拟拖动窗口。
let viewportNarrow = false;
const mediaListeners = new Set();
const matchMediaStub = (query) => ({
  media: query,
  get matches() { return viewportNarrow; },
  addEventListener: (type, listener) => { if (type === "change") mediaListeners.add(listener); },
  removeEventListener: (type, listener) => { if (type === "change") mediaListeners.delete(listener); }
});
const setViewportNarrow = (narrow) => {
  viewportNarrow = narrow;
  for (const listener of [...mediaListeners]) listener({ matches: narrow, media: "(max-width:820px)" });
};
// 面板自身宽度桩（Issue #71）：窗口宽 ≠ 面板宽，宿主左侧会话栏会占掉一截。
// 组件的 ResizeObserver 回调从这里拿宽度；fireResize() 模拟拖动窗口改变容器宽。
let containerWidth = 1200;
const resizeObservers = [];
const ResizeObserverStub = class ResizeObserver {
  constructor(callback) { this.callback = callback; resizeObservers.push(this); }
  observe() {}
  disconnect() {}
};
const fireResize = () => {
  for (const observer of [...resizeObservers]) observer.callback([], observer);
};
const sandbox = {
  console,
  document: documentStub,
  localStorage: localStorageStub,
  navigator: navigatorStub,
  setTimeout,
  clearTimeout,
  TextEncoder,
  btoa,
  atob,
  URL,
  window: { __ModuleLoader__: { load: (mod) => { captured = mod; } }, matchMedia: matchMediaStub },
  ResizeObserver: ResizeObserverStub
};
vm.createContext(sandbox);
vm.runInContext(source, sandbox, { filename: "lib/client.js" });

// ── 带状态的 react 桩 ──────────────────────────────────────────────────────
const jsx = (type, props) => ({ type, props: props ?? {} });
const MenuStub = function Menu(props) { return { __menu: true, props: props ?? {} }; };
const slots = new Map();
const refs = new Map();
let cursor = 0;
let current = "?";
let pendingEffects = [];
const effectRuns = new Map();
const reactStub = {
  useState: (init) => {
    const key = current + "#" + cursor++;
    if (!slots.has(key)) slots.set(key, { state: typeof init === "function" ? init() : init });
    const slot = slots.get(key);
    return [slot.state, (next) => { slot.state = typeof next === "function" ? next(slot.state) : next; }];
  },
  useEffect: (fn, deps) => {
    const key = current + "@" + cursor++;
    pendingEffects.push({ key, fn, deps });
  },
  useRef: (init) => {
    const key = current + "#" + cursor++;
    if (!refs.has(key)) refs.set(key, { current: init });
    return refs.get(key);
  },
  useCallback: (fn) => fn,
  useMemo: (fn) => fn(),
  createElement: jsx,
  Fragment: Symbol("Fragment")
};
const requireStub = (specifier) => {
  if (specifier === "react/jsx-runtime") return { jsx, jsxs: jsx, Fragment: reactStub.Fragment };
  if (specifier === "react") return reactStub;
  if (specifier === "@deepseek-ai/dsh-client-ui-primitives") {
    const icon = (props) => ({ __icon: true, props: props ?? {} });
    return {
      Menu: MenuStub,
      IconSkillOutlineRegular: icon,
      IconChevronDownOutlineRegular: icon,
      IconChevronLeftOutlineRegular: icon,
      IconSearchOutlineRegular: icon,
      IconFolderOpenOutlineRegular: icon,
      IconPlusOutlineRegular: icon,
      IconSettingsOutlineRegular: icon,
      IconTrashOutlineRegular: icon,
      IconCopyOutlineRegular: icon,
      IconProjectAddOutlineRegular: icon,
      IconCheckOutlineRegular: icon
    };
  }
  throw new Error("unexpected require: " + specifier);
};
const mod = captured.factory(requireStub);

// ── 桩宿主：字典 + 槽位 + 假 RPC ───────────────────────────────────────────
const dictionaries = new Map();
const registrations = [];
const batchCalls = [];
const addCalls = [];
const deleted = [];
const skills = [
  { name: "alpha", description: "A 技能", provider: "filesystem", source: "user", enabled: true, pluginProvided: false, rel: "alpha/SKILL.md", scope: { kind: "global" } },
  { name: "beta", description: "B 技能", provider: "nested", source: "user", enabled: false, pluginProvided: false, rel: "cat/beta/SKILL.md", scope: { kind: "global" }, groups: ["g1"] },
  { name: "gamma", description: "G 技能", provider: "bundled", source: "bundled", enabled: true, pluginProvided: true, rel: "", scope: { kind: "global" } },
  { name: "delta", description: "D 技能", provider: "filesystem", source: "user", enabled: true, pluginProvided: false, rel: "delta/SKILL.md", scope: { kind: "workspace", path: "C:/proj/one" }, groups: ["g2"] },
  { name: "omega", description: "O 技能", provider: "filesystem", source: "user", enabled: true, pluginProvided: false, rel: "omega/SKILL.md", scope: { kind: "global" } }
];
const ctx = {
  effect: (fn) => { const d = fn(); return typeof d === "function" ? d : () => {}; },
  get: (name) => (name === "layout" ? { selectPanel: () => {} } : undefined),
  on: () => () => {},
  locale: {
    register: (namespace, tables) => { dictionaries.set(namespace, tables); return () => {}; },
    bind: (namespace) => (key, params) => {
      const tables = dictionaries.get(namespace) ?? { zh: {} };
      let text = (tables.zh ?? tables)[key];
      if (typeof text !== "string") return key;
      for (const [name, value] of Object.entries(params ?? {})) text = text.replace("{" + name + "}", String(value));
      return text;
    },
    subscribe: () => () => {},
    getSnapshot: () => ({ revision: 0 })
  },
  slots: {
    inject: (name, callback) => callback(),
    register: (options, component) => { registrations.push({ options, component }); return () => {}; }
  },
  remote: { $mount: async () => undefined, $on: () => () => {} }
};
mod.apply(ctx);

const panel = registrations.find((row) => row.options.name === "main" && row.options.key === "skill-mcp");
const face = panel.options.inject();
let skillRows = skills.map((s) => ({ ...s }));
const rpc = {
  ...face,
  listSkills: async () => ({ skills: skillRows.map((s) => ({ ...s })) }),
  listWorkspaces: async () => ({ workspaces: [{ path: "C:/proj/one", label: "one", sessions: 1 }, { path: "C:/proj/two", label: "two", sessions: 0 }] }),
  listGroups: async () => ({ groups: [{ id: "g1", name: "办公", scopes: { global: ["beta"] } }, { id: "g2", name: "组件", scopes: { "C:/proj/one": ["delta"] } }] }),
  loadContent: async (name) => ({ name: name, description: "d", content: "--- body of " + name + " ---", provider: "filesystem", path: "C:/Users/x/.dsh/skills/" + name + "/SKILL.md" }),
  setSkillEnabled: async () => ({ ok: true }),
  removeSkill: async (name) => { deleted.push(name); skillRows = skillRows.filter((s) => s.name !== name); return { removed: true }; },
  addSkill: async (payload) => { addCalls.push(payload); return { added: [{ name: "restored" }], skipped: [], warnings: [] }; },
  batchMigrateSkill: async (payload) => { batchCalls.push(payload); return { results: payload.names.map((name) => ({ name, ok: true })) }; },
  saveGroupSkill: async (payload) => ({ groups: [{ id: "g9", name: payload.name, scopes: {} }] }),
  deleteGroupSkill: async () => ({ groups: [] }),
  checkUpdateRemote: async () => ({ current: "2.2.0", latest: null, updateAvailable: false })
};
const evacCalls = [];
const mcpFace = {
  ...rpc,
  evacuateForeign: async () => { evacCalls.push(1); return { moved: 1 }; },
  listMcp: async () => ({
    servers: [{ serverName: "gh", transport: "stdio", enabled: true, fiberPhase: "active", toolCount: 3, envKeys: [] }],
    externalServers: [],
    patch: {
      path: "C:/p/cordis.patch.yml",
      ok: true,
      error: null,
      foreign: [{ id: "other-row", managed: false }, { id: "panel-mcp-a", managed: true }, { name: "another", managed: false }]
    }
  }),
  saveMcp: async () => ({}),
  removeMcp: async () => ({}),
  setEnabledMcp: async () => ({}),
  testMcp: async () => ({ ok: true, tools: [] }),
  reloadMcp: async () => ({ servers: [], externalServers: [], patch: { path: "", ok: true, error: null, foreign: [] } })
};
// 单工具清单（Issue #77 的筛选用例）：三台工具、一台已连接。
const toolFilterCalls = [];
mcpFace.listMcpTools = async ({ serverName }) => ({
  serverName,
  connected: true,
  tools: [
    { name: "alpha_tool", description: "Alpha 工具" },
    { name: "beta_tool", description: "Beta 工具" },
    { name: "gamma_tool", description: "Gamma 工具" }
  ],
  disabled: []
});
mcpFace.getToolFilter = async () => ({ deny: [] });
mcpFace.setToolFilter = async (payload) => { toolFilterCalls.push(payload); return { deny: payload.deny, applied: 1 }; };

// ── 渲染驱动 ───────────────────────────────────────────────────────────────
const flush = async (turns = 12) => { for (let i = 0; i < turns; i++) await Promise.resolve(); };

/** 每个小节都从干净的挂载开始（清空 hook 槽位 = 重新挂载面板）。 */
const reset = (rows = skills, lastTab = "skills") => {
  slots.clear();
  refs.clear();
  effectRuns.clear();
  skillRows = rows.map((row) => ({ ...row }));
  deleted.length = 0;
  addCalls.length = 0;
  batchCalls.length = 0;
  store.clear();
  documentListeners.clear();
  containerWidth = 1200;
  if (lastTab === "mcp") store.set("dsh-skill-mcp-panel:last-tab", "mcp");
};

/** 模拟 React 的 ref 挂载：带 ref 的节点拿到一个能量出 containerWidth 的假 DOM。 */
const attachRefs = (node) => {
  walk(node, (n) => {
    const ref = n.props === undefined ? undefined : n.props.ref;
    if (ref !== null && typeof ref === "object" && !Array.isArray(ref)) {
      ref.current = { nodeType: 1, getBoundingClientRect: () => ({ width: containerWidth }) };
    }
  });
};

const paint = (props) => {
  cursor = 0;
  current = "Page";
  pendingEffects = [];
  const page = panel.component({ ...props });
  const pageEffects = pendingEffects;
  pendingEffects = [];
  const body = page.props.children[2];
  cursor = 0;
  current = body.type.name || "Section";
  const section = body.type(body.props);
  const sectionEffects = pendingEffects;
  pendingEffects = [];
  attachRefs(section);
  return { page, section, effects: [...pageEffects, ...sectionEffects] };
};
/** 按依赖数组决定要不要跑，模拟 React 的 commit 语义（deps 为 undefined 时每次都跑）。 */
const runEffects = (effects) => {
  for (const entry of effects) {
    const previous = effectRuns.get(entry.key);
    const deps = entry.deps;
    const previousDeps = previous === undefined || previous === null ? undefined : previous.deps;
    const changed = previous === undefined || deps === undefined || previous === null || !Array.isArray(previousDeps) || deps.length !== previousDeps.length || deps.some((value, index) => !Object.is(value, previousDeps[index]));
    if (!changed) continue;
    // Issue #82：依赖变化/卸载时先跑上一次的 cleanup，否则 document 上的旧闭包会一直留着。
    if (previous !== undefined && previous !== null && typeof previous.cleanup === "function") previous.cleanup();
    const slot = { deps: deps === undefined ? null : deps, cleanup: undefined };
    effectRuns.set(entry.key, slot);
    if (typeof entry.fn === "function") {
      const cleanup = entry.fn();
      if (typeof cleanup === "function") slot.cleanup = cleanup;
    }
  }
};
/** 挂载：渲染 → 跑 effect（发起 RPC）→ 等 promise → 再渲染两次让状态落地。 */
const mount = async (props = rpc) => {
  let out = paint(props);
  runEffects(out.effects);
  await flush();
  out = paint(props);
  runEffects(out.effects);
  await flush();
  return paint(props);
};

const walk = (node, visit) => {
  if (node === null || node === undefined || typeof node !== "object") return;
  if (Array.isArray(node)) { for (const child of node) walk(child, visit); return; }
  if (node.props !== undefined) {
    visit(node);
    walk(node.props.children, visit);
    if (node.props.anchor !== undefined) walk(node.props.anchor, visit);
  }
};
const findAll = (node, predicate) => { const out = []; walk(node, (n) => { if (predicate(n)) out.push(n); }); return out; };
const byClass = (node, className) => findAll(node, (n) => typeof n.props.className === "string" && n.props.className.split(" ").includes(className));

const textOf = (node) => {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (typeof node === "object" && node.props !== undefined) return textOf(node.props.children);
  return "";
};

let failures = 0;
const check = (label, fn) => {
  try { fn(); console.log("PASS  " + label); }
  catch (error) { failures++; console.log("FAIL  " + label + "\n      " + (error && error.message ? error.message : error)); }
};
const assert = (cond, message) => { if (!cond) throw new Error(message); };

// ── 1. 技能页签：主从双栏阅读工作台骨架 ────────────────────────────────────
{
  reset();
  let view = await mount();
  check("page carries data-tab for the shell styles", () => {
    assert(view.page.props["data-tab"] === "skills", "expected data-tab=skills, got " + view.page.props["data-tab"]);
  });
  check("skills section renders master-detail workbench (sidebar + workspace)", () => {
    assert(view.section.props.className === "SKV_section", "root class changed: " + view.section.props.className);
    assert(byClass(view.section, "SKW_sidebar").length === 1, "SKW_sidebar missing");
    assert(byClass(view.section, "SKW_workspace").length === 1, "SKW_workspace missing");
    assert(byClass(view.section, "SKW_sideTop").length === 1, "workspace picker row missing");
    assert(byClass(view.section, "SKW_sideActions").length === 1, "actions row missing");
  });
  check("Row 1 owns the full-width workspace picker and opens all workspaces", () => {
    const wsBtn = byClass(view.section, "SKW_wsBtn")[0];
    assert(wsBtn !== undefined, "workspace picker button missing");
    assert(textOf(byClass(wsBtn, "SKW_wsBtnLabel")[0]) === "全局", "initial workspace must be 全局");
    wsBtn.props.onClick();
    view = paint(rpc);
    const items = byClass(view.section, "SKV_scopeMenuItem");
    const labels = items.map((n) => textOf(byClass(n, "SKV_scopeMenuItemLabel")[0]));
    assert(labels[0] === "全局", "global must be first: " + JSON.stringify(labels));
    assert(labels.includes("one") && labels.includes("two"), "all workspaces must be reachable: " + JSON.stringify(labels));
    byClass(view.section, "SKV_scopeMenuOverlay")[0].props.onClick();
    view = paint(rpc);
    assert(byClass(view.section, "SKV_scopeMenu").length === 0, "click-away overlay must close workspace menu");
  });
  check("Row 2 exposes + 添加, 批量, 分组, and 筛选与操作 popover trigger", () => {
    const row2 = byClass(view.section, "SKW_sideActions")[0];
    const btns = findAll(row2, (n) => n.type === "button");
    const labels = btns.map((n) => n.props["aria-label"] || textOf(n));
    assert(labels.some((l) => l.includes("添加")), "Add button missing: " + JSON.stringify(labels));
    assert(labels.some((l) => l.includes("批量")), "Batch button missing: " + JSON.stringify(labels));
    assert(labels.some((l) => l.includes("分组")), "Groups button missing: " + JSON.stringify(labels));
    assert(labels.some((l) => l.includes("筛选与操作")), "Filter popover button missing: " + JSON.stringify(labels));
  });
  check("group chip bar shows 全部, all groups (including cross-workspace), 未分组, and no stray + button", () => {
    const bar = byClass(view.section, "SKW_sideChips")[0];
    const chips = byClass(bar, "SKW_chip");
    const texts = chips.map(textOf);
    assert(texts[0].startsWith("全部"), "first chip must be 全部: " + JSON.stringify(texts));
    assert(texts.some((t) => t.startsWith("办公")), "in-scope group missing: " + JSON.stringify(texts));
    assert(texts.some((t) => t.startsWith("组件")), "cross-workspace group must stay visible: " + JSON.stringify(texts));
    assert(texts.some((t) => t.startsWith("未分组")), "ungrouped chip missing: " + JSON.stringify(texts));
    assert(!texts.some((t) => t.trim() === "+"), "stray + chip must not appear: " + JSON.stringify(texts));
  });
  check("skill rows render enabled LED/switch, disabled state, and omit removed invocation badges in detail view", () => {
    const rows = byClass(view.section, "SKW_row");
    assert(rows.length === 4, "expected 4 global skill rows, got " + rows.length);
    const beta = rows.find((r) => r.props["data-skill-name"] === "beta");
    assert(beta !== undefined && beta.props["data-disabled"] === "true", "disabled skill must carry data-disabled=true");
    const heroText = textOf(byClass(view.section, "SKW_hero")[0]);
    assert(!heroText.includes("斜杠可调用") && !heroText.includes("模型可调用"), "invocation badges must stay removed: " + heroText);
  });
}

// ── 2. 筛选与操作浮层：来源筛选 + 插件技能开关记忆（#42 / #59）─────────────
{
  reset();
  let view = await mount();
  const openToolsPop = () => {
    const btn = findAll(view.section, (n) => n.type === "button" && n.props["aria-label"] === "筛选与操作")[0];
    assert(btn !== undefined, "filter popover trigger missing");
    btn.props.onClick();
    view = paint(rpc);
  };
  openToolsPop();
  const pop = byClass(view.section, "SKW_popMenu")[0];
  check("筛选与操作浮层列出插件技能开关与友好来源筛选标签", () => {
    assert(pop !== undefined, "popover menu did not open");
    const txt = textOf(pop);
    assert(txt.includes("显示插件技能"), "plugin skills switch missing");
    assert(txt.includes("本地文件") && txt.includes("子目录技能") && txt.includes("插件自带"), "friendly source labels missing: " + txt);
  });
  const fsChip = byClass(pop, "SKW_chip").find((c) => textOf(c).startsWith("本地文件"));
  fsChip.props.onClick();
  view = paint(rpc);
  check("按来源筛选过滤目录并显示可一键关闭的来源胶囊", () => {
    const names = byClass(view.section, "SKW_row").map((r) => r.props["data-skill-name"]);
    assert(names.length === 2 && names.includes("alpha") && names.includes("omega"), "expected alpha+omega, got " + JSON.stringify(names));
    const pills = byClass(view.section, "SKW_activeFilterPill").map(textOf);
    assert(pills.some((p) => p.includes("本地文件")), "active source filter pill missing: " + JSON.stringify(pills));
  });
  byClass(view.section, "SKW_activeFilterX")[0].props.onClick();
  view = paint(rpc);
  check("关闭来源筛选胶囊恢复全部技能", () => {
    assert(byClass(view.section, "SKW_row").length === 4, "expected all 4 skills back");
  });

  // 隐藏插件技能：写入 localStorage、不在外部显示「已隐藏插件技能」胶囊，重挂载仍记住（#59）
  const pluginSwitch = findAll(byClass(view.section, "SKW_popMenu")[0], (n) => n.type === "button" && n.props.role === "switch")[0];
  pluginSwitch.props.onClick();
  view = paint(rpc);
  check("关闭显示插件技能立即隐藏插件技能且不在外部展示「已隐藏插件技能」胶囊（#59）", () => {
    assert(store.get("dsh-skill-mcp-panel:show-plugin-skills") === "off", "preference not persisted");
    const names = byClass(view.section, "SKW_row").map((r) => r.props["data-skill-name"]);
    assert(!names.includes("gamma"), "plugin skill gamma should be hidden: " + JSON.stringify(names));
    assert(byClass(view.section, "SKW_activeFilterPill").length === 0, "must not show external hidden-plugin pill");
    assert(byClass(view.section, "SKW_filterDot").length === 0, "hiding plugin skills must not light up filter dot");
  });
  slots.clear();
  refs.clear();
  effectRuns.clear();
  view = await mount();
  check("重新打开面板后仍记住隐藏插件技能偏好（#59）", () => {
    const names = byClass(view.section, "SKW_row").map((r) => r.props["data-skill-name"]);
    assert(!names.includes("gamma"), "hidden plugin skill came back after remount");
  });
}

// ── 3. 批量模式 + 迁移 + 批量分组（#76 / #82）───────────────────────────────
{
  const savedGroupPayloads = [];
  const batchFace = {
    ...rpc,
    saveGroupSkill: async (payload) => { savedGroupPayloads.push(payload); return { groups: [{ id: "g1", name: "办公", scopes: { global: payload.names } }] }; }
  };
  reset();
  let view = await mount(batchFace);
  const batchBtn = findAll(byClass(view.section, "SKW_sideActions")[0], (n) => n.type === "button" && textOf(n).includes("批量"))[0];
  batchBtn.props.onClick();
  view = paint(batchFace);
  check("批量按钮进入批量模式并渲染复选框与底部批量栏", () => {
    assert(byClass(view.section, "SKW_batchDock").length === 1, "SKW_batchDock missing");
    assert(byClass(view.section, "SKW_rowCheck").length >= 4, "row checkboxes missing");
  });
  byClass(view.section, "SKW_rowCheck")[0].props.onChange();
  byClass(view.section, "SKW_rowCheck")[1].props.onChange();
  view = paint(batchFace);
  const dock = byClass(view.section, "SKW_batchDock")[0];
  check("批量栏统计已选项并提供分组与迁移菜单", () => {
    assert(textOf(byClass(dock, "SKW_batchHead")[0]).includes("已选 2 项"), "counter wrong: " + textOf(dock));
  });
  const groupBtn = findAll(dock, (n) => n.type === "button" && textOf(n) === "分组…")[0];
  groupBtn.props.onClick();
  view = paint(batchFace);
  const addToOffice = findAll(byClass(view.section, "SKW_batchDock")[0], (n) => n.type === "button" && textOf(n).includes("添加到「办公」"))[0];
  addToOffice.props.onClick();
  await flush();
  check("批量「添加到「办公」」调用 saveGroupSkill 合并成员（#76）", () => {
    assert(savedGroupPayloads.some((p) => p.id === "g1" && p.names.includes("alpha") && p.names.includes("beta")), "expected alpha+beta saved: " + JSON.stringify(savedGroupPayloads));
  });

  // 快捷迁移与高级迁移弹窗 + Esc/遮罩关闭 (#82)
  reset();
  view = await mount(batchFace);
  findAll(byClass(view.section, "SKW_sideActions")[0], (n) => n.type === "button" && textOf(n).includes("批量"))[0].props.onClick();
  view = paint(batchFace);
  byClass(view.section, "SKW_rowCheck")[0].props.onChange();
  view = paint(batchFace);
  findAll(byClass(view.section, "SKW_batchDock")[0], (n) => n.type === "button" && textOf(n) === "迁移到…")[0].props.onClick();
  view = paint(batchFace);
  findAll(byClass(view.section, "SKW_batchDock")[0], (n) => n.type === "button" && textOf(n) === "two")[0].props.onClick();
  await flush();
  view = await mount(batchFace);
  check("快捷迁移发送 move 请求并退出批量模式弹出提示", () => {
    assert(batchCalls.length === 1 && batchCalls[0].mode === "move" && batchCalls[0].targets[0] === "C:/proj/two", "batchMigrateSkill payload wrong: " + JSON.stringify(batchCalls));
    assert(byClass(view.section, "SKW_batchDock").length === 0, "batch mode should close after migrate");
    assert(byClass(view.section, "SKV_toast")[0]?.props["data-show"] === "true", "migration toast missing");
  });

  // 从技能详情点「移动 / 复制」打开 MigrateDialog，Esc 关闭 (#82)
  const moveBtn = findAll(byClass(view.section, "SKW_hero")[0], (n) => n.type === "button" && textOf(n).includes("移动 / 复制"))[0];
  moveBtn.props.onClick();
  view = await mount(batchFace);
  const dialogEl = () => findAll(view.section, (n) => typeof n.type === "function" && n.type.name === "MigrateDialog")[0];
  check("详情顶栏「移动 / 复制」打开 MigrateDialog 且 Esc 可关闭（#82）", () => {
    assert(dialogEl() !== undefined, "MigrateDialog did not open");
    dispatchDocument("keydown", { key: "Escape" });
    view = paint(batchFace);
    assert(dialogEl() === undefined, "MigrateDialog must close on Escape");
  });
}

// ── 4. 删除：乐观删除 + 撤销 ──────────────────────────────────────────────
{
  reset();
  let view = await mount();
  const delBtn = findAll(byClass(view.section, "SKW_workspace")[0], (n) => n.type === "button" && textOf(n) === "删除技能")[0];
  assert(delBtn !== undefined, "delete button missing in detail workspace");
  const targetName = textOf(byClass(view.section, "SKW_heroTitle")[0]);
  delBtn.props.onClick();
  const fading = paint(rpc);
  check("delete marks the row as removing before the RPC lands", () => {
    const marked = byClass(fading.section, "SKW_row").filter((r) => r.props["data-removing"] === "true");
    assert(marked.length === 1 && marked[0].props["data-skill-name"] === targetName, "wrong row fading");
  });
  await flush();
  const after = await mount();
  check("delete removes the row and raises an undo toast", () => {
    assert(deleted.includes(targetName), "removeSkill not called: " + JSON.stringify(deleted));
    const names = byClass(after.section, "SKW_row").map((r) => r.props["data-skill-name"]);
    assert(!names.includes(targetName), "row should be gone: " + JSON.stringify(names));
    const toast = byClass(after.section, "SKV_toast")[0];
    assert(toast.props["data-show"] === "true" && textOf(toast).includes("已删除 " + targetName), "toast text wrong");
  });
  const toast = byClass(after.section, "SKV_toast")[0];
  findAll(toast, (n) => n.props.className === "SKV_toastAction")[0].props.onClick();
  await flush();
  check("undo re-adds the skill through addSkill with the captured body", () => {
    assert(addCalls.length === 1, "addSkill not called");
    assert(addCalls[0].files[0].path === targetName + "/SKILL.md", "restore path wrong: " + addCalls[0].files[0].path);
    const decoded = Buffer.from(addCalls[0].files[0].base64, "base64").toString("utf8");
    assert(decoded.includes("body of " + targetName), "restored body wrong: " + decoded);
  });
}

// ── 5. 打开目录与槽位唯一性（Issue #27）──────────────────────────────────
{
  const triggerOpenFolder = (section) => {
    const btn = findAll(byClass(section, "SKW_hero")[0], (n) => n.type === "button" && textOf(n).includes("打开目录"))[0];
    assert(btn !== undefined, "open-folder button missing in detail hero");
    btn.props.onClick();
  };
  reset();
  clipboardWrites.length = 0;
  let base = await mount();
  triggerOpenFolder(base.section);
  await flush();
  let after = await mount();
  check("open-folder copies the resolved skill root and echoes it in the notice", () => {
    const text = byClass(after.section, "SKW_alertText").map(textOf).join(" | ");
    assert(text.includes("C:/Users/x/.dsh/skills") && text.includes("剪贴板"), "notice wrong: " + text);
    assert(clipboardWrites.length === 1 && clipboardWrites[0] === "C:/Users/x/.dsh/skills", "clipboard wrong");
  });
  {
    const saved = navigatorStub.clipboard;
    navigatorStub.clipboard = undefined;
    reset();
    const bare = await mount();
    triggerOpenFolder(bare.section);
    await flush();
    const notice = await mount();
    check("open-folder falls back to manual copy when clipboard is unavailable", () => {
      const text = byClass(notice.section, "SKW_alertText").map(textOf).join(" | ");
      assert(text.includes("手动复制") && text.includes("C:/Users/x/.dsh/skills"), "manual fallback wrong: " + text);
    });
    navigatorStub.clipboard = saved;
  }
  {
    reset();
    const revealed = [];
    clipboardWrites.length = 0;
    const nativeRoot = process.platform === "win32" ? "C:\\Users\\x\\.dsh\\skills" : "C:/Users/x/.dsh/skills";
    const openRpc = { ...rpc, openFolder: async (p) => { revealed.push(p); return { opened: nativeRoot, command: "explorer.exe" }; } };
    const clicked = await mount(openRpc);
    triggerOpenFolder(clicked.section);
    await flush();
    const revealedView = await mount(openRpc);
    check("open-folder asks host to reveal directory without touching clipboard", () => {
      const text = [
        ...byClass(revealedView.section, "SKW_alertText").map(textOf),
        ...byClass(revealedView.section, "SKV_toastText").map(textOf)
      ].join(" | ");
      assert(revealed.length === 1 && revealed[0] === "C:/Users/x/.dsh/skills", "host not asked");
      assert(text.includes("已在资源管理器里打开") && text.includes(nativeRoot), "reveal notice wrong: " + text);
      assert(clipboardWrites.length === 0, "must not touch clipboard");
    });
  }
  check("the settings-page entry was dropped for good (Issue #27)", () => {
    assert(source.includes("SKV_prefPanel") === false, "preferences popover came back");
    assert(source.includes("settings.plugins.tab") === false, "settings-page slot came back");
    const regs = [...source.matchAll(/slots\.inject\("([^"]+)"/g)].map((m) => m[1]);
    assert([...new Set(regs)].sort().join(",") === "main,sidebar.panellist", "unexpected slots: " + regs.join(","));
  });
}

// ── 6. 全新分组管理工作区（干净列表行 + 无胶囊堆叠 + 空分组创建 + 即点即加）──
{
  let liveGroups = [
    { id: "g1", name: "办公", scopes: { global: ["beta"] } },
    { id: "g2", name: "组件", scopes: { "C:/proj/one": ["delta"] } }
  ];
  const grpFace = {
    ...rpc,
    listGroups: async () => ({ groups: liveGroups.map((g) => ({ ...g, scopes: { ...g.scopes } })) }),
    saveGroupSkill: async (payload) => {
      const hit = payload.id ? liveGroups.find((g) => g.id === payload.id) : undefined;
      const sk = payload.scope ?? "global";
      if (hit) {
        hit.name = payload.name;
        if (payload.names.length === 0) delete hit.scopes[sk];
        else hit.scopes[sk] = [...payload.names];
      } else {
        const scopes = {};
        if (payload.names.length > 0) scopes[sk] = [...payload.names];
        liveGroups.push({ id: "g-created", name: payload.name, scopes });
      }
      return { groups: liveGroups.map((g) => ({ ...g, scopes: { ...g.scopes } })) };
    },
    deleteGroupSkill: async ({ id }) => {
      liveGroups = liveGroups.filter((g) => g.id !== id);
      return { groups: liveGroups.map((g) => ({ ...g, scopes: { ...g.scopes } })) };
    }
  };
  reset();
  let view = await mount(grpFace);
  const openGroupsBtn = findAll(view.section, (n) => n.type === "button" && n.props["data-action"] === "open-groups")[0];
  openGroupsBtn.props.onClick();
  view = paint(grpFace);

  check("点击第 2 行「分组」进入右侧分组管理工作区且零胶囊堆叠", () => {
    const main = byClass(view.section, "SKW_workspace")[0];
    assert(textOf(main).includes("分组管理"), "groups workspace heading missing");
    assert(byClass(main, "SKW_grpCard").length === 2, "expected 2 group cards");
    assert(byClass(main, "SKW_pill").length === 0 && byClass(main, "SKW_groupTag").length === 0, "groups workspace must stay pill-free");
  });

  // 支持不框选技能直接创建空分组
  const createInput = findAll(byClass(view.section, "SKW_workspace")[0], (n) => n.type === "input")[0];
  createInput.props.onChange({ target: { value: "新组" } });
  view = paint(grpFace);
  const createBtn = findAll(byClass(view.section, "SKW_workspace")[0], (n) => n.type === "button" && textOf(n) === "新建分组")[0];
  assert(!createBtn.props.disabled, "create button must be enabled for empty group");
  createBtn.props.onClick();
  await flush();
  view = paint(grpFace);
  check("可直接新建空分组并立即展示在分组列表中", () => {
    assert(liveGroups.some((g) => g.name === "新组"), "empty group was not saved");
    assert(byClass(view.section, "SKW_grpCard").length === 3, "expected 3 group cards after create");
  });

  // 展开「添加技能」：仅列出当前工作区未加入的技能，点「添加」即刻保存
  const newCard = byClass(view.section, "SKW_grpCard").find((c) => textOf(c).includes("新组"));
  findAll(newCard, (n) => n.type === "button" && textOf(n) === "添加技能")[0].props.onClick();
  view = paint(grpFace);
  const addBox = byClass(view.section, "SKW_grpAddBox")[0];
  check("「添加技能」仅列出当前工作区候选技能且不包含其他工作区", () => {
    const txt = textOf(addBox);
    assert(txt.includes("alpha") && txt.includes("omega") && !txt.includes("delta"), "candidate list wrong: " + txt);
  });
  findAll(addBox, (n) => n.type === "button" && textOf(n) === "添加")[0].props.onClick();
  await flush();
  view = paint(grpFace);
  check("点击候选行「添加」立即加入当前工作区成员", () => {
    const created = liveGroups.find((g) => g.name === "新组");
    assert(Array.isArray(created?.scopes?.global) && created.scopes.global.length === 1, "member not added: " + JSON.stringify(created));
  });

  // 原地重命名跨工作区分组「组件」必须保留 C:/proj/one 成员
  const compCard = byClass(view.section, "SKW_grpCard").find((c) => textOf(c).includes("组件"));
  findAll(compCard, (n) => n.type === "button" && textOf(n) === "重命名")[0].props.onClick();
  view = paint(grpFace);
  const renameInput = findAll(byClass(view.section, "SKW_grpRenameRow")[0], (n) => n.type === "input")[0];
  renameInput.props.onChange({ target: { value: "跨区组件" } });
  view = paint(grpFace);
  findAll(byClass(view.section, "SKW_grpRenameRow")[0], (n) => n.type === "button" && textOf(n) === "保存")[0].props.onClick();
  await flush();
  check("原地重命名跨工作区分组保留其原有工作区成员", () => {
    const g2 = liveGroups.find((g) => g.id === "g2");
    assert(g2?.name === "跨区组件" && g2.scopes["C:/proj/one"]?.includes("delta"), "rename damaged members: " + JSON.stringify(g2));
  });

  // 导入工作室使用自定义主题下拉框 SkillSelect（零原生 <select>）
  findAll(view.section, (n) => n.type === "button" && n.props["data-action"] === "open-import")[0].props.onClick();
  view = paint(grpFace);
  check("导入技能工作室使用自定义主题下拉框而非原生 select", () => {
    const ws = byClass(view.section, "SKW_workspace")[0];
    assert(findAll(ws, (n) => n.type === "select").length === 0, "native <select> leaked into Import Studio");
    assert(findAll(ws, (n) => typeof n.type === "function" && n.type.name === "SkillSelect").length === 1, "SkillSelect missing in Import Studio");
  });
}

// ── 7. MCP 页签：主从双栏工作台外壳与 #46 外来行诊断 ───────────────────────
{
  reset(skills, "mcp");
  const view = await mount(mcpFace);
  check("MCP tab renders full-bleed workbench with data-tab=mcp", () => {
    assert(view.page.props["data-tab"] === "mcp", "data-tab must follow the tab: " + view.page.props["data-tab"]);
    assert(view.section.props.className === "MCP_section", "MCP root changed: " + view.section.props.className);
    assert(byClass(view.section, "MCP_sidebar").length === 1 && byClass(view.section, "MCP_workspace").length === 1, "master-detail sidebar + workspace missing");
    assert(byClass(view.section, "SKV_rail").length === 0 && byClass(view.section, "SKV_pane").length === 0, "skills rail/pane must not render on the MCP tab");
  });
  check("MCP 工作台渲染外来行诊断横幅（#46）", () => {
    const alerts = byClass(view.section, "MCP_alert");
    const all = JSON.stringify(alerts);
    assert(all.includes("other-row") && all.includes("another"), "foreign rows not listed: " + all);
    assert(all.includes("受管块内有 2 条"), "expected the count of non-panel rows: " + all);
    assert(all.includes("panel-mcp-a"), "panel rows inside a foreign insert list must be reported: " + all);
  });
  check("外来行横幅提供「移出受管块」与「详情」按钮", () => {
    const evacBtn = findAll(view.section, (n) => n.type === "button" && n.props["data-action"] === "evacuate")[0];
    const docBtn = findAll(view.section, (n) => n.type === "button" && n.props["data-action"] === "foreign-doc")[0];
    assert(evacBtn !== undefined, "missing the evacuate button");
    assert(docBtn !== undefined, "missing the foreign-doc button");
  });
  check("点「详情」弹出说明模态框解释受管块与无害性", () => {
    const docBtn = findAll(view.section, (n) => n.type === "button" && n.props["data-action"] === "foreign-doc")[0];
    docBtn.props.onClick();
    const opened = paint(mcpFace);
    const text = JSON.stringify(byClass(opened.section, "MCP_doc"));
    assert(text.includes("受管块与外来条目说明"), "doc title missing: " + text.slice(0, 200));
    assert(text.includes("不影响任何功能"), "doc must say the row is harmless: " + text.slice(0, 200));
    assert(text.includes("移出受管块"), "doc must explain the move action");
  });
  evacCalls.length = 0;
  const evacBtn = findAll(paint(mcpFace).section, (n) => n.type === "button" && n.props["data-action"] === "evacuate")[0];
  if (evacBtn) evacBtn.props.onClick();
  await flush();
  check("移出受管块 calls the RPC once and reports the count", () => {
    assert(evacBtn, "evacuate button missing on the fresh render");
    assert(evacCalls.length === 1, "evacuateForeign should be called exactly once, got " + evacCalls.length);
  });
  check("MCP 目录行与详情栏保留圆角开关且不包含旧「原文」字眼", () => {
    assert(byClass(view.section, "SKV_switch").length >= 1, "MCP workbench should keep round switch");
    assert(!JSON.stringify(view.section).includes("原文"), "new MCP UI must not contain old 原文 wording");
  });
  store.delete("dsh-skill-mcp-panel:last-tab");
}

// ── 9 & 10 & 11. 搜索匹配描述 (#79) + 弹层 Esc 关闭 (#82) ───────────────────
{
  reset();
  let view = await mount();
  const search = findAll(view.section, (n) => n.type === "input" && n.props["data-role"] === "skill-search")[0];
  check("技能目录搜索框存在（#79）", () => {
    assert(search !== undefined, "skill-search input missing");
  });
  search.props.onChange({ target: { value: "B 技能" } });
  view = paint(rpc);
  check("搜描述能命中技能（#79）", () => {
    const names = byClass(view.section, "SKW_row").map((n) => n.props["data-skill-name"]);
    assert(names.includes("beta") && !names.includes("alpha"), "description match failed: " + JSON.stringify(names));
  });
  search.props.onChange({ target: { value: "alpha" } });
  view = paint(rpc);
  check("搜名字仍能命中技能（#79）", () => {
    const names = byClass(view.section, "SKW_row").map((n) => n.props["data-skill-name"]);
    assert(names.includes("alpha"), "name match failed: " + JSON.stringify(names));
  });
  // Esc 关闭工作区与筛选浮层 (#82)
  byClass(view.section, "SKW_wsBtn")[0].props.onClick();
  view = paint(rpc);
  runEffects(view.effects);
  assert(byClass(view.section, "SKV_scopeMenu").length === 1, "workspace menu did not open");
  dispatchDocument("keydown", { key: "Escape" });
  view = paint(rpc);
  check("Esc 关闭工作区下拉菜单（#82）", () => {
    assert(byClass(view.section, "SKV_scopeMenu").length === 0, "workspace menu must close on Escape");
  });
}

// ── 12. Issue #77：MCP 工具权限子页签筛选 + 全选/全不选 ────────────────────
{
  reset(skills, "mcp");
  toolFilterCalls.length = 0;
  let view = await mount(mcpFace);
  // 首台服务器自动选中；切换到右侧「工具权限」子页签（不再在列表外展开）
  const toolsTab = findAll(view.section, (n) => n.type === "button" && n.props["data-tab-id"] === "tools")[0];
  check("MCP 详情区提供独立「工具权限」子页签（#77 的前置）", () => {
    assert(toolsTab !== undefined, "tools sub-tab missing");
  });
  toolsTab.props.onClick();
  await flush();
  view = await mount(mcpFace);
  await flush();
  view = await mount(mcpFace);
  const filterInput = () => findAll(view.section, (n) => n.type === "input" && n.props["data-role"] === "tool-search")[0];
  check("工具权限页出现筛选框（#77）", () => {
    assert(filterInput() !== undefined, "tool filter input missing");
  });
  check("未筛选时列出三台工具", () => {
    const rows = findAll(view.section, (n) => typeof n.props.className === "string" && n.props.className.includes("MCP_toolRow"));
    assert(rows.length === 3, "expected 3 tool rows after open, got " + rows.length);
  });
  filterInput().props.onChange({ target: { value: "beta" } });
  view = await mount(mcpFace);
  check("筛选后只剩匹配的工具（#77）", () => {
    const rows = findAll(view.section, (n) => typeof n.props.className === "string" && n.props.className.includes("MCP_toolRow"));
    assert(rows.length === 1, "filter should narrow the list to one row, got " + rows.length);
  });
  const selectNone = findAll(view.section, (n) => n.type === "button" && n.props.children === "全不选")[0];
  check("有「全不选」按钮（#77）", () => {
    assert(selectNone !== undefined, "clear-all button missing");
  });
  selectNone.props.onClick();
  view = await mount(mcpFace);
  const saveBtn = findAll(view.section, (n) => n.type === "button" && n.props.children === "保存工具权限")[0];
  saveBtn.props.onClick();
  await flush();
  check("全不选 + 保存写回禁用列表（#77）", () => {
    assert(toolFilterCalls.length === 1, "setToolFilter should be called once, got " + toolFilterCalls.length);
    const deny = toolFilterCalls[0].deny;
    assert(Array.isArray(deny) && deny.includes("beta_tool"), "filtered tool must be denied, got " + JSON.stringify(deny));
  });
  store.delete("dsh-skill-mcp-panel:last-tab");
}

// ── 13. MCP 左侧目录搜索（按名称 / URL / 参数过滤）─────────────────────────
{
  const multiFace = {
    ...mcpFace,
    listMcp: async () => ({
      servers: [
        { serverName: "gitlab", transport: "streamable-http", enabled: true, fiberPhase: "active", toolCount: 5, envKeys: [], url: "https://gitlab.example.com/mcp", headerKeys: ["Authorization"] },
        { serverName: "linear", transport: "stdio", enabled: false, fiberPhase: "pending", toolCount: 0, envKeys: ["LINEAR_TOKEN"], command: "C:/tools/linear.exe", args: ["--stdio"] },
        { serverName: "searchsvc", transport: "streamable-http", enabled: true, fiberPhase: "active", toolCount: 2, envKeys: [], url: "https://api.search.example/mcp", headerKeys: [] }
      ],
      externalServers: [],
      patch: { path: "C:/p/cordis.patch.yml", ok: true, error: null, foreign: [] }
    })
  };
  reset(skills, "mcp");
  let view = await mount(multiFace);
  const rowCount = () => byClass(view.section, "MCP_row").length;
  const mcpSearch = () => findAll(view.section, (n) => n.type === "input" && n.props["data-role"] === "mcp-search")[0];
  check("MCP 左侧目录默认列出全部服务器", () => {
    assert(rowCount() === 3, "expected 3 sidebar rows, got " + rowCount());
  });
  check("MCP 左侧目录有搜索框", () => {
    assert(mcpSearch() !== undefined, "MCP server search input missing");
  });
  mcpSearch().props.onChange({ target: { value: "linear" } });
  view = await mount(multiFace);
  check("按服务器名过滤目录", () => {
    assert(rowCount() === 1, "expected 1 row for name match, got " + rowCount());
  });
  mcpSearch().props.onChange({ target: { value: "search.example" } });
  view = await mount(multiFace);
  check("按 URL 过滤目录", () => {
    assert(rowCount() === 1, "expected 1 row for url match, got " + rowCount());
  });
  mcpSearch().props.onChange({ target: { value: "--stdio" } });
  view = await mount(multiFace);
  check("按命令参数过滤目录", () => {
    assert(rowCount() === 1, "expected 1 row for args match, got " + rowCount());
  });
  mcpSearch().props.onChange({ target: { value: "nope-zzz" } });
  view = await mount(multiFace);
  check("无匹配时给出提示且目录为空", () => {
    assert(rowCount() === 0, "expected 0 rows, got " + rowCount());
    const empties = byClass(view.section, "MCP_sideEmpty").map((n) => String(n.props.children));
    assert(empties.includes("没有匹配的 MCP 服务器"), "missing no-match copy: " + JSON.stringify(empties));
  });
  store.delete("dsh-skill-mcp-panel:last-tab");
}

// ── 8. i18n 与 CSS 覆盖 ───────────────────────────────────────────────────
{
  check("zh/en dictionaries carry exactly the same keys", () => {
    for (const ns of ["settings.skills", "settings.mcp"]) {
      const tables = dictionaries.get(ns);
      assert(tables !== undefined, "dictionary missing: " + ns);
      const zh = Object.keys(tables.zh).sort();
      const en = Object.keys(tables.en).sort();
      const missingEn = zh.filter((key) => !en.includes(key));
      const missingZh = en.filter((key) => !zh.includes(key));
      assert(missingEn.length === 0 && missingZh.length === 0, ns + " keys differ missingEn=" + JSON.stringify(missingEn) + " missingZh=" + JSON.stringify(missingZh));
    }
  });
  check("english strings carry no CJK characters", () => {
    const offenders = [];
    for (const ns of ["settings.skills", "settings.mcp"]) {
      const tables = dictionaries.get(ns);
      for (const entry of Object.entries(tables.en)) {
        if (/[\u3000-\u9fff\uff00-\uffef]/.test(String(entry[1]))) offenders.push(ns + "." + entry[0]);
      }
    }
    assert(offenders.length === 0, "CJK left in the en table: " + JSON.stringify(offenders));
  });
  check("every referenced SKV_ and SKW_ class exists in the injected CSS", () => {
    const cssText = styleTags.map((tag) => String(tag.textContent ?? "")).join("\n");
    const used = new Set([...source.matchAll(/"(SK[VW]_[A-Za-z0-9_]+)"/g)].map((hit) => hit[1]));
    const missing = [...used].filter((name) => !cssText.includes("." + name));
    assert(missing.length === 0, "class names used but not styled: " + JSON.stringify(missing));
  });
  check("new-shell transition durations stay within .18s-.32s", () => {
    const cssText = styleTags.map((tag) => String(tag.textContent ?? "")).join(String.fromCharCode(10));
    // 只查 v2.1.6 新加的类（旧样式里的 .15s 不属于这次重构的范围）
    const NEW = ["SKV_rail", "SKV_pane", "SKV_mainCol", "SKV_toolButton", "SKV_cardRow", "SKV_card[data-", "SKV_check", "SKV_row", "SKV_traffic", "SKV_batch", "SKV_toast", "SKV_tab"];
    const bad = [];
    for (const rule of cssText.split("}")) {
      const selector = rule.split("{")[0] ?? "";
      if (!NEW.some((token) => selector.includes(token))) continue;
      const body = rule.slice(rule.indexOf("{") + 1);
      for (const hit of body.matchAll(/transition:[^;}]*/g)) {
        for (const time of hit[0].matchAll(/([0-9.]+)(ms|s)/g)) {
          const ms = time[2] === "ms" ? Number(time[1]) : Number(time[1]) * 1000;
          if (ms < 180 || ms > 320) bad.push(selector + " -> " + time[0]);
        }
      }
    }
    assert(bad.length === 0, "out-of-range durations: " + JSON.stringify(bad.slice(0, 8)));
  });
  check("prefers-reduced-motion turns the new motion off", () => {
    const cssText = styleTags.map((tag) => String(tag.textContent ?? "")).join("\n");
    assert(cssText.includes("@media (prefers-reduced-motion: reduce)"), "reduced-motion block missing");
    assert(cssText.includes("animation-duration:.001ms!important"), "reduced-motion rule missing");
  });
}

// ── 6. 「未分组」只在有意义时出现 ─────────────────────────────────────────
{
  const chipTexts = (view) => byClass(byClass(view.section, "SKW_sideChips")[0], "SKW_chip").map(textOf);

  reset();
  const noGroups = await mount({ ...rpc, listGroups: async () => ({ groups: [] }) });
  check("without any group the 未分组 chip is not rendered", () => {
    const labels = chipTexts(noGroups);
    assert(!labels.some((l) => l.startsWith("未分组")), "ungrouped chip leaked with zero groups: " + JSON.stringify(labels));
    assert(labels[0].startsWith("全部"), "全部 must still be there: " + JSON.stringify(labels));
  });

  reset();
  const allGrouped = await mount({
    ...rpc,
    listGroups: async () => ({
      groups: [{ id: "g1", name: "办公", scopes: { global: ["alpha", "beta", "gamma", "omega"], "C:/proj/one": ["delta"] } }]
    })
  });
  check("when every skill is grouped the 未分组 chip is not rendered", () => {
    const labels = chipTexts(allGrouped);
    assert(!labels.some((l) => l.startsWith("未分组")), "ungrouped chip leaked with nothing ungrouped: " + JSON.stringify(labels));
    assert(labels.some((l) => l.startsWith("办公")), "group chip disappeared: " + JSON.stringify(labels));
  });
}

// ── 7. 页头在两种页签下不许跳动 + 切页签淡入 ────────────────────────────
{
  const cssText = styleTags.map((tag) => String(tag.textContent ?? "")).join(String.fromCharCode(10));
  check("skills / mcp 共用同一套页面外壳（页头不会因为切页签而位移）", () => {
    assert(cssText.includes(".SKV_page[data-tab=skills],.SKV_page[data-tab=mcp]{"), "shared page shell missing");
    // 选择器共用意味着「同一个 body」：两种页签的页面盒子只能有一份
    assert(cssText.includes("padding:18px 0 0;overflow:hidden"), "shared shell body missing");
    assert(!/\.SKV_page\[data-tab=skills\]\{/.test(cssText.replace(/\.SKV_page\[data-tab=skills\],\.SKV_page\[data-tab=mcp\]\{/g, "")), "a standalone skills shell came back");
  });
  check("页头与页签的内边距/间距两种页签一致", () => {
    assert(cssText.includes(".SKV_page[data-tab=skills]>.SKV_pageTop,.SKV_page[data-tab=mcp]>.SKV_pageTop{padding:0 clamp(20px,3vw,40px)}"), "pageTop padding split across tabs");
    assert(cssText.includes(".SKV_page[data-tab=skills]>.SKV_tabs,.SKV_page[data-tab=mcp]>.SKV_tabs{gap:22px;padding:0 clamp(20px,3vw,40px)}"), "tabs gap/padding split across tabs");
  });
  check("MCP 正文使用全幅双栏工作台容器（独立滚动、不吃页面居中约束）", () => {
    assert(/\.SKV_page\[data-tab=mcp\]>\.MCP_section\{[^}]*flex:1;min-height:0;overflow:hidden;display:flex;flex-direction:column/.test(cssText), "mcp body must mount as full-bleed workbench column");
    assert(/\.MCP_body\{[^}]*flex:1;min-height:0;width:100%;display:flex;flex-direction:row/.test(cssText), "mcp workbench body row missing");
  });
  check("切页签有淡入动画，且 reduced-motion 会关掉它", () => {
    assert(cssText.includes("@keyframes skvTabIn"), "fade keyframes missing");
    assert(/\.SKV_page\[data-tab\]>\.SKV_section,\.SKV_page\[data-tab\]>\.MCP_section\{animation:skvTabIn/.test(cssText), "fade not applied to the tab bodies");
    assert(cssText.includes(".SKV_page *{animation-duration:.001ms!important"), "reduced-motion must cover the page-level fade");
  });
}

// ── 8. 窄屏主从响应样式（技能工作台 + MCP 工作台，Issue #71）────────────────
{
  check("技能与 MCP 工作台均包含 860px 窄屏单栏切换规则", () => {
    const cssText = styleTags.map((tag) => String(tag.textContent ?? "")).join(String.fromCharCode(10));
    assert(cssText.includes("@media (max-width:860px){.SKW_sidebar{width:100%"), "Skills responsive breakpoint missing");
    assert(cssText.includes(".SKW_mobileBack{display:flex}"), "Skills narrow back bar missing");
    assert(cssText.includes("@media (max-width:860px){.MCP_sidebar"), "MCP responsive breakpoint missing");
    assert(cssText.includes(".MCP_mobileBack{display:flex}"), "MCP narrow back bar missing");
    assert(cssText.includes(".MCP_grid2,.MCP_grid3{grid-template-columns:minmax(0,1fr)}"), "MCP grid must collapse to single column on narrow screens");
  });
}

// ── 14. 单行兜底：异常条目不能把整片 MCP 工作台带崩（PR #87 / 2.3.11）──────
{
  const rowCount = (node) => byClass(node, "MCP_row").length;
  const errorRows = (node) => findAll(node, (n) => n.props["data-row-error"] === "true");
  const sidebarSearch = (node) => findAll(node, (n) => n.type === "input" && n.props["data-role"] === "mcp-search").length;

  const sparseFace = {
    ...mcpFace,
    listMcp: async () => ({
      servers: [
        { transport: "stdio", enabled: true, fiberPhase: "active", toolCount: 0, envKeys: [] },
        { serverName: "gh", transport: "stdio", enabled: true, fiberPhase: "active", toolCount: 3, envKeys: [] }
      ],
      externalServers: [],
      patch: { path: "C:/p/cordis.patch.yml", ok: true, error: null, foreign: [] }
    })
  };
  reset(skills, "mcp");
  let view = await mount(sparseFace);
  check("缺 serverName 的条目安全降级为异常行且不阻断其他条目（PR #87）", () => {
    assert(rowCount(view.section) === 2, "expected 2 sidebar rows, got " + rowCount(view.section));
    assert(errorRows(view.section).length === 1, "missing-name row should fall back cleanly");
    const names = byClass(view.section, "MCP_rowName").map((n) => String(n.props.children));
    assert(names.includes("gh"), "valid sibling gh must still render: " + JSON.stringify(names));
  });

  const exploding = { serverName: "boomtown", transport: "stdio", fiberPhase: "active", toolCount: 0, envKeys: [] };
  Object.defineProperty(exploding, "enabled", { get() { throw new Error("boom: enabled getter"); } });
  const boomFace = {
    ...mcpFace,
    listMcp: async () => ({
      servers: [exploding, { serverName: "gh", transport: "stdio", enabled: true, fiberPhase: "active", toolCount: 3, envKeys: [] }],
      externalServers: [],
      patch: { path: "C:/p/cordis.patch.yml", ok: true, error: null, foreign: [] }
    })
  };
  reset(skills, "mcp");
  let boomError = null;
  view = null;
  try {
    view = await mount(boomFace);
  } catch (error) {
    boomError = error;
  }
  check("单行渲染抛错不导致整页白屏（2.3.11 单行兜底）", () => {
    assert(boomError === null, "render threw out of the section: " + (boomError && boomError.message));
    assert(view !== null, "no render result");
    assert(errorRows(view.section).length === 1, "expected 1 fallback row, got " + errorRows(view.section).length);
    const names = byClass(view.section, "MCP_rowName").map((n) => String(n.props.children));
    assert(names.includes("boomtown") && names.includes("gh"), "both entries should still be listed: " + JSON.stringify(names));
    assert(sidebarSearch(view.section) === 1, "sidebar search must still render");
  });
  check("异常兜底行显示可读提示与异常标签", () => {
    const row = errorRows(view.section)[0];
    const text = JSON.stringify(row);
    assert(text.includes("数据异常") && text.includes("安全跳过"), "missing fallback copy: " + text);
  });
  store.delete("dsh-skill-mcp-panel:last-tab");
}

// ── 15. 启停 MCP：信封解包正确、重复开关保留 serverName 与 entryId（2.3.12）─
{
  const toggleCalls = [];
  const envelope = (enabled) => ({
    server: { serverName: "gh", transport: "stdio", enabled, fiberPhase: enabled ? "active" : "pending", toolCount: 3, envKeys: [], entryId: "panel-mcp-gh" },
    reconciled: true
  });
  const toggleFace = {
    ...mcpFace,
    listMcp: async () => ({
      servers: [{ serverName: "gh", transport: "stdio", enabled: true, fiberPhase: "active", toolCount: 3, envKeys: [], entryId: "panel-mcp-gh" }],
      externalServers: [],
      patch: { path: "C:/p/cordis.patch.yml", ok: true, error: null, foreign: [] }
    }),
    setEnabledMcp: async (serverName, enabled, entryId) => {
      toggleCalls.push({ serverName, enabled, entryId });
      return envelope(enabled);
    }
  };
  const rowSwitchOf = () => findAll(byClass(view.section, "MCP_row")[0], (n) => n.type === "button" && n.props.role === "switch")[0];
  const rowNames = () => byClass(view.section, "MCP_rowName").map((n) => String(n.props.children));

  reset(skills, "mcp");
  var view = await mount(toggleFace);
  check("MCP 目录行带启停开关（2.3.12）", () => {
    assert(rowSwitchOf() !== undefined, "switch button missing");
    assert(JSON.stringify(rowNames()) === JSON.stringify(["gh"]), "unexpected rows: " + JSON.stringify(rowNames()));
  });

  rowSwitchOf().props.onClick({ stopPropagation() {} });
  await flush();
  view = paint(toggleFace);
  check("停用后目录行身份仍在且状态同步（2.3.12）", () => {
    assert(JSON.stringify(rowNames()) === JSON.stringify(["gh"]), "row lost identity after toggle");
    assert(rowSwitchOf().props["aria-checked"] === false, "switch should read disabled");
    assert(toggleCalls.length === 1 && toggleCalls[0].serverName === "gh", "first call payload wrong");
  });

  rowSwitchOf().props.onClick({ stopPropagation() {} });
  await flush();
  view = paint(toggleFace);
  check("再次启用仍携带 serverName 与 entryId，不报参数无效", () => {
    assert(toggleCalls.length === 2, "expected 2 toggle calls");
    assert(toggleCalls[1].serverName === "gh" && toggleCalls[1].entryId === "panel-mcp-gh", "second call missing identity");
    assert(rowSwitchOf().props["aria-checked"] === true, "switch should read enabled again");
  });
  store.delete("dsh-skill-mcp-panel:last-tab");
}

// ── 15. #90 / #97：pluginProvided 且 source=custom 的插件自带技能一律只读 ──────
{
  const toggled = [];
  const customSkills = [
    ...skills,
    { name: "agent-experience", description: "插件体验指南", provider: "dsh-agent-preset", source: "custom", enabled: true, pluginProvided: true, rel: "", scope: { kind: "global" } }
  ];
  const guardedFace = {
    ...rpc,
    listSkills: async () => ({ skills: customSkills.map((s) => ({ ...s })) }),
    setSkillEnabled: async (name) => { toggled.push(name); return { ok: true }; }
  };
  reset(customSkills, "skills");
  let view = await mount(guardedFace);
  const pluginRow = byClass(view.section, "SKW_row").find((r) => r.props["data-skill-name"] === "agent-experience");
  check("pluginProvided custom 技能不渲染开关并标注插件只读（#90/#97）", () => {
    assert(pluginRow !== undefined, "agent-experience row missing");
    assert(findAll(pluginRow, (n) => n.type === "button" && n.props.role === "switch").length === 0, "pluginProvided skill must not show switch");
    assert(textOf(byClass(pluginRow, "SKW_rowTag")[0]) === "插件", "pluginProvided skill must show 插件 tag");
  });
  // 通过「筛选与操作」里的全部启停按钮：只能向可编辑技能发 RPC，绝不能动到 agent-experience
  findAll(view.section, (n) => n.type === "button" && n.props["aria-label"] === "筛选与操作")[0].props.onClick();
  view = paint(guardedFace);
  const bulkBtn = findAll(byClass(view.section, "SKW_popMenu")[0], (n) => n.type === "button" && (textOf(n).includes("全部停用") || textOf(n).includes("全部启用")))[0];
  bulkBtn.props.onClick();
  await flush();
  check("整组开关跳过 pluginProvided custom 技能（#90/#97）", () => {
    assert(!toggled.includes("agent-experience"), "bulk toggle must skip pluginProvided skill, got " + JSON.stringify(toggled));
    assert(toggled.length > 0, "expected editable skills to be toggled");
  });
  store.delete("dsh-skill-mcp-panel:last-tab");
}

// ── 16. #92：MCP 目录与工具权限页展示可见数与工具描述，停用行标「已停用」──
{
  const visFace = {
    ...mcpFace,
    listMcp: async () => ({
      servers: [
        { serverName: "gh", transport: "stdio", enabled: true, fiberPhase: "active", toolCount: 3, envKeys: [] },
        { serverName: "stopped", transport: "stdio", enabled: false, fiberPhase: null, toolCount: 0, envKeys: [] }
      ],
      externalServers: [],
      patch: { path: "C:/p/cordis.patch.yml", ok: true, error: null, foreign: [] }
    }),
    getToolFilter: async () => ({ deny: ["mcp__gh__beta_tool"] }),
    listMcpTools: async ({ serverName }) => ({
      serverName,
      connected: true,
      tools: [
        { name: "mcp__gh__alpha_tool", description: "Alpha 工具描述" },
        { name: "mcp__gh__beta_tool", description: "Beta 工具描述" },
        { name: "mcp__gh__gamma_tool", description: "Gamma 工具描述" }
      ],
      disabled: ["mcp__gh__beta_tool"]
    })
  };
  reset(skills, "mcp");
  let view = await mount(visFace);
  const rows = () => byClass(view.section, "MCP_row");
  check("MCP 目录与子页签区分已停用与已连接工具可见数（#92）", () => {
    const stoppedTag = byClass(rows()[1], "MCP_rowTag")[0]?.props.children;
    assert(stoppedTag === "已停用", "stopped row should show 已停用, got: " + stoppedTag);
    const toolsBadge = byClass(view.section, "MCP_subTabCount")[0]?.props.children;
    assert(toolsBadge === "2/3", "expected 2/3 visible/total badge on Tools tab, got: " + toolsBadge);
  });
  findAll(view.section, (n) => n.type === "button" && n.props["data-tab-id"] === "tools")[0].props.onClick();
  await flush();
  view = await mount(visFace);
  await flush();
  view = await mount(visFace);
  check("工具权限页直接渲染工具短名、描述与模型可见总数（#92）", () => {
    const descs = byClass(view.section, "MCP_toolDesc").map((n) => n.props.children);
    assert(descs.includes("Alpha 工具描述") && descs.includes("Beta 工具描述"), "expected visible descriptions, got " + JSON.stringify(descs));
    const pills = byClass(view.section, "MCP_pill").map((n) => String(n.props.children ?? ""));
    assert(pills.some((h) => h.includes("模型可见 2/3") && h.includes("已隐藏 1")), "expected agent visibility summary, got " + JSON.stringify(pills));
  });
  store.delete("dsh-skill-mcp-panel:last-tab");
}

// ── 17. 新建工作台：${credential:REF} (#93) + 粘贴 JSON 导入 + 创建前探针 ─────
{
  const savedPayloads = [];
  const probedPayloads = [];
  const formFace = {
    ...mcpFace,
    saveMcp: async (inp) => { savedPayloads.push(inp); return { server: { ...inp, enabled: true, fiberPhase: "active", toolCount: 0, envKeys: [], headerKeys: [] }, reconciled: true }; },
    testMcp: async (p) => { probedPayloads.push(p); return { ok: true, tools: [{ name: "mcp__cred-ui__ping" }] }; }
  };
  reset(skills, "mcp");
  let view = await mount(formFace);
  byClass(view.section, "MCP_addBtn")[0].props.onClick();
  view = await mount(formFace);

  // 先测 JSON 快速导入
  findAll(view.section, (n) => n.type === "button" && n.props.children === "粘贴 JSON 导入")[0].props.onClick();
  view = await mount(formFace);
  const jsonArea = findAll(view.section, (n) => n.type === "textarea")[0];
  jsonArea.props.onChange({ target: { value: JSON.stringify({ mcpServers: { "cred-ui": { url: "https://example.com/${credential:MY_PATH}/mcp", headers: { Authorization: "Bearer ${credential:MY_API_TOKEN}" } } } }) } });
  view = await mount(formFace);
  findAll(view.section, (n) => n.type === "button" && n.props.children === "解析并填充表单")[0].props.onClick();
  view = await mount(formFace);

  // 创建前测试连接
  findAll(view.section, (n) => n.type === "button" && n.props.children === "测试连接")[0].props.onClick();
  await flush();
  view = await mount(formFace);
  check("新建工作台支持粘贴 JSON 导入并在创建前直接测试连接", () => {
    assert(probedPayloads.length === 1 && probedPayloads[0].input?.serverName === "cred-ui", "expected pre-create probe with parsed JSON input: " + JSON.stringify(probedPayloads));
    const probeBox = byClass(view.section, "MCP_probeBox")[0];
    assert(probeBox !== undefined && probeBox.props["data-ok"] === "true", "probe result box missing");
  });

  // 提交创建
  findAll(view.section, (n) => n.type === "button" && n.props.children === "创建服务器")[0].props.onClick();
  await flush();
  check("新建工作台保存 ${credential:REF} 保持纯字符串且自动开启 expandTemplates（#93）", () => {
    assert(savedPayloads.length === 1, "expected 1 save call, got " + savedPayloads.length);
    const inp = savedPayloads[0];
    assert(inp.url === "https://example.com/${credential:MY_PATH}/mcp", "url must not be wrapped in __jsExpr: " + JSON.stringify(inp.url));
    assert(inp.headers.Authorization === "Bearer ${credential:MY_API_TOKEN}", "header must stay plain string: " + JSON.stringify(inp.headers));
    assert(inp.expandTemplates === true, "expandTemplates should auto-enable for credential templates: " + JSON.stringify(inp));
  });
  store.delete("dsh-skill-mcp-panel:last-tab");
}

// ── 18. #76：选中分组后展示内联整组启停与编辑分组入口 ──────────────────────
{
  const toggledSkills = [];
  const grpBulkFace = {
    ...rpc,
    setSkillEnabled: async (name, enabled, scope) => { toggledSkills.push({ name, enabled, scope }); return { ok: true }; }
  };
  reset(skills, "skills");
  let view = await mount(grpBulkFace);
  const officeChip = byClass(byClass(view.section, "SKW_sideChips")[0], "SKW_chip").find((c) => textOf(c).startsWith("办公"));
  officeChip.props.onClick();
  view = paint(grpBulkFace);
  const subBar = byClass(view.section, "SKW_sideSubBar")[0];
  check("选中自定义分组后显示该组启停统计与一键启停/编辑分组入口（#76）", () => {
    assert(subBar !== undefined, "SKW_sideSubBar missing for active group");
    assert(textOf(subBar).includes("已启用 0/1"), "expected 0/1 enabled ratio, got " + textOf(subBar));
  });
  findAll(subBar, (n) => n.type === "button" && textOf(n) === "全部启用")[0].props.onClick();
  await flush();
  check("点击分组快捷启停按钮直接开关组内可编辑技能（#76）", () => {
    assert(toggledSkills.some((t) => t.name === "beta" && t.enabled === true), "expected beta enabled via group sub-bar");
  });
}

// ── 19. OAuth 弹窗完成 + 首页精简（#80）& MCP 分组/作用域工具过滤（#55）──────
{
  const oauthCalls = [];
  const tfSaved = [];
  const mcpModalFace = {
    ...mcpFace,
    listMcp: async () => ({
      servers: [
        { serverName: "oa1", entryId: "row-1", transport: "streamable-http", url: "https://mcp.example.com/mcp", enabled: true, fiberPhase: "active", toolCount: 2, envKeys: [], headerKeys: ["Authorization"], oauth: { connected: true, needsReauth: true, canRefresh: true, refreshError: "invalid_grant" } },
        { serverName: "local1", entryId: "row-2", transport: "stdio", enabled: false, fiberPhase: null, toolCount: 0, envKeys: [], headerKeys: [] }
      ],
      externalServers: [],
      patch: { path: "C:/p/cordis.patch.yml", ok: true, error: null, foreign: [] }
    }),
    reloadMcp: async () => ({
      servers: [
        { serverName: "oa1", entryId: "row-1", transport: "streamable-http", url: "https://mcp.example.com/mcp", enabled: true, fiberPhase: "active", toolCount: 2, envKeys: [], headerKeys: ["Authorization"], oauth: { connected: true, needsReauth: false, canRefresh: true } },
        { serverName: "local1", entryId: "row-2", transport: "stdio", enabled: true, fiberPhase: "active", toolCount: 0, envKeys: [], headerKeys: [] }
      ],
      externalServers: [],
      patch: { path: "C:/p/cordis.patch.yml", ok: true, error: null, foreign: [] }
    }),
    saveMcp: async (inp) => ({ server: { ...inp, entryId: "row-new", enabled: true }, reconciled: true }),
    oauthStart: async (p) => { oauthCalls.push("start:" + p.serverName); return { flowId: "f1", authUrl: "https://auth.example.com/a", redirectUri: "http://127.0.0.1:9999/callback", expiresInSeconds: 300 }; },
    oauthPoll: async () => { oauthCalls.push("poll"); return { status: "done", serverName: "new-oa", expiresAt: Date.now() + 3600000 }; },
    oauthRefresh: async (p) => { oauthCalls.push("refresh:" + p.serverName); return { ok: true, serverName: p.serverName, expiresAt: Date.now() + 3600000 }; },
    oauthDisconnect: async (p) => { oauthCalls.push("disconnect:" + p.serverName); return { disconnected: true }; },
    listMcpGroups: async () => ({ groups: [{ id: "mg1", name: "后端", servers: ["oa1"] }] }),
    saveMcpGroup: async (p) => ({ groups: [{ id: p.id || "mg1", name: p.name, servers: p.servers || [] }] }),
    deleteMcpGroup: async () => ({ groups: [] }),
    listWorkspaces: async () => ({ workspaces: [{ path: "C:/proj/one", label: "one" }] }),
    currentSessionId: () => "sess-active-1",
    getToolFilter: async () => ({ deny: ["mcp__oa1__alpha_tool"], workspaces: { "C:/proj/one": ["mcp__oa1__beta_tool"] }, roles: { subagentAllow: ["mcp__oa1__alpha_tool"], subagentDeny: [] }, sessionOverrides: {} }),
    setToolFilter: async (p) => { tfSaved.push(p); return { deny: p.deny ?? [], workspaces: p.workspaces ?? {}, roles: p.roles ?? { subagentAllow: [], subagentDeny: [] }, sessionOverrides: {}, applied: 1 }; },
    listMcpTools: async () => ({
      serverName: "oa1",
      connected: true,
      tools: [
        { name: "mcp__oa1__alpha_tool", description: "A" },
        { name: "mcp__oa1__beta_tool", description: "B" }
      ],
      disabled: ["mcp__oa1__alpha_tool"]
    })
  };
  reset(skills, "mcp");
  let view = await mount(mcpModalFace);

  check("左侧目录保持极简无多余按钮，右侧详情直接展示 OAuth 重新授权/刷新/断开", () => {
    const sidebarBtns = findAll(byClass(view.section, "MCP_sidebar")[0], (n) => n.type === "button").map((n) => n.props.children);
    assert(!sidebarBtns.includes("OAuth 登录") && !sidebarBtns.includes("原文") && !sidebarBtns.includes("删除"), "sidebar must stay clean: " + JSON.stringify(sidebarBtns));
    const wsBtns = findAll(byClass(view.section, "MCP_workspace")[0], (n) => n.type === "button").map((n) => n.props.children);
    assert(wsBtns.includes("重新授权") && wsBtns.includes("刷新令牌") && wsBtns.includes("断开登录"), "expected inline OAuth controls, got " + JSON.stringify(wsBtns));
  });
  findAll(view.section, (n) => n.type === "button" && n.props.children === "刷新令牌")[0].props.onClick();
  await flush();
  check("工作台内点击「刷新令牌」调用 oauthRefresh (#80)", () => {
    assert(oauthCalls.includes("refresh:oa1"), "oauthRefresh not triggered: " + JSON.stringify(oauthCalls));
  });

  // 新建工作台选择 OAuth 时底部主按钮变为「创建并开始 OAuth 授权」直接闭环
  byClass(view.section, "MCP_addBtn")[0].props.onClick();
  view = await mount(mcpModalFace);
  findAll(view.section, (n) => n.type === "input" && n.props["data-field"] === "serverName")[0].props.onChange({ target: { value: "new-oa" } });
  findAll(view.section, (n) => n.type === "input" && n.props["data-field"] === "url")[0].props.onChange({ target: { value: "https://new.example.com/mcp" } });
  findAll(view.section, (n) => n.type === "button" && n.props["data-auth"] === "oauth")[0].props.onClick();
  view = await mount(mcpModalFace);
  check("新建工作台选择 OAuth 时底部按钮为「创建并开始 OAuth 授权」与「仅创建配置」", () => {
    const btns = findAll(byClass(view.section, "MCP_stickyBar")[0], (n) => n.type === "button").map((n) => n.props.children);
    assert(btns.includes("创建并开始 OAuth 授权") && btns.includes("仅创建配置"), "expected createAndOAuth + createOnly buttons, got " + JSON.stringify(btns));
  });
  oauthCalls.length = 0;
  findAll(view.section, (n) => n.type === "button" && n.props.children === "创建并开始 OAuth 授权")[0].props.onClick();
  await new Promise((resolve) => setTimeout(resolve, 1650));
  await flush();
  view = await mount(mcpModalFace);
  check("点「创建并开始 OAuth 授权」在工作台内直接完成 save -> oauthStart -> oauthPoll", () => {
    assert(oauthCalls.includes("start:new-oa") && oauthCalls.includes("poll"), "expected inline save + oauthStart + oauthPoll, got " + JSON.stringify(oauthCalls));
  });

  // MCP 分组 chip 筛选 (#55)
  const groupChip = byClass(view.section, "MCP_groupChip").find((c) => Array.isArray(c.props.children) && c.props.children[0] === "后端");
  groupChip.props.onClick();
  view = await mount(mcpModalFace);
  check("MCP 分组 chip 筛选左侧目录 (#55)", () => {
    const names = byClass(view.section, "MCP_rowName").map((n) => n.props.children);
    assert(names.length === 1 && names[0] === "oa1", "expected only oa1 under group 后端, got " + JSON.stringify(names));
  });

  // 切换到「工具权限」页签并测试子代理例外作用域保存 (#55)
  findAll(byClass(view.section, "MCP_row")[0], (n) => n.type === "button" && n.props.className === "MCP_rowMain")[0].props.onClick();
  view = await mount(mcpModalFace);
  findAll(view.section, (n) => n.type === "button" && n.props["data-tab-id"] === "tools")[0].props.onClick();
  await flush();
  view = await mount(mcpModalFace);
  await flush();
  view = await mount(mcpModalFace);
  const subTab = byClass(view.section, "MCP_scopeTab").find((b) => b.props.children === "子代理例外");
  check("工具权限页渲染全局/工作区/会话/子代理作用域标签（#55）", () => {
    assert(subTab !== undefined, "subagent scope tab missing");
  });
  subTab.props.onClick();
  view = await mount(mcpModalFace);
  const saveToolsBtn = findAll(view.section, (n) => n.type === "button" && n.props.children === "保存工具权限")[0];
  saveToolsBtn.props.onClick();
  await flush();
  check("子代理作用域保存发送 scopeKind=subagent 角色覆盖（#55）", () => {
    assert(tfSaved.some((p) => p.scopeKind === "subagent" && Array.isArray(p.roles?.subagentAllow)), "expected subagent setToolFilter call");
  });
  store.delete("dsh-skill-mcp-panel:last-tab");
}

// ── 20. 顶部更新按钮（替代被动横幅）+ 一键自更新交互 ────────────────────────
{
  let applyCalls = 0;
  let checkCalls = 0;
  let shouldFailApply = false;
  const updateFace = {
    ...mcpFace,
    checkUpdateRemote: async () => {
      checkCalls++;
      return { current: "2.3.12", latest: "2.4.0", updateAvailable: true, canSelfUpdate: true, profile: "desktop" };
    },
    applyUpdateRemote: async () => {
      applyCalls++;
      if (shouldFailApply) return { ok: false, current: "2.3.12", latest: "2.4.0", updatedTo: null, profile: "desktop", method: "remove+add", needsRestart: false, error: "boom" };
      return { ok: true, current: "2.3.12", latest: "2.4.0", updatedTo: "2.4.0", profile: "desktop", method: "remove+add", needsRestart: true };
    }
  };
  reset(skills, "skills");
  let view = await mount(updateFace);
  check("有新版本时技能页与 MCP 页都不再显示被动 SKV_notice 横幅", () => {
    const notices = byClass(view.section, "SKV_noticeText").map((n) => String(n.props.children));
    assert(!notices.some((txt) => txt.includes("2.4.0")), "unexpected passive update banner in skills tab: " + JSON.stringify(notices));
  });
  check("顶部右侧渲染「更新到 v2.4.0」按钮与版本对比提示", () => {
    const btn = byClass(view.page, "SKV_updateBtn")[0];
    const hint = byClass(view.page, "SKV_updateHint")[0];
    assert(btn !== undefined && btn.props.children === "更新到 v2.4.0", "expected top update button, got " + JSON.stringify(btn?.props));
    assert(btn.props["data-available"] === "true", "button should highlight available state");
    assert(hint !== undefined && hint.props.children === "v2.3.12 → v2.4.0", "expected version hint, got " + JSON.stringify(hint?.props));
  });

  // 切到 MCP 页签也应保留顶部更新按钮且不显示被动横幅。
  view.page.props.children[1].props.children[1].props.onClick();
  await flush();
  view = paint(updateFace);
  check("MCP 页签同样保留顶部更新按钮且无被动更新横幅", () => {
    const notices = byClass(view.section, "SKV_noticeText").map((n) => String(n.props.children));
    assert(!notices.some((txt) => txt.includes("2.4.0")), "unexpected passive update banner in mcp tab: " + JSON.stringify(notices));
    const btn = byClass(view.page, "SKV_updateBtn")[0];
    assert(btn !== undefined && btn.props.children === "更新到 v2.4.0", "top update button lost on mcp tab");
  });

  // 失败路径：展示重试文案与错误提示。
  shouldFailApply = true;
  byClass(view.page, "SKV_updateBtn")[0].props.onClick();
  await flush();
  view = paint(updateFace);
  check("点击更新失败时顶部提示错误并提供重试按钮", () => {
    assert(applyCalls === 1, "expected 1 applyUpdate call");
    const btn = byClass(view.page, "SKV_updateBtn")[0];
    const hint = byClass(view.page, "SKV_updateHint")[0];
    assert(btn.props.children === "重试更新 v2.4.0", "expected retry label, got " + btn.props.children);
    assert(hint?.props["data-kind"] === "error" && hint.props.children === "更新失败：boom", "expected error hint, got " + JSON.stringify(hint?.props));
  });

  // 成功路径：点击重试触发 applyUpdateRemote 并切换已更新状态。
  shouldFailApply = false;
  byClass(view.page, "SKV_updateBtn")[0].props.onClick();
  await flush();
  view = paint(updateFace);
  check("点击更新成功后切换为「已更新 v2.4.0」与重开提示", () => {
    assert(applyCalls === 2, "expected retry applyUpdate call");
    const btn = byClass(view.page, "SKV_updateBtn")[0];
    const hint = byClass(view.page, "SKV_updateHint")[0];
    assert(btn.props["data-done"] === "true" && btn.props.children === "已更新 v2.4.0", "expected done label, got " + JSON.stringify(btn?.props));
    assert(hint?.props.children === "已安装新版本，重开面板或重启应用生效", "expected done hint, got " + JSON.stringify(hint?.props));
  });

  // 已是最新时：点击「检查更新」主动触发 checkUpdateRemote 并显示「已是最新」。
  reset(skills, "skills");
  checkCalls = 0;
  const latestFace = {
    ...rpc,
    checkUpdateRemote: async () => {
      checkCalls++;
      return { current: "2.3.12", latest: "2.3.12", updateAvailable: false, canSelfUpdate: true };
    }
  };
  view = await mount(latestFace);
  check("已是最新时顶部显示「检查更新」按钮且静默不吵", () => {
    const btn = byClass(view.page, "SKV_updateBtn")[0];
    assert(btn?.props.children === "检查更新", "expected Check updates label, got " + btn?.props.children);
    assert(byClass(view.page, "SKV_updateHint").length === 0, "idle/latest initial check should stay quiet");
  });
  byClass(view.page, "SKV_updateBtn")[0].props.onClick();
  await flush();
  view = paint(latestFace);
  check("手动点击「检查更新」重查并反馈「已是最新 v2.3.12」", () => {
    assert(checkCalls >= 2, "manual click should re-run checkUpdateRemote");
    const hint = byClass(view.page, "SKV_updateHint")[0];
    assert(hint?.props.children === "已是最新 v2.3.12", "expected up-to-date hint, got " + JSON.stringify(hint?.props));
  });
  store.delete("dsh-skill-mcp-panel:last-tab");
}

// ── 21. 新版 MCP 主从工作台深度验证（manager / 插件只读 / 全局层 / on-demand / YAML / OAuth 步进与取消）──
{
  const savedPayloads = [];
  const restarted = [];
  const migrated = [];
  const cancelledFlows = [];
  const rawSaved = [];
  const v2Servers = [
    {
      serverName: "figma",
      source: "manager",
      layer: "profile",
      readOnly: false,
      registeredByPlugin: false,
      transport: "streamable-http",
      url: "https://mcp.figma.com/mcp",
      enabled: true,
      disabledExpr: false,
      toolLoading: "on-demand",
      catalogDescriptionMaxLength: 120,
      headerKeys: [],
      envKeys: [],
      oauthConfig: { credentialKey: "mcp-client/figma", scope: "files:read" },
      oauth: { mode: "native", connected: true, credentialKey: "mcp-client/figma" },
      runtimeStatus: { state: "connected" },
      fiberPhase: "active",
      toolCount: 5
    },
    {
      serverName: "builtin-git",
      source: "manager",
      layer: "profile",
      readOnly: true,
      registeredByPlugin: true,
      transport: "stdio",
      command: "git-mcp",
      enabled: true,
      disabledExpr: false,
      toolLoading: "eager",
      headerKeys: [],
      envKeys: [],
      runtimeStatus: { state: "connected" },
      fiberPhase: "active",
      toolCount: 3
    },
    {
      serverName: "home-legacy",
      source: "client",
      layer: "home",
      entryId: "panel-mcp-home-legacy",
      readOnly: false,
      transport: "streamable-http",
      url: "https://legacy.example.com/mcp",
      enabled: true,
      disabledExpr: false,
      toolLoading: "eager",
      headerKeys: ["Authorization"],
      envKeys: [],
      oauth: { mode: "legacy", connected: true, canMigrateToNative: true },
      fiberPhase: "active",
      toolCount: 2
    }
  ];
  const v2Face = {
    ...mcpFace,
    listMcp: async () => ({
      patch: { path: "C:/profile/cordis.patch.yml", ok: true, foreign: [] },
      homePatch: { path: "C:/home/cordis.patch.yml", exists: true, ok: false, error: "YAML syntax err" },
      capabilities: {
        hasManager: true,
        managerWritable: true,
        managerSupportsToolLoading: true,
        managerSupportsNativeOAuth: true,
        clientSupportsNativeOAuth: true,
        defaultCreateTarget: "manager"
      },
      servers: v2Servers,
      externalServers: []
    }),
    reloadMcp: async () => v2Face.listMcp(),
    saveMcp: async (input, previousServerName, previousEntryId, extra) => {
      savedPayloads.push({ input, previousServerName, previousEntryId, extra });
      return { server: v2Servers[2], reconciled: true };
    },
    restartMcp: async (payload) => { restarted.push(payload); return { ok: true, serverName: payload.serverName }; },
    migrateMcp: async (payload) => {
      migrated.push(payload);
      if (payload.action === "all-to-manager") {
        v2Servers[2] = { ...v2Servers[2], source: "manager", layer: undefined, entryId: undefined };
        return { ok: true, migrated: ["home-legacy"], failed: [], message: "已一键将 1 台 MCP 服务器迁移到官方 dsh-mcp-manager" };
      }
      return { ok: true, server: v2Servers[0], message: "ok" };
    },
    readRawMcp: async () => ({ text: "figma:\n  transport: streamable-http\n  url: https://mcp.figma.com/mcp\n" }),
    writeRawMcp: async (p) => { rawSaved.push(p); return { server: v2Servers[0], reconciled: true }; },
    oauthStart: async () => ({
      flowId: "flow-ui-cancel",
      authUrl: "https://auth.figma.com/oauth?state=xyz",
      redirectUri: "",
      expiresInSeconds: 300,
      mode: "native",
      phase: "waiting-browser"
    }),
    oauthPoll: async () => ({ status: "pending", phase: "waiting-browser", authUrl: "https://auth.figma.com/oauth?state=xyz" }),
    oauthCancel: async (payload) => { cancelledFlows.push(payload); return { cancelled: true }; },
    listMcpTools: async (payload) => ({
      serverName: payload.serverName,
      connected: true,
      toolLoading: payload.serverName === "figma" ? "on-demand" : "eager",
      loaderToolName: payload.serverName === "figma" ? "mcp__figma__load_tools" : undefined,
      loaderDisabled: false,
      tools: payload.serverName === "figma"
        ? [{ name: "mcp__figma__load_tools", description: "Load tools on demand" }]
        : [{ name: "mcp__home-legacy__ping", description: "Ping" }],
      disabled: []
    })
  };

  reset(skills, "mcp");
  let view = await mount(v2Face);

  const clickSidebarServer = (name) => {
    const row = byClass(view.section, "MCP_row").find((r) => byClass(r, "MCP_rowName")[0]?.props.children === name);
    assert(row !== undefined, "sidebar row missing: " + name);
    byClass(row, "MCP_rowMain")[0].props.onClick();
  };

  check("全局层损坏横幅独立展示且不阻断目录列表", () => {
    const alerts = byClass(view.section, "MCP_alert").map((a) => JSON.stringify(a));
    assert(alerts.some((txt) => txt.includes("YAML syntax err")), "missing homePatch error alert: " + JSON.stringify(alerts));
    const names = byClass(view.section, "MCP_rowName").map((n) => n.props.children);
    assert(names.includes("figma") && names.includes("builtin-git") && names.includes("home-legacy"), "expected all 3 rows: " + JSON.stringify(names));
  });

  check("默认选中 figma 展示 manager / 按需 徽章、端点、重启按钮与 YAML 配置页签", () => {
    const hero = byClass(view.section, "MCP_hero")[0];
    const pills = byClass(hero, "MCP_pill").map((n) => n.props.children);
    assert(pills.includes("manager") && pills.includes("按需"), "expected manager + on-demand pills, got " + JSON.stringify(pills));
    assert(byClass(hero, "MCP_endpoint")[0]?.props.children === "https://mcp.figma.com/mcp", "endpoint missing");
    assert(findAll(hero, (n) => n.type === "button" && n.props.children === "重启").length === 1, "restart button missing");
    const tabs = byClass(view.section, "MCP_subTab").map((t) => t.props["data-tab-id"]);
    assert(JSON.stringify(tabs) === JSON.stringify(["configure", "tools", "yaml"]), "unexpected inspector sub-tabs: " + JSON.stringify(tabs));
    assert(!JSON.stringify(view.section).includes("原文"), "must never render old 原文 wording");
  });

  // 重启 figma
  findAll(byClass(view.section, "MCP_hero")[0], (n) => n.type === "button" && n.props.children === "重启")[0].props.onClick();
  await flush();
  check("点击详情栏「重启」调用 restartMcp", () => {
    assert(restarted.some((r) => r.serverName === "figma"), "restartMcp not called");
  });

  // 切到 YAML 配置页签读取并保存
  findAll(view.section, (n) => n.type === "button" && n.props["data-tab-id"] === "yaml")[0].props.onClick();
  await flush();
  view = await mount(v2Face);
  await flush();
  view = await mount(v2Face);
  const yamlEditor = findAll(view.section, (n) => n.type === "textarea" && n.props["data-role"] === "yaml-editor")[0];
  yamlEditor.props.onChange({ target: { value: "figma:\n  transport: streamable-http\n  url: https://mcp.figma.com/v2\n" } });
  view = await mount(v2Face);
  findAll(view.section, (n) => n.type === "button" && n.props.children === "保存 YAML")[0].props.onClick();
  await flush();
  check("「YAML 配置」页签就地读写配置取代旧弹窗", () => {
    assert(rawSaved.some((r) => r.serverName === "figma" && r.text.includes("/v2")), "writeRawMcp not called: " + JSON.stringify(rawSaved));
  });

  // 切到工具权限页签：展示 on-demand 加载器说明横幅
  findAll(view.section, (n) => n.type === "button" && n.props["data-tab-id"] === "tools")[0].props.onClick();
  await flush();
  view = await mount(v2Face);
  await flush();
  view = await mount(v2Face);
  check("on-demand 服务器「工具权限」页签展示路由加载器说明横幅", () => {
    const alerts = byClass(view.section, "MCP_alert").map((a) => String(a.props.children ?? ""));
    assert(alerts.some((h) => h.includes("load_tools") && h.includes("按需")), "expected on-demand tools banner, got " + JSON.stringify(alerts));
  });

  // 选中只读插件服务器 builtin-git：进入只读概览、隐藏 YAML 页签、禁用开关
  clickSidebarServer("builtin-git");
  view = await mount(v2Face);
  findAll(view.section, (n) => n.type === "button" && n.props["data-tab-id"] === "configure")[0].props.onClick();
  view = await mount(v2Face);
  check("插件注册只读服务器展示只读概览、隐藏 YAML 页签且禁用开关", () => {
    const tabs = byClass(view.section, "MCP_subTab").map((t) => t.props["data-tab-id"]);
    assert(!tabs.includes("yaml"), "read-only plugin server must hide YAML tab: " + JSON.stringify(tabs));
    assert(JSON.stringify(byClass(view.section, "MCP_workspace")[0]).includes("插件动态注册的只读服务器"), "read-only overview copy missing");
    const heroSwitch = findAll(byClass(view.section, "MCP_hero")[0], (n) => n.props?.role === "switch")[0];
    assert(heroSwitch?.props.disabled === true, "read-only switch must be disabled");
  });

  // 选中 home-legacy：展示一键迁移按钮，切到「无需认证」后出现吸底保存条，保存显式清除 Authorization 并携带全局层
  clickSidebarServer("home-legacy");
  view = await mount(v2Face);
  check("旧版全局层 OAuth 行在配置页内直接展示「迁移到 dsh-mcp-manager」与「升级为原生 OAuth」", () => {
    const btns = findAll(byClass(view.section, "MCP_workspace")[0], (n) => n.type === "button").map((n) => n.props.children);
    assert(btns.includes("迁移到 dsh-mcp-manager") && btns.includes("升级为原生 OAuth"), "expected migration buttons, got " + JSON.stringify(btns));
  });
  findAll(view.section, (n) => n.type === "button" && n.props["data-auth"] === "none")[0].props.onClick();
  view = await mount(v2Face);
  findAll(view.section, (n) => n.type === "button" && n.props.children === "保存更改")[0].props.onClick();
  await flush();
  check("切换「无需认证」并通过吸底栏保存时清除已有 Authorization 头且携带全局层上下文", () => {
    const p = savedPayloads[savedPayloads.length - 1];
    assert(p !== undefined, "saveMcp not called");
    assert(p.input.headers?.Authorization === null, "expected Authorization: null, got " + JSON.stringify(p.input.headers));
    assert(p.extra?.previousLayer === "home" && p.extra?.previousSource === "client", "expected layer/source extra, got " + JSON.stringify(p.extra));
  });

  // 选回 figma，触发「重新授权」展示三步进度条、可点击授权链接与「取消授权」按钮
  clickSidebarServer("figma");
  view = await mount(v2Face);
  findAll(view.section, (n) => n.type === "button" && n.props.children === "重新授权")[0].props.onClick();
  await flush();
  view = await mount(v2Face);
  check("OAuth 授权进行中展示三步进度条、可点击授权链接、复制按钮和取消授权按钮", () => {
    assert(byClass(view.section, "MCP_oauthStep").length === 3, "expected 3 OAuth progress steps");
    const links = findAll(view.section, (n) => n.type === "a");
    assert(links.some((a) => a.props.href === "https://auth.figma.com/oauth?state=xyz"), "authUrl <a> link missing");
    const cancelBtn = findAll(view.section, (n) => n.type === "button" && n.props.children === "取消授权")[0];
    assert(cancelBtn !== undefined, "oauthCancel button missing");
    cancelBtn.props.onClick();
  });
  await flush();
  check("点击「取消授权」调用 oauthCancel 终止流程", () => {
    assert(cancelledFlows.some((c) => c.flowId === "flow-ui-cancel"), "oauthCancel not called: " + JSON.stringify(cancelledFlows));
  });

  // 顶部「一键迁移到官方托管」横条与按钮（检测到 cordis.patch.yml 中的 home-legacy 时自动出现）
  check("存在 cordis.patch.yml 旧条目时顶部出现「一键迁移到官方托管」按钮", () => {
    const topBar = byClass(view.section, "MCP_topBar")[0];
    assert(topBar !== undefined, "MCP_topBar missing when legacy cordis.patch server exists");
    assert(JSON.stringify(topBar).includes("home-legacy"), "topBar should mention legacy server name");
    const migrateAllBtn = findAll(topBar, (n) => n.type === "button" && n.props["data-action"] === "migrate-all")[0];
    assert(migrateAllBtn !== undefined && migrateAllBtn.props.children === "一键迁移到官方托管", "migrate-all button missing");
  });

  // 新建工作台统一由官方 dsh-mcp-manager 托管，不再提供旧 client 存储切换卡片
  byClass(view.section, "MCP_addBtn")[0].props.onClick();
  view = await mount(v2Face);
  check("新建工作台统一走官方 dsh-mcp-manager 托管且不渲染旧版存储选择器", () => {
    const wsText = JSON.stringify(byClass(view.section, "MCP_workspace")[0]);
    assert(wsText.includes("官方 dsh-mcp-manager 托管"), "official manager badge missing in create studio");
    assert(!wsText.includes("独立 cordis.patch.yml 行"), "legacy client storage selector must not appear");
  });

  // 点击顶部「一键迁移到官方托管」按钮 -> 调用 action=all-to-manager -> 刷新后不再出现迁移按钮并展示成功提示
  findAll(view.section, (n) => n.type === "button" && n.props["data-action"] === "migrate-all")[0].props.onClick();
  await flush();
  view = await mount(v2Face);
  check("点击顶部一键迁移按钮调用 all-to-manager 并刷新为官方托管状态", () => {
    assert(migrated.some((m) => m.action === "all-to-manager"), "migrateMcp(all-to-manager) not called: " + JSON.stringify(migrated));
    const topBar = byClass(view.section, "MCP_topBar")[0];
    assert(topBar !== undefined && topBar.props["data-tone"] === "ok", "expected ok topBar summary after batch migration");
    assert(findAll(topBar, (n) => n.type === "button" && n.props["data-action"] === "migrate-all").length === 0, "migrate-all button should hide once all legacy servers migrated");
  });
  // 关闭完成提示后顶部横条彻底消失
  findAll(byClass(view.section, "MCP_topBar")[0], (n) => n.type === "button" && n.props.children === "关闭")[0].props.onClick();
  view = await mount(v2Face);
  check("关闭迁移完成提示后顶部横条消失", () => {
    assert(byClass(view.section, "MCP_topBar").length === 0, "topBar should disappear after closing result when no legacy servers remain");
  });
  store.delete("dsh-skill-mcp-panel:last-tab");
}

console.log("\n" + (failures === 0 ? "ALL HARNESS CHECKS PASSED" : failures + " harness check(s) FAILED"));
process.exit(failures === 0 ? 0 : 1);