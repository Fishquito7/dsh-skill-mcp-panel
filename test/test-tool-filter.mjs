import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import {
  ToolFilterController,
  attachToolFilter,
  expandDenyForOnDemand,
  loadToolFilter,
  loadToolFilterPolicy,
  loaderToolNameFor,
  parseMcpToolName,
  profileToolFilterFile,
  resolveEffectiveDeny,
  saveToolFilter,
  saveToolFilterPolicy,
  toolFilterFile
} from "../lib/tool-filter.js";

let passed = 0;
function pass(name) {
  passed += 1;
  console.log("PASS  " + name);
}

// 1. 配置往返：缺失/损坏按空列表，写入后能读回来，并且落在 .system 隐藏区里。
const dir = await mkdtemp(join(tmpdir(), "dsh-panel-toolfilter-"));
try {
  const dshHome = join(dir, "home");
  assert.deepEqual(await loadToolFilter(dshHome), [], "配置缺失时必须按空列表处理");
  await saveToolFilter(dshHome, ["mcp__demo__beta", "mcp__github__search"]);
  assert.deepEqual(await loadToolFilter(dshHome), ["mcp__demo__beta", "mcp__github__search"]);
  const raw = JSON.parse(await readFile(toolFilterFile(dshHome), "utf8"));
  assert.equal(raw.version, 1);
  assert.equal(toolFilterFile(dshHome).includes(join("skills", ".system", "skill-viewer")), true, "配置要落在发现服务会跳过的隐藏区");
  pass("tool filter config round-trips");

  // 1b. #91：按 profile 目录隔离持久化 + 首次懒迁移旧全局配置 + 清空后不再回流旧配置
  const profileA = join(dir, "profiles", "web");
  const profileB = join(dir, "profiles", "mobile");
  // 懒迁移：profileA 首次缺失时继承 legacy（dshHome 里的 tool-filter.json）并写入 profileA，但旧文件保持完整
  assert.deepEqual(await loadToolFilter(dshHome, profileA), ["mcp__demo__beta", "mcp__github__search"]);
  assert.equal(existsSync(profileToolFilterFile(profileA)), true, "懒迁移应把旧配置落到 profileA 自己的目录");
  assert.deepEqual(await loadToolFilter(dshHome, undefined), ["mcp__demo__beta", "mcp__github__search"], "旧配置文件保持原样");
  // 不同 profile 互相隔离
  await saveToolFilter(dshHome, ["mcp__only_b__tool"], profileB);
  assert.deepEqual(await loadToolFilter(dshHome, profileA), ["mcp__demo__beta", "mcp__github__search"]);
  assert.deepEqual(await loadToolFilter(dshHome, profileB), ["mcp__only_b__tool"]);
  // profileA 显式清空为 [] 后不得再被 legacy 回填
  await saveToolFilter(dshHome, [], profileA);
  assert.deepEqual(await loadToolFilter(dshHome, profileA), []);
  pass("profile-scoped tool filter isolates profiles and migrates legacy once (#91)");

  // 2. 名字未知时静默跳过（不能因为一个对不上的名字就把限制注册炸掉）
  const stub = new ToolFilterController({ get: () => undefined }, ["mcp__demo__beta"]);
  const stubAgent = { id: "stub-1", ctx: { tools: { view: () => ({ restrictableNames: [] }) } } };
  stub.applyTo(stubAgent);
  assert.equal(stub.activeCount(), 0, "没有任何已知名字时不该注册限制");
  stub.dispose();
  pass("unknown tool names are skipped instead of throwing");

  // 3. 真实注册表验证：用宿主自带的 @deepseek-ai/dsh-tools 起一个真工具注册表，
  //    给「agent」作用域施加限制，断言被禁用的工具从模型可见 schema 里消失。
  //    宿主安装路径不存在时整段 SKIP（这是本机集成验证，不是通用单测）。
  const hostRoot = process.env.DSH_HOST_MODULES ?? "D:/DeepSeek Harness/resources/app/dsh/node_modules/@deepseek-ai";
  if (!existsSync(join(hostRoot, "dsh-tools"))) {
    console.log("SKIP  找不到宿主 @deepseek-ai 包（" + hostRoot + "），跳过真实注册表验证");
  } else {
    const loadHost = (name) => import(pathToFileURL(join(hostRoot, name, "lib", "index.js")).href);
    // 必须和 dsh-tools 用**同一份** cordis 实例：仓库自带的 @deepseek-ai/cordis 与宿主
    // 那份是两个模块实例，混用会让 scope 记账错位（实测症状：限制看起来泄漏到全局）。
    const { Context } = await loadHost("cordis");
    const { default: ToolRuntime } = await loadHost("dsh-tools");
    const { createScope, scopeOf } = await loadHost("dsh-scope");

    const ctx = new Context();
    ctx.provide("systemPrompt", { section: () => () => {}, tools: () => () => {} });
    ctx.plugin(ToolRuntime, {});
    if (existsSync(join(hostRoot, "dsh-tool-registry-native"))) {
      const nativeMod = await loadHost("dsh-tool-registry-native");
      const nativePlugin = nativeMod.default ?? nativeMod;
      ctx.plugin(nativePlugin, {});
    }
    await new Promise((resolve) => setTimeout(resolve, 40));
    const tools = ctx.get("tools");
    assert.notEqual(tools, undefined, "宿主工具注册表必须挂上");

    const definition = (name) => ({
      name,
      description: name + " fixture",
      parameters: { type: "object", properties: {}, additionalProperties: false },
      output: { schema: { type: "string" }, render: () => [{ type: "text", text: name }] },
      execute: async () => name + " ok"
    });
    for (const name of ["mcp__demo__alpha", "mcp__demo__beta", "mcp__demo__gamma"]) tools.register(definition(name));

    const visible = (key) =>
      (typeof tools.getAll === "function"
        ? [...tools.getAll(key)]
        : typeof tools.schemas === "function"
          ? [...tools.schemas(key)]
          : [...tools.wireSchemas(key).schemas])
        .map((schema) => schema.name)
        .sort();
    const preset = createScope(ctx, Symbol("preset-fixture"));
    const agent = createScope(preset.ctx, Symbol("agent-fixture"), { parent: scopeOf(preset.ctx) });
    const agentKey = scopeOf(agent.ctx);
    assert.deepEqual(visible(agentKey), ["mcp__demo__alpha", "mcp__demo__beta", "mcp__demo__gamma"], "施加前三个工具都可见");

    const controller = attachToolFilter(ctx, ["mcp__demo__beta"]);
    controller.applyTo({ id: "agent-fixture", ctx: agent.ctx });
    // 挂载是异步落地的（cordis 会在自己的调度里执行插件 apply），等一拍再看效果。
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(controller.activeCount(), 1, "限制要真的注册到 agent 作用域上");
    assert.deepEqual(visible(agentKey), ["mcp__demo__alpha", "mcp__demo__gamma"], "被禁用的工具必须从模型可见 schema 里消失");
    assert.deepEqual(
      visible(undefined),
      ["mcp__demo__alpha", "mcp__demo__beta", "mcp__demo__gamma"],
      "全局视角不受影响（限制只作用于这个作用域链）"
    );
    controller.dispose();
    // dispose 是异步的（cordis 要等纤维退休），等一拍再断言工具回来。
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(visible(agentKey), ["mcp__demo__alpha", "mcp__demo__beta", "mcp__demo__gamma"], "解绑后工具要回来");
    pass("restrict() hides denied MCP tools from the agent's model-facing schemas");
  }

  // 4. 自激递归回归（Issue #59 / #62：禁用任一工具后宿主主线程 100% 卡死）。
  //    宿主的 ScopedLayers.effect（@deepseek-ai/dsh-scope）在 restrict() 生效后
  //    和 undo() 撤销时都会**同步** emit "tools/change"；插件又监听这个事件去
  //    undo/restrict，于是自己触发自己。这里用与宿主同构的替身复现：
  //    restrict / undo 同步广播事件、事件同步派发；不加守卫时一次事件会放大成
  //    成百上千次 restrict（真实宿主实测 7.27M 次、递归 727 万层后爆栈）。
  {
    const CAP = 200; // 失控时打断，避免测试进程把栈打爆（复位前的代码会撞到它）
    const listeners = new Set();
    const known = new Set(["mcp__demo__alpha", "mcp__demo__beta"]);
    let applied = new Set();
    let restrictCalls = 0;
    let viewCalls = 0;
    let emits = 0;
    let depth = 0;
    let maxDepth = 0;
    const emit = () => {
      emits += 1;
      depth += 1;
      if (depth > maxDepth) maxDepth = depth;
      try {
        for (const listener of [...listeners]) listener();
      } finally {
        depth -= 1;
      }
    };
    const tools = {
      view: () => {
        viewCalls += 1;
        return { restrictableNames: new Set(known) };
      },
      restrict: ({ deny }) => {
        restrictCalls += 1;
        if (restrictCalls > CAP) return () => {};
        const before = new Set(applied);
        for (const name of deny) applied.add(name);
        emit();
        let undone = false;
        return () => {
          if (undone) return;
          undone = true;
          applied = new Set(before);
          emit();
        };
      }
    };
    const agents = [];
    const controllerCtx = {
      on(name, listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      get(name) {
        return name === "agents" ? { list: () => agents } : undefined;
      }
    };
    const makeAgentCtx = () => ({
      plugin(plugin) {
        const undos = [];
        const cleanups = [];
        const c = {
          tools: {
            view: tools.view,
            restrict: (filter) => {
              const undo = tools.restrict(filter);
              undos.push(undo);
              return undo;
            }
          },
          get: () => undefined,
          effect: (fn) => {
            cleanups.push(fn());
            return () => {};
          },
          on: () => () => {}
        };
        plugin.apply(c);
        return {
          dispose() {
            for (const undo of undos.reverse()) {
              try {
                undo();
              } catch {
                // 测试替身：忽略重复撤销
              }
            }
            for (const cleanup of cleanups.reverse()) {
              try {
                cleanup?.();
              } catch {
                // 同上
              }
            }
          }
        };
      }
    });

    const controller = attachToolFilter(controllerCtx, ["mcp__demo__beta", "mcp__demo__delta"]);
    const agent = { id: "recursion-agent", ctx: makeAgentCtx() };
    agents.push(agent);
    controller.applyTo(agent);
    assert.equal(controller.activeCount(), 1, "过滤插件要挂到 agent 上");
    assert.equal(restrictCalls, 1, "挂载时只施加一次限制，实际 " + restrictCalls + " 次");
    assert.deepEqual([...applied], ["mcp__demo__beta"], "只有已知的禁用名生效");
    const afterMount = { restrictCalls, viewCalls, emits };

    // MCP 服务器连上来后新工具注册：宿主会 emit 一次 tools/change。
    known.add("mcp__demo__gamma");
    emit();
    assert.equal(restrictCalls, afterMount.restrictCalls, "新工具不在禁用列表里时不该重新施加（实际多施加了 " + (restrictCalls - afterMount.restrictCalls) + " 次）");
    assert.equal(viewCalls, afterMount.viewCalls + 1, "每次 tools/change 最多看一眼工具表");
    assert.equal(depth, 0, "事件派发结束后递归深度必须归零");

    // 禁用列表里的工具晚到（MCP 异步连上）：要补一次「撤销→重施」，且只补一次。
    known.add("mcp__demo__delta");
    emit();
    assert.equal(restrictCalls, afterMount.restrictCalls + 1, "晚到的禁用工具要补一次限制，实际 " + (restrictCalls - afterMount.restrictCalls) + " 次");
    assert.deepEqual([...applied].sort(), ["mcp__demo__beta", "mcp__demo__delta"], "两条禁用名都要生效");

    // 再触发一次无变化的事件：不能有任何 undo/restrict。
    const steady = { restrictCalls, viewCalls, emits };
    emit();
    assert.equal(restrictCalls, steady.restrictCalls, "集合没变时不许再 undo/restrict（否则就是烧 CPU 的循环）");
    assert.equal(viewCalls, steady.viewCalls + 1, "换来的只是多一次廉价的 view()");
    assert.ok(maxDepth <= 3, "tools/change 的递归深度必须很浅，实际 " + maxDepth + " 层（大于 " + CAP + " 次 restrict 即为失控）");
    pass(`tools/change re-entrancy stays bounded (restrict=${restrictCalls}, view=${viewCalls}, depth=${maxDepth})`);

    // 清空禁用列表：纤维销毁要把限制撤掉。
    controller.setDeny([]);
    assert.equal(controller.activeCount(), 0, "清空后不该还挂着插件");
    assert.deepEqual([...applied], [], "清空禁用列表后限制要撤销");
    controller.dispose();
    assert.equal(listeners.size, 0, "dispose 要把订阅全部摘掉");

    // 5. #55：分层作用域（global ∪ workspace ∪ sessionDeny \ sessionAllow + subagentAllow/Deny）及销毁清理
    const layeredHome = join(dir, "layered-home");
    const layeredProfile = join(dir, "layered-profile");
    const basePolicy = {
      version: 1,
      deny: ["mcp__s__global_off", "mcp__s__sub_open"],
      workspaces: { "C:/Work/ProjA/": ["mcp__s__ws_off"] },
      roles: { subagentAllow: ["mcp__s__sub_open"], subagentDeny: ["mcp__s__sub_block"] }
    };
    await saveToolFilterPolicy(layeredHome, basePolicy, layeredProfile);
    // saveToolFilter 仅改 global deny 时必须保留已配置的 workspaces 与 roles
    await saveToolFilter(layeredHome, ["mcp__s__global_off", "mcp__s__sub_open"], layeredProfile);
    const loadedPolicy = await loadToolFilterPolicy(layeredHome, layeredProfile);
    assert.deepEqual(loadedPolicy.workspaces["C:/Work/ProjA"], ["mcp__s__ws_off"]);
    assert.deepEqual(loadedPolicy.roles.subagentAllow, ["mcp__s__sub_open"]);

    const ovMap = new Map([["sess-1", { deny: ["mcp__s__sess_off"], allow: ["mcp__s__global_off"] }]]);
    const mainProjAgent = { id: "a1", session: { header: { id: "sess-1", cwd: "c:\\Work\\ProjA" } } };
    assert.deepEqual(
      resolveEffectiveDeny(loadedPolicy, ovMap, mainProjAgent),
      ["mcp__s__sess_off", "mcp__s__sub_open", "mcp__s__ws_off"],
      "主代理叠加 workspace + sessionDeny 并由 sessionAllow 放行 global"
    );
    const subAgent = {
      id: "a2",
      session: { header: { id: "sess-child", parentSession: "sess-1", origin: "subagent", delegationDepth: 1, cwd: "C:/Work/ProjA" } }
    };
    assert.deepEqual(
      resolveEffectiveDeny(loadedPolicy, ovMap, subAgent),
      ["mcp__s__sess_off", "mcp__s__sub_block", "mcp__s__ws_off"],
      "子代理应继承父会话覆盖并应用 subagentAllow/subagentDeny"
    );

    const scListeners = new Map();
    const restrictedByAgent = new Map();
    const scAgents = [];
    const scCtx = {
      on: (ev, fn) => {
        if (!scListeners.has(ev)) scListeners.set(ev, new Set());
        scListeners.get(ev).add(fn);
        return () => scListeners.get(ev)?.delete(fn);
      },
      get: (name) => name === "agents" ? { list: () => scAgents } : undefined
    };
    const makeScopedAgent = (id, sessionHeader) => {
      let current = [];
      return {
        id,
        session: { header: sessionHeader },
        ctx: {
          plugin(p) {
            p.apply({
              tools: {
                view: () => ({ restrictableNames: ["mcp__s__global_off", "mcp__s__sub_open", "mcp__s__ws_off", "mcp__s__sess_off", "mcp__s__sub_block"] }),
                restrict({ deny: list }) {
                  current = [...list];
                  restrictedByAgent.set(id, current);
                  return () => restrictedByAgent.set(id, []);
                }
              },
              effect() {}
            });
            return { dispose() { restrictedByAgent.set(id, []); } };
          }
        }
      };
    };
    const aMain = makeScopedAgent("m1", { id: "s1", cwd: "C:/Work/ProjA" });
    const aSub = makeScopedAgent("s1", { id: "s2", parentSession: "s1", origin: "subagent", delegationDepth: 1, cwd: "C:/Work/ProjA" });
    scAgents.push(aMain, aSub);
    const scController = attachToolFilter(scCtx, loadedPolicy);
    assert.deepEqual(restrictedByAgent.get("m1"), ["mcp__s__global_off", "mcp__s__sub_open", "mcp__s__ws_off"]);
    assert.deepEqual(restrictedByAgent.get("s1"), ["mcp__s__global_off", "mcp__s__sub_block", "mcp__s__ws_off"]);
    scController.setSessionOverride("s1", { deny: ["mcp__s__sess_off"], allow: ["mcp__s__global_off"] });
    assert.deepEqual(restrictedByAgent.get("m1"), ["mcp__s__sess_off", "mcp__s__sub_open", "mcp__s__ws_off"]);
    assert.deepEqual(restrictedByAgent.get("s1"), ["mcp__s__sess_off", "mcp__s__sub_block", "mcp__s__ws_off"]);
    for (const fn of scListeners.get("agent/disposed") ?? []) fn({ agent: aMain });
    scAgents.length = 0;
    for (const fn of scListeners.get("agent/disposed") ?? []) fn({ agent: aSub });
    assert.equal(scController.sessionOverrides.has("s1"), false, "会话结束且无存活兄弟代理后应清理内存会话覆盖");
    scController.dispose();
    pass("layered tool-filter policy (workspace/session/subagentAllow) applies and cleans up cleanly (#55)");

    // 6. #105：on-demand 模式下的加载器收口、通配符展开、冷启动 fail-closed 与作用域显式放行
    assert.deepEqual(parseMcpToolName("mcp__discord__add_role"), { serverName: "discord", toolName: "add_role" });
    assert.deepEqual(parseMcpToolName("mcp__discord__*"), { serverName: "discord", toolName: "*" });
    assert.equal(parseMcpToolName("plain_tool"), undefined);
    assert.equal(loaderToolNameFor("discord"), "mcp__discord__load_tools");

    const modeMap = new Map([
      ["discord", "on-demand"],
      ["github", "eager"]
    ]);
    // on-demand 任意单工具禁用应自动升级为拒绝 load_tools
    const exp1 = expandDenyForOnDemand(
      ["mcp__discord__add_role", "mcp__github__*"],
      new Set(["mcp__discord__load_tools", "mcp__github__list_issues", "mcp__github__create_issue"]),
      modeMap
    );
    assert.deepEqual(exp1.usable, ["mcp__discord__load_tools", "mcp__github__create_issue", "mcp__github__list_issues"]);
    assert.equal(exp1.escalated.length, 1);
    assert.equal(exp1.escalated[0].serverName, "discord");
    assert.deepEqual(exp1.escalated[0].triggers, ["mcp__discord__add_role"]);

    // 显式放行 load_tools 时不再因该服务器的旧单工具规则升级拦截
    const expAllowed = expandDenyForOnDemand(
      ["mcp__discord__add_role"],
      new Set(["mcp__discord__load_tools"]),
      modeMap,
      new Set(["mcp__discord__load_tools"])
    );
    assert.deepEqual(expAllowed.usable, []);
    assert.equal(expAllowed.escalated.length, 0);

    // 冷启动 fail-closed：最初 load_tools 尚未注册（pendingOnDemand），tools/change 触发后立即捕获拦截
    const odListeners = new Map();
    const odKnown = new Set(["mcp__github__list_issues"]);
    const odApplied = new Map();
    const odAgents = [];
    const odCtx = {
      on: (ev, fn) => {
        if (!odListeners.has(ev)) odListeners.set(ev, new Set());
        odListeners.get(ev).add(fn);
        return () => odListeners.get(ev)?.delete(fn);
      },
      get: (name) => (name === "agents" ? { list: () => odAgents } : undefined)
    };
    const makeOdAgent = (id, header) => ({
      id,
      session: { header },
      ctx: {
        plugin(p) {
          p.apply({
            tools: {
              view: () => ({ restrictableNames: new Set(odKnown) }),
              restrict({ deny: list }) {
                odApplied.set(id, [...list].sort());
                return () => odApplied.set(id, []);
              }
            },
            effect() {}
          });
          return { dispose() { odApplied.set(id, []); } };
        }
      }
    });
    const odMain = makeOdAgent("od-main", { id: "s-od-1" });
    const odSub = makeOdAgent("od-sub", { id: "s-od-2", parentSession: "s-od-1", origin: "subagent", delegationDepth: 1 });
    odAgents.push(odMain, odSub);
    const odPolicy = {
      version: 1,
      deny: ["mcp__discord__add_role"],
      workspaces: {},
      roles: { subagentAllow: ["mcp__discord__load_tools"], subagentDeny: [] }
    };
    const odController = attachToolFilter(odCtx, odPolicy, {
      getServerLoadingModes: () => modeMap
    });
    // 冷启动阶段：load_tools 尚未出现，不抛错但控制器保持挂载等待 tools/change
    assert.deepEqual(odApplied.get("od-main") ?? [], []);
    assert.equal(odController.activeCount(), 2, "冷启动阶段控制器必须保持挂载以监听后续 load_tools 注册");

    // 模拟 discord on-demand 服务器上线并注册 mcp__discord__load_tools
    odKnown.add("mcp__discord__load_tools");
    for (const fn of odListeners.get("tools/change") ?? []) fn();
    assert.deepEqual(odApplied.get("od-main"), ["mcp__discord__load_tools"], "主代理应立即收口禁用 load_tools");
    assert.deepEqual(odApplied.get("od-sub") ?? [], [], "显式放行 load_tools 的子代理不受影响");

    // 会话级显式放行 load_tools 也应立即解除主代理收口
    odController.setSessionOverride("s-od-1", { deny: [], allow: ["mcp__discord__load_tools"] });
    assert.deepEqual(odApplied.get("od-main") ?? [], [], "会话级放行 load_tools 应放行主代理");
    odController.dispose();
    pass("on-demand servers escalate denies to load_tools, handle cold-boot fail-closed, and respect explicit loader allows (#105)");

    // 7. #113：单轮 syncAll() / reapply() 跨 N 个 Agent 只解析一次服务器加载模式；新 Agent 挂载不扇出重刷旧 Agent；
    //    跨轮模式切换即时生效；首次解析抛错时同轮后续 Agent 可重试；异步挂载不复用过期 batch 且不扇出。
    {
      const N = 12;
      const bListeners = new Map();
      const bAgents = [];
      const bApplied = new Map();
      const bKnown = new Set(["mcp__srv__a", "mcp__srv__b"]);
      let resolverCalls = 0;
      let viewCalls = 0;
      let restrictCalls = 0;
      let failOnce = false;
      let currentModes = new Map([["srv", "eager"]]);

      const emitChange = () => {
        for (const fn of [...(bListeners.get("tools/change") ?? [])]) fn();
      };

      const bCtx = {
        on(ev, fn) {
          if (!bListeners.has(ev)) bListeners.set(ev, new Set());
          bListeners.get(ev).add(fn);
          return () => bListeners.get(ev)?.delete(fn);
        },
        get(name) {
          return name === "agents" ? { list: () => bAgents } : undefined;
        }
      };

      const makeBatchAgent = (id, mode = "view", asyncApply = false) => ({
        id,
        session: { header: { id: "sess-" + id } },
        ctx: {
          plugin(p) {
            const undos = [];
            const cleanups = [];
            const c = {
              tools:
                mode === "getAll"
                  ? {
                      getAll: () => {
                        viewCalls += 1;
                        return [...bKnown].map((name) => ({ name }));
                      },
                      restrict({ deny }) {
                        restrictCalls += 1;
                        bApplied.set(id, [...deny].sort());
                        emitChange();
                        let undone = false;
                        const undo = () => {
                          if (undone) return;
                          undone = true;
                          bApplied.set(id, []);
                          emitChange();
                        };
                        undos.push(undo);
                        return undo;
                      }
                    }
                  : {
                      view: () => {
                        viewCalls += 1;
                        return { restrictableNames: new Set(bKnown) };
                      },
                      restrict({ deny }) {
                        restrictCalls += 1;
                        bApplied.set(id, [...deny].sort());
                        emitChange();
                        let undone = false;
                        const undo = () => {
                          if (undone) return;
                          undone = true;
                          bApplied.set(id, []);
                          emitChange();
                        };
                        undos.push(undo);
                        return undo;
                      }
                    },
              effect(fn) {
                cleanups.push(fn());
                return () => {};
              }
            };
            if (asyncApply) queueMicrotask(() => p.apply(c));
            else p.apply(c);
            return {
              dispose() {
                for (const u of undos.reverse()) u();
                for (const cl of cleanups.reverse()) cl?.();
              }
            };
          }
        }
      });

      const ctrl = attachToolFilter(bCtx, ["mcp__srv__a"], {
        getServerLoadingModes: () => {
          resolverCalls += 1;
          if (failOnce) {
            failOnce = false;
            throw new Error("transient resolver error");
          }
          return currentModes;
        }
      });

      // 7a. 依次挂载 12 个 Agent（模拟不断新建会话）：每次 restrict 同步 emit tools/change 不得扇出重刷已挂载 Agent
      for (let i = 0; i < N; i += 1) {
        const ag = makeBatchAgent("batch-" + i, i % 2 === 0 ? "view" : "getAll");
        bAgents.push(ag);
        ctrl.applyTo(ag);
      }
      assert.equal(ctrl.activeCount(), N);
      assert.equal(resolverCalls, N, "依次挂载 12 个 Agent 最多解析 12 次（旧版为 78 次），实际 " + resolverCalls);
      assert.equal(viewCalls, N, "依次挂载 12 个 Agent 每个仅读一次工具表，实际 " + viewCalls);
      assert.equal(restrictCalls, N);

      // 7b. 单次外部 tools/change -> syncAll()：12 个 Agent 共享 1 次模式解析，各读 1 次工具表，签名未变不重施
      resolverCalls = 0;
      viewCalls = 0;
      restrictCalls = 0;
      emitChange();
      assert.equal(resolverCalls, 1, "单次 syncAll() 跨 12 个 Agent 必须只解析 1 次加载模式，实际 " + resolverCalls);
      assert.equal(viewCalls, N, "每个 Agent 仍独立检查各自工具视图");
      assert.equal(restrictCalls, 0, "禁用集未变化时不得重复调用 restrict()");

      // 7c. 下一轮切换 eager -> on-demand（并注册 load_tools），下一次 tools/change 必须立即读取新模式并收口到 load_tools
      bKnown.add("mcp__srv__load_tools");
      currentModes = new Map([["srv", "on-demand"]]);
      resolverCalls = 0;
      emitChange();
      assert.equal(resolverCalls, 1, "模式切换后的 syncAll() 仍只解析 1 次");
      for (let i = 0; i < N; i += 1) {
        assert.deepEqual(
          bApplied.get("batch-" + i),
          ["mcp__srv__a", "mcp__srv__load_tools"].filter((n) => bKnown.has(n) && (n === "mcp__srv__a")),
          "当精确工具名已在已知表里时优先精确禁用；先移除具体工具再测收口"
        );
      }
      bKnown.delete("mcp__srv__a");
      resolverCalls = 0;
      emitChange();
      assert.equal(resolverCalls, 1);
      for (let i = 0; i < N; i += 1) {
        assert.deepEqual(bApplied.get("batch-" + i), ["mcp__srv__load_tools"], "on-demand 收口必须在下一轮即时生效");
      }

      // 7d. 首次解析抛错时不缓存 undefined，同轮后续 Agent 会重试并成功共享该轮有效结果
      currentModes = new Map([["srv", "eager"]]);
      bKnown.add("mcp__srv__a");
      bKnown.delete("mcp__srv__load_tools");
      failOnce = true;
      resolverCalls = 0;
      emitChange();
      assert.equal(resolverCalls, 2, "首次抛错后仅同轮第 2 个 Agent 重试一次，其余 10 个复用成功结果，实际 " + resolverCalls);
      assert.deepEqual(bApplied.get("batch-1"), ["mcp__srv__a"]);

      // 7e. reapply()（如 setDeny / setPolicy）跨 12 个 Agent 也只解析 1 次模式
      resolverCalls = 0;
      ctrl.setDeny(["mcp__srv__a", "mcp__srv__b"]);
      assert.equal(resolverCalls, 1, "reapply() 跨 12 个 Agent 必须只解析 1 次加载模式，实际 " + resolverCalls);

      // 7f. 异步 Cordis 挂载：apply 在微任务执行时不得复用已结束 batch，且其 restrict() 不得扇出重刷旧 Agent
      const asyncAg = makeBatchAgent("batch-async", "getAll", true);
      bAgents.push(asyncAg);
      resolverCalls = 0;
      viewCalls = 0;
      ctrl.applyTo(asyncAg);
      await new Promise((r) => queueMicrotask(r));
      assert.equal(resolverCalls, 1, "异步挂载应只解析自身 1 次且不触发旧 12 个 Agent 扇出，实际 " + resolverCalls);
      assert.equal(viewCalls, 1, "异步挂载不得扇出读取旧 Agent 的工具表，实际 " + viewCalls);

      ctrl.dispose();
      assert.equal(bListeners.get("tools/change")?.size ?? 0, 0);
      pass("ToolFilterController shares server modes per syncAll/reapply batch and prevents mount fan-out (#113)");
    }
  }
} finally {
  await rm(dir, { recursive: true, force: true });
}

console.log("\n" + passed + " passed, 0 failed");
console.log("ALL TOOL FILTER TESTS PASSED");
