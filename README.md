<div align="center">

# dsh-skill-mcp-panel

**在 DSH 侧边栏管理「技能」与「MCP」服务器，并附统一终端命令 `dsh-panel`**

[![npm version](https://img.shields.io/npm/v/dsh-skill-mcp-panel?color=cb3837&logo=npm&label=npm)](https://www.npmjs.com/package/dsh-skill-mcp-panel)
[![npm total downloads](https://img.shields.io/npm/dt/dsh-skill-mcp-panel?logo=npm)](https://www.npmjs.com/package/dsh-skill-mcp-panel)
[![GitHub release](https://img.shields.io/github/v/release/Fishquito7/dsh-skill-mcp-panel?color=2ea043&label=release)](https://github.com/Fishquito7/dsh-skill-mcp-panel/releases)
[![DSH](https://img.shields.io/badge/DSH-0.2.x-4c6ef5)](https://github.com/Fishquito7/dsh-skill-mcp-panel)
[![license](https://img.shields.io/badge/license-MITNC--1.0-blue.svg)](LICENSE)

[简体中文](README.md) · [English](README.en.md)

</div>

---

DSH 插件：把**技能**与 **MCP 服务器**的管理搬进 DSH Web 的主页侧边栏——点左栏的「Skill / MCP」，中央主区直接切到整页面板（不是弹窗，也不是设置页里的 tab），改完即生效。随包附带统一终端命令 `dsh-panel`：面板能做的事命令行都能做，另外多一个跨 profile 升级。

- 🗂️ **技能管理** —— 列表预览、搜索、工作区分栏与分组筛选、卡片展开查看全文、热启停 / 删除，支持 `.md` / `.zip` / 技能文件夹的添加与批量迁移
- 🔌 **MCP 服务器管理** —— 统一接管官方 `@deepseek-ai/dsh-mcp-manager`（DSH 0.2.2+）与 profile / `$DSH_HOME` 双层 `cordis.patch.yml` 中的 `@deepseek-ai/dsh-mcp-client` 服务器（含只读插件注册项），支持 Stdio / HTTP、按需加载（`on-demand`）、DSH 0.2.3 原生 OAuth、一键迁移、单服重启、测试连接与热加载
- 🧩 **整页面板** —— 与宿主内置「插件」页同一套槽位机制，点左栏即在中央主区切页，页面左上角另有「← 返回会话」
- ⌨️ **`dsh-panel` 命令行** —— `dsh-panel skill …` 与 `dsh-panel mcp …` 覆盖两个面板的全部能力
- 📦 **装上就能用** —— npm 与 Release tarball 安装的都是预构建产物

> **profile 提示**：`mcp` 子命令**必须**显式写 `--profile <name>`，且名字必须已存在——打错会被拒绝，不会新建 profile。`skill` 不按 profile 分家（技能按用户根 / 工作区存放），不需要该参数。不带 `--profile` 的 `dsh-panel update` 升级全部已安装本插件的 profile（`desktop` 由桌面应用独占，自动跳过）。

**目录**：[界面预览](#界面预览) · [安装](#安装) · [功能](#功能) · [命令行](#命令行) · [工作原理](#工作原理) · [开发](#开发) · [卸载](#卸载) · [更新日志](#更新日志) · [链接](#链接) · [License](#license)

## 界面预览

> 面板入口在主页左侧栏「插件」下方（v2.1.0 起由设置页迁移到侧边栏），点「技能」/「MCP」即在中央主区打开；两个页面左上角都有「← 返回会话」，可直接回到进面板前那个会话。

<p align="center">
  <img src="https://raw.githubusercontent.com/Fishquito7/dsh-skill-mcp-panel/main/docs/images/sidebar-entry.png" width="260" alt="DSH 主页侧边栏：插件 / Skill / MCP">
  <br><sub>入口 · 主页侧边栏中的「Skill / MCP」（v2.1.5 起两个面板合并为一行，标签固定用英文写法）</sub>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/Fishquito7/dsh-skill-mcp-panel/main/docs/images/skills-panel.png" width="1000" alt="技能面板（三栏布局）：工作区 / 分组 / 内容三栏，搜索、全部启停、显示插件技能开关与技能卡片">
  <br><sub>技能面板 · 三栏布局（工作区 / 分组 / 内容）· 搜索 / 全部启停 / 显示插件技能开关</sub>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/Fishquito7/dsh-skill-mcp-panel/main/docs/images/skills-panel-compact.png" width="1000" alt="技能面板（简洁布局）：收起左右两栏，工作区折叠成下拉、分组横排 chip、一行两个技能">
  <br><sub>技能面板 · 简洁布局（工具栏最右按钮切换）· 收起左右两栏 / 工作区折叠下拉 / 一行两个技能</sub>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/Fishquito7/dsh-skill-mcp-panel/main/docs/images/skill-groups.png" width="1000" alt="分组编辑器：新建分组、选择工作区并批量勾选成员">
  <br><sub>技能分组 · 新建 / 重命名 / 批量勾选成员</sub>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/Fishquito7/dsh-skill-mcp-panel/main/docs/images/skill-migrate.png" width="1000" alt="批量迁移技能：源工作区、多选目标工作区、复制或移动">
  <br><sub>批量迁移 · 源工作区 / 多选目标 / 复制或移动</sub>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/Fishquito7/dsh-skill-mcp-panel/main/docs/images/mcp-panel.png" width="1000" alt="MCP 面板：注册机制说明、服务器卡片、工具数量、启停、测试连接与删除">
  <br><sub>MCP 面板 · 注册机制说明 / 服务器卡片 / 工具数 / 启停 / 测试连接</sub>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/Fishquito7/dsh-skill-mcp-panel/main/docs/images/mcp-add-server.png" width="1000" alt="添加 MCP 服务器：STDIO 与 HTTP 两种调用方式">
  <br><sub>添加 MCP 服务器 · STDIO / HTTP 两种调用方式</sub>
</p>

## 安装

1. 安装本包（推荐通过 npm 安装，可在 DSH 内置「插件」页一键更新；桌面端用户在内置插件安装器里直接填 `dsh-skill-mcp-panel`）：

   **方式一：npm（推荐，支持 DSH 桌面端/Web 内置「插件」页直接更新）**

   ```bash
   dsh plugin --profile web add dsh-skill-mcp-panel
   ```

   **方式二：GitHub Release tarball**（离线或无法访问 npm 镜像时使用）

   ```bash
   dsh plugin --profile web add https://github.com/Fishquito7/dsh-skill-mcp-panel/releases/latest/download/dsh-skill-mcp-panel.tgz
   ```

   > **重要提示**：DSH 内置插件管理器仅对 npm 包（如 `dsh-skill-mcp-panel`）或固定 40 位 commit 的 Git 依赖开放界面更新按钮。若通过 `.tgz` 链接安装，桌面端「插件」页无法就地更新（再输一次同一 `.tgz` 链接也会被 pnpm 缓存跳过），需要先卸载再改用 `dsh-skill-mcp-panel` 重装；非桌面 profile（如 `web`）也可在终端用 `dsh-panel update` 按版本化 tarball 升级。需要锁定具体版本时，可改用 `download/v<版本>/dsh-skill-mcp-panel-<版本>.tgz`。
   >
   > 两种方式都安装预构建产物，无需本地构建。也可以从 Git 安装（Git 来源的依赖默认禁止运行 prepare 构建脚本；若报
   > `git-hosted plugins build on install...`，把 pnpm 在上面打印的 key 加到 profile 目录 `pnpm-workspace.yaml`
   > 的 `allowBuilds` 下再重跑）：
   >
   > ```bash
   > dsh plugin --profile web add github:Fishquito7/dsh-skill-mcp-panel
   > ```

2. 重启网关



   重启后刷新页面：左侧栏「插件」下面就是合并后的「Skill / MCP」一行——点它把中央主区切成面板，面板内部再用页签切换「技能」与「MCP」。

## 功能

面板和宿主自带的「插件」页是同一套机制：左栏一行「Skill / MCP」，点它把中央主区切过去——不是设置页的 tab，也不是弹窗。面板内用页签切换「技能」与「MCP」，并记住你上次停在哪一页；左上角「← 返回会话」随时退回进面板前的会话。

### 技能面板

- **主从双栏阅读工作台** —— 左侧通栏工作区下拉、第 2 行 `[+ 添加]` `[批量]` `[分组]` `[筛选]` 操作栏、名称/描述搜索框与清爽分组芯片；右侧直接阅读完整渲染版 `SKILL.md`（支持 Markdown 源码切换、一键复制与折叠 Frontmatter）
- **全新分组管理工作区** —— 右侧独立工作区以干净列表行一览各分组的跨工作区成员，支持直接创建空分组、原地重命名（自动保留跨工作区成员）、一键移出及展开添加当前工作区可见技能
- **筛选与批量操作** —— 「筛选与操作」菜单收拢显示插件技能开关（偏好持久化）、友好来源筛选（本地文件 / 子目录技能 / 插件自带）、整组启停与打开目录；「批量」模式支持多选迁移、启停与归组，删除支持立即撤销
- **导入工作室** —— 点「添加」或将 `.md` / `.zip` / 技能文件夹直接拖入页面即可热生效导入，采用深浅主题自适应下拉框选择目标工作区

### MCP 面板

- **主从双栏工作台** —— 左侧简洁目录（状态灯 + 服务器名 + 启停开关 + 搜索与分组 chip），右侧就地工作区提供 `配置` / `工具权限` / `YAML 配置` 三个独立页签（不再在列表里直接展开工具抽屉，也不再使用模态表单弹窗）；新建服务器支持**向导配置**与**粘贴标准 `mcpServers` JSON 一键导入**、结构化键值对编辑与**创建前测试连接**
- **统一官方托管（含 DSH 0.3.0 官方连接器双向同步）+ 顶部一键迁移** —— 在 **DSH 0.3.0+** 上直接对接官方连接器格式 `@deepseek-ai/dsh-mcp-manager/server`（经 `ctx.configEditor` + `ctx.pluginManager` 读写与启停），新建、编辑、启停、删除与 DSH 官方「连接器」页 1:1 双向同步，同时完整支持 `mcp-manager.config.servers`、第三方插件 `mcpManager.register()` 只读服与旧版 `dsh-mcp-client` 行；检测到旧版 `cordis.patch.yml` 条目或尚未同步到连接器格式的 `config.servers` 条目时，顶部自动出现一键迁移/同步按钮（失败保留原配置并自动回滚；DSH 0.2.0–0.2.3 自动兼容回退）
- **按需加载（`on-demand`）** —— 支持 DSH 0.2.3+ 的 `toolLoading: "eager" | "on-demand"` 与 `catalogDescriptionMaxLength`（默认 `eager` 不落键）
- **密钥与模板** —— `env` / `headers` 在页面与 RPC 里脱敏，编辑时留空即保留旧值；支持 `${credential:REF}` 凭据模板（自动补齐 `inject: [credentials]`）与 `${NAME}` / `!!js`（独立 `client` 行）
- **单工具禁用与 `on-demand` 收口防护** —— 支持全局 / 工作区 / 当前会话 / 子代理例外四层覆盖，被禁工具直接从模型可见 schema 中消失；对 `on-demand` 服务器自动收口到 `mcp__<server>__load_tools` 加载器边界（含冷启动 fail-closed 与显式放行覆盖），杜绝经由 `load_tools` 绕过禁用规则
- **OAuth 登录（原生 + 兼容双模式）** —— DSH 0.2.3+ 自动启用原生 OAuth（`oauth: { credentialKey, clientId?, scope? }`，manager 委托 `mcpManager.startAuthorization/cancelAuthorization/signOut`，独立 client 写入原生 `mcp-oauth-client` / `mcp-oauth-grant` 凭据记录，拦截与 `Authorization` 头冲突），并提供旧版面板 OAuth 一键迁移到原生 OAuth；旧宿主保留完整兼容模式（RFC 9728 / RFC 8414 / OIDC 发现、DCR 动态注册、PKCE + RFC 8707 `resource`、单飞轮询、可见可复制授权链接与一键取消）

### DSH 版本兼容

支持 **DSH `0.2.x`、`0.3.x` 与 `0.4.x`**（peer 声明 `^0.2.0-rc.1 || ^0.2.1-0 || ^0.2.2-0 || ^0.2.3-0 || ^0.3.0-0 || ^0.3.1-0 || ^0.3.2-0 || ^0.3.3-0 || ^0.4.0-0 || ^0.4.1-0 || ^0.4.2-0 || ^0.4.3-0`，同时覆盖 `0.2.x` / `0.3.x` / `0.4.x` 的 alpha/rc 预发布与正式版；`@deepseek-ai/cordis` 同步放宽至 `^4.0.1 || ^4.2.0-0 || ^4.2.1-0 || ^4.2.2-0 || ^4.2.3-0`）。DSH 会在安装时和 profile 启动时校验这条声明，不满足就拒绝加载并打印精确豁免命令——不会静默崩。

确需在老宿主上使用，用宿主打印的精确版本豁免：

```bash
dsh plugin --profile web allow-version dsh-skill-mcp-panel@2.3.16 --dsh-version <宿主版本> --accept-risk
```

## 命令行

统一父命令为 `dsh-panel`。

> **全局 shim**：宿主启动时会在 npm 全局 bin 目录写入 `dsh-panel`。Windows 下写三份——`dsh-panel.cmd`（CMD）、`dsh-panel.ps1`（PowerShell）、以及**无扩展名**的 `dsh-panel` sh 脚本（Git Bash / MSYS2 / Cygwin 靠它，v2.1.5 之前缺这一份，bash 里会报 `command not found`）；macOS / Linux 写一份可执行的 `dsh-panel`。三份都指向「最后启动的那个 profile」装的插件副本。

`mcp` 子命令**必须**用 `--profile <name>` 指定目标 profile，名字必须已存在（判据是
`$DSH_HOME/profiles/<name>/package.json`）。打错名字会以退出码 2 被拒绝，**不会**像 `dsh plugin`
那样顺手新建一个 profile。`skill` 子命令**不需要** `--profile`——技能按用户根 / 工作区存放，不按
profile 分家。`dsh-panel update` 不带 `--profile` 时升级全部已安装本插件的 profile。

### profile 概览

```bash
dsh-panel profiles        # 每个 profile 的已装版本 / bundles 挂载情况 / 安装 spec
```

输出的第一行是**当前 dsh-panel 入口**的路径与版本。这条信息是必要的：`dsh-panel` 是全局单例 shim，
由最后启动的那个 profile 写入（`src/global-shim.ts`），因此它与表中任何一行都没有必然关系。

### 技能子命令

```bash
dsh-panel skill --help

dsh-panel skill list                                  # 列出技能（含工作区：全局 / 工作区）
dsh-panel skill add <path>                            # 添加到全局（.md 文件、目录束或 .zip 压缩包）
dsh-panel skill add <path> --workspace D:\项目A        # 直接添加到指定工作区
dsh-panel skill scope <name> --global                 # 迁移单个技能到全局
dsh-panel skill scope <name> --workspace D:\项目A      # 迁移到指定工作区（--copy 复制）
dsh-panel skill migrate <name...|--all> --from <全局|路径> --to <全局|路径> [--copy] [--yes]
dsh-panel skill disable <name>                        # 停用
dsh-panel skill enable <name>                         # 启用
dsh-panel skill delete <name>                         # 删除（需确认）
```

技能文件**全局共享**（`~/.dsh/skills` 与 `<工作区>/.dsh/skills`），不按 profile 分家，所以
`skill` 子命令不需要 `--profile`。可选地加上它，会顺便确认该 profile 存在，并在它没把本插件
挂进 `dsh.profile.bundles` 时提醒你「这个 profile 看不到面板」。

### MCP 子命令

```bash
dsh-panel mcp list [--ids] --profile web
dsh-panel mcp add --name <serverName> --stdio --command <cmd> [--args <arg> ...] [--env KEY=VALUE ...] [--cwd <path>] [--tool-loading eager|on-demand] [--catalog-description-max-length <n>] [--layer profile|home] --profile web
dsh-panel mcp add --name <serverName> --http --url <url> [--header KEY=VALUE ...] [--tool-loading eager|on-demand] [--catalog-description-max-length <n>] [--layer profile|home] --profile web
dsh-panel mcp enable|disable <serverName> [--id <entryId>] [--layer profile|home] --profile web
dsh-panel mcp remove <serverName> [--id <entryId>] [--layer profile|home] [--yes] --profile web
dsh-panel mcp raw <serverName> [--id <entryId>] [--layer profile|home] [--set <file>] --profile web
dsh-panel mcp test <serverName> [--id <entryId>] [--layer profile|home] --profile web
```

环境变量取值直接写 `${NAME}`（保存时格式化成 `cordis.patch.yml` 的 `!!js` 表达式，由 DSH 装载时求值）；以 `!!js` 开头的值按进阶写法原样透传：

```bash
dsh-panel mcp add --name github --stdio --command npx --args -y --args @modelcontextprotocol/server-github \
  --env 'GITHUB_TOKEN=${GITHUB_TOKEN}' --profile web

dsh-panel mcp add --name web --http --url https://example.com/mcp \
  --header 'Authorization=Bearer ${MCP_TOKEN}' --profile web

# 进阶：整段 JS 表达式原样写进 !!js 标签
dsh-panel mcp add --name web2 --http --url https://example.com/mcp \
  --header 'Authorization=!!js `Bearer ${process.env.MCP_TOKEN}`' --profile web
```

```bash
dsh-panel mcp add --name github --stdio --command npx --args -y --args @modelcontextprotocol/server-github \
  --env 'GITHUB_TOKEN=!!js process.env.GITHUB_TOKEN' --profile web

dsh-panel mcp add --name web --http --url https://example.com/mcp \
  --header 'Authorization=!!js `Bearer ${process.env.MCP_TOKEN}`' --profile web
```

新建的 MCP 服务器写入目标 profile 的 `cordis.patch.yml` 受管块；已经写在文件里的每一条
`@deepseek-ai/dsh-mcp-client`（含手写行，**有没有 `id` 都行**）都能 `enable` / `disable` / `remove`，也能用
`dsh-panel mcp raw` 打印或 `--set` 替换这一条的原文。原文只能改这一条的内容，缩进和位置不能变
（受管块 `insert` 成员不能改成顶层条目），条目后面属于别的行的注释也不会被带走。网关在线时自动热加载。

同名的两条（`serverName` 重复）不能直接按名字操作：`dsh-panel mcp list --ids` 会打出每条的 `entryId`，
加上 `--id <entryId>` 就能精确操作其中一条，再用 `raw --set` 把其中一个 `serverName` 改掉即可。
文件里原本就有重名时面板不会拒绝保存，只拒绝**新增**重名。受管块由
`# >>> dsh-skill-mcp-panel:mcp:begin` / `# <<< ...end` 标记；块里**不是** MCP 的行请勿手改语义。

### 更新插件

```bash
dsh-panel update                          # 升级全部已安装本插件的 profile
dsh-panel update --yes                    # 同上，不询问
dsh-panel update --profile web            # 只更新 web
dsh-panel mcp update                      # 等价于 dsh-panel update
```

- 对比基准是**每个 profile 自己 `node_modules` 里已装的版本**，不是正在执行的那份 CLI 的版本。
- 更新**保持该 profile 原本的安装渠道**：tarball 装的仍走 tarball（换成对应版本的版本化 URL），npm 装的仍走 npm 并钉到该版本，
  Git（或来源未知）装的仍用 `github:Fishquito7/dsh-skill-mcp-panel#v<版本>`。
- 已经是最新的 profile 会被跳过，不会被重装。
- `desktop` 在旧版独立 CLI 下会由宿主拒绝管理（自动枚举时跳过、显式指定时报错），而在 **DSH 0.2.2+ 桌面端自带 CLI** 下以及面板右上角**更新按钮**均已支持直接原地升级（v2.3.16 起直装失败时自动执行卸载重装恢复并保留 `bundles` 挂载，无需手工卸载再重装）。
- 更新完成后：客户端 bundle 热更新（刷新页面即可），服务端改动需要重启对应 profile 的网关。

CLI 只扫描当前目录锚定的项目根与用户根；管理其他工作区的技能请加 `--cwd <工作区路径>`。
同名技能存在于多个作用域时，`enable`/`disable`/`delete` 需加 `--global`/`--project`/`--workspace` 指定操作哪一份。
`add` 不在此列：目标作用域内没有同名就照常添加，跨作用域同名只打印一条提示（v2.1.7）。

## 工作原理

### 技能部分

页面和 `dsh-panel skill` 命令的每次操作，最终都是对磁盘上技能文件（`SKILL.md`）的改动，DSH 自带的文件监听器立刻发现变化——所以启用/停用、增删、迁移都热生效，无需重启网关。

- 技能实体直接存放在其工作区的技能文件夹：全局 = `~/.dsh/skills`，工作区 = `<工作区>/.dsh/skills`，没有隐藏存储或联接点——卸载插件后技能仍是普通文件，照常被 DSH 发现
- 停用 = 把 `SKILL.md` 改名为 `SKILL.md.disabled`，启用 = 改回来
- 改变所属位置 = 真实地把文件复制/移动到目标位置的文件夹（先校验、失败回滚）
- 随部署附带的技能（bundled）为只读，不可停用或删除

### MCP 部分

后端按数据源分层解耦为 `ManagerSource`（通过 `ctx.settings` 与 `ctx.mcpManager` 读写 `@deepseek-ai/dsh-mcp-manager`）、`ClientSource`（读写 Profile 层与 `$DSH_HOME/cordis.patch.yml` 全局层的 `@deepseek-ai/dsh-mcp-client` 行）和 `McpOAuthService`（统一处理原生 manager OAuth、原生 client 凭据库 OAuth 与兼容模式 loopback OAuth），由 `McpManagerGateway` 编排并对外暴露 `skillMcpPanel` RPC。

OAuth 发现按「RFC 9728 路径形态 PRM → 根 PRM → RFC 8414 插入式 AS → 根 AS → OIDC → 旧行为兜底」的顺序尝试，带路径的端点共 8 个候选（只有 origin 时去重为 3 个）；支持从 `401 WWW-Authenticate` 响应头同时提取 `resource_metadata` 与 `scope`，命中 PRM 后再用声明的 issuer 精确校验 AS 元数据。授权 URL 与 token 请求都带 RFC 8707 的 `resource`，轮询采用单飞锁避免重复兑换授权码，DCR 在本地回调端口变化时自动重新注册并持久化 `client_secret`。失败时错误会列出已尝试的 URL 与每条的原因（404 / 超时 / issuer 不匹配），不再是笼统的「没有暴露发现文档」。

## 开发

源码为 TypeScript，位于 `src/`；编译产物 `lib/*.js` 随仓库一起提交（保证 Git 直装可用）。
改完源码后运行 `pnpm build`：`tsc` 编译到 `lib/` 并剥离浏览器束的多余模块标记。
发布时 `npm pack` 会通过 prepack 自动重新构建，无需手工编译。

## 卸载

```bash
dsh plugin --profile web remove dsh-skill-mcp-panel
```

## 更新日志

只列**会改变使用方式**的版本要点；完整改动见 [Releases](https://github.com/Fishquito7/dsh-skill-mcp-panel/releases)。

- **v2.4.4** —— **兼容 DSH `0.4.x`（`0.4.0-alpha.1`）+ 侧栏图标改用内联 SVG**：
  - **DSH `0.4.x` 版本声明对齐**：`@deepseek-ai/dsh` 与 `@deepseek-ai/dsh-typert-protocol` 的 peer 范围追加 `^0.4.0-0 || ^0.4.1-0 || ^0.4.2-0 || ^0.4.3-0`（上界保持 `<0.5.0-0`），同步将 `@deepseek-ai/cordis` 放宽至 `^4.0.1 || ^4.2.0-0 || ^4.2.1-0 || ^4.2.2-0 || ^4.2.3-0`，在严格 pnpm semver 与 DSH 兼容闸门下完整覆盖 `0.4.0-alpha.1`、`cordis@4.2.2-alpha.3` 及后续 `0.4.x` 预发布与正式版。
  - **侧栏 Skill / MCP 图标改用内联 SVG（PR [#116](https://github.com/Fishquito7/dsh-skill-mcp-panel/pull/116)，感谢 [@Rim-World](https://github.com/Rim-World)）**：`PanelGlyph` 由 CSS `mask` `<span>` 改为与宿主一致的内联 `<svg viewBox="0 0 48 48">`（三条 `<path>` 与随包 `assets/skill-mcp-icon.svg` 严格一致），移除旧蒙版样式，恢复与其他官方/社区侧栏入口的尺寸、文字对齐、侧栏编辑弹窗图标复用及主题悬停旋转动效。
- **v2.4.3** —— **修复 dshmarket 挂载报 `.dsh-market\cordis.patch.yml ENOENT`（`#114`）+ 优化新建会话 `tools/change → syncAll` 卡顿（`#113`）**：
  - **Profile `cordis.patch.yml` 定位与空文件容错（#114，感谢 [@ViCrack](https://github.com/ViCrack) 反馈与定位）**：`ClientSource.profilePatchPath()` 优先读取宿主 `profileContext.patchPath` → `configEditor.documentPath` → `profileContext.dir`，不再被 `dshmarket` 通过 `.dsh-market/hot-1.yml` overlay 挂载时的 `ctx.baseUrl` 带偏；尚未创建 `cordis.patch.yml`（`ENOENT`）的干净 Profile 按空配置层处理而非报错，同时 YAML 损坏等非 `ENOENT` 错误仍正常告警。
  - **新建会话与 `tools/change` 同步性能大幅优化（#113，感谢 [@caiqy](https://github.com/caiqy) 详尽的 CPU Profile 分析与复测建议）**：`ToolFilterController` 在单轮 `syncAll()` / `reapply()` 内跨全部已挂载 Agent 共享一次服务器加载模式快照（不跨事件缓存，解析抛错不缓存），并在自身 `restrict()` / `undo()` / 挂载期间置位重入守卫消除新会话挂载时的反向扇出重刷；`ManagerSource.serverLoadingMap()` 新增纯内存快路径（优先读 `configEditor.entries()`、`mcpManager.entries()` 与 `loader.entries()`），避免在同步热路径中触发 `configEditor.configuration()` 与 `settings.describe()` 的全盘 YAML 解析与深拷贝。
- **v2.4.2** —— **同步 DSH `0.3.0` 官方连接器（`#110`）+ 修复 `0.3.0` 工具注册表与 `on-demand` 识别（`#111`）**：
  - **官方连接器 `@deepseek-ai/dsh-mcp-manager/server` 双向同步（#110）**：完整识别并管理 DSH `0.3.0+` 官方连接器写入的 `@deepseek-ai/dsh-mcp-manager/server` 行（含已停用、启动失败与 bundle/全局层继承行，且不再在插件只读区重复出现）；在 DSH `0.3.0+` 宿主下新建 MCP 默认写入官方连接器行格式（`id: mcp-server-<name>`，不含 `enabled`），与官方「连接器」页完全互通；支持将旧版 `dsh-mcp-client` 行与 `config.servers` 条目一键迁移/同步为官方连接器行（失败自动回滚不丢配置）；离线 CLI `dsh-panel mcp list` 同步支持展示连接器行。
  - **DSH `0.3.0` `ctx.tools.getAll()` 兼容修复（#111）**：适配 DSH `0.3.0` 移除 `ctx.tools.view()` / `ctx.tools.schemas()` 的接口变更，修复 `on-demand` 工具加载模式误显示为 Eager、工具数/「工具权限」页签为空以及 `ToolFilterController` 在 `0.3.0` 上失效的问题（`0.3.0+` 支持冷启动即刻 fail-closed 限制 `load_tools`）。
- **v2.4.1** —— **兼容 DSH `0.3.x`**（感谢 [@universe-st](https://github.com/universe-st) 在 PR [#109](https://github.com/Fishquito7/dsh-skill-mcp-panel/pull/109) 中的贡献）：`@deepseek-ai/dsh` 与 `@deepseek-ai/dsh-typert-protocol` 的 peer 范围追加 `^0.3.0-0 || ^0.3.1-0 || ^0.3.2-0 || ^0.3.3-0`（在严格 semver 与 DSH `includePrerelease` 下同时覆盖 `0.3.0-rc.1`、后续 `0.3.x` 预发布与正式版，上界保持 `<0.4.0-0`）。DSH `0.3.0-rc.1` 起旧上界 `<0.3.0-0` 会拒绝整行加载（插件页显示「与当前 DSH 版本不兼容」），本版只放宽声明，未改动任何运行时逻辑；`0.3.0` 相对 `0.2.3` 的破坏性变更是移除实验性 `client-ui-rewind`（本插件未使用），`mcp-manager` / `mcp-client` / `typert-protocol` / `skill-filesystem` 四个依赖包在 `0.3.0-rc.1` 中均保留且接口未变。
- **v2.4.0** —— **MCP 与技能双面板彻底重构 + 官方 `dsh-mcp-manager` 统一托管 + DSH `0.2.3` 全系兼容**（感谢 [@soul-cat](https://github.com/soul-cat) 在 PR [#100](https://github.com/Fishquito7/dsh-skill-mcp-panel/pull/100) 中的贡献）：
  - **MCP 后端与托管统一（#106 / #104 / #102 / #105 / #84）**：全面接入 DSH 0.2.2+ 官方 `@deepseek-ai/dsh-mcp-manager`（通过 `ctx.settings` 读写 `config.servers`、实时状态、`probe()` 探测与单服热重启，展示插件只读注册项）；新建 MCP 统一由官方 manager 托管，若检测到 profile 或 `$DSH_HOME` 的 `cordis.patch.yml` 仍有旧版 `dsh-mcp-client` 行，顶部自动出现**「一键迁移到官方托管」**按钮；完整支持 DSH 0.2.3 按需加载（`toolLoading: "on-demand"` + `catalogDescriptionMaxLength`）与原生 OAuth（支持一键从旧 OAuth 升级及三步授权进度与取消）；`tool-filter` 针对 `on-demand` 服务器收口到 `mcp__<server>__load_tools` 加载器边界防绕过；同时支持读取与管理 `$DSH_HOME/cordis.patch.yml` 全局层配置。
  - **MCP 前端重构为「主从双栏工作台」**：左侧简洁目录（状态灯 + 服务器名 + 启停开关 + 搜索与分组芯片），右侧独立 `配置` / `工具权限` / `YAML 配置` 三个页签（彻底移除旧卡片内联展开抽屉、模态表单与「原文」字样）；新建工作台支持粘贴标准 `mcpServers` JSON 一键导入、结构化 KV 编辑器与创建前测试连接。
  - **技能前端重构为「主从阅读工作台 + 全新分组管理」**：左侧第 1 行通栏工作区下拉、第 2 行 `[+ 添加]` `[批量]` `[分组]` `[筛选]`、第 3 行搜索与清爽分组条；右侧直接阅读渲染版 `SKILL.md` / Markdown 源码与折叠 Frontmatter；移除旧 `GroupDialog` 弹窗，重做右侧「分组管理」干净列表行工作区（支持空分组创建、原地重命名保留跨工作区成员、仅面向当前工作区即点即加）；全部原生 `<select>` 替换为深浅主题自适应下拉框；修复跨工作区分组在首页不可见问题。
  - **DSH `0.2.3-alpha` / `0.2.3-rc` 依赖兼容修复（#107）**：放宽 `peerDependencies` 中 `@deepseek-ai/dsh`、`@deepseek-ai/dsh-typert-protocol`（`^0.2.0-rc.1 || ^0.2.1-0 || ^0.2.2-0 || ^0.2.3-0`）与 `@deepseek-ai/cordis`（`^4.0.1 || ^4.2.0-0`），解决严格 semver 下 pnpm 匹配不到 `0.2.3-alpha` 导致协议包错版本的问题。
- **v2.3.16** —— **更新闭环与 MCP / 技能 / OAuth 全面增强**：
  - **更新自愈与顶部更新按钮（#96）**：面板顶部右上角常驻更新按钮（替代原被动横幅），点击即可检查并在面板内一键原地升级；统一更新执行器（`updater.ts`）修复 npm semver range（`^` / `~` / 精确版本）误走 Git 渠道的问题、自动识别 DSH 0.2.2+ 桌面端自带 CLI（支持 `desktop` profile，提供 `--channel` / `--force` / `-y`），直接 `add` 失败时自动 `remove` + `add` 并保留 `dsh.profile.bundles` 挂载（npm 受 `minimum-release-age` 阻塞时回退 GitHub Release `.tgz`），GitHub API 限流时自动回退 npm registry 查询最新版。
  - **MCP 分组与分层工具过滤（#55 / #91 / #92 / #99 第一阶段）**：新增 MCP 逻辑分组（`mcp-groups.json`，不修改 `cordis.patch.yml`）；`tool-filter.json` 按激活 DSH profile 隔离持久化并一次迁移旧配置，支持全局 / 工作区 / 当前会话（纯内存） / 子代理例外四层作用域；工具清单直接展示每个工具的描述与模型可见数量。
  - **OAuth 主动自动刷新与弹窗闭环（#80）**：新增到期前主动自动刷新调度器 `OAuthRefreshScheduler`（持久轮换 `refresh_token` 并热更新请求头，错误脱敏）、支持 `WWW-Authenticate` `resource_metadata` 发现；OAuth 登录 / 重认证 / 刷新 / 断开移入服务器添加/编辑弹窗内一次完成，首页卡片精简并保留「需重新认证」跳转徽章。
  - **技能分组、拖拽与插件只读保护（#83 / #78 / #76 / #90）**：保留工具栏「新建分组」图标并让中栏底部「＋ 新建分组」直接打开完整分组编辑器；支持中栏分组行内联开关全组、批量栏「分组…」快速增删成员，以及将技能卡片直接拖拽进中栏分组或左轨工作区；所有插件自带技能（含 `source: "custom"` 等包内技能）统一只读展示并由前后端双重拦截修改与删除。
  - **凭证模板与符号链接 CLI 修复（#93 / #94 / #95）**：MCP 表单保留 `inject` 等条目级扩展字段与原始 `${credential:REF}` 模板并自动开启 `expandTemplates`；面板「测试连接」与 `dsh-panel mcp test` 支持解析 `${credential:REF}` 并在报错信息中脱敏；`dsh-panel` 通过 `.bin` 符号链接 / Windows junction 执行时正确解析真实入口。
- **v2.3.12** —— **修「关掉 MCP 之后卡片信息全丢、再开报『启用参数无效』」**（严重回归，感谢用户反馈）：启停接口的返回是信封 `{ server, reconciled }`，前端却把它当成卡片本身塞回了列表槽位，于是**这张卡的名字、传输方式、命令/地址、工具数全部变空**；再点开关时发出去的 `serverName` 已经是 `undefined`，宿主自然只回一句「启用参数无效」。现在只取信封里的 `server` 替换卡片（取不到就退回「原卡片 + 开关状态」），并且加了道闸：任何动作发现卡片身份已坏，就刷新列表自愈，**绝不把 `undefined` 发给宿主**。顺带说明：文件是干净的，`cordis.patch.yml` 里的配置一直在——坏的只是界面里的那张卡，刷新面板即可。
- **v2.3.11** —— **修「启停 MCP 之后主区整片黑」**（PR [#87](https://github.com/Fishquito7/dsh-skill-mcp-panel/pull/87)，感谢 [@gezi-wen](https://github.com/gezi-wen)）：卡片里的守卫写成 `oauthNotice?.serverName === server.serverName`，当两边都是 `undefined` 时相等成立，于是进分支去读 `null.ok` → 抛 TypeError → 宿主把整个 `main` 槽位当一棵树卸载，主区全黑、连「返回会话」都点不到（`Ctrl+R` 也救不回来）。现在两处守卫改成显式判空，「测试连接」拿到 `null` 信封时归一化成 `{ ok: false, error: "empty result" }`。另外加了**单卡兜底**：任意一张卡片渲染期间出错，只把这一张换成写着原因的「渲染失败」卡（含原始错误信息，方便反馈），其它卡片和页面外壳照常可用——同样的数据最多显示难看，不再整片黑。
- **v2.3.10** —— **兼容 DSH 0.2.2**（#85 / #81）：`@deepseek-ai/dsh-typert-protocol` 从 dependencies 挪进 peerDependencies——预发布版的范围写法（`^0.2.0-rc.1 || ^0.2.1-rc.1`，乃至 issue 里建议的 `>=0.2.0-rc.1 <0.3.0-0`）在 semver 下都匹配不到下一条 patch 线的预发布包，于是 profile 里被装进第二份协议包（0.2.1 线）与宿主 0.2.2 混版本，对版本一致性敏感的插件（例如 multi-root-workspace）会直接拒绝加载；现在协议包由宿主提供，安装树里不再有第二份。同时把面板注册的宿主服务从 `mcpManager` 改名为 `skillMcpPanel`，不再与 DSH 0.2.2 内置的 `@deepseek-ai/dsh-mcp-manager` 抢同一个服务名（#81）。易用性：**添加技能菜单、分组编辑器、批量迁移、MCP 表单与原文编辑**现在点遮罩空白处或按 Esc 都会关闭（#82）；技能搜索同时匹配**描述**（#79）；MCP 卡片里可按工具名/描述筛选工具并一键全选/全不选（#77），**MCP 页顶栏新增服务器搜索**（按服务器名 / 地址 / 命令 / 头名 / 环境变量名筛卡片）
- **v2.3.7** —— **窄屏适配**（#71，感谢 @2532316972 的截图反馈）：窗口或面板宽度小于 **820px** 时自动切到简洁布局，不再出现三栏把主区挤成一列图标、内容右侧被裁掉、连布局开关都被推出屏幕外的情况。自动切换只影响显示：不覆盖你手动选的布局、不写浏览器里的偏好，拉宽后回到你选的那套；窄屏下那枚「三栏 / 简洁」开关直接不显示，避免点了又被宽度压回来。判据同时看**视口宽度**和**面板自身宽度**——面板挂在宿主主区里，窗口宽 ≠ 面板宽，左侧会话栏占掉一截时按面板自身宽度算。MCP 页在窄屏下也改单列（卡片、表单），工具栏允许换行
- **v2.3.6** —— MCP 页接管 `cordis.patch.yml` 里的**全部** `@deepseek-ai/dsh-mcp-client` 行（#67 / PR #70）：启停、表单编辑、删除、OAuth 不再区分受管块和 `panel-mcp-*`。表单继续管常规字段，并保留还没建模的键（例如 `maxInstructionBytes`）以及已有的 `disabled`；卡片上的 **原文**（CLI：`dsh-panel mcp raw`）按字节改这一条。已有配置不用迁移，非 MCP 的外来行仍按 ADR-0003 原样保留。合并后实测又补了几处：**没有 `id` 的手写行也能启停**（按这一行自己的缩进插 `disabled`，表单保存也不会给它补 id）；`!!js` 的 `disabled` 由宿主求值，卡片标「由表达式控制」并禁用开关，不再给一个点了必然报错的开关；删掉受管块最后一行时 begin/end 标记会成对收掉、块外内容不再被卷进去；条目后面的注释不会被表单保存或删除吞掉；CRLF 文件不再被掺进 LF 行；**重复 `id` / 重复 `serverName` 不再改错行**——所有操作按 `serverName` + `entryId` 双键定位，CLI 新增 `--id <entryId>` 与 `list --ids`，重名文件可以用原文逐条改回来，面板只拒绝**新增**重名；原文编辑不许改缩进/位置（`insert` 成员不能变顶层条目）。OAuth 发现顺序（PR #72）改成 RFC 9728 路径形式优先、PRM 声明的 `resource` 同源才采用，PRM 驱动的 issuer 必须精确匹配；见 ADR-0007
- **v2.3.5** —— 修 **禁用任一 MCP 工具后宿主卡死（#59 / #62）**。根因在我们自己的监听器：宿主的 `ScopedLayers.effect()` 在限制生效后**和撤销时**都会同步广播 `tools/change`，而插件既监听这个事件、又在回调里 `undo()` / `restrict()`，等于自己触发自己——同步无限递归，爆栈抛出的 `RangeError` 又被空 `catch` 吞掉，进程不崩、只是主线程持续 100% 烧 CPU。用宿主真实的 `@deepseek-ai/dsh-scope` 复现：一次事件放大成 **887 次 `restrict` / 1774 次 `view` / 递归 458 层**。现在 `tools/change` 只由控制器统一监听并带重入守卫，每个插件的 `sync()` 只在**禁用集合真的变化**时才撤销重施（集合没变就只多一次 `view`），挂载途中的 agent 用 `mounting` 挡住；原本静默的 `catch` 全部接上 logger，这类故障以后至少留得下日志；顺便修了同一 issue 里「显示插件技能」复选框不记忆的问题（现在勾选状态记在浏览器里）
- **v2.3.4** —— 修「打开目录」只弹出「文档」的那个 bug（2.3.3 的回归）。Windows 的 `explorer.exe` 不认正斜杠：面板把技能根路径规范化成了 `C:/Users/.../.dsh/skills`，explorer 收到这种参数会当成无效目标、默默打开自己的默认位置，于是点哪个工作区都只看到「文档」。现在宿主先把路径换成本机分隔符再交给系统，提示条里显示的也是同一份路径，复制出来直接能粘进资源管理器；顺手修了两个边界：盘符根 `C:/` 不再被裁成 `C:`，末尾多余的 `\` 会收敛掉。界面预览换成新版截图（三栏 / 简洁两种布局各一张）
- **v2.3.3** —— 技能页新增 **「三栏 / 简洁」布局开关**（#50）：简洁模式收起左右两栏，工作区变成折叠式下拉、分组变成横排 chip，技能一行两个，想回到旧版那种清爽的单栏就点工具栏最右那个按钮（选择记在浏览器里）。MCP 页那条「受管块里有外来行」的提醒现在能真正解决：**[移出受管块]** 把不属于面板的行原样搬到标记之外（语义不变），**[查看机制]** 说明它为什么会在块里、留在块里为什么没有影响；**「打开目录」修好了，而且真的会弹出资源管理器**（宿主侧调用系统文件管理器；技能根还不存在时会先建出来）。侧栏入口标签改为 `Skill / MCP`。另合并两条社区 PR：`@deepseek-ai/cordis` 移到 peerDependencies（dshmarket 不再报 shared-host-package-dependency）、落在受管块外的面板行标成「受管块外」
- **v2.3.1** —— 修 **#51：单工具禁用面板点不开**（报 `remote[method] is not a function`）。原因很直给：浏览器束里另有一份 Remote 方法清单，客户端只认清单里挂过的方法，而 2.2.0 加 `listTools` / `getToolFilter` / `setToolFilter` 与 OAuth 三连时只补了宿主侧清单、漏了浏览器束那份，于是点「工具」按钮必然抛错；卡片上的 **OAuth 登录 / 断开** 按钮也是同一个病因，这次一并修好。新增 `test-client-contribution.mjs` 守两份清单双向全量比对，杜绝再漏
- **v2.3.0** —— **只支持 DSH `0.2.x`**（peer 改为 `>=0.2.0-rc.1 <0.3.0-0`，0.1.x 的历史兼容分支全部删除：图标不再回退像素后缀旧名、strict codec 去掉 `schema` 字段）；适配 DSH `0.2.1`：协议依赖钉到 `@deepseek-ai/dsh-typert-protocol@^0.2.1-rc.1` 并显式带上它的 peer `@deepseek-ai/cordis`（此前 `^0.1.0-rc.6` 会在 profile 里装出旧协议，宿主 0.2.1 判「strict definition withdrawn」→ 技能页与 MCP 页全挂；peer 缺 `cordis` 时连导入都会失败，见 Issue #48）；`dsh-home-paths` / `dsh-subprocess` 里我们只用到的两个纯函数已内联，不再拖它们的 peer 链；MCP 卡片新增 **OAuth 登录 / 重新登录 / 断开** 按钮（`--disconnect` 同款能力搬进面板，轮询式，不再只能用 CLI）
- **v2.2.0** —— 前端按新设计稿重构（三栏：工作区 / 分组 / 内容；批量选择 + 迁移；删除可撤销）；修 **#46 受管块改写外来行**（会连带把 dsh-market 的更新全部回滚，见 ADR-0003）；MCP 新增**单工具禁用**（真省上下文，见 ADR-0005）与 **OAuth 登录**（`dsh-panel mcp oauth`）；技能页新增**按来源分组**与工作区栏（#42：工作区全列出、放不下就滚动）；`dsh-panel skill add` 的同名判定收窄到目标作用域（ADR-0002）

- **v2.1.7** —— 「添加技能」的冲突判定收窄到**目标作用域内**：以前只要这台机器上任何地方（别的 profile、别的工作区、全局根）存在同名技能就拒绝添加，现在只有目标作用域里已有同名才跳过；跨作用域同名照常落盘并回报一条提示（`dsh-panel skill add` 同步）。理由见 ADR-0002：DSH 的重名由注册表按根优先级裁决，工作区发现根按会话 cwd 解析，别的工作区根本不在本会话的发现链上，且面板的行级操作本就按（名称 + 作用域）定位

- **v2.1.6** —— 修好「添加技能」：文件夹选择器不再丢掉被选中文件夹自己的名字（此前直接选中任何合法技能包都会被误报「缺少顶层 SKILL.md」）；三个入口（单文件 / 文件夹·zip / 拖放）统一按同一套规则识别——选中范围内直接有 `SKILL.md` 就是一个**技能包**（顶层平铺的依赖 `.md` 与 `references/`、`scripts/` 都是载荷，不再被当成技能逐个校验），否则递归发现其中的技能并**拍平到技能根第一层**，于是「含多个技能的文件夹」也能一次导入（`.zip` 同理）；不合法 / 重名 / 冲突的逐条跳过并回报，一个都没成功才整体报错。`dsh-panel skill add` 与面板行为一致
- **v2.1.5** —— 侧栏「技能」「MCP」合并成一行「Skill / MCP」（换用新的合并入口图标）+ 面板内页签（记住上次停留）；新增「显示插件技能」开关；MCP 环境变量支持 `${NAME}` 直觉写法（面板/CLI 自动格式化成 `!!js`，读回来仍是 `${NAME}`，不再被写坏成字面量）、MCP 页新增「注册机制」说明按钮，并为空字段补灰字示例；Windows 补上无扩展名的 bash shim；`dsh-panel update` 保持各 profile 原本的安装渠道（tarball / npm / Git），README 安装指引改用无版本号的稳定 tarball 链接
- **v2.1.3** —— 适配 DSH `0.2.0`（peer 上界抬到 `<0.3.0-0`，否则宿主会在 profile 启动时禁用整行）；MCP 表单里非法的服务器名不再只报一句网关「天书」
- **v2.1.2** —— `mcp` 子命令必须显式 `--profile`，错名一律拒绝且不会新建 profile；`dsh-panel update` 不带 `--profile` 时升级全部 profile；新增 `dsh-panel profiles`
- **v2.1.1** —— 适配 DSH `0.1.7` 重命名的图标导出，技能页不再一片空白
- **v2.1.0** —— 面板从设置页迁移到主页侧边栏，每个面板带「← 返回会话」
- **v2.0.0** —— MCP 面板上线

## 链接

- npm 包：[dsh-skill-mcp-panel](https://www.npmjs.com/package/dsh-skill-mcp-panel)
- 版本发布：[Releases](https://github.com/Fishquito7/dsh-skill-mcp-panel/releases)
- 问题反馈：[Issues](https://github.com/Fishquito7/dsh-skill-mcp-panel/issues)
- 英文文档：[README.en.md](README.en.md)

## License

[MITNC-1.0](LICENSE) (`LicenseRef-MITNC-1.0`)
