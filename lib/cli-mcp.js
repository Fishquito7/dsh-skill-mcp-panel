/**
 * dsh-panel mcp —— MCP 服务器管理子命令。
 *
 * 与 Web 端共用 profile cordis.patch.yml、$DSH_HOME/cordis.patch.yml 全局层（Issue #84）
 * 与 mcp 模型（含 toolLoading / catalogDescriptionMaxLength，Issue #102）；CLI 写盘后，
 * 运行中的网关由 DSH watchUserPatches 热加载，无需重启。
 *
 * --profile 是必填的：MCP 配置本来就是按 profile 存的，默认成 web 会让人在
 * 别的 profile 里改配置却写进了 web。名字必须已存在，否则拒绝（dsh plugin
 * 会拿错名新建 profile，本命令不允许这种副作用）。
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { resolveDshHome } from "./host-paths.js";
import { authorizationHeader, buildAuthorizationUrl, createPkce, discoverMetadataDetailed, discoveryFailureMessage, exchangeCode, loadOAuthStore, normalizeServerUrl, registerClient, removeOAuthRecord, saveOAuthRecord, startLoopbackServer } from "./oauth.js";
import { MCP_MANAGER_SERVER_PLUGIN_NAME, MCP_PLUGIN_NAME, listManagerPatchServers, listManagerServerPatchRows, readMcpEntryText, removeMcpEntry, replaceMcpEntryText, replaceMcpEntryWithRow, setEntryDisabled, writeFileAtomic, writeManagedRows } from "./patch-editor.js";
import { MIN_CATALOG_DESCRIPTION_MAX_LENGTH, SERVER_NAME_RE, inputFromPatchRow, mcpServerInputSchema, normalizeOAuthConfig, parseWireScalar, patchRowToView, rowEnabled, serverNameOfRow, toPatchRow } from "./mcp/model.js";
import { locatorOfRow, readPatchRows, resolvePatchRow } from "./mcp/rows.js";
import { probeMcpServer } from "./mcp/probe.js";
import { runSkillCli } from "./cli-skill.js";
import { ProfileError, knownProfileList, requireProfile } from "./profiles.js";
function profilePatchPath(profile) {
    return join(resolveDshHome(), "profiles", profile, "cordis.patch.yml");
}
function homePatchPath() {
    return join(resolveDshHome(), "cordis.patch.yml");
}
function sameFile(a, b) {
    const ra = resolve(a);
    const rb = resolve(b);
    return process.platform === "win32" ? ra.toLowerCase() === rb.toLowerCase() : ra === rb;
}
function rowServerName(row) {
    return serverNameOfRow(row);
}
async function readRows(profile) {
    const path = profilePatchPath(profile);
    try {
        return await readPatchRows(path);
    }
    catch (error) {
        if (error?.code === "ENOENT") {
            return {
                path,
                raw: "",
                managed: [],
                all: [],
                foreign: { entries: [] }
            };
        }
        throw error;
    }
}
async function readHomeRowsIfPresent(profile) {
    const hPath = homePatchPath();
    if (sameFile(hPath, profilePatchPath(profile)) || !existsSync(hPath))
        return undefined;
    try {
        return await readPatchRows(hPath);
    }
    catch (error) {
        return {
            path: hPath,
            raw: "",
            managed: [],
            all: [],
            foreign: { entries: [] },
            error: error instanceof Error ? error.message : String(error)
        };
    }
}
async function resolveLayerTarget(profile, ref) {
    if (ref.layer === "home") {
        const home = await readHomeRowsIfPresent(profile);
        if (home === undefined)
            throw new Error("未找到全局层 $DSH_HOME/cordis.patch.yml");
        if ("error" in home && home.error !== undefined)
            throw new Error("读取全局层失败：" + home.error);
        return { ...home, row: resolvePatchRow(home.all, { serverName: ref.serverName, entryId: ref.entryId }, "cli"), layer: "home" };
    }
    const prof = await readRows(profile);
    if (ref.layer === "profile") {
        return { ...prof, row: resolvePatchRow(prof.all, { serverName: ref.serverName, entryId: ref.entryId }, "cli"), layer: "profile" };
    }
    try {
        return { ...prof, row: resolvePatchRow(prof.all, { serverName: ref.serverName, entryId: ref.entryId }, "cli"), layer: "profile" };
    }
    catch (profError) {
        const home = await readHomeRowsIfPresent(profile);
        if (home !== undefined && !("error" in home) && home.all.length > 0) {
            try {
                return { ...home, row: resolvePatchRow(home.all, { serverName: ref.serverName, entryId: ref.entryId }, "cli"), layer: "home" };
            }
            catch {
                // fall through to profile error
            }
        }
        throw profError;
    }
}
function locatorOf(row) {
    return locatorOfRow(row);
}
/** 受管块里的非 MCP 外来行提示（这些行面板仍不改写，但必须让用户看见）。 */
function describeForeign(foreign) {
    const others = foreign.entries.filter((entry) => entry.name !== MCP_PLUGIN_NAME && entry.name !== MCP_MANAGER_SERVER_PLUGIN_NAME);
    if (others.length === 0)
        return undefined;
    return "受管块内还有 " + others.length + " 条不属于 MCP 的行（" + others.map((entry) => entry.id ?? entry.name ?? "?").join("、") + "），面板不会改动它们";
}
function usage() {
    console.log([
        "用法:",
        "  dsh-panel mcp list --profile <name> [--ids]",
        "  dsh-panel mcp add --name <serverName> --stdio --command <cmd> [--args <arg> ...] [--env KEY=VALUE ...] [--cwd <path>] [--expand-templates] [--tool-loading eager|on-demand] [--catalog-description-max-length <n>] --profile <name>",
        "  dsh-panel mcp add --name <serverName> --http --url <url> [--header KEY=VALUE ...] [--expand-templates] [--tool-loading eager|on-demand] [--catalog-description-max-length <n>] --profile <name>",
        "  dsh-panel mcp remove <serverName> [--id <entryId>] [--layer profile|home] [--yes] --profile <name>",
        "  dsh-panel mcp enable <serverName> [--id <entryId>] [--layer profile|home] --profile <name>",
        "  dsh-panel mcp disable <serverName> [--id <entryId>] [--layer profile|home] --profile <name>",
        "  dsh-panel mcp raw <serverName> [--id <entryId>] [--layer profile|home] --profile <name>            打印这一条的原文 YAML",
        "  dsh-panel mcp raw <serverName> [--id <entryId>] [--layer profile|home] --profile <name> --set <file>   用文件内容替换这一条",
        "  dsh-panel mcp test <serverName> [--id <entryId>] [--layer profile|home] --profile <name>",
        "  dsh-panel mcp oauth <serverName> [--layer profile|home] --profile <name> [--scope \"a b\"] [--client-id ID] [--timeout <秒>] [--no-open]",
        "        给 streamable-http 的服务器做一次 OAuth 登录（授权码 + PKCE，回调落在本机 127.0.0.1）",
        "  dsh-panel mcp oauth <serverName> [--layer profile|home] --profile <name> --disconnect   断开登录并清掉本地令牌",
        "  dsh-panel mcp update [--yes] [--profile <name>]      等价于 dsh-panel update",
        "",
        "公共参数:",
        "  --profile <name>                    目标 profile，必须已存在；除 update 外必填",
        "                                      名字打错会被拒绝，绝不会新建 profile",
        "  --layer profile|home                指定操作 profile 层还是 $DSH_HOME 全局层（默认自动定位）",
        "",
        "说明: 文件里每一条 @deepseek-ai/dsh-mcp-client 都能启停、删除、用原文改；",
        "同时支持展示 $DSH_HOME/cordis.patch.yml 全局层与 dsh-mcp-manager 离线条目。",
        "没有 id 的手写行也能启停（面板按这一条自己的缩进插 disabled）。",
        "--id <entryId> 用于 serverName 重复时精确指定某一行（list --ids 能看到 entryId）。",
        "新建的服务器仍追加到受管块。网关在线时自动热加载。",
        "密钥参数可通过 --env/--header 重复传入；已配置密钥在编辑表单中留空保持不变。",
        "",
        "环境变量: 值里写 ${NAME} 即读取环境变量 NAME（保存时格式化为 cordis.patch.yml",
        "里的 !!js 表达式，由 DSH 装载时求值）。以 !!js 开头的值按进阶写法原样透传：",
        "  --env 'GITHUB_TOKEN=${GITHUB_TOKEN}'",
        "  --header 'Authorization=Bearer ${MCP_TOKEN}'",
        "  --header 'Authorization=!!js `Bearer ${process.env.MCP_TOKEN}`'"
    ].join("\n"));
}
async function confirm(question) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await new Promise((resolvePromise) => {
        rl.question(question, (value) => {
            rl.close();
            resolvePromise(value.trim().toLowerCase());
        });
    });
    return answer === "y" || answer === "yes";
}
function parsePairs(values) {
    const out = {};
    for (const value of values) {
        const index = value.indexOf("=");
        if (index <= 0)
            throw new Error("KEY=VALUE 格式无效：" + value);
        const key = value.slice(0, index).trim();
        if (key === "")
            throw new Error("KEY=VALUE 的 key 不能为空：" + value);
        // 值以 "!!js " 开头即写进 cordis.patch.yml 的 !!js 标签，由宿主装载时求值。
        out[key] = parseWireScalar(value.slice(index + 1));
    }
    return out;
}
async function buildInputFromArgs(args) {
    const flags = { profile: undefined, layer: "profile", args: [], env: [], headers: [] };
    const positional = [];
    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        if (arg === "--profile") {
            i += 1;
            if (i >= args.length)
                throw new Error("--profile 需要一个配置名参数");
            flags.profile = args[i];
        }
        else if (arg === "--layer") {
            i += 1;
            if (i >= args.length || (args[i] !== "profile" && args[i] !== "home")) {
                throw new Error("--layer 只支持 profile 或 home");
            }
            flags.layer = args[i];
        }
        else if (arg === "--name") {
            i += 1;
            if (i >= args.length)
                throw new Error("--name 需要一个 serverName 参数");
            flags.name = args[i];
        }
        else if (arg === "--stdio")
            flags.stdio = true;
        else if (arg === "--http")
            flags.http = true;
        else if (arg === "--command") {
            i += 1;
            if (i >= args.length)
                throw new Error("--command 需要一个参数");
            flags.command = args[i];
        }
        else if (arg === "--url") {
            i += 1;
            if (i >= args.length)
                throw new Error("--url 需要一个参数");
            flags.url = args[i];
        }
        else if (arg === "--cwd") {
            i += 1;
            if (i >= args.length)
                throw new Error("--cwd 需要一个路径参数");
            flags.cwd = args[i];
        }
        else if (arg === "--args") {
            i += 1;
            if (i >= args.length)
                throw new Error("--args 需要一个参数");
            flags.args.push(args[i]);
        }
        else if (arg === "--env") {
            i += 1;
            if (i >= args.length)
                throw new Error("--env 需要一个 KEY=VALUE 参数");
            flags.env.push(args[i]);
        }
        else if (arg === "--header") {
            i += 1;
            if (i >= args.length)
                throw new Error("--header 需要一个 KEY=VALUE 参数");
            flags.headers.push(args[i]);
        }
        else if (arg === "--timeout") {
            i += 1;
            if (i >= args.length)
                throw new Error("--timeout 需要一个毫秒参数");
            flags.timeout = parseInt(args[i], 10);
        }
        else if (arg === "--tool-loading") {
            i += 1;
            if (i >= args.length || (args[i] !== "eager" && args[i] !== "on-demand")) {
                throw new Error("--tool-loading 只支持 eager 或 on-demand");
            }
            flags.toolLoading = args[i];
        }
        else if (arg === "--catalog-description-max-length") {
            i += 1;
            if (i >= args.length)
                throw new Error("--catalog-description-max-length 需要一个整数参数");
            const parsed = Number(args[i]);
            if (!Number.isInteger(parsed) || parsed < MIN_CATALOG_DESCRIPTION_MAX_LENGTH) {
                throw new Error("--catalog-description-max-length 必须是大于等于 4 的整数");
            }
            flags.catalogDescriptionMaxLength = parsed;
        }
        else if (arg === "--fail-on-startup")
            flags.failOnStartup = true;
        else if (arg === "--expand-templates")
            flags.expandTemplates = true;
        else if (arg === "--no-reconnect")
            flags.noReconnect = true;
        else if (arg === "--help" || arg === "-h") {
            usage();
            process.exit(0);
        }
        else if (arg.startsWith("-"))
            throw new Error("未知参数：" + arg);
        else
            positional.push(arg);
    }
    if (flags.name === undefined || !SERVER_NAME_RE.test(flags.name))
        throw new Error("--name 必须匹配 " + String(SERVER_NAME_RE));
    if (flags.stdio === true && flags.http === true)
        throw new Error("--stdio 与 --http 不能同时使用");
    if (flags.stdio !== true && flags.http !== true)
        throw new Error("add 需要指定 --stdio 或 --http");
    const common = {
        serverName: flags.name,
        toolCallTimeoutMs: Number.isFinite(flags.timeout) && flags.timeout > 0 ? flags.timeout : 60000,
        failOnStartupError: flags.failOnStartup === true,
        ...(flags.expandTemplates === true ? { expandTemplates: true } : {}),
        ...(flags.toolLoading !== undefined ? { toolLoading: flags.toolLoading } : {}),
        ...(flags.catalogDescriptionMaxLength !== undefined ? { catalogDescriptionMaxLength: flags.catalogDescriptionMaxLength } : {}),
        reconnect: flags.noReconnect === true
            ? { enabled: false, initialDelayMs: 500, maxDelayMs: 30000, maxAttempts: 10 }
            : { enabled: true, initialDelayMs: 500, maxDelayMs: 30000, maxAttempts: 10 }
    };
    let input;
    if (flags.stdio === true) {
        if (flags.command === undefined)
            throw new Error("--stdio 需要 --command");
        input = mcpServerInputSchema.parse({
            ...common,
            transport: "stdio",
            command: parseWireScalar(flags.command),
            args: flags.args.map((item) => parseWireScalar(item)),
            env: parsePairs(flags.env),
            cwd: flags.cwd === undefined ? "" : parseWireScalar(flags.cwd)
        });
    }
    else {
        if (flags.url === undefined)
            throw new Error("--http 需要 --url");
        input = mcpServerInputSchema.parse({
            ...common,
            transport: "streamable-http",
            url: parseWireScalar(flags.url),
            headers: parsePairs(flags.headers)
        });
    }
    return { input, layer: flags.layer };
}
export async function runMcpCli(args) {
    const command = args[0];
    if (command === undefined || command === "--help" || command === "-h" || command === "help") {
        usage();
        return command === undefined ? 2 : 0;
    }
    if (command === "update") {
        return runSkillCli(["update", ...args.slice(1)]);
    }
    const flags = { profile: undefined, layer: undefined, yes: false, set: undefined, id: undefined };
    const positional = [];
    for (let i = 1; i < args.length; i++) {
        const arg = args[i];
        if (arg === "--profile") {
            i += 1;
            if (i >= args.length)
                throw new Error("--profile 需要一个配置名参数");
            flags.profile = args[i];
        }
        else if (arg === "--layer") {
            i += 1;
            if (i >= args.length || (args[i] !== "profile" && args[i] !== "home")) {
                throw new Error("--layer 只支持 profile 或 home");
            }
            flags.layer = args[i];
        }
        else if (arg === "--yes")
            flags.yes = true;
        else if (arg === "--id") {
            i += 1;
            if (i >= args.length)
                throw new Error("--id 需要一个 entryId 参数");
            flags.id = args[i];
        }
        else if (arg === "--ids")
            flags.ids = true;
        else if (arg === "--set") {
            i += 1;
            if (i >= args.length)
                throw new Error("--set 需要一个文件路径");
            flags.set = args[i];
        }
        else
            positional.push(arg);
    }
    // profile 校验必须在任何读写之前：错名要在这一层挡掉，
    // 否则 dsh plugin 会安静地按错名新建一个 profile。
    if (flags.profile === undefined) {
        console.error("必须用 --profile <name> 指定目标 profile（mcp 子命令不再默认 web）。有效：" + knownProfileList());
        return 2;
    }
    let profile;
    try {
        profile = requireProfile(flags.profile);
    }
    catch (error) {
        if (error instanceof ProfileError) {
            console.error(error.message);
            return 2;
        }
        throw error;
    }
    if (command === "oauth") {
        const name = positional[0];
        if (name === undefined) {
            console.error("oauth 需要一个 serverName 参数");
            return 2;
        }
        const target = await resolveLayerTarget(profile.name, { serverName: name, entryId: flags.id, layer: flags.layer });
        const row = target.row;
        const config = row.config ?? {};
        const dshHome = resolveDshHome();
        const flagValue = (flag) => {
            const index = args.indexOf(flag);
            return index >= 0 && index + 1 < args.length ? args[index + 1] : undefined;
        };
        const disconnect = args.includes("--disconnect");
        if (normalizeOAuthConfig(config.oauth) !== undefined) {
            throw new Error('"' +
                name +
                '" 已启用 DSH 0.2.3 原生 oauth 块（credentialKey: ' +
                String(config.oauth.credentialKey) +
                "）。原生 OAuth 凭据由运行中的 DSH 宿主凭据服务管理，请直接在 DSH Web 面板中完成登录或断开，不要通过离线 CLI 写 Authorization 头");
        }
        if (disconnect) {
            const headers = config.headers !== null && typeof config.headers === "object" && !Array.isArray(config.headers) ? { ...config.headers } : {};
            for (const key of Object.keys(headers)) {
                if (key.toLowerCase() === "authorization")
                    delete headers[key];
            }
            const nextConfig = { ...config };
            if (Object.keys(headers).length === 0)
                delete nextConfig.headers;
            else
                nextConfig.headers = headers;
            await replaceMcpEntryWithRow(target.path, locatorOf(row), { ...row, config: nextConfig });
            await removeOAuthRecord(dshHome, name);
            console.log('已断开 "' + name + '" 的 OAuth 登录（Authorization 头与本地令牌都清掉了）');
            return 0;
        }
        if (config.transport !== "streamable-http" || typeof config.url !== "string" || config.url === "") {
            throw new Error("只有 streamable-http 的服务器能用 OAuth 登录（stdio 由本地进程自己管凭据）");
        }
        const timeoutMs = Number(flagValue("--timeout") ?? 300) * 1000;
        const serverUrl = normalizeServerUrl(config.url);
        const discovery = await discoverMetadataDetailed(config.url, fetch, { probeChallenge: true });
        const metadata = discovery.metadata;
        if (metadata === undefined)
            throw new Error(discoveryFailureMessage(discovery.attempts));
        const resourceUrl = typeof discovery.resource === "string" && discovery.resource !== "" ? discovery.resource : serverUrl;
        const state = randomBytes(32).toString("base64url");
        const { verifier, challenge } = createPkce();
        const loopback = await startLoopbackServer(state, timeoutMs);
        try {
            const previous = (await loadOAuthStore(dshHome))[name];
            let clientId = flagValue("--client-id");
            let clientSecret;
            if (clientId === undefined) {
                if (previous?.clientId && previous.redirectUri === loopback.redirectUri && previous.serverUrl === resourceUrl) {
                    clientId = previous.clientId;
                    clientSecret = typeof previous.clientSecret === "string" ? previous.clientSecret : undefined;
                }
                else if (typeof metadata.registration_endpoint === "string" && metadata.registration_endpoint !== "") {
                    const reg = await registerClient(metadata, loopback.redirectUri);
                    clientId = reg?.client_id;
                    clientSecret = typeof reg?.client_secret === "string" ? reg.client_secret : undefined;
                }
                else if (typeof previous?.clientId === "string") {
                    clientId = previous.clientId;
                    clientSecret = typeof previous.clientSecret === "string" ? previous.clientSecret : undefined;
                }
            }
            if (typeof clientId !== "string" || clientId === "")
                throw new Error("拿不到 client_id：服务器既不支持动态注册，也没有用 --client-id 指定");
            const scope = flagValue("--scope") ?? discovery.challengeScope;
            const authUrl = buildAuthorizationUrl(metadata, clientId, loopback.redirectUri, challenge, state, scope, resourceUrl);
            console.log("在浏览器里完成授权：" + authUrl);
            console.log("（回调地址 " + loopback.redirectUri + " 由本次命令监听，授权完成后自动继续；" + Math.round(timeoutMs / 1000) + " 秒内没完成就超时）");
            if (!args.includes("--no-open")) {
                try {
                    const opener = process.platform === "win32" ? ["cmd", ["/c", "start", "", authUrl]] : process.platform === "darwin" ? ["open", [authUrl]] : ["xdg-open", [authUrl]];
                    const child = spawn(opener[0], opener[1], { detached: true, stdio: "ignore" });
                    child.unref?.();
                }
                catch {
                    // 打不开浏览器就把 URL 留给用户手动打开，不是错误。
                }
            }
            const { code } = await loopback.waitForCode();
            const tokens = await exchangeCode(metadata, clientId, code, verifier, loopback.redirectUri, resourceUrl, fetch, clientSecret);
            await saveOAuthRecord(dshHome, name, {
                ...tokens,
                clientId,
                ...(clientSecret ? { clientSecret } : {}),
                redirectUri: loopback.redirectUri,
                serverUrl: resourceUrl,
                resource: resourceUrl,
                tokenEndpoint: metadata.token_endpoint,
                obtainedAt: Date.now(),
                updatedAt: Date.now()
            });
            const headers = config.headers !== null && typeof config.headers === "object" && !Array.isArray(config.headers) ? { ...config.headers } : {};
            headers.Authorization = authorizationHeader(tokens);
            await replaceMcpEntryWithRow(target.path, locatorOf(row), { ...row, config: { ...config, headers } });
            console.log('已登录 "' + name + '"：Authorization 头已写入配置，网关会热加载这一行');
            if (typeof tokens.expiresAt === "number") {
                console.log("令牌有效期到 " + new Date(tokens.expiresAt).toLocaleString() + "；过期后用 dsh-panel mcp oauth " + name + " --profile " + profile.name + " 重新登录");
            }
            return 0;
        }
        finally {
            await loopback.close();
        }
    }
    if (command === "add") {
        const { input, layer } = await buildInputFromArgs(args.slice(1));
        const targetPath = layer === "home" ? homePatchPath() : profilePatchPath(profile.name);
        if (layer === "home" && !existsSync(targetPath))
            await writeFileAtomic(targetPath, "[]\n");
        const { managed, all, foreign, raw: profileRaw } = await readPatchRows(targetPath);
        for (const row of all) {
            if (rowServerName(row) === input.serverName)
                throw new Error('serverName "' + input.serverName + '" 已存在');
        }
        // 跨层重名提示拦截
        const otherLayer = layer === "profile" ? await readHomeRowsIfPresent(profile.name) : await readRows(profile.name);
        if (otherLayer !== undefined && !("error" in otherLayer)) {
            if (otherLayer.all.some((row) => rowServerName(row) === input.serverName)) {
                throw new Error('serverName "' + input.serverName + '" 已存在于' + (layer === "profile" ? "全局层 ($DSH_HOME/cordis.patch.yml)" : "当前 Profile"));
            }
        }
        const managerEntries = listManagerPatchServers(profileRaw);
        if (managerEntries.some((item) => item.name === input.serverName)) {
            throw new Error('serverName "' + input.serverName + '" 已存在于 dsh-mcp-manager 配置中');
        }
        const serverRowEntries = listManagerServerPatchRows(profileRaw);
        if (serverRowEntries.some((item) => serverNameOfRow(item) === input.serverName)) {
            throw new Error('serverName "' + input.serverName + '" 已存在于官方连接器（@deepseek-ai/dsh-mcp-manager/server）中');
        }
        const row = toPatchRow(input);
        if (all.some((item) => item.id === row.id))
            throw new Error('id "' + row.id + '" 已存在');
        await writeManagedRows(targetPath, [...managed, row].sort((a, b) => String(a.config?.serverName ?? "").localeCompare(String(b.config?.serverName ?? ""))));
        console.log('已添加 MCP 服务器 "' +
            input.serverName +
            '"（' +
            input.transport +
            (input.toolLoading === "on-demand" ? "，按需加载 on-demand" : "") +
            "，网关在线时自动热加载）");
        const addHint = describeForeign(foreign);
        if (addHint !== undefined)
            console.log("提示：" + addHint);
        return 0;
    }
    if (command === "list") {
        const prof = await readRows(flags.profile);
        const home = await readHomeRowsIfPresent(flags.profile);
        const hint = describeForeign(prof.foreign);
        const profServerRows = listManagerServerPatchRows(prof.raw);
        const homeServerRows = home !== undefined && !("error" in home) ? listManagerServerPatchRows(home.raw) : [];
        const profManager = listManagerPatchServers(prof.raw);
        const homeManager = home !== undefined && !("error" in home) ? listManagerPatchServers(home.raw) : [];
        const totalCount = prof.all.length +
            (home !== undefined && !("error" in home) ? home.all.length : 0) +
            profServerRows.length +
            homeServerRows.length +
            profManager.length +
            homeManager.length;
        if (totalCount === 0) {
            console.log("没有 MCP 服务器。");
            if (hint !== undefined)
                console.log("提示：" + hint);
            if (home !== undefined && "error" in home && home.error !== undefined) {
                console.log("提示：全局层 $DSH_HOME/cordis.patch.yml 读取失败（" + home.error + "）");
            }
            return 0;
        }
        for (const [rows, isHome] of [[profServerRows, false], [homeServerRows, true]]) {
            for (const row of rows) {
                const cfg = (row.config ?? {});
                const name = typeof cfg.serverName === "string" && cfg.serverName !== "" ? cfg.serverName : String(row.id ?? "");
                const endpoint = cfg.transport === "stdio" ? String(cfg.command ?? "") : String(cfg.url ?? "");
                const tags = ["[connector]"];
                if (isHome)
                    tags.push("[全局层]");
                if (cfg.toolLoading === "on-demand")
                    tags.push("[on-demand]");
                if (cfg.oauth !== undefined)
                    tags.push("[native-oauth]");
                if (flags.ids === true)
                    tags.push(row.id ?? "(无 id)");
                console.log([rowEnabled(row) ? "启用" : "停用", name, String(cfg.transport ?? "unknown"), endpoint, tags.join(" ")].filter(Boolean).join("       "));
            }
        }
        for (const item of profManager) {
            const cfg = item.config;
            const endpoint = cfg.transport === "stdio" ? String(cfg.command ?? "") : String(cfg.url ?? "");
            const tags = ["[manager]"];
            if (cfg.toolLoading === "on-demand")
                tags.push("[on-demand]");
            if (cfg.oauth !== undefined)
                tags.push("[native-oauth]");
            const disabled = cfg.enabled === false || cfg.disabled === true;
            console.log([disabled ? "停用" : "启用", item.name, String(cfg.transport ?? "unknown"), endpoint, tags.join(" ")].filter(Boolean).join("       "));
        }
        for (const item of homeManager) {
            const cfg = item.config;
            const endpoint = cfg.transport === "stdio" ? String(cfg.command ?? "") : String(cfg.url ?? "");
            const tags = ["[manager]", "[全局层]"];
            if (cfg.toolLoading === "on-demand")
                tags.push("[on-demand]");
            if (cfg.oauth !== undefined)
                tags.push("[native-oauth]");
            const disabled = cfg.enabled === false || cfg.disabled === true;
            console.log([disabled ? "停用" : "启用", item.name, String(cfg.transport ?? "unknown"), endpoint, tags.join(" ")].filter(Boolean).join("       "));
        }
        for (const row of prof.all) {
            const view = patchRowToView(row);
            if (view === undefined)
                continue;
            const cells = [view.enabled ? "启用" : "停用", view.serverName, view.transport, view.transport === "stdio" ? view.command : view.url];
            if (view.toolLoading === "on-demand")
                cells.push("[on-demand]");
            if (view.oauthConfig !== undefined)
                cells.push("[native-oauth]");
            if (flags.ids === true)
                cells.push(view.entryId ?? "(无 id)");
            console.log(cells.filter(Boolean).join("       "));
        }
        if (home !== undefined && !("error" in home)) {
            for (const row of home.all) {
                const view = patchRowToView(row);
                if (view === undefined)
                    continue;
                const cells = [view.enabled ? "启用" : "停用", view.serverName, view.transport, view.transport === "stdio" ? view.command : view.url, "[全局层]"];
                if (view.toolLoading === "on-demand")
                    cells.push("[on-demand]");
                if (view.oauthConfig !== undefined)
                    cells.push("[native-oauth]");
                if (flags.ids === true)
                    cells.push(view.entryId ?? "(无 id)");
                console.log(cells.filter(Boolean).join("       "));
            }
        }
        else if (home !== undefined && "error" in home && home.error !== undefined) {
            console.log("提示：全局层 $DSH_HOME/cordis.patch.yml 读取失败（" + home.error + "）");
        }
        if (hint !== undefined)
            console.log("提示：" + hint);
        return 0;
    }
    if (command === "raw") {
        const name = positional[0];
        if (name === undefined) {
            console.error("raw 需要一个 serverName 参数");
            return 2;
        }
        const target = await resolveLayerTarget(flags.profile, { serverName: name, entryId: flags.id, layer: flags.layer });
        if (flags.set !== undefined) {
            const text = await readFile(resolve(flags.set), "utf8");
            await replaceMcpEntryText(target.path, locatorOf(target.row), text);
            console.log('已用原文更新 MCP 服务器 "' + name + '"');
            return 0;
        }
        process.stdout.write(readMcpEntryText(target.raw, locatorOf(target.row)));
        return 0;
    }
    if (command === "remove" || command === "enable" || command === "disable") {
        const name = positional[0];
        if (name === undefined) {
            console.error(command + " 需要一个 serverName 参数");
            return 2;
        }
        const target = await resolveLayerTarget(flags.profile, { serverName: name, entryId: flags.id, layer: flags.layer });
        const writeHint = describeForeign(target.foreign);
        const row = target.row;
        if (command === "remove") {
            if (!flags.yes) {
                const ok = await confirm('确认删除 MCP 服务器 "' + name + '"？此操作不可恢复 (y/N): ');
                if (!ok) {
                    console.log("已取消");
                    return 0;
                }
            }
            await removeMcpEntry(target.path, locatorOf(row));
            console.log('已删除 MCP 服务器 "' + name + '"');
            if (writeHint !== undefined)
                console.log("提示：" + writeHint);
            return 0;
        }
        await setEntryDisabled(target.path, locatorOf(row), command === "disable");
        console.log('已' + (command === "enable" ? "启用" : "停用") + ' MCP 服务器 "' + name + '"');
        if (writeHint !== undefined)
            console.log("提示：" + writeHint);
        return 0;
    }
    if (command === "test") {
        const name = positional[0];
        if (name === undefined) {
            console.error("test 需要一个 serverName 参数");
            return 2;
        }
        const target = await resolveLayerTarget(flags.profile, { serverName: name, entryId: flags.id, layer: flags.layer });
        const result = await probeMcpServer(inputFromPatchRow(target.row), { dshHome: resolveDshHome() });
        if (!result.ok) {
            console.error("连接失败：" + (result.error ?? "未知错误"));
            return 1;
        }
        console.log("连接成功，发现 " + result.tools.length + " 个工具：");
        for (const tool of result.tools)
            console.log("  - " + tool.name + (tool.description ? "： " + tool.description : ""));
        return 0;
    }
    console.error('未知命令 "' + command + '"');
    usage();
    return 2;
}
/** 读取 --env-file/--header-file JSON 对象（备用工具函数，暂未接入 add flags）。 */
export async function readJsonSecretFile(path) {
    const data = JSON.parse(await readFile(resolve(path), "utf8"));
    if (data === null || typeof data !== "object" || Array.isArray(data))
        throw new Error(path + " 顶层必须是 JSON 对象");
    for (const value of Object.values(data))
        if (typeof value !== "string")
            throw new Error(path + " 的值必须全部是字符串");
    return data;
}
