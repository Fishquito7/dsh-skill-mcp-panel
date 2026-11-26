(window as any).__ModuleLoader__.load({
	id: "dsh-skill-mcp-panel",
	factory: (require: any) => {
		const bundleModule = { exports: {} as any };
		Object.defineProperty(bundleModule.exports, Symbol.toStringTag, { value: "Module" });
		// 束契约：本文件由宿主以 /plugins/dsh-skill-mcp-panel/client.js 提供，
		// 只能 require 外壳种子词（react、jsx-runtime、primitives）。
		let react_jsx_runtime = require("react/jsx-runtime");
		let react = require("react");
		let primitives = require("@deepseek-ai/dsh-client-ui-primitives");

		// 宿主 primitives 的图标名：0.2.x 起只有描边档位命名（…OutlineRegular / …OutlineMedium
		// / 裸 …Outline），尺寸由 size prop 传。0.1.x 的像素后缀旧名（…Outline16）是历史包袱，
		// 2026-10-18 起不再回退——本插件最低支持宿主 0.2.0。
		function primitiveIcon(name) {
			return primitives[name];
		}

		// ── 弹层关闭（Issue #82）────────────────────────────────────────────
		// 用户要求「添加技能弹窗在点击外部时应该自动关闭」。做两个共用工具，四个弹层
		// （添加技能菜单、分组编辑器、批量迁移、MCP 表单/原文编辑）行为一致：
		//   1. useEscapeClose：挂载期间监听 document 的 Escape（组件只在打开时才渲染）；
		//   2. closeOnBackdrop：点在遮罩本身就是「点外部」，点在盒子里不算。
		// 没有 document 的环境（渲染回归桩只跑 effect、不提供事件循环）直接跳过，不炸。
		const canListenDocument = () =>
			typeof document !== "undefined" && document !== null &&
			typeof document.addEventListener === "function" && typeof document.removeEventListener === "function";
		const useEscapeClose = (onClose: any, enabled: any = true) => {
			react.useEffect(() => {
				if (enabled !== true || !canListenDocument()) return undefined;
				const handler = (event: any) => {
					if (event !== null && event !== undefined && event.key === "Escape") onClose();
				};
				document.addEventListener("keydown", handler);
				return () => document.removeEventListener("keydown", handler);
			}, [enabled]);
		};
		const closeOnBackdrop = (onClose: any, busy: any = false) => (event: any) => {
			if (busy === true || event === null || event === undefined) return;
			// 只有点在遮罩本身才关：点在对话框内部时 target 是盒子里的元素。
			if (event.target !== event.currentTarget) return;
			onClose();
		};

		// ── 搜索/筛选匹配（Issue #79）───────────────────────────────────────
		// 用户反馈「目前只匹配标题，不是很方便」：名字或描述命中任意一处即算匹配。
		// 技能页主搜索、分组编辑器、批量迁移对话框复用同一个判据。
		const skillMatchesQuery = (skill: any, query: string) => {
			const q = typeof query === "string" ? query.trim().toLocaleLowerCase() : "";
			if (q === "") return true;
			const name = skill !== null && skill !== undefined && typeof skill.name === "string" ? skill.name.toLocaleLowerCase() : "";
			const description = skill !== null && skill !== undefined && typeof skill.description === "string" ? skill.description.toLocaleLowerCase() : "";
			return name.includes(q) || description.includes(q);
		};

		// ── 技能树构建：从技能条目（含 rel）构建与文件树一致的分层结构 ──────
		// 正确性：叶子只能是扫描器验证过的技能条目（含 SKILL.md 的目录）；
		// rel 中间段是分类文件夹（永远不是技能）；rel 为空 = 根层叶子。
		// 因此"非技能的嵌套文件夹"不可能成为树节点。
		function buildSkillTree(skills) {
			const root: any = { path: "", name: "", skills: [], folders: new Map(), count: 0 };
			const byPath: Map<string, any> = new Map();
			byPath.set("", root);
			for (const skill of skills) {
				const rel = skill?.rel ?? "";
				if (rel === "") {
					root.skills.push(skill);
					continue;
				}
				const segments = rel.split("/");
				const dirSegments = segments.slice(0, -1);
				let current = "";
				let node = root;
				for (const segment of dirSegments) {
					current = current === "" ? segment : current + "/" + segment;
					let child = byPath.get(current);
					if (child === undefined) {
						child = { path: current, name: segment, skills: [], folders: new Map(), count: 0 };
						byPath.set(current, child);
						node.folders.set(segment, child);
					}
					node = child;
				}
				node.skills.push(skill);
			}
			computeCounts(root);
			return root;
		}
		function computeCounts(node) {
			let total = node.skills.length;
			for (const child of node.folders.values()) total += computeCounts(child);
			node.count = total;
			return total;
		}

		/**
		 * 图标渲染：primitiveIcon 取不到导出时返回 undefined（宿主是旧命名或没有这枚图标），
		 * 这时退回内置描边图形。直接渲染 undefined 会让 React 抛
		 * "Element type is invalid: … but got: undefined"，插槽渲染器会把整格 retire 掉。
		 * 调用点写法：hostIcon(primitiveIcon("IconXOutlineRegular"), 14, PATHS)
		 */
		function hostIcon(icon, size, paths) {
			if (icon !== undefined && icon !== null) return (0, react_jsx_runtime.jsx)(icon, { size: size, "aria-hidden": "true" });
			return (0, react_jsx_runtime.jsx)("svg", {
				width: size,
				height: size,
				viewBox: "0 0 24 24",
				fill: "none",
				stroke: "currentColor",
				strokeWidth: 1.7,
				strokeLinecap: "round",
				strokeLinejoin: "round",
				"aria-hidden": "true",
				children: paths.map((d, index) => (0, react_jsx_runtime.jsx)("path", { d: d, key: index }))
			});
		}

		// 图标回退图形：宿主 primitives 没有该导出时使用（坐标统一 24×24，
		// 取自设计稿的描边图形，视觉与宿主图标一致）。
		const ICON_PATHS = {
			skill: ["M7 3h7l4 4v14H7z", "M14 3v4h4", "M10 13h5", "M10 17h5"],
			folder: ["M3 7h6l2 2h10v10H3z"],
			group: ["M3 7h6l2 2h10v10H3z", "M12 12v5", "M9.5 14.5h5"],
			migrate: ["M4 8h14", "M14 4l4 4-4 4", "M20 16H6", "M10 12l-4 4 4 4"],
			plus: ["M12 5v14", "M5 12h14"],
			// 布局切换：三栏 / 简洁（一根竖线把方框一分为二）
			layout: ["M4 5h16v14H4z", "M13 5v14"],
			check: ["M5 12.5l4.5 4.5L19 7.5"],
			trash: ["M5 7h14", "M10 7V4h4v3", "M7 7l1 13h8l1-13"],
			gear: ["M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z", "M12 3.5v2", "M12 18.5v2", "M20.5 12h-2", "M5.5 12h-2", "M18 6.6l-1.4 1.4", "M7.4 16 6 17.4", "M18 17.4 16.6 16", "M7.4 8 6 6.6"]
		};

		/** 文本 → base64：撤销删除时用 addSkill 把 SKILL.md 正文回填。分块避免长文件把栈打爆。 */
		function utf8ToBase64(text) {
			const bytes = new TextEncoder().encode(String(text ?? ""));
			let binary = "";
			const CHUNK = 0x8000;
			for (let index = 0; index < bytes.length; index += CHUNK) {
				binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(index, index + CHUNK)) as any);
			}
			return btoa(binary);
		}

		/** 「打开目录」用：宿主没有「在文件管理器里打开这个目录」的 API，只能把路径交给用户。 */
		function copyTextToClipboard(text) {
			return Promise.resolve().then(() => {
				if (typeof navigator === "undefined") return false;
				const clipboard = (navigator as any).clipboard;
				if (clipboard === undefined || clipboard === null || typeof clipboard.writeText !== "function") return false;
				return Promise.resolve(clipboard.writeText(text)).then(() => true, () => false);
			});
		}

		// ── 样式（按用途分组）─────────────────────────────────────────────────
		// 页面骨架：section / 状态文案 / 搜索框 / 标题行
		const cssChrome = ".SKV_section{position:relative;width:100%;max-width:760px;color:var(--dsw-alias-label-primary);flex-direction:column;gap:14px;display:flex}.SKV_status{color:var(--dsw-alias-label-tertiary);font-size:13px;line-height:20px;margin:0}.SKV_failure{color:var(--dsw-alias-state-error-primary);align-items:center;gap:10px;display:flex}.SKV_failure p{margin:0}.SKV_failure button{border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary);font:inherit;cursor:pointer;background:0 0;border-radius:6px;padding:4px 10px}.SKV_catalog{flex-direction:column;gap:12px;display:flex}.SKV_catalogHeading{align-items:baseline;gap:7px;padding:0 2px;display:flex}.SKV_catalogHeading h3{font-size:13px;font-weight:600;line-height:20px;margin:0}.SKV_catalogHeading span{color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;font-size:12px;line-height:18px}.SKV_searchBox{position:relative;width:100%}.SKV_searchIcon{color:var(--dsw-alias-label-tertiary);position:absolute;left:12px;top:50%;transform:translateY(-50%);display:inline-flex;align-items:center;pointer-events:none}.SKV_searchField::placeholder{color:var(--dsw-alias-label-tertiary)}.SKV_searchField:focus-visible{border-color:var(--dsw-alias-state-business-primary);box-shadow:0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-business-primary) 18%, transparent)}.SKV_searchField{box-sizing:border-box;width:100%;height:36px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:34px;outline:0;padding:0 12px 0 38px}.SKV_iconButton{box-sizing:border-box;width:28px;height:28px;color:var(--dsw-alias-label-primary);font:inherit;cursor:pointer;background:0 0;border:1px solid var(--dsw-alias-border-l2);border-radius:14px;padding:0;display:inline-flex;align-items:center;justify-content:center}.SKV_iconButton:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-solid)}.SKV_iconButton:disabled{cursor:default;opacity:.6}.SKV_notice{border-radius:8px;align-items:center;gap:10px;padding:8px 12px;display:flex;border:1px solid transparent}.SKV_notice[data-kind=error]{border-color:color-mix(in srgb, var(--dsw-alias-state-error-primary) 40%, transparent);background:color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, transparent)}.SKV_notice[data-kind=error] .SKV_noticeText{color:var(--dsw-alias-state-error-primary)}.SKV_notice[data-kind=info]{border-color:color-mix(in srgb, var(--dsw-alias-state-business-primary) 35%, transparent);background:color-mix(in srgb, var(--dsw-alias-state-business-primary) 8%, transparent)}.SKV_notice[data-kind=info] .SKV_noticeText{color:var(--dsw-alias-state-business-primary)}.SKV_noticeText{font-size:12px;line-height:18px;flex:1;min-width:0}.SKV_noticeButton{font:inherit;color:var(--dsw-alias-label-primary);cursor:pointer;background:0 0;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;padding:2px 10px;font-size:12px;line-height:18px;flex:none}.SKV_noticeButton:hover{background:var(--dsw-alias-interactive-bg-hover-solid)}.SKV_deleteButton[data-confirm=true]{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb, var(--dsw-alias-state-error-primary) 50%, transparent);background:color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, transparent)}";
		// 卡片列表：卡片、状态标签、内容框、开关与删除操作
		const cssCards = ".SKV_cards{grid-template-columns:repeat(2,minmax(0,1fr));align-items:start;gap:10px;margin:0;padding:0;list-style:none;display:grid}.SKV_card{border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);border-radius:10px;min-width:0;overflow:hidden}.SKV_card[data-open=true]{border-color:var(--dsw-alias-border-l1);box-shadow:var(--dsw-shadow-lv1)}.SKV_cardContent{width:100%;align-items:center;gap:8px;font:inherit;color:var(--dsw-alias-label-primary);cursor:pointer;background:0 0;border:none;padding:10px 12px;display:flex;text-align:left}.SKV_cardLeading{width:16px;height:16px;color:var(--dsw-alias-label-tertiary);flex:none;justify-content:center;align-items:center;display:inline-flex}.SKV_cardTitle{min-width:0;flex:1;text-overflow:ellipsis;white-space:nowrap;overflow:hidden;font-size:13px;font-weight:500;line-height:20px;transition:color .2s ease}.SKV_cardTitle[data-disabled=true]{color:var(--dsw-alias-label-tertiary)}.SKV_cardTrailing{color:var(--dsw-alias-label-tertiary);flex:none;align-items:center;gap:7px;display:inline-flex}.SKV_statusDot{background:var(--dsw-alias-label-tertiary);border-radius:999px;flex:none;width:7px;height:7px;display:inline-block;transition:background-color .2s ease}.SKV_statusDot[data-enabled=true]{background:var(--dsw-alias-state-success-primary)}.SKV_configTag{background:var(--dsw-alias-bg-layer-1);min-height:20px;color:var(--dsw-alias-label-secondary);white-space:nowrap;border-radius:5px;align-items:center;padding:1px 6px;font-size:11px;line-height:16px;display:inline-flex;transition:background-color .2s ease,color .2s ease}.SKV_configTag[data-enabled=true]{background:color-mix(in srgb, var(--dsw-alias-state-success-primary) 10%, transparent);color:var(--dsw-alias-state-success-primary)}.SKV_configTag[data-enabled=false]{color:var(--dsw-alias-label-tertiary)}.SKV_chevron{color:var(--dsw-alias-label-tertiary);flex:none;transition:transform .15s}.SKV_card[data-open=true] .SKV_chevron{transform:rotate(180deg)}.SKV_cardDetails{border-top:1px solid var(--dsw-alias-border-l2);flex-direction:column;gap:8px;padding:10px 12px;display:flex}.SKV_meta{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;margin:0}.SKV_metaProvider{color:var(--dsw-alias-label-tertiary);margin-left:6px}.SKV_contentBox{border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-markdown-code-block);border-radius:8px;max-height:213px;overflow:auto}.SKV_content{margin:0;padding:10px 12px;white-space:pre-wrap;word-break:break-word;color:var(--dsw-alias-label-primary);font-family:ui-monospace,SFMono-Regular,Consolas,Menlo,monospace;font-size:12px;line-height:18px}.SKV_failureText{color:var(--dsw-alias-state-error-primary);font-size:12px;line-height:18px;margin:0}.SKV_cardActions{border-top:1px solid var(--dsw-alias-border-l2);align-items:center;gap:8px;padding-top:10px;display:flex}.SKV_switchRow{align-items:center;gap:8px;display:inline-flex}.SKV_switch{box-sizing:border-box;width:36px;height:20px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);border-radius:999px;cursor:pointer;padding:0;position:relative;flex:none;transition:background-color .2s ease,border-color .2s ease}.SKV_switch:disabled{cursor:default;opacity:.6}.SKV_switch[data-on=true]{border-color:transparent;background:var(--dsw-alias-state-business-primary)}.SKV_switchThumb{box-sizing:border-box;width:14px;height:14px;border-radius:50%;background:var(--dsw-alias-label-secondary);position:absolute;top:2px;left:2px;transition:transform .22s cubic-bezier(.34,1.56,.64,1),background-color .18s ease,width .15s ease}.SKV_switch[data-on=true] .SKV_switchThumb{transform:translateX(18px);background:var(--dsw-alias-label-primary-foreground)}.SKV_switch:active:not(:disabled) .SKV_switchThumb{width:18px}.SKV_switch[data-on=true]:active:not(:disabled) .SKV_switchThumb{transform:translateX(14px)}.SKV_switchText{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}.SKV_opError{color:var(--dsw-alias-state-error-primary);font-size:12px;line-height:18px}.SKV_deleteButton{box-sizing:border-box;height:28px;color:var(--dsw-alias-state-error-primary);font:inherit;cursor:pointer;background:0 0;border:1px solid var(--dsw-alias-border-l2);border-radius:14px;padding:0 12px;font-size:12px;line-height:26px;margin-left:auto}.SKV_deleteButton:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-solid)}.SKV_deleteButton:disabled{cursor:default;opacity:.6}";
		// 添加技能：按钮组与状态行
		const cssAdd = ".SKV_addActions{margin-left:auto;align-items:center;gap:6px;display:inline-flex;position:relative}.SKV_addStatus{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px;margin:0}.SKV_fileInput{display:none}.SKV_addTarget{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px;white-space:nowrap;max-width:150px;overflow:hidden;text-overflow:ellipsis;flex:none}.SKV_dropHint{position:absolute;inset:0;z-index:5;pointer-events:none;display:flex;align-items:center;justify-content:center;background:color-mix(in srgb, var(--dsw-alias-bg-layer-3) 90%, transparent);border:1px dashed var(--dsw-alias-state-business-primary);border-radius:12px;color:var(--dsw-alias-state-business-primary);font-size:13px;line-height:20px}.SKV_addMenuWrap{position:relative;display:inline-flex}.SKV_addMenu{position:absolute;right:0;top:calc(100% + 6px);z-index:30;background:var(--dsw-alias-bg-layer-3);border:1px solid var(--dsw-alias-border-l1);border-radius:10px;box-shadow:var(--dsw-shadow-lv2);padding:10px;display:flex;flex-direction:column;gap:8px;min-width:220px}.SKV_addMenuTitle{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);margin:0}.SKV_addMenuButton{font:inherit;font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary);cursor:pointer;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:7px 10px;text-align:left;display:flex;align-items:center;gap:8px}.SKV_addMenuButton:hover{background:var(--dsw-alias-interactive-bg-hover)}";
		// 作用域：横栏、迁移按钮与迁移对话框样式
		const cssScope = ".SKV_scopeOverlay{position:fixed;inset:0;background:color-mix(in srgb, rgba(0,0,0,.45) 55%, transparent);align-items:center;justify-content:center;display:flex;z-index:1000}.SKV_scopeBox{background:var(--dsw-alias-bg-layer-3);border:1px solid var(--dsw-alias-border-l1);border-radius:12px;box-shadow:var(--dsw-shadow-lv2);width:440px;max-width:calc(100vw - 48px);max-height:80vh;flex-direction:column;padding:16px;gap:12px;display:flex}.SKV_scopeBox h4{font-size:14px;font-weight:600;line-height:20px;margin:0}.SKV_scopeOptions{flex-direction:column;gap:8px;display:flex}.SKV_scopeOption{font:inherit;color:var(--dsw-alias-label-primary);cursor:pointer;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:8px 12px;font-size:13px;line-height:20px;text-align:left;display:flex;align-items:center;gap:8px}.SKV_scopeOption[data-active=true]{border-color:var(--dsw-alias-state-business-primary);box-shadow:0 0 0 1px color-mix(in srgb, var(--dsw-alias-state-business-primary) 30%, transparent)}.SKV_scopeOption input{margin:0;accent-color:var(--dsw-alias-state-business-primary)}.SKV_wsPath{color:var(--dsw-alias-label-tertiary);min-width:0;text-overflow:ellipsis;white-space:nowrap;overflow:hidden}.SKV_scopeActions{align-items:center;justify-content:flex-end;gap:8px;display:flex}.SKV_scopeAction{font:inherit;cursor:pointer;border-radius:6px;padding:5px 14px;font-size:13px;line-height:20px}.SKV_scopeCancel{background:0 0;border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary)}.SKV_scopeConfirm{background:var(--dsw-alias-state-business-primary);border:1px solid transparent;color:var(--dsw-alias-state-business-on-primary, #fff)}.SKV_scopeConfirm:disabled{opacity:.6;cursor:default}";
		// 侧栏面板字形：宿主不再替我们画图标，由 sidebar.panellist 行自己渲染；
		// 图形沿用蒙版 PNG（背景色取 currentColor，选中/折叠态自动跟随宿主）
		const cssTheme = "body[data-ds-dark-theme] .SKV_switchThumb{background:#fff}body[data-ds-dark-theme] .SKV_switch[data-on=true] .SKV_switchThumb{background:#fff}";
		// 主页主区面板（main 槽位）的整页外壳：宿主不给滚动容器与页边距，
		// 这一层就是面板自己的「页面」。
		const cssPage = ".SKV_page{box-sizing:border-box;height:100%;color:var(--dsw-alias-label-primary);flex-direction:column;align-items:center;gap:24px;padding:28px clamp(24px,4vw,48px) 48px;display:flex;overflow:auto}.SKV_page>*{width:100%;max-width:760px}.SKV_pageHead{flex-direction:column;gap:4px;display:flex}.SKV_pageTitle{margin:0;font-size:20px;font-weight:500;line-height:28px}.SKV_pageIntro{color:var(--dsw-alias-label-secondary);margin:0;font-size:13px;line-height:20px}.SKV_pageTop{min-height:20px;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;display:flex}.SKV_pageBack{font:inherit;font-size:12.5px;line-height:20px;color:var(--dsw-alias-label-tertiary);cursor:pointer;background:0 0;border:0;align-items:center;gap:6px;padding:0;display:inline-flex}.SKV_pageBack:hover{color:var(--dsw-alias-label-primary)}.SKV_pageBack:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}.SKV_pageBack svg{flex:none}.SKV_updateWrap{margin-left:auto;align-items:center;gap:8px;flex-wrap:wrap;display:inline-flex}.SKV_updateHint{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);max-width:340px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.SKV_updateHint[data-kind=error]{color:var(--dsw-alias-state-danger-primary,#ef4444)}.SKV_updateBtn{font:inherit;font-size:12px;line-height:18px;font-weight:500;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-container,transparent);border:1px solid var(--dsw-alias-border-l2);border-radius:999px;cursor:pointer;padding:3px 10px;align-items:center;gap:5px;display:inline-flex;transition:color .2s,border-color .2s,background-color .2s}.SKV_updateBtn:hover:not(:disabled){color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l1,currentColor)}.SKV_updateBtn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}.SKV_updateBtn:disabled{opacity:.65;cursor:default}.SKV_updateBtn[data-available=true]{color:var(--dsw-alias-state-business-primary);border-color:var(--dsw-alias-state-business-primary)}.SKV_updateBtn[data-done=true]{color:var(--dsw-alias-state-success-primary,#10b981);border-color:var(--dsw-alias-state-success-primary,#10b981)}.SKV_tabs{align-items:center;gap:4px;border-bottom:1px solid var(--dsw-alias-border-l2);display:flex;flex-wrap:wrap}.SKV_tab{font:inherit;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary);cursor:pointer;background:0 0;border:0;border-bottom:2px solid transparent;margin-bottom:-1px;padding:6px 12px;display:inline-flex;align-items:center}.SKV_tab:hover{color:var(--dsw-alias-label-primary)}.SKV_tab[data-active=true]{color:var(--dsw-alias-label-primary);border-bottom-color:var(--dsw-alias-state-business-primary);font-weight:500}.SKV_tab:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}";
		const cssPanelIcon = ".SKV_panelIcon{flex:none;display:inline-block;background-color:currentColor}.SKV_panelIconMerged{-webkit-mask:url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 48 48' width='96' height='96' fill='none' stroke='currentColor' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'><path d='M12 5H28L38 15V41a2 2 0 0 1-2 2H12a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z'/><path d='M28 5V13a2 2 0 0 0 2 2H38'/><path d='M17 29L23 23A2.83 2.83 0 0 1 27 27L21 33A2.83 2.83 0 0 0 25 37L31 31'/></svg>\") center/contain no-repeat;mask:url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 48 48' width='96' height='96' fill='none' stroke='currentColor' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'><path d='M12 5H28L38 15V41a2 2 0 0 1-2 2H12a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z'/><path d='M28 5V13a2 2 0 0 0 2 2H38'/><path d='M17 29L23 23A2.83 2.83 0 0 1 27 27L21 33A2.83 2.83 0 0 0 25 37L31 31'/></svg>\") center/contain no-repeat}";
		const cssMigrate = ".SKV_scopeBar{gap:6px;padding:2px;max-width:100%;overflow-x:auto;scrollbar-width:thin;display:flex;align-items:center}.SKV_migrateSection{flex-direction:column;gap:6px;display:flex}.SKV_migrateLabel{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;margin:0}.SKV_migrateFromValue{color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px;margin:0;word-break:break-all}.SKV_migrateList{border:1px solid var(--dsw-alias-border-l2);border-radius:8px;max-height:220px;overflow-y:auto;margin:0;padding:4px;list-style:none;display:flex;flex-direction:column;gap:2px}.SKV_migrateItem{font:inherit;color:var(--dsw-alias-label-primary);cursor:pointer;background:0 0;border:none;border-radius:6px;padding:6px 10px;font-size:13px;line-height:20px;text-align:left;display:flex;align-items:center;gap:8px}.SKV_migrateItem:hover{background:var(--dsw-alias-interactive-bg-hover)}.SKV_migrateItem input{margin:0;accent-color:var(--dsw-alias-state-business-primary)}.SKV_migrateItemName{flex:1;min-width:0;text-overflow:ellipsis;white-space:nowrap;overflow:hidden}.SKV_migrateItemState{color:var(--dsw-alias-label-tertiary);font-size:11px;flex:none}.SKV_migrateSelectAll{font:inherit;color:var(--dsw-alias-state-business-primary);cursor:pointer;background:0 0;border:none;padding:0;font-size:12px;line-height:18px}.SKV_migrateHint{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px;margin:0}.SKV_migrateResult{border-radius:8px;padding:8px 12px;font-size:12px;line-height:18px;margin:0}.SKV_migrateResult[data-ok=true]{background:color-mix(in srgb, var(--dsw-alias-state-success-primary) 10%, transparent);color:var(--dsw-alias-state-success-primary)}.SKV_migrateResult[data-ok=false]{background:color-mix(in srgb, var(--dsw-alias-state-warning-primary) 10%, transparent);color:var(--dsw-alias-state-warning-primary)}.SKV_migrateResultList{margin:4px 0 0;padding:0;list-style:none;display:flex;flex-direction:column;gap:2px;max-height:120px;overflow-y:auto}.SKV_wsPath{min-width:0;text-overflow:ellipsis;white-space:nowrap;overflow:hidden;display:block}.SKV_migrateOptionLabel{min-width:0;text-overflow:ellipsis;white-space:nowrap;overflow:hidden}.SKV_scopeOptions{max-height:132px;overflow-y:auto;scrollbar-width:thin}.SKV_migrateList{max-height:148px}.SKV_scopeBox{overflow-y:auto;scrollbar-width:thin}.SKV_select{width:100%;box-sizing:border-box;height:32px;font:inherit;font-size:13px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:0 8px}.SKV_select:focus-visible{border-color:var(--dsw-alias-state-business-primary);box-shadow:0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-business-primary) 18%, transparent);outline:none}.SKV_groupBody{display:flex;gap:16px;min-height:0}.SKV_groupSide{width:150px;flex:none;display:flex;flex-direction:column;gap:2px;min-width:0}.SKV_groupNewBtn{display:flex;align-items:center;gap:6px;justify-content:flex-start;font:inherit;font-size:13px;color:var(--dsw-alias-state-business-primary);cursor:pointer;background:0 0;border:1px dashed var(--dsw-alias-border-l1);border-radius:8px;padding:7px 10px;margin-bottom:6px;text-align:left}.SKV_groupNewBtn:hover{background:var(--dsw-alias-interactive-bg-hover)}.SKV_groupSideLabel{font-size:12px;color:var(--dsw-alias-label-tertiary);padding:0 10px;margin-bottom:2px}.SKV_groupSideItem{display:flex;align-items:center;gap:8px;padding:7px 10px;border-radius:6px;font:inherit;font-size:13px;cursor:pointer;color:var(--dsw-alias-label-secondary);background:0 0;border:none;text-align:left;min-width:0}.SKV_groupSideItem:hover{background:var(--dsw-alias-interactive-bg-hover)}.SKV_groupSideItem[data-active=true]{background:color-mix(in srgb, var(--dsw-alias-state-business-primary) 12%, transparent);color:var(--dsw-alias-state-business-primary);font-weight:500}.SKV_groupMain{flex:1;min-width:0;display:flex;flex-direction:column;gap:12px}.SKV_field{display:flex;flex-direction:column;gap:6px}.SKV_fieldLabel{font-size:12px;color:var(--dsw-alias-label-secondary);margin:0}.SKV_skillListBox{border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:0 10px;max-height:220px;overflow-y:auto}.SKV_skillRow{display:flex;align-items:center;gap:10px;padding:8px 4px;border-bottom:0.5px solid var(--dsw-alias-border-l2);font:inherit;color:var(--dsw-alias-label-primary);cursor:pointer;min-width:0}.SKV_skillRow:last-child{border-bottom:none}.SKV_skillRow:hover{background:var(--dsw-alias-interactive-bg-hover)}.SKV_skillRow input{margin:0;accent-color:var(--dsw-alias-state-business-primary);flex:none}.SKV_skillName{flex:1;min-width:0;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.SKV_skillBadge{font-size:12px;padding:2px 8px;border-radius:5px;white-space:nowrap;flex:none}.SKV_skillBadge[data-on=true]{background:color-mix(in srgb, var(--dsw-alias-state-success-primary) 12%, transparent);color:var(--dsw-alias-state-success-primary)}.SKV_skillBadge[data-on=false]{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-tertiary)}.SKV_countRow{display:flex;align-items:center;justify-content:space-between;margin-bottom:6px}.SKV_countText{font-size:12px;color:var(--dsw-alias-label-secondary);margin:0}.SKV_dialogFooter{display:flex;align-items:center;justify-content:space-between;margin-top:12px;padding-top:12px;border-top:0.5px solid var(--dsw-alias-border-l2)}.SKV_dangerBtn{font:inherit;font-size:13px;color:var(--dsw-alias-state-error-primary);cursor:pointer;background:0 0;border:1px solid transparent;border-radius:6px;padding:5px 10px}.SKV_dangerBtn:hover:not(:disabled){background:color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent)}.SKV_dangerBtn:disabled{cursor:default;opacity:.6}.SKV_textInput{width:100%;box-sizing:border-box;height:32px;font:inherit;font-size:13px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:8px;outline:none;padding:0 10px}.SKV_textInput::placeholder{color:var(--dsw-alias-label-tertiary)}.SKV_textInput:focus-visible{border-color:var(--dsw-alias-state-business-primary);box-shadow:0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-business-primary) 18%, transparent)}.SKV_scopeBox{width:640px}.SKV_groupSide{width:170px}.SKV_groupSideItem{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.SKV_select{appearance:none;-webkit-appearance:none;width:100%;box-sizing:border-box;height:32px;font:inherit;font-size:13px;color:var(--dsw-alias-label-primary);background-color:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:0 30px 0 10px;background-image:url('data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%2712%27 height=%2712%27 viewBox=%270 0 16 16%27 fill=%27none%27%3E%3Cpath d=%27M4 6l4 4 4-4%27 stroke=%27%23888%27 stroke-width=%271.6%27 stroke-linecap=%27round%27 stroke-linejoin=%27round%27/%3E%3C/svg%3E');background-repeat:no-repeat;background-position:right 10px center}.SKV_select:hover{border-color:var(--dsw-alias-border-l1)}.SKV_targetBox{border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:4px;max-height:152px;overflow-y:auto;scrollbar-width:thin}.SKV_targetItem{display:flex;align-items:center;gap:8px;padding:7px 6px;font:inherit;font-size:13px;color:var(--dsw-alias-label-primary);cursor:pointer;background:0 0;border:none;border-bottom:0.5px solid var(--dsw-alias-border-l2);width:100%;text-align:left;min-width:0}.SKV_targetItem:last-child{border-bottom:none}.SKV_targetItem:hover{background:var(--dsw-alias-interactive-bg-hover)}.SKV_targetItem[data-active=true]{background:color-mix(in srgb, var(--dsw-alias-state-business-primary) 8%, transparent)}.SKV_targetItem input{margin:0;accent-color:var(--dsw-alias-state-business-primary);flex:none}.SKV_skillListBox{max-height:180px};.SKV_groupBar{gap:6px;padding:2px;display:flex;flex-wrap:wrap;align-items:center}.SKV_groupItem{font:inherit;color:var(--dsw-alias-label-secondary);cursor:pointer;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:999px;padding:3px 11px;font-size:12px;line-height:18px;white-space:nowrap;flex:none}.SKV_groupItem:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover);border-color:var(--dsw-alias-border-l1)}.SKV_groupItem[data-active=true]{background:color-mix(in srgb, var(--dsw-alias-state-business-primary) 12%, transparent);border-color:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-state-business-primary);font-weight:500}.SKV_groupSep{display:none}.SKV_scopeSelect{display:inline-flex;align-items:center;gap:12px;box-sizing:border-box;height:36px;max-width:100%;padding:0 14px;border:none;border-radius:18px;background:var(--dsw-alias-bg-module-platform);font:inherit;font-size:14px;line-height:22px;color:var(--dsw-alias-label-primary);cursor:pointer}.SKV_scopeSelect:hover{background:var(--dsw-alias-interactive-bg-hover)}.SKV_scopeSelectLabel{min-width:0;max-width:320px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.SKV_scopeSelectChevron{flex:none;color:var(--dsw-alias-label-tertiary)}";
const cssCategory = ".SKV_categoryBar{display:flex;align-items:center;gap:6px;margin-bottom:6px;flex-wrap:wrap}.SKV_categoryLabel{font-size:12px;color:var(--dsw-alias-label-tertiary);flex:none;margin-right:2px}.SKV_categoryChip{font:inherit;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);cursor:pointer;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:999px;padding:2px 10px;white-space:nowrap;flex:none}.SKV_categoryChip:hover{background:var(--dsw-alias-interactive-bg-hover)}.SKV_categoryChip[data-active=true]{background:color-mix(in srgb, var(--dsw-alias-state-business-primary) 12%, transparent);border-color:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-state-business-primary)}";
const cssTree = ".SKV_treeFolder{grid-column:1/-1;display:flex;flex-direction:column;gap:10px}.SKV_treeFolderHeader{display:flex;align-items:center;gap:6px;width:100%;font:inherit;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary);cursor:pointer;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:7px 10px;text-align:left}.SKV_treeFolderHeader:hover{background:var(--dsw-alias-interactive-bg-hover)}.SKV_treeFolderName{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.SKV_treeFolderCount{color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;font-size:12px;line-height:18px;flex:none}.SKV_treeChevron{transition:transform .15s;transform:rotate(-90deg)}.SKV_treeChevronOpen{transition:transform .15s;transform:rotate(0deg)}";
const cssEffects = "@keyframes skvFadeIn{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:translateY(0)}}@keyframes skvFadeOnly{from{opacity:0}to{opacity:1}}@keyframes skvPopIn{from{opacity:0;transform:translateY(-4px) scale(.97)}to{opacity:1;transform:translateY(0) scale(1)}}@keyframes skvPulse{0%,100%{opacity:.55}50%{opacity:1}}.SKV_status{animation:skvPulse 1.6s ease-in-out infinite}.SKV_card{transition:border-color .18s cubic-bezier(.22,.61,.36,1),box-shadow .18s cubic-bezier(.22,.61,.36,1)}.SKV_card:hover{border-color:var(--dsw-alias-border-l1)}.SKV_cardContent{transition:background-color .15s ease}.SKV_cardContent:hover{background:var(--dsw-alias-interactive-bg-hover)}.SKV_cardContent:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}.SKV_cardDetails{animation:skvFadeIn .18s cubic-bezier(.22,.61,.36,1)}.SKV_cards{animation:skvFadeOnly .2s ease}.SKV_addMenu{animation:skvPopIn .15s cubic-bezier(.22,.61,.36,1)}.SKV_dropHint{animation:skvFadeOnly .15s ease}.SKV_scopeOverlay{animation:skvFadeOnly .15s ease}.SKV_scopeBox{animation:skvPopIn .18s cubic-bezier(.22,.61,.36,1)}.SKV_searchField,.SKV_textInput,.SKV_select{transition:border-color .15s ease,box-shadow .15s ease}.SKV_categoryChip,.SKV_migrateItem,.SKV_targetItem,.SKV_scopeOption{transition:background-color .15s ease,border-color .15s ease,color .15s ease}.SKV_iconButton,.SKV_addMenuButton,.SKV_deleteButton,.SKV_noticeButton,.SKV_scopeAction,.SKV_dangerBtn,.SKV_groupNewBtn,.SKV_migrateSelectAll{transition:background-color .15s ease,border-color .15s ease,transform .1s ease}.SKV_iconButton:active:not(:disabled),.SKV_deleteButton:active:not(:disabled),.SKV_scopeAction:active,.SKV_addMenuButton:active,.SKV_dangerBtn:active:not(:disabled),.SKV_groupNewBtn:active{transform:scale(.96)}.SKV_iconButton:focus-visible,.SKV_deleteButton:focus-visible,.SKV_scopeAction:focus-visible,.SKV_switch:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}.SKV_fieldLabel,.SKV_groupSideLabel,.SKV_migrateLabel,.SKV_categoryLabel{font-size:11px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:var(--dsw-alias-label-tertiary)}.SKV_scopeBox{padding:20px;gap:14px}.SKV_groupSide{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:10px;padding:8px;box-sizing:border-box}.SKV_groupNewBtn{align-items:center;gap:6px}.SKV_groupNewBtn svg{flex:none}.SKV_groupDelete{align-items:center;justify-content:center}.SKV_migrateResult{display:flex;align-items:center;gap:7px}.SKV_migrateResult svg{flex:none}.SKV_dialogFooter{gap:12px}@media (prefers-reduced-motion: reduce){.SKV_page *{animation-duration:.001ms!important;animation-iteration-count:1!important}.SKV_section *{animation-duration:.001ms!important;animation-iteration-count:1!important;transition-duration:.001ms!important}}";
// 末条规则把作用域下拉限制为最多 11 行可见（Menu 项 min-height 40px × 11 + 卡片 padding 8px = 448px），
// 超出部分在宿主 Menu 自己的 .viewport 里滚动。Menu 以 portal 渲染到 document.body，
// 拿不到它的 DOM 层级，故用 :has() 以「我们的下拉正打开」为条件精确限定，
// 不影响宿主自己的其它菜单；:has() 不可用时该规则失效，退化为原来的整屏上限。
const cssChipRefresh = ".SKV_scopeBar{gap:4px;padding:2px 2px 6px}.SKV_groupBar{gap:5px;padding:2px}.SKV_groupItem{background:transparent;border:1px solid transparent;border-radius:8px;padding:6px 12px;font-size:13px;line-height:18px}.SKV_groupItem:hover{background:var(--dsw-alias-interactive-bg-hover);border-color:transparent;color:var(--dsw-alias-label-primary)}.SKV_groupItem[data-active=true]{background:color-mix(in srgb, var(--dsw-alias-state-business-primary) 14%, transparent);border-color:transparent;font-weight:500}.SKV_categoryBar{gap:6px 8px}.SKV_categoryChip{background:transparent;border:1px solid transparent;border-radius:7px;padding:5px 12px;font-size:12px}.SKV_categoryChip:hover{background:var(--dsw-alias-interactive-bg-hover);border-color:transparent}.SKV_categoryChip[data-active=true]{background:color-mix(in srgb, var(--dsw-alias-state-business-primary) 14%, transparent);border-color:transparent;font-weight:500}body:has(.SKV_scopeSelect[aria-expanded=true])>div[role=menu]{max-height:min(448px,calc(100vh - 24px))}";
// 分组：对话框侧栏、分组横栏 chip（含启用/总数）与卡片上方的整组启停胶囊按钮（补齐 2.0.2 的 cssGroupDelete）
const cssGroups = ".SKV_groupItemWrap{position:relative;display:inline-flex;align-items:center;gap:2px}.SKV_groupSideItemWrap{position:relative;display:flex;align-items:center;min-width:0}.SKV_groupSideItemWrap .SKV_groupSideItem{flex:1;min-width:0}.SKV_groupDelete{display:none;width:16px;height:16px;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:12px;line-height:14px;cursor:pointer;background:0 0;border:none;border-radius:999px;padding:0;margin-left:2px;flex:none}.SKV_groupSideItemWrap:hover .SKV_groupDelete{display:inline-flex}.SKV_groupDelete:hover{color:var(--dsw-alias-state-error-primary);background:color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent)}.SKV_groupDelete[data-confirm=true]{display:inline-flex;width:auto;height:18px;padding:0 7px;color:var(--dsw-alias-state-error-primary);background:color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent)}.SKV_groupToggle{font:inherit;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;white-space:nowrap;cursor:pointer;background:0 0;border:1px solid var(--dsw-alias-border-l2);border-radius:999px;padding:1px 7px;margin-left:2px;flex:none}.SKV_groupToggle:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}.SKV_groupToggle[data-on=true]{color:var(--dsw-alias-state-success-primary);border-color:color-mix(in srgb, var(--dsw-alias-state-success-primary) 40%, transparent)}.SKV_groupToggle:disabled{opacity:.6;cursor:not-allowed}.SKV_groupItem{display:inline-flex;align-items:center}.SKV_groupItemCount{color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;font-size:11px;line-height:15px;margin-left:4px}.SKV_groupItem[data-active=true] .SKV_groupItemCount{color:inherit}.SKV_groupBulkRow{display:flex;align-items:center;gap:8px;margin:0 0 8px}.SKV_pluginToggle{display:inline-flex;align-items:center;gap:6px;margin-left:auto;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;cursor:pointer;white-space:nowrap}.SKV_pluginToggle input{margin:0;accent-color:var(--dsw-alias-state-business-primary)}.SKV_pluginToggle:hover{color:var(--dsw-alias-label-primary)}.SKV_groupBulkBtn{font:inherit;font-size:12px;line-height:18px;color:var(--dsw-alias-state-business-primary);cursor:pointer;background:color-mix(in srgb, var(--dsw-alias-state-business-primary) 10%, transparent);border:1px solid color-mix(in srgb, var(--dsw-alias-state-business-primary) 35%, transparent);border-radius:999px;padding:4px 14px;white-space:nowrap;flex:none}.SKV_groupBulkBtn:hover:not(:disabled){background:color-mix(in srgb, var(--dsw-alias-state-business-primary) 16%, transparent)}.SKV_groupBulkBtn:disabled{cursor:default;opacity:.55}";
		// 三栏外壳（v2.1.6 重构）：左轨工作区 / 中栏「分组·来源」/ 右侧主区。
		// 颜色一律走宿主 token（--dsw-alias-*）——设计稿只是深色示意，它的十六进制值
		// 一个都不抄进来，面板才能跟着宿主的深/浅主题走。
		// 主区单独一层滚动容器（.SKV_mainScroll），这样底部批量栏与顶部 Toast 能相对
		// .SKV_mainCol 绝对定位、不随列表滚走。
		const cssShell = ".SKV_page[data-tab=skills],.SKV_page[data-tab=mcp]{align-items:stretch;gap:12px;padding:18px 0 0;overflow:hidden}.SKV_page[data-tab=skills]>.SKV_pageTop,.SKV_page[data-tab=mcp]>.SKV_pageTop{padding:0 clamp(20px,3vw,40px)}.SKV_page[data-tab=skills]>.SKV_tabs,.SKV_page[data-tab=mcp]>.SKV_tabs{gap:22px;padding:0 clamp(20px,3vw,40px)}.SKV_page[data-tab=skills]>.SKV_pageTop,.SKV_page[data-tab=skills]>.SKV_tabs,.SKV_page[data-tab=mcp]>.SKV_pageTop,.SKV_page[data-tab=mcp]>.SKV_tabs{max-width:none;width:100%;box-sizing:border-box}.SKV_page[data-tab=skills]>*,.SKV_page[data-tab=mcp]>*{max-width:none}.SKV_page[data-tab=mcp]>.MCP_section{box-sizing:border-box;width:100%;max-width:none;margin:0;padding:0;flex:1;min-height:0;overflow:hidden;display:flex;flex-direction:column}@keyframes skvTabIn{from{opacity:0;transform:translateY(3px)}to{opacity:1;transform:none}}.SKV_page[data-tab]>.SKV_section,.SKV_page[data-tab]>.MCP_section{animation:skvTabIn .2s cubic-bezier(.3,.8,.2,1)}"
			// 页签下划线：不用边框色切换（会瞬移），改成一条从中间长出来的指示条。
			+ ".SKV_tab{position:relative;padding:8px 2px 10px;font-size:13.5px;border-bottom-color:transparent!important}"
			+ ".SKV_tab::after{content:\"\";position:absolute;left:2px;right:2px;bottom:-1px;height:2px;border-radius:2px;background:var(--dsw-alias-state-business-primary);transform:scaleX(0);transition:transform .28s cubic-bezier(.3,.8,.2,1)}"
			+ ".SKV_tab[data-active=true]::after{transform:scaleX(1)}"
			+ ".SKV_section{max-width:none;flex:1;min-height:0;flex-direction:row;gap:0;overflow:hidden}"
			+ ".SKV_rail{flex:none;width:188px;display:flex;flex-direction:column;min-height:0;overflow:hidden;background:var(--dsw-alias-bg-layer-2);border-right:1px solid var(--dsw-alias-border-l2)}"
			+ ".SKV_railHead{padding:18px 22px 8px;color:var(--dsw-alias-label-tertiary);font-size:12.5px;line-height:18px}"
			+ ".SKV_railList{position:relative;flex:1;min-height:0;overflow-y:auto;padding:4px 12px 14px 14px;scrollbar-width:thin}"
			+ ".SKV_railItem{display:flex;align-items:center;justify-content:space-between;width:100%;height:34px;margin:2px 0;padding:0 10px;border:0;border-radius:8px;background:0 0;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;line-height:20px;text-align:left;cursor:pointer;transition:background-color .18s cubic-bezier(.3,.8,.2,1),color .18s cubic-bezier(.3,.8,.2,1)}"
			+ ".SKV_railItem:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}"
			+ ".SKV_railItem[data-active=true]{background:color-mix(in srgb, var(--dsw-alias-state-business-primary) 14%, transparent);color:var(--dsw-alias-label-primary)}"
			+ ".SKV_railItem[data-drop-hover=true]{background:color-mix(in srgb, var(--dsw-alias-state-business-primary) 20%, transparent);color:var(--dsw-alias-label-primary);outline:1.5px dashed var(--dsw-alias-state-business-primary);outline-offset:-1px}"
			+ ".SKV_railItemName{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}"
			+ ".SKV_railItemCount{flex:none;margin-left:8px;font-size:11.5px;line-height:18px;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-tertiary)}"
			+ ".SKV_railItem[data-active=true] .SKV_railItemCount{color:inherit;opacity:.75}"
			+ ".SKV_railBar{position:absolute;left:0;top:0;width:3px;height:18px;border-radius:0 3px 3px 0;background:var(--dsw-alias-state-business-primary);box-shadow:0 0 10px color-mix(in srgb, var(--dsw-alias-state-business-primary) 70%, transparent);transition:transform .3s cubic-bezier(.3,.8,.2,1);pointer-events:none}"
			
			
			
			+ ".SKV_pane{flex:none;width:204px;display:flex;flex-direction:column;min-height:0;overflow:hidden;background:var(--dsw-alias-bg-layer-1);border-right:1px solid var(--dsw-alias-border-l2)}"
			+ ".SKV_paneHead{flex:none;display:flex;align-items:center;gap:8px;padding:18px 16px 8px}"
			+ ".SKV_paneTitle{min-width:0;margin:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:15px;font-weight:600;line-height:22px}"
			+ ".SKV_paneModes{flex:none;margin-left:auto;display:inline-flex;padding:1px;border:1px solid var(--dsw-alias-border-l2);border-radius:999px;background:var(--dsw-alias-bg-layer-3)}"
			+ ".SKV_paneMode{font:inherit;font-size:11.5px;line-height:16px;color:var(--dsw-alias-label-tertiary);background:0 0;border:0;border-radius:999px;padding:2px 8px;cursor:pointer;transition:background-color .18s cubic-bezier(.3,.8,.2,1),color .18s cubic-bezier(.3,.8,.2,1)}"
			+ ".SKV_paneMode[data-active=true]{background:var(--dsw-alias-interactive-bg-hover-solid);color:var(--dsw-alias-label-primary)}"
			+ ".SKV_paneMode:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}"
			+ ".SKV_paneList{flex:1;min-height:0;overflow-y:auto;padding:4px 12px;display:flex;flex-direction:column;gap:2px;scrollbar-width:thin}"
			+ ".SKV_paneRow{display:flex;align-items:center;gap:4px;min-width:0;border-radius:8px;transition:background-color .18s cubic-bezier(.3,.8,.2,1)}"
			+ ".SKV_paneRow[data-drop-hover=true]{background:color-mix(in srgb, var(--dsw-alias-state-business-primary) 18%, transparent);outline:1.5px dashed var(--dsw-alias-state-business-primary);outline-offset:-1px}"
			+ ".SKV_paneRow>.SKV_paneItem{flex:1;min-width:0;width:auto}"
			+ ".SKV_paneItem{display:flex;align-items:center;justify-content:space-between;width:100%;padding:7px 12px;border:0;border-radius:8px;background:0 0;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;line-height:18px;text-align:left;cursor:pointer;transition:background-color .18s cubic-bezier(.3,.8,.2,1),color .18s cubic-bezier(.3,.8,.2,1)}"
			+ ".SKV_paneItem:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}"
			+ ".SKV_paneItem[data-active=true]{background:var(--dsw-alias-interactive-bg-hover-solid);color:var(--dsw-alias-label-primary);font-weight:500}"
			+ ".SKV_paneItem:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}"
			+ ".SKV_paneItemName{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}"
			+ ".SKV_paneItemCount{flex:none;margin-left:8px;font-size:11.5px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}"
			+ ".SKV_paneGroupToggle{flex:none;height:22px;padding:0 6px;border:1px solid var(--dsw-alias-border-l2);border-radius:999px;background:0 0;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:11px;line-height:20px;font-variant-numeric:tabular-nums;cursor:pointer;transition:background-color .18s ease,color .18s ease,border-color .18s ease}"
			+ ".SKV_paneGroupToggle[data-on=true]{color:var(--dsw-alias-state-success-primary);border-color:color-mix(in srgb, var(--dsw-alias-state-success-primary) 40%, transparent);background:color-mix(in srgb, var(--dsw-alias-state-success-primary) 10%, transparent)}"
			+ ".SKV_paneGroupToggle:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}"
			+ ".SKV_paneGroupToggle:disabled{opacity:.45;cursor:default}"
			+ ".SKV_paneGroupEdit{flex:none;width:22px;height:22px;padding:0;border:0;border-radius:6px;background:0 0;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:12px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;opacity:.75;transition:background-color .18s ease,opacity .18s ease,color .18s ease}"
			+ ".SKV_paneGroupEdit:hover{opacity:1;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}"
			+ ".SKV_paneNew{flex:none;display:flex;align-items:center;gap:8px;margin:8px 12px 16px;padding:8px 12px;border:1px dashed var(--dsw-alias-border-l1);border-radius:8px;background:0 0;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:12.5px;line-height:18px;text-align:left;cursor:pointer}"
			+ ".SKV_paneNew:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover)}"
			+ ".SKV_mainCol{position:relative;flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;overflow:hidden}"
			+ ".SKV_mainScroll{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;padding:22px clamp(20px,3vw,40px) 96px;display:flex;flex-direction:column;align-items:center;scrollbar-width:thin}"
			+ ".SKV_mainScroll>.SKV_catalog{width:100%;max-width:780px}"
			+ ".SKV_toolRow{display:flex;align-items:center;justify-content:space-between;gap:12px}"
			+ ".SKV_toolRow h3{margin:0;font-size:15px;font-weight:600;line-height:22px}"
			+ ".SKV_toolRow h3 span{margin-left:6px;color:var(--dsw-alias-label-tertiary);font-weight:400;font-variant-numeric:tabular-nums}"
			+ ".SKV_toolButtons{flex:none;display:flex;align-items:center;gap:8px}"
			+ ".SKV_toolButton{position:relative;box-sizing:border-box;width:36px;height:32px;display:inline-flex;align-items:center;justify-content:center;border:0;border-radius:8px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary);font:inherit;cursor:pointer;transition:background-color .18s cubic-bezier(.3,.8,.2,1),color .18s cubic-bezier(.3,.8,.2,1)}"
			+ ".SKV_toolButton:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-solid);color:var(--dsw-alias-label-primary)}"
			+ ".SKV_toolButton[data-active=true]{color:var(--dsw-alias-state-business-primary)}"
			+ ".SKV_toolButton:disabled{cursor:default;opacity:.5}"
			+ ".SKV_toolButton:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}"
			+ ".SKV_toolButton:hover:not(:disabled)::after{content:attr(aria-label);position:absolute;top:calc(100% + 6px);right:0;z-index:40;white-space:nowrap;background:var(--dsw-alias-tooltip-bg);color:var(--dsw-alias-toast-label);font-size:12px;line-height:18px;padding:3px 8px;border-radius:6px;box-shadow:var(--dsw-shadow-lv1);pointer-events:none}"
			// 简洁模式的工作区下拉：自带定位，不依赖宿主 Menu 的 portal/锚点测量
			+ ".SKV_scopeMenuWrap{position:relative;display:inline-flex}"
			+ ".SKV_scopeMenuOverlay{position:fixed;inset:0;z-index:29}"
			+ ".SKV_scopeMenu{position:absolute;left:0;top:calc(100% + 6px);z-index:30;box-sizing:border-box;min-width:220px;max-width:min(360px,calc(100vw - 48px));max-height:min(448px,calc(100vh - 32px));overflow-y:auto;scrollbar-width:thin;display:flex;flex-direction:column;gap:2px;padding:6px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-3);box-shadow:var(--dsw-shadow-lv2)}"
			+ ".SKV_scopeMenuItem{display:flex;align-items:center;gap:8px;width:100%;min-height:34px;padding:0 10px;border:0;border-radius:8px;background:0 0;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;line-height:20px;text-align:left;cursor:pointer;white-space:nowrap}"
			+ ".SKV_scopeMenuItem:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}"
			+ ".SKV_scopeMenuItem[data-active=true]{color:var(--dsw-alias-label-primary);background:color-mix(in srgb, var(--dsw-alias-state-business-primary) 12%, transparent)}"
			+ ".SKV_scopeMenuItemLabel{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}"
			+ ".SKV_scopeMenuItemCount{flex:none;font-size:11.5px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}"
			+ ".SKV_scopeMenuItemCheck{flex:none;color:var(--dsw-alias-state-business-primary)}"
			+ ".SKV_filterBar{display:flex;flex-direction:column;gap:2px;margin:2px 0 10px}"
			// 简洁模式：内容区放宽一点，卡片恢复成一行两个（旧版就是这么排的，Issue #50）
			+ ".SKV_section[data-layout=compact] .SKV_mainScroll>.SKV_catalog{max-width:940px}"
			+ ".SKV_section[data-layout=compact] .SKV_cards{grid-template-columns:repeat(2,minmax(0,1fr));align-items:start}"
			+ "@media (max-width:900px){.SKV_section[data-layout=compact] .SKV_cards{grid-template-columns:minmax(0,1fr)}}"
			// 820px 及以下由 JS 直接把外壳换成简洁（Issue #71），正常情况下这三条收窄规则用不到；
			// 留着是 matchMedia 不可用时的兜底：那时仍是三栏，至少把左右两栏挤窄一点。主区留白两者通用。
			+ "@media (max-width:820px){.SKV_rail{width:140px}.SKV_pane{width:150px}.SKV_mainScroll{padding:20px 20px 96px}}";
		// 卡片行（v2.1.6 重构）：[勾选框][图标][名称 + 描述][红绿灯 + 删除]。
		// 勾选框用原生 input（accent-color 跟随宿主主题），批量模式之外宽度收缩到 0。
		const cssRow = ".SKV_cards{grid-template-columns:minmax(0,1fr)}"
			+ ".SKV_cardRow{display:flex;align-items:center;padding:10px 12px;transition:background-color .18s cubic-bezier(.3,.8,.2,1)}"
			+ ".SKV_card[data-selected=true]{border-color:var(--dsw-alias-state-business-primary);background:color-mix(in srgb, var(--dsw-alias-state-business-primary) 12%, transparent)}"
			+ ".SKV_card[data-dragging=true]{opacity:.5}"
			+ ".SKV_card[data-removing=true]{pointer-events:none;opacity:0;transform:translateX(14px)}"
			+ ".SKV_check{display:flex;align-items:center;flex:none;width:0;margin-right:0;overflow:hidden;transition:width .22s cubic-bezier(.3,.8,.2,1),margin .22s cubic-bezier(.3,.8,.2,1)}"
			+ ".SKV_section[data-batch=true] .SKV_check{width:18px;margin-right:12px}"
			+ ".SKV_checkBox{box-sizing:border-box;width:18px;height:18px;flex:none;margin:0;cursor:pointer;accent-color:var(--dsw-alias-state-business-primary)}"
			+ ".SKV_rowIcon{flex:none;display:inline-flex;align-items:center;justify-content:center;width:34px;height:34px;margin-right:14px;border-radius:8px;background:color-mix(in srgb, var(--dsw-alias-label-primary) 5%, transparent);color:var(--dsw-alias-label-tertiary)}"
			+ ".SKV_rowText{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;padding:2px 0;border:0;border-radius:6px;background:0 0;color:inherit;font:inherit;text-align:left;cursor:pointer}"
			+ ".SKV_rowText:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}"
			+ ".SKV_rowName{font-size:14px;font-weight:600;line-height:20px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;transition:color .2s ease}"
			+ ".SKV_rowName[data-disabled=true]{color:var(--dsw-alias-label-tertiary)}"
			+ ".SKV_rowDesc{color:var(--dsw-alias-label-tertiary);font-size:12.5px;line-height:18px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}"
			+ ".SKV_rowControls{flex:none;display:flex;align-items:center;gap:8px;margin-left:14px}"
			+ ".SKV_traffic{display:inline-flex;align-items:center;gap:6px;padding:9px 11px;border:0;border-radius:999px;background:color-mix(in srgb, var(--dsw-alias-label-primary) 6%, transparent);cursor:pointer;transition:background-color .18s cubic-bezier(.3,.8,.2,1)}"
			+ ".SKV_traffic:hover:not(:disabled){background:color-mix(in srgb, var(--dsw-alias-label-primary) 12%, transparent)}"
			+ ".SKV_traffic:disabled{cursor:default;opacity:.55}"
			+ ".SKV_traffic:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}"
			+ ".SKV_trafficDot{display:block;width:9px;height:9px;border-radius:50%;transition:opacity .25s cubic-bezier(.3,.8,.2,1),box-shadow .25s cubic-bezier(.3,.8,.2,1)}"
			+ ".SKV_trafficRed{background:var(--dsw-alias-state-error-primary);opacity:.25}"
			+ ".SKV_trafficGreen{background:var(--dsw-alias-state-success-primary);opacity:.25}"
			+ ".SKV_traffic[data-on=true] .SKV_trafficGreen{opacity:1;box-shadow:0 0 9px var(--dsw-alias-state-success-primary)}"
			+ ".SKV_traffic[data-on=false] .SKV_trafficRed{opacity:1;box-shadow:0 0 9px var(--dsw-alias-state-error-primary)}"
			+ ".SKV_rowDelete{box-sizing:border-box;width:32px;height:27px;display:inline-flex;align-items:center;justify-content:center;border:0;border-radius:999px;background:color-mix(in srgb, var(--dsw-alias-label-primary) 6%, transparent);color:var(--dsw-alias-label-tertiary);cursor:pointer;transition:background-color .18s cubic-bezier(.3,.8,.2,1),color .18s cubic-bezier(.3,.8,.2,1)}"
			+ ".SKV_rowDelete:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-danger);color:var(--dsw-alias-state-error-primary)}"
			+ ".SKV_rowDelete:disabled{cursor:default;opacity:.5}"
			+ ".SKV_rowDelete:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}"
			+ ".SKV_empty{margin:0;padding:56px 0;text-align:center;color:var(--dsw-alias-label-tertiary);font-size:13px;line-height:20px}"
			+ ".SKV_batchBar{position:absolute;left:50%;bottom:22px;z-index:20;display:flex;align-items:center;gap:14px;padding:10px 12px 10px 18px;border:1px solid var(--dsw-alias-border-l1);border-radius:14px;background:var(--dsw-alias-bg-layer-3);box-shadow:var(--dsw-shadow-lv2);white-space:nowrap;opacity:0;transform:translate(-50%,24px);pointer-events:none;transition:opacity .26s cubic-bezier(.3,.8,.2,1),transform .26s cubic-bezier(.3,.8,.2,1)}"
			+ ".SKV_section[data-batch=true] .SKV_batchBar{opacity:1;transform:translate(-50%,0);pointer-events:auto}"
			+ ".SKV_batchCount{font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary)}"
			+ ".SKV_batchBtn{font:inherit;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary);background:0 0;border:0;border-radius:9px;padding:7px 14px;cursor:pointer;transition:background-color .18s cubic-bezier(.3,.8,.2,1),color .18s cubic-bezier(.3,.8,.2,1)}"
			+ ".SKV_batchBtn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}"
			+ ".SKV_batchGo{background:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-state-business-on-primary, #fff)}"
			+ ".SKV_batchGo:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover);color:var(--dsw-alias-state-business-on-primary, #fff)}"
			+ ".SKV_batchGo:disabled{cursor:default;opacity:.4}"
			+ ".SKV_toast{position:absolute;left:50%;top:20px;z-index:30;display:flex;align-items:center;gap:14px;max-width:min(680px,90%);padding:9px 16px;border-radius:10px;background:var(--dsw-alias-toast-bg);color:var(--dsw-alias-toast-label);box-shadow:var(--dsw-shadow-lv2);opacity:0;transform:translate(-50%,-12px);pointer-events:none;transition:opacity .24s cubic-bezier(.3,.8,.2,1),transform .24s cubic-bezier(.3,.8,.2,1)}"
			+ ".SKV_toast[data-show=true]{opacity:1;transform:translate(-50%,0);pointer-events:auto}"
			+ ".SKV_toastText{font-size:13px;line-height:20px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}"
			+ ".SKV_toastAction{flex:none;font:inherit;font-size:13px;line-height:20px;color:var(--dsw-alias-toast-label);background:color-mix(in srgb, var(--dsw-alias-toast-label) 14%, transparent);border:0;border-radius:6px;padding:3px 10px;cursor:pointer;transition:background-color .18s cubic-bezier(.3,.8,.2,1)}"
			+ ".SKV_toastAction:hover{background:color-mix(in srgb, var(--dsw-alias-toast-label) 24%, transparent)}"
			+ ".SKV_toastAction:focus-visible{outline:2px solid var(--dsw-alias-toast-label);outline-offset:1px}";
			
			
			
			
			
			
			;
		const css = cssPage + cssChrome + cssCards + cssAdd + cssScope + cssMigrate + cssCategory + cssTree + cssPanelIcon + cssTheme + cssEffects + cssChipRefresh + cssGroups + cssShell + cssRow ;
		const tagId = "dsh-skill-mcp-panel/SkillsSection.module.css";
		if (typeof document !== "undefined") {
			let tag = document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId) + "]") as HTMLElement | null;
			if (tag === null) {
				tag = document.createElement("style");
				tag.dataset.plugin = "dsh-skill-mcp-panel";
				tag.dataset.pluginCss = tagId;
				document.head.appendChild(tag);
			}
			// 始终用当前版本的样式覆盖，避免残留旧样式标签
			tag.textContent = css;
		}

		// 类名映射（CSS 是内联手写字符串，无法走 CSS Modules）
		const c = {
		tab: "SKV_tab",
		tabs: "SKV_tabs",
		pluginToggle: "SKV_pluginToggle",
			page: "SKV_page",
			pageHead: "SKV_pageHead",
			pageTitle: "SKV_pageTitle",
			pageIntro: "SKV_pageIntro",
			pageTop: "SKV_pageTop",
			updateWrap: "SKV_updateWrap",
			updateHint: "SKV_updateHint",
			updateBtn: "SKV_updateBtn",
			pageBack: "SKV_pageBack",
			section: "SKV_section",
			status: "SKV_status",
			failure: "SKV_failure",
			catalog: "SKV_catalog",
			searchBox: "SKV_searchBox",
			searchIcon: "SKV_searchIcon",
			searchField: "SKV_searchField",
			catalogHeading: "SKV_catalogHeading",
			cards: "SKV_cards",
			card: "SKV_card",
			cardContent: "SKV_cardContent",
			cardLeading: "SKV_cardLeading",
			cardTitle: "SKV_cardTitle",
			cardTrailing: "SKV_cardTrailing",
			statusDot: "SKV_statusDot",
			configTag: "SKV_configTag",
			chevron: "SKV_chevron",
			cardDetails: "SKV_cardDetails",
			meta: "SKV_meta",
			metaProvider: "SKV_metaProvider",
			contentBox: "SKV_contentBox",
			content: "SKV_content",
			failureText: "SKV_failureText",
			cardActions: "SKV_cardActions",
			switchRow: "SKV_switchRow",
			switch: "SKV_switch",
			switchThumb: "SKV_switchThumb",
			switchText: "SKV_switchText",
			opError: "SKV_opError",
			deleteButton: "SKV_deleteButton",
			addActions: "SKV_addActions",
			iconButton: "SKV_iconButton",
			addStatus: "SKV_addStatus",
			addTarget: "SKV_addTarget",
			dropHint: "SKV_dropHint",
			notice: "SKV_notice",
			noticeText: "SKV_noticeText",
			noticeButton: "SKV_noticeButton",
			fileInput: "SKV_fileInput",
                     addMenuWrap: "SKV_addMenuWrap",
                     addMenu: "SKV_addMenu",
                     addMenuTitle: "SKV_addMenuTitle",
                     addMenuButton: "SKV_addMenuButton",
			
			scopeOverlay: "SKV_scopeOverlay",
			scopeBox: "SKV_scopeBox",
			scopeOptions: "SKV_scopeOptions",
			scopeOption: "SKV_scopeOption",
			wsPath: "SKV_wsPath",
			scopeActions: "SKV_scopeActions",
			scopeAction: "SKV_scopeAction",
			scopeCancel: "SKV_scopeCancel",
			scopeConfirm: "SKV_scopeConfirm",
			scopeBar: "SKV_scopeBar",
			scopeSelect: "SKV_scopeSelect",
			scopeSelectLabel: "SKV_scopeSelectLabel",
			scopeSelectChevron: "SKV_scopeSelectChevron",
			scopeMenuWrap: "SKV_scopeMenuWrap",
			scopeMenuOverlay: "SKV_scopeMenuOverlay",
			scopeMenu: "SKV_scopeMenu",
			scopeMenuItem: "SKV_scopeMenuItem",
			scopeMenuItemLabel: "SKV_scopeMenuItemLabel",
			scopeMenuItemCount: "SKV_scopeMenuItemCount",
			scopeMenuItemCheck: "SKV_scopeMenuItemCheck",
			groupBar: "SKV_groupBar",
			groupItem: "SKV_groupItem",
			groupItemCount: "SKV_groupItemCount",
			groupBulkRow: "SKV_groupBulkRow",
			groupBulkBtn: "SKV_groupBulkBtn",
			groupDelete: "SKV_groupDelete",
			groupSep: "SKV_groupSep",
			treeFolder: "SKV_treeFolder",
			treeFolderHeader: "SKV_treeFolderHeader",
			treeFolderName: "SKV_treeFolderName",
			treeFolderCount: "SKV_treeFolderCount",
			treeChevron: "SKV_treeChevron",
			treeChevronOpen: "SKV_treeChevronOpen",
			categoryBar: "SKV_categoryBar",
			categoryLabel: "SKV_categoryLabel",
			categoryChip: "SKV_categoryChip",
			select: "SKV_select",
			groupBody: "SKV_groupBody",
			groupSide: "SKV_groupSide",
			groupNewBtn: "SKV_groupNewBtn",
			groupSideLabel: "SKV_groupSideLabel",
			groupSideItem: "SKV_groupSideItem",
			groupSideItemWrap: "SKV_groupSideItemWrap",
			groupMain: "SKV_groupMain",
			
			field: "SKV_field",
			fieldLabel: "SKV_fieldLabel",
			skillListBox: "SKV_skillListBox",
			skillRow: "SKV_skillRow",
			skillName: "SKV_skillName",
			skillBadge: "SKV_skillBadge",
			countRow: "SKV_countRow",
			countText: "SKV_countText",
			dialogFooter: "SKV_dialogFooter",
			dangerBtn: "SKV_dangerBtn",
			textInput: "SKV_textInput",
			targetBox: "SKV_targetBox",
			targetItem: "SKV_targetItem",
			migrateSection: "SKV_migrateSection",
			migrateLabel: "SKV_migrateLabel",
			migrateFromValue: "SKV_migrateFromValue",
			migrateList: "SKV_migrateList",
			migrateItem: "SKV_migrateItem",
			migrateItemName: "SKV_migrateItemName",
			migrateItemState: "SKV_migrateItemState",
			migrateSelectAll: "SKV_migrateSelectAll",
			migrateHint: "SKV_migrateHint",
			migrateResult: "SKV_migrateResult",
			migrateResultList: "SKV_migrateResultList",
			migrateOptionLabel: "SKV_migrateOptionLabel",
			// v2.1.6 三栏外壳
			rail: "SKV_rail",
			railHead: "SKV_railHead",
			railList: "SKV_railList",
			railItem: "SKV_railItem",
			railItemName: "SKV_railItemName",
			railItemCount: "SKV_railItemCount",
			railBar: "SKV_railBar",
			pane: "SKV_pane",
			paneHead: "SKV_paneHead",
			paneTitle: "SKV_paneTitle",
			paneModes: "SKV_paneModes",
			paneMode: "SKV_paneMode",
			paneList: "SKV_paneList",
			paneRow: "SKV_paneRow",
			paneItem: "SKV_paneItem",
			paneItemName: "SKV_paneItemName",
			paneItemCount: "SKV_paneItemCount",
			paneGroupToggle: "SKV_paneGroupToggle",
			paneGroupEdit: "SKV_paneGroupEdit",
			paneNew: "SKV_paneNew",
			mainCol: "SKV_mainCol",
			mainScroll: "SKV_mainScroll",
			toolRow: "SKV_toolRow",
			toolButtons: "SKV_toolButtons",
			toolButton: "SKV_toolButton",
			filterBar: "SKV_filterBar",
			// v2.1.6 卡片行
			cardRow: "SKV_cardRow",
			check: "SKV_check",
			checkBox: "SKV_checkBox",
			rowIcon: "SKV_rowIcon",
			rowText: "SKV_rowText",
			rowName: "SKV_rowName",
			rowDesc: "SKV_rowDesc",
			rowControls: "SKV_rowControls",
			traffic: "SKV_traffic",
			trafficDot: "SKV_trafficDot",
			trafficRed: "SKV_trafficRed",
			trafficGreen: "SKV_trafficGreen",
			rowDelete: "SKV_rowDelete",
			empty: "SKV_empty",
			batchBar: "SKV_batchBar",
			batchCount: "SKV_batchCount",
			batchBtn: "SKV_batchBtn",
			batchGo: "SKV_batchGo",
			toast: "SKV_toast",
			toastText: "SKV_toastText",
			toastAction: "SKV_toastAction",
		};

		// ── 文案字典 ─────────────────────────────────────────────────────────
		const NS = "settings.skills";

		const zh = {
			nav: "技能",
			navCombined: "Skill / MCP",
			panelIntro: "管理全局与工作区里的技能：搜索、展开正文、启用/停用、删除、添加、迁移与分组。",
			back: "返回会话",
			loading: "正在读取技能…",
			error: "暂时无法读取技能。",
			retry: "重试",
			search: "搜索技能",
			catalog: "技能列表",
			empty: "暂无技能。",
			emptySearch: "没有匹配的技能。",
			contentLoading: "正在加载技能内容…",
			contentError: "技能内容加载失败。",
			contentMissing: "技能内容不可用。",
			providerLabel: "来源",
			enabledTag: "已启用",
			disabledTag: "已停用",
			switchEnable: "启用",
			switchDisable: "停用",
			deleteLabel: "删除",
			confirmDelete: "确认删除？",
			opFailed: "操作失败",
			addButton: "添加技能",
			addTarget: "添加到：",
			addSingle: "添加单文件",
			addFolderZip: "添加文件夹/zip",
			addDragHint: "松开以添加技能（支持 .md、.zip 与技能文件夹）",
			addDismiss: "知道了",
			addBusy: "正在添加技能…",
			addTooMany: "所选内容文件数量过多。",
			addDone: "已添加 {count} 个技能。",
			addSkipped: "跳过 {count} 个：",
			addWarned: "提示 {count} 条：",
			scopeGlobal: "全局",
			emptyScope: "该工作区下暂无技能。",
			migrateButton: "批量迁移",
			migrateTitle: "批量迁移技能",
			migrateFrom: "源工作区",
			migrateTo: "目标工作区（可多选）",
			migrateMode: "方式",
			migrateModeCopy: "复制（保留原技能）",
			migrateModeMove: "移动（删除原技能）",
			migrateSelectAll: "全选",
			migrateNoSkills: "该工作区下没有可迁移的技能。",
			migratePickSource: "请选择源工作区",
			migratePickTarget: "请至少选择一个目标工作区",
			migrateSameScope: "目标工作区不能与源工作区相同",
			migrateMoveSingle: "移动模式只能选择一个目标工作区（多目标请改用复制）",
			migratePickSkills: "请至少选择一个技能",
			migrateConfirm: "开始迁移",
			migrateBusy: "正在迁移…",
			migrateCancel: "取消",
			migrateDoneOk: "迁移完成：成功 ",
			migrateDoneFail: "，失败 ",
			migrateDoneSuffix: "",
			migrateErrors: "失败明细",
			migrateSourceLabel: "源作用域",
			migrateTargetLabel: "目标作用域",
			migrateClose: "关闭",
			groupAll: "全部",
			groupButton: "分组",
			groupTitle: "分组",
			groupNew: "新建分组",
			groupName: "分组名称",
			groupNamePlaceholder: "输入分组名称（必填）",
			groupPickName: "请填写分组名称",
			groupScope: "工作区",
			groupPickScope: "请选择工作区",
			groupSkills: "技能",
			groupNoSkills: "该工作区下没有可选择的技能。",
			groupEmpty: "该分组下暂无技能。",
			groupSave: "保存分组",
			groupSaving: "正在保存…",
			groupDelete: "删除分组",
			groupBulkOn: "全部启用",
			groupBulkOff: "全部停用",
			pluginSkillsToggle: "显示插件技能",
			pluginSkillsToggleHint: "部分插件会随包自带技能（不在技能文件夹里，面板改不动）；取消勾选后只看自己管理的技能",
			pluginSkillsHidden: "插件自带的 {count} 个技能已隐藏。",
			groupBulkBlocked: "组内没有可开关的技能",
			skillFilterPlaceholder: "筛选技能",
			skillCountLabel: "已选",
			selectNone: "取消全选",
			categoryQuickAdd: "按分类快速添加",
			categoryQuickAddHint: "点击按顶层目录批量勾选/取消",
			checkUpdateAvailable: "发现新版本 v",
			checkUpdateCurrent: "（当前 v",
			checkUpdateHint: "）。可点击右上角按钮直接原地更新，或在命令行运行 dsh-panel update",
			updateCheckBtn: "检查更新",
			updateCheckingBtn: "检查中…",
			updateApplyBtn: "更新到 v",
			updateApplyingBtn: "正在更新…",
			updateRetryBtn: "重试更新 v",
			updateDoneBtn: "已更新 v",
			updateUpToDate: "已是最新 v",
			updateDoneHint: "已安装新版本，重开面板或重启应用生效",
			updateFailed: "更新失败：",
			updateCliHint: "可用 CLI：dsh-panel update",
			// ── v2.1.6 三栏外壳 / 卡片行 / 批量栏 / 偏好 ──────────────────
			railWorkspaces: "工作区",
			paneGroups: "分组",
			paneSources: "来源",
			paneUngrouped: "未分组",
			panePluginProvided: "插件自带",
			paneProviderUnknown: "未知来源",
			emptyProvider: "该来源下暂无技能。",
			// 布局开关：简洁模式 = 收起左右两栏，把工作区与分组做成列表上方的筛选条（Issue #50）
			layoutToCompact: "切换到简洁模式",
			layoutToThree: "切回三栏模式",
			emptyList: "这里还没有技能，点右上角的“添加”开始",
			toolbarOpenFolder: "打开目录",
			toolbarNewGroup: "新建分组",
			openFolderRevealed: "已在资源管理器里打开：{path}",
			openFolderCopied: "技能根路径已复制到剪贴板：{path}",
			openFolderManual: "剪贴板不可用，请手动复制技能根路径：{path}",
			openFolderUnavailable: "暂时拿不到技能根路径（该作用域还没有可读取的技能文件）。",
			batchSelect: "选择",
			batchSelected: "已选 {count} 项",
			batchMigrateTo: "迁移到…",
			batchGroupTo: "分组…",
			batchGroupNew: "＋ 新建分组（包含已选项）…",
			batchGroupAdd: "添加到「{name}」",
			batchGroupRemove: "从「{name}」移出",
			batchGroupAdded: "已将 {count} 项添加到「{name}」",
			batchGroupRemoved: "已从「{name}」移出 {count} 项",
			batchAdvanced: "更多选项（复制 / 多目标）…",
			batchMigrated: "已迁移 {count} 项到 {target}",
			dropMoved: "已将 {count} 个技能移动到 {target}",
			dropReadOnlySkipped: "已移动 {moved} 项；跳过 {skipped} 个只读技能",
			dropReadOnlyAll: "所选技能为只读（插件/内置/运行时），无法移动",
			paneEditGroup: "编辑分组",
			paneToggleGroup: "一键启停分组「{name}」",
			toastDeleted: "已删除 {name}",
			toastUndo: "撤销",
			toastUndoDone: "已还原 {name}",
			toastUndoFailed: "还原失败，请重新添加该技能。",
		};

		const en = {
			nav: "Skills",
			navCombined: "Skill / MCP",
			panelIntro: "Manage global and workspace skills: search, read content, enable or disable, delete, add, migrate, and group.",
			back: "Back to session",
			loading: "Reading skills…",
			error: "Skills are temporarily unavailable.",
			retry: "Retry",
			search: "Search skills",
			catalog: "Skills",
			empty: "No skills are available.",
			emptySearch: "No matching skills.",
			contentLoading: "Loading skill content…",
			contentError: "Skill content failed to load.",
			contentMissing: "Skill content is unavailable.",
			providerLabel: "Provider",
			enabledTag: "Enabled",
			disabledTag: "Disabled",
			switchEnable: "Enable",
			switchDisable: "Disable",
			deleteLabel: "Delete",
			confirmDelete: "Confirm delete?",
			opFailed: "Operation failed",
			addButton: "Add skill",
			addTarget: "Add to: ",
			addSingle: "Add files",
			addFolderZip: "Add folder/ZIP",
			addDragHint: "Drop to add skills (.md, .zip or skill folders)",
			addDismiss: "Dismiss",
			addBusy: "Adding skills…",
			addTooMany: "Too many files in the selection.",
			addDone: "Added {count} skill(s).",
			addSkipped: "Skipped {count}:",
			addWarned: "{count} notice(s):",
			scopeGlobal: "Global",
			emptyScope: "No skills in this workspace yet.",
			migrateButton: "Batch migrate",
			migrateTitle: "Batch migrate skills",
			migrateFrom: "From workspace",
			migrateTo: "To workspaces (multiple allowed)",
			migrateMode: "Mode",
			migrateModeCopy: "Copy (keep the original)",
			migrateModeMove: "Move (delete the original)",
			migrateSelectAll: "Select all",
			migrateNoSkills: "No skills to migrate in this workspace.",
			migratePickSource: "Pick a source workspace",
			migratePickTarget: "Pick at least one target workspace",
			migrateSameScope: "A target workspace must differ from the source",
			migrateMoveSingle: "Move mode allows exactly one target workspace (use Copy for several)",
			migratePickSkills: "Pick at least one skill",
			migrateConfirm: "Start migration",
			migrateBusy: "Migrating…",
			migrateCancel: "Cancel",
			migrateDoneOk: "Migration finished: ",
			migrateDoneFail: " succeeded, ",
			migrateDoneSuffix: " failed",
			migrateErrors: "Failed items",
			migrateSourceLabel: "From",
			migrateTargetLabel: "To",
			migrateClose: "Close",
			groupAll: "All",
			groupButton: "Groups",
			groupTitle: "Groups",
			groupNew: "New group",
			groupName: "Group name",
			groupNamePlaceholder: "Group name (required)",
			groupPickName: "Pick a group name",
			groupScope: "Workspace",
			groupPickScope: "Pick a workspace",
			groupSkills: "Skills",
			groupNoSkills: "No skills to pick in this workspace.",
			groupEmpty: "No skills in this group.",
			groupSave: "Save group",
			groupSaving: "Saving…",
			groupDelete: "Delete group",
			groupBulkOn: "Enable all",
			groupBulkOff: "Disable all",
			pluginSkillsToggle: "Show plugin skills",
			pluginSkillsToggleHint: "Some plugins ship their own skills; uncheck to see only the ones you manage",
			pluginSkillsHidden: "{count} plugin-provided skill(s) hidden.",
			groupBulkBlocked: "No toggleable skills in this group",
			skillFilterPlaceholder: "Filter skills",
			skillCountLabel: "Selected",
			categoryQuickAdd: "Quick add by category",
			categoryQuickAddHint: "Click to select/deselect all skills in a category",
			selectNone: "Select none",
			checkUpdateAvailable: "Update available: v",
			checkUpdateCurrent: " (current v",
			checkUpdateHint: "). Click the top-right update button to upgrade in place, or run dsh-panel update",
			updateCheckBtn: "Check updates",
			updateCheckingBtn: "Checking…",
			updateApplyBtn: "Update to v",
			updateApplyingBtn: "Updating…",
			updateRetryBtn: "Retry v",
			updateDoneBtn: "Updated v",
			updateUpToDate: "Up to date v",
			updateDoneHint: "Installed; reopen panel or restart to apply",
			updateFailed: "Update failed: ",
			updateCliHint: "CLI: dsh-panel update",
			// ── v2.1.6 three-column shell / card row / batch bar / preferences ──
			railWorkspaces: "Workspaces",
			paneGroups: "Groups",
			paneSources: "Sources",
			paneUngrouped: "Ungrouped",
			panePluginProvided: "Plugin-provided",
			paneProviderUnknown: "Unknown source",
			emptyProvider: "No skills from this source yet.",
			layoutToCompact: "Switch to the compact layout",
			layoutToThree: "Switch back to the three-column layout",
			emptyList: "No skills yet — start with “Add” in the top-right corner.",
			toolbarOpenFolder: "Open folder",
			toolbarNewGroup: "New group",
			openFolderRevealed: "Opened in the file manager: {path}",
			openFolderCopied: "Skill root copied to the clipboard: {path}",
			openFolderManual: "Clipboard unavailable — copy the skill root manually: {path}",
			openFolderUnavailable: "The skill root is unavailable right now (no readable skill file in this scope).",
			batchSelect: "Select",
			batchSelected: "{count} selected",
			batchMigrateTo: "Migrate to…",
			batchGroupTo: "Group…",
			batchGroupNew: "+ New group with selection…",
			batchGroupAdd: "Add to “{name}”",
			batchGroupRemove: "Remove from “{name}”",
			batchGroupAdded: "Added {count} skill(s) to “{name}”",
			batchGroupRemoved: "Removed {count} skill(s) from “{name}”",
			batchAdvanced: "More options (copy / multiple targets)…",
			batchMigrated: "Moved {count} item(s) to {target}",
			dropMoved: "Moved {count} skill(s) to {target}",
			dropReadOnlySkipped: "Moved {moved} skill(s); skipped {skipped} read-only item(s)",
			dropReadOnlyAll: "Selected skills are read-only (plugin/bundled/runtime) and cannot be moved",
			paneEditGroup: "Edit group",
			paneToggleGroup: "Toggle all editable skills in “{name}”",
			toastDeleted: "Deleted {name}",
			toastUndo: "Undo",
			toastUndoDone: "Restored {name}",
			toastUndoFailed: "Restore failed — please add the skill again.",
		};

		// ── 远程贡献 ─────────────────────────────────────────────────────────
		// 客户端 codec：schema 用 parse 直通即可（严格校验由服务端 manifest 承担，
		// 无需引入 zod 依赖）。0.2.x 宿主只读 create().parse()；0.1.x 时代的 schema
		// 字段是历史包袱，已删。本文件是浏览器束（不能 import），故与 src/codec.ts 的
		// strictCodec 保持同形：mode + typeSymbol + create。
		const identity = (value) => value;
		const strictSchema = { parse: identity };
		const codec = (symbol) => ({ mode: "strict", typeSymbol: symbol, create: () => strictSchema });

		const CONTRIBUTION = {
			package: "dsh-skill-mcp-panel",
			descriptors: [
				{
					id: "dsh-skill-mcp-panel#skillsViewer/list",
					service: "skillsViewer",
					namespace: "skillsViewer",
					method: "list",
					invocation: { kind: "direct" },
					parameters: [
						{ name: "sessionId", wire: "sessionId", source: "json", acceptsUndefined: true, codec: codec("dsh-skill-mcp-panel#sessionId") }
					],
					result: codec("dsh-skill-mcp-panel#SkillListResult")
				},
				{
					id: "dsh-skill-mcp-panel#skillsViewer/workspaces",
					service: "skillsViewer",
					namespace: "skillsViewer",
					method: "workspaces",
					invocation: { kind: "direct" },
					parameters: [],
					result: codec("dsh-skill-mcp-panel#WorkspacesResult")
				},
				{
					id: "dsh-skill-mcp-panel#skillsViewer/openFolder",
					service: "skillsViewer",
					namespace: "skillsViewer",
					method: "openFolder",
					invocation: { kind: "direct" },
					parameters: [
						{ name: "path", wire: "path", source: "json", codec: codec("dsh-skill-mcp-panel#FilePath") }
					],
					result: codec("dsh-skill-mcp-panel#OpenFolderResult")
				},
				{
					id: "dsh-skill-mcp-panel#skillsViewer/groups",
					service: "skillsViewer",
					namespace: "skillsViewer",
					method: "groups",
					invocation: { kind: "direct" },
					parameters: [],
					result: codec("dsh-skill-mcp-panel#GroupsResult")
				},
				{
					id: "dsh-skill-mcp-panel#skillsViewer/saveGroup",
					service: "skillsViewer",
					namespace: "skillsViewer",
					method: "saveGroup",
					invocation: { kind: "direct" },
					parameters: [
						{ name: "payload", wire: "payload", source: "json", codec: codec("dsh-skill-mcp-panel#SaveGroupPayload") }
					],
					result: codec("dsh-skill-mcp-panel#GroupsResult")
				},
				{
					id: "dsh-skill-mcp-panel#skillsViewer/deleteGroup",
					service: "skillsViewer",
					namespace: "skillsViewer",
					method: "deleteGroup",
					invocation: { kind: "direct" },
					parameters: [
						{ name: "payload", wire: "payload", source: "json", codec: codec("dsh-skill-mcp-panel#DeleteGroupPayload") }
					],
					result: codec("dsh-skill-mcp-panel#GroupsResult")
				},
				{
					id: "dsh-skill-mcp-panel#skillsViewer/checkUpdate",
					service: "skillsViewer",
					namespace: "skillsViewer",
					method: "checkUpdate",
					invocation: { kind: "direct" },
					parameters: [],
					result: codec("dsh-skill-mcp-panel#CheckUpdateResult")
				},
				{
					id: "dsh-skill-mcp-panel#skillsViewer/applyUpdate",
					service: "skillsViewer",
					namespace: "skillsViewer",
					method: "applyUpdate",
					invocation: { kind: "direct" },
					parameters: [
						{ name: "payload", wire: "payload", source: "json", acceptsUndefined: true, codec: codec("dsh-skill-mcp-panel#ApplyUpdatePayload") }
					],
					result: codec("dsh-skill-mcp-panel#ApplyUpdateResult")
				},
				{
					id: "dsh-skill-mcp-panel#skillsViewer/migrate",
					service: "skillsViewer",
					namespace: "skillsViewer",
					method: "migrate",
					invocation: { kind: "direct" },
					parameters: [
						{ name: "name", wire: "name", source: "json", codec: codec("dsh-skill-mcp-panel#SkillName") },
						{ name: "sessionId", wire: "sessionId", source: "json", acceptsUndefined: true, codec: codec("dsh-skill-mcp-panel#sessionId") },
						{ name: "payload", wire: "payload", source: "json", codec: codec("dsh-skill-mcp-panel#MigratePayload") }
					],
					result: codec("dsh-skill-mcp-panel#MigrateResult")
				},
				{
					id: "dsh-skill-mcp-panel#skillsViewer/batchMigrate",
					service: "skillsViewer",
					namespace: "skillsViewer",
					method: "batchMigrate",
					invocation: { kind: "direct" },
					parameters: [
						{ name: "sessionId", wire: "sessionId", source: "json", acceptsUndefined: true, codec: codec("dsh-skill-mcp-panel#sessionId") },
						{ name: "payload", wire: "payload", source: "json", codec: codec("dsh-skill-mcp-panel#BatchMigratePayload") }
					],
					result: codec("dsh-skill-mcp-panel#BatchMigrateResult")
				},
				{
					id: "dsh-skill-mcp-panel#skillsViewer/content",
					service: "skillsViewer",
					namespace: "skillsViewer",
					method: "content",
					invocation: { kind: "direct" },
					parameters: [
						{ name: "name", wire: "name", source: "json", codec: codec("dsh-skill-mcp-panel#SkillName") },
						{ name: "sessionId", wire: "sessionId", source: "json", acceptsUndefined: true, codec: codec("dsh-skill-mcp-panel#sessionId") },
						{ name: "scope", wire: "scope", source: "json", acceptsUndefined: true, codec: codec("dsh-skill-mcp-panel#SkillScope") }
					],
					result: codec("dsh-skill-mcp-panel#SkillContent")
				},
				{
					id: "dsh-skill-mcp-panel#skillsViewer/setEnabled",
					service: "skillsViewer",
					namespace: "skillsViewer",
					method: "setEnabled",
					invocation: { kind: "direct" },
					parameters: [
						{ name: "name", wire: "name", source: "json", codec: codec("dsh-skill-mcp-panel#SkillName") },
						{ name: "sessionId", wire: "sessionId", source: "json", acceptsUndefined: true, codec: codec("dsh-skill-mcp-panel#sessionId") },
						{ name: "enabled", wire: "enabled", source: "json", codec: codec("dsh-skill-mcp-panel#EnabledFlag") },
						{ name: "scope", wire: "scope", source: "json", acceptsUndefined: true, codec: codec("dsh-skill-mcp-panel#SkillScope") }
					],
					result: codec("dsh-skill-mcp-panel#SetEnabledResult")
				},
				{
					id: "dsh-skill-mcp-panel#skillsViewer/deleteSkill",
					service: "skillsViewer",
					namespace: "skillsViewer",
					method: "deleteSkill",
					invocation: { kind: "direct" },
					parameters: [
						{ name: "name", wire: "name", source: "json", codec: codec("dsh-skill-mcp-panel#SkillName") },
						{ name: "sessionId", wire: "sessionId", source: "json", acceptsUndefined: true, codec: codec("dsh-skill-mcp-panel#sessionId") },
						{ name: "scope", wire: "scope", source: "json", acceptsUndefined: true, codec: codec("dsh-skill-mcp-panel#SkillScope") }
					],
					result: codec("dsh-skill-mcp-panel#DeleteSkillResult")
				},
				{
					id: "dsh-skill-mcp-panel#skillsViewer/addSkill",
					service: "skillsViewer",
					namespace: "skillsViewer",
					method: "addSkill",
					invocation: { kind: "direct" },
					parameters: [
						{ name: "sessionId", wire: "sessionId", source: "json", acceptsUndefined: true, codec: codec("dsh-skill-mcp-panel#sessionId") },
						{ name: "payload", wire: "payload", source: "json", codec: codec("dsh-skill-mcp-panel#AddPayload") }
					],
					result: codec("dsh-skill-mcp-panel#AddResult")
				},
				{
					id: "dsh-skill-mcp-panel#skillMcpPanel/list",
					service: "skillMcpPanel",
					namespace: "skillMcpPanel",
					method: "list",
					invocation: { kind: "direct" },
					parameters: [],
					result: codec("dsh-skill-mcp-panel#McpListResult")
				},
				{
					id: "dsh-skill-mcp-panel#skillMcpPanel/save",
					service: "skillMcpPanel",
					namespace: "skillMcpPanel",
					method: "save",
					invocation: { kind: "direct" },
					parameters: [
						{ name: "payload", wire: "payload", source: "json", codec: codec("dsh-skill-mcp-panel#McpSavePayload") }
					],
					result: codec("dsh-skill-mcp-panel#McpSaveResult")
				},
				{
					id: "dsh-skill-mcp-panel#skillMcpPanel/removeServer",
					service: "skillMcpPanel",
					namespace: "skillMcpPanel",
					method: "removeServer",
					invocation: { kind: "direct" },
					parameters: [
						{ name: "payload", wire: "payload", source: "json", codec: codec("dsh-skill-mcp-panel#McpRemovePayload") }
					],
					result: codec("dsh-skill-mcp-panel#McpRemoveResult")
				},
				{
					id: "dsh-skill-mcp-panel#skillMcpPanel/setEnabled",
					service: "skillMcpPanel",
					namespace: "skillMcpPanel",
					method: "setEnabled",
					invocation: { kind: "direct" },
					parameters: [
						{ name: "payload", wire: "payload", source: "json", codec: codec("dsh-skill-mcp-panel#McpSetEnabledPayload") }
					],
					result: codec("dsh-skill-mcp-panel#McpSaveResult")
				},
				{
					id: "dsh-skill-mcp-panel#skillMcpPanel/restart",
					service: "skillMcpPanel",
					namespace: "skillMcpPanel",
					method: "restart",
					invocation: { kind: "direct" },
					parameters: [
						{ name: "payload", wire: "payload", source: "json", codec: codec("dsh-skill-mcp-panel#McpRestartPayload") }
					],
					result: codec("dsh-skill-mcp-panel#McpRestartResult")
				},
				{
					id: "dsh-skill-mcp-panel#skillMcpPanel/migrate",
					service: "skillMcpPanel",
					namespace: "skillMcpPanel",
					method: "migrate",
					invocation: { kind: "direct" },
					parameters: [
						{ name: "payload", wire: "payload", source: "json", codec: codec("dsh-skill-mcp-panel#McpMigratePayload") }
					],
					result: codec("dsh-skill-mcp-panel#McpMigrateResult")
				},
				{
					id: "dsh-skill-mcp-panel#skillMcpPanel/readRaw",
					service: "skillMcpPanel",
					namespace: "skillMcpPanel",
					method: "readRaw",
					invocation: { kind: "direct" },
					parameters: [
						{ name: "payload", wire: "payload", source: "json", codec: codec("dsh-skill-mcp-panel#McpRawReadPayload") }
					],
					result: codec("dsh-skill-mcp-panel#McpRawReadResult")
				},
				{
					id: "dsh-skill-mcp-panel#skillMcpPanel/writeRaw",
					service: "skillMcpPanel",
					namespace: "skillMcpPanel",
					method: "writeRaw",
					invocation: { kind: "direct" },
					parameters: [
						{ name: "payload", wire: "payload", source: "json", codec: codec("dsh-skill-mcp-panel#McpRawWritePayload") }
					],
					result: codec("dsh-skill-mcp-panel#McpSaveResult")
				},
				{
					id: "dsh-skill-mcp-panel#skillMcpPanel/test",
					service: "skillMcpPanel",
					namespace: "skillMcpPanel",
					method: "test",
					invocation: { kind: "direct" },
					parameters: [
						{ name: "payload", wire: "payload", source: "json", codec: codec("dsh-skill-mcp-panel#McpTestPayload") }
					],
					result: codec("dsh-skill-mcp-panel#McpTestResult")
				},
				{
					id: "dsh-skill-mcp-panel#skillMcpPanel/reload",
					service: "skillMcpPanel",
					namespace: "skillMcpPanel",
					method: "reload",
					invocation: { kind: "direct" },
					parameters: [],
					result: codec("dsh-skill-mcp-panel#McpListResult")
				},
				// 下面这些必须与 src/mcp/wire.ts 的 MCP_MANIFEST 一一对应：客户端只认得
				// 自己 $mount 过的描述符，漏一条就是运行期 "remote[method] is not a function"
				// （Issue #51：单工具禁用面板与卡片上的 OAuth 按钮都因此点不动）。
				// 守卫：test-client-contribution.mjs 做全量比对。
				{
					id: "dsh-skill-mcp-panel#skillMcpPanel/listTools",
					service: "skillMcpPanel",
					namespace: "skillMcpPanel",
					method: "listTools",
					invocation: { kind: "direct" },
					parameters: [
						{ name: "payload", wire: "payload", source: "json", codec: codec("dsh-skill-mcp-panel#McpToolsPayload") }
					],
					result: codec("dsh-skill-mcp-panel#McpToolsResult")
				},
				{
					id: "dsh-skill-mcp-panel#skillMcpPanel/getToolFilter",
					service: "skillMcpPanel",
					namespace: "skillMcpPanel",
					method: "getToolFilter",
					invocation: { kind: "direct" },
					parameters: [],
					result: codec("dsh-skill-mcp-panel#McpToolFilterResult")
				},
				{
					id: "dsh-skill-mcp-panel#skillMcpPanel/setToolFilter",
					service: "skillMcpPanel",
					namespace: "skillMcpPanel",
					method: "setToolFilter",
					invocation: { kind: "direct" },
					parameters: [
						{ name: "payload", wire: "payload", source: "json", codec: codec("dsh-skill-mcp-panel#McpToolFilterPayload") }
					],
					result: codec("dsh-skill-mcp-panel#McpToolFilterResult")
				},
				{
					id: "dsh-skill-mcp-panel#skillMcpPanel/evacuateForeign",
					service: "skillMcpPanel",
					namespace: "skillMcpPanel",
					method: "evacuateForeign",
					invocation: { kind: "direct" },
					parameters: [],
					result: codec("dsh-skill-mcp-panel#McpEvacuateResult")
				},
				{
					id: "dsh-skill-mcp-panel#skillMcpPanel/oauthStart",
					service: "skillMcpPanel",
					namespace: "skillMcpPanel",
					method: "oauthStart",
					invocation: { kind: "direct" },
					parameters: [
						{ name: "payload", wire: "payload", source: "json", codec: codec("dsh-skill-mcp-panel#McpOAuthStartPayload") }
					],
					result: codec("dsh-skill-mcp-panel#McpOAuthStartResult")
				},
				{
					id: "dsh-skill-mcp-panel#skillMcpPanel/oauthPoll",
					service: "skillMcpPanel",
					namespace: "skillMcpPanel",
					method: "oauthPoll",
					invocation: { kind: "direct" },
					parameters: [
						{ name: "payload", wire: "payload", source: "json", codec: codec("dsh-skill-mcp-panel#McpOAuthPollPayload") }
					],
					result: codec("dsh-skill-mcp-panel#McpOAuthPollResult")
				},
				{
					id: "dsh-skill-mcp-panel#skillMcpPanel/oauthCancel",
					service: "skillMcpPanel",
					namespace: "skillMcpPanel",
					method: "oauthCancel",
					invocation: { kind: "direct" },
					parameters: [
						{ name: "payload", wire: "payload", source: "json", codec: codec("dsh-skill-mcp-panel#McpOAuthCancelPayload") }
					],
					result: codec("dsh-skill-mcp-panel#McpOAuthCancelResult")
				},
				{
					id: "dsh-skill-mcp-panel#skillMcpPanel/oauthStatus",
					service: "skillMcpPanel",
					namespace: "skillMcpPanel",
					method: "oauthStatus",
					invocation: { kind: "direct" },
					parameters: [
						{ name: "payload", wire: "payload", source: "json", codec: codec("dsh-skill-mcp-panel#McpOAuthServerPayload") }
					],
					result: codec("dsh-skill-mcp-panel#McpOAuthStatusResult")
				},
				{
					id: "dsh-skill-mcp-panel#skillMcpPanel/oauthRefresh",
					service: "skillMcpPanel",
					namespace: "skillMcpPanel",
					method: "oauthRefresh",
					invocation: { kind: "direct" },
					parameters: [
						{ name: "payload", wire: "payload", source: "json", codec: codec("dsh-skill-mcp-panel#McpOAuthServerPayload") }
					],
					result: codec("dsh-skill-mcp-panel#McpOAuthRefreshResult")
				},
				{
					id: "dsh-skill-mcp-panel#skillMcpPanel/oauthDisconnect",
					service: "skillMcpPanel",
					namespace: "skillMcpPanel",
					method: "oauthDisconnect",
					invocation: { kind: "direct" },
					parameters: [
						{ name: "payload", wire: "payload", source: "json", codec: codec("dsh-skill-mcp-panel#McpOAuthServerPayload") }
					],
					result: codec("dsh-skill-mcp-panel#McpOAuthDisconnectResult")
				},
				{
					id: "dsh-skill-mcp-panel#skillMcpPanel/listGroups",
					service: "skillMcpPanel",
					namespace: "skillMcpPanel",
					method: "listGroups",
					invocation: { kind: "direct" },
					parameters: [],
					result: codec("dsh-skill-mcp-panel#McpGroupsResult")
				},
				{
					id: "dsh-skill-mcp-panel#skillMcpPanel/saveGroup",
					service: "skillMcpPanel",
					namespace: "skillMcpPanel",
					method: "saveGroup",
					invocation: { kind: "direct" },
					parameters: [
						{ name: "payload", wire: "payload", source: "json", codec: codec("dsh-skill-mcp-panel#McpGroupSavePayload") }
					],
					result: codec("dsh-skill-mcp-panel#McpGroupsResult")
				},
				{
					id: "dsh-skill-mcp-panel#skillMcpPanel/deleteGroup",
					service: "skillMcpPanel",
					namespace: "skillMcpPanel",
					method: "deleteGroup",
					invocation: { kind: "direct" },
					parameters: [
						{ name: "payload", wire: "payload", source: "json", codec: codec("dsh-skill-mcp-panel#McpGroupDeletePayload") }
					],
					result: codec("dsh-skill-mcp-panel#McpGroupsResult")
				}
			]
		};

// ── 分组编辑对话框（左侧分组列表，右侧名称/工作区/技能）──────────────
		function GroupDialog({ t, options, groups, groupId, setGroupId, name, setName, scope, setScope, skills, selected, toggle, selectAll, busy, error, onSave, onDelete, onCancel }) {
			// Issue #82：Esc 关弹窗（点遮罩由 closeOnBackdrop 处理）。
			useEscapeClose(onCancel);
			const known = Array.isArray(options) ? options : [];
			const rows = Array.isArray(groups) ? groups : [];
			const [query, setQuery] = react.useState("");
			// 删除分组的行内二次确认：3 秒未确认自动还原；切换分组时一并还原。
			const [confirmingDelete, setConfirmingDelete] = react.useState(false);
			const [deleteConfirmId, setDeleteConfirmId] = react.useState(null);
			react.useEffect(() => {
				setConfirmingDelete(false);
				setDeleteConfirmId(null);
			}, [groupId]);
			react.useEffect(() => {
				if (!confirmingDelete) return;
				const timer = setTimeout(() => setConfirmingDelete(false), 3000);
				return () => clearTimeout(timer);
			}, [confirmingDelete]);
			const q = query.trim().toLowerCase();
			const visible = skills.filter((skill) => skillMatchesQuery(skill, q));
			const allChecked = skills.length > 0 && selected.size === skills.length;
			// 分类快速添加：从 rel 顶层段派生分类（如 lark-cli / mattpocock / opencli）。
			// 纯前端辅助——不改动手动分组机制，点击 chip 按目录批量勾选/取消。
			const categoryCount = (category) => skills.filter((skill) => (skill.rel ?? "").split("/")[0] === category).length;
			// 只显示 >= 2 个技能的分类：单技能分类直接勾选即可（chip 节省 0 次点击，无增量价值）；
			// 全扁平用户（无 >= 2 分类）整行隐藏，零影响——通用规则，不依赖具体树形。
			const categories = [...new Set(skills.map((skill) => (skill.rel ?? "").split("/")[0]).filter((category) => category !== ""))].filter((category) => categoryCount(category) >= 2);
			const categoryAllIn = (category) => {
				const inCat = skills.filter((skill) => (skill.rel ?? "").split("/")[0] === category);
				return inCat.length > 0 && inCat.every((skill) => selected.has(skill.name));
			};
			const toggleCategory = (category) => {
				const inCat = skills.filter((skill) => (skill.rel ?? "").split("/")[0] === category);
				const allIn = categoryAllIn(category);
				for (const skill of inCat) {
					if (allIn ? selected.has(skill.name) : !selected.has(skill.name)) toggle(skill.name);
				}
			};
			return (0, react_jsx_runtime.jsx)("div", {
				className: c.scopeOverlay,
				role: "dialog",
				"aria-modal": "true",
				onClick: closeOnBackdrop(onCancel, busy),
				children: (0, react_jsx_runtime.jsxs)("div", {
					className: c.scopeBox,
					children: [(0, react_jsx_runtime.jsx)("h4", { children: t("groupTitle") }), (0, react_jsx_runtime.jsxs)("div", {
						className: c.groupBody,
						children: [(0, react_jsx_runtime.jsxs)("div", {
							className: c.groupSide,
							children: [(0, react_jsx_runtime.jsxs)("button", {
								type: "button",
								className: c.groupNewBtn,
								onClick: () => {
									setGroupId(null, "");
								},
								children: ["+ ", t("groupNew")]
							}), (0, react_jsx_runtime.jsx)("p", {
								className: c.groupSideLabel,
								children: t("groupTitle")
							}), ...rows.map((group) => (0, react_jsx_runtime.jsxs)("span", {
								className: c.groupSideItemWrap,
								children: [(0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: c.groupSideItem,
									"data-active": groupId === group.id ? "true" : void 0,
									onClick: () => {
										setGroupId(group.id, group.name);
									},
									children: group.name
								}, group.id), (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: c.groupDelete,
									"data-confirm": deleteConfirmId === group.id ? "true" : void 0,
									"aria-label": deleteConfirmId === group.id ? t("confirmDelete") : t("deleteLabel"),
									title: deleteConfirmId === group.id ? t("confirmDelete") : t("deleteLabel"),
									onClick: (event) => {
										event.stopPropagation();
										setGroupId(group.id, group.name);
										if (deleteConfirmId === group.id) onDelete();
										else setDeleteConfirmId(group.id);
									},
									children: deleteConfirmId === group.id ? t("confirmDelete") : "×"
								})]
							}, group.id))]
						}), (0, react_jsx_runtime.jsxs)("div", {
							className: c.groupMain,
							children: [(0, react_jsx_runtime.jsxs)("div", {
								className: c.field,
								children: [(0, react_jsx_runtime.jsx)("label", {
									className: c.fieldLabel,
									children: t("groupName")
								}), (0, react_jsx_runtime.jsx)("input", {
									className: c.textInput,
									type: "text",
									value: name,
									placeholder: t("groupNamePlaceholder"),
									onChange: (event) => {
										setName(event.currentTarget.value);
									}
								})]
							}), (0, react_jsx_runtime.jsxs)("div", {
								className: c.field,
								children: [(0, react_jsx_runtime.jsx)("label", {
									className: c.fieldLabel,
									children: t("groupScope")
								}), (0, react_jsx_runtime.jsxs)("select", {
									className: c.select,
									value: scope,
									onChange: (event) => {
										setScope(event.currentTarget.value);
									},
									children: [(0, react_jsx_runtime.jsx)("option", {
										value: "global",
										children: t("scopeGlobal")
									}), ...known.map((option) => (0, react_jsx_runtime.jsx)("option", {
										value: option.path,
										children: option.label + " — " + option.path
									}, option.path))]
								})]
							}), (0, react_jsx_runtime.jsxs)("div", {
								className: c.field,
								children: [(0, react_jsx_runtime.jsxs)("div", {
									className: c.countRow,
									children: [(0, react_jsx_runtime.jsx)("p", {
										className: c.countText,
										children: t("skillCountLabel") + " " + selected.size + "/" + skills.length
									}), (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: c.migrateSelectAll,
										onClick: selectAll,
										children: allChecked ? t("selectNone") : t("migrateSelectAll")
									})]
								}), categories.length > 0 ? (0, react_jsx_runtime.jsxs)("div", {
									className: c.categoryBar,
									children: [(0, react_jsx_runtime.jsx)("span", {
										className: c.categoryLabel,
										children: t("categoryQuickAdd")
									}), ...categories.map((category) => (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: c.categoryChip,
										"data-active": categoryAllIn(category) ? "true" : void 0,
										title: t("categoryQuickAddHint") + "：" + category,
										onClick: () => {
											toggleCategory(category);
										},
										children: category + " (" + categoryCount(category) + ")"
									}, category))]
								}, "cat-quick-add") : null, (0, react_jsx_runtime.jsx)("input", {
									className: c.textInput,
									type: "text",
									value: query,
									placeholder: t("skillFilterPlaceholder"),
									onChange: (event) => {
										setQuery(event.currentTarget.value);
									}
								}), (0, react_jsx_runtime.jsxs)("div", {
									className: c.skillListBox,
									children: skills.length === 0 ? [(0, react_jsx_runtime.jsx)("p", {
										className: c.migrateHint,
										children: t("groupNoSkills")
									}, "no-skills")] : visible.length === 0 ? [(0, react_jsx_runtime.jsx)("p", {
										className: c.migrateHint,
										children: t("emptySearch")
									}, "no-match")] : visible.map((skill) => (0, react_jsx_runtime.jsxs)("label", {
										className: c.skillRow,
										children: [(0, react_jsx_runtime.jsx)("input", {
											type: "checkbox",
											checked: selected.has(skill.name),
											onChange: () => {
												toggle(skill.name);
											}
										}), (0, react_jsx_runtime.jsx)("span", {
											className: c.skillName,
											children: skill.name
										}), (0, react_jsx_runtime.jsx)("span", {
											className: c.skillBadge,
											"data-on": skill.enabled !== false ? "true" : "false",
											children: skill.enabled !== false ? t("enabledTag") : t("disabledTag")
										})]
									}, skill.name))
								})]
							})]
						})]
					}), error !== null && error !== undefined ? (0, react_jsx_runtime.jsx)("p", {
						className: c.migrateHint,
						role: "alert",
						children: error
					}) : null, (0, react_jsx_runtime.jsxs)("div", {
						className: c.dialogFooter,
						children: [groupId !== null && groupId !== undefined ? (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: c.dangerBtn,
							disabled: busy,
							onClick: () => {
								if (!confirmingDelete) {
									setConfirmingDelete(true);
									return;
								}
								onDelete();
							},
							children: confirmingDelete ? t("confirmDelete") : t("groupDelete")
						}) : (0, react_jsx_runtime.jsx)("span", {}), (0, react_jsx_runtime.jsxs)("div", {
							className: c.scopeActions,
							children: [(0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: c.scopeAction + " " + c.scopeCancel,
								disabled: busy,
								onClick: onCancel,
								children: t("migrateCancel")
							}), (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: c.scopeAction + " " + c.scopeConfirm,
								disabled: busy || (name ?? "").trim() === "" || selected.size === 0 || scope === "",
								onClick: onSave,
								children: busy ? t("groupSaving") : t("groupSave")
							})]
						})]
					})]
				})
			});
		}

// ── 批量迁移对话框（源/目标均为下拉表单，目标可多选）───────────────────
		function MigrateDialog({ t, options, from, setFrom, targets, toggleTarget, mode, setMode, skills, selected, toggle, selectAll, busy, result, error, onConfirm, onCancel, onClose }) {
			// Issue #82：Esc 关弹窗（点遮罩由 closeOnBackdrop 处理）。
			useEscapeClose(onCancel);
			const known = Array.isArray(options) ? options : [];
			const [query, setQuery] = react.useState("");
			const q = query.trim().toLowerCase();
			const visible = skills.filter((skill) => skillMatchesQuery(skill, q));
			const allChecked = skills.length > 0 && selected.size === skills.length;
			const okCount = Array.isArray(result) ? result.filter((item) => item.ok === true).length : 0;
			const failCount = Array.isArray(result) ? result.length - okCount : 0;
			const targetLabelOf = (value) => {
				if (value === null || value === undefined || value === "global") return t("scopeGlobal");
				const hit = known.find((option) => option.path === value);
				return hit !== undefined && typeof hit.label === "string" && hit.label !== "" ? hit.label : value;
			};
			return (0, react_jsx_runtime.jsx)("div", {
				className: c.scopeOverlay,
				role: "dialog",
				"aria-modal": "true",
				onClick: closeOnBackdrop(onCancel, busy),
				children: (0, react_jsx_runtime.jsxs)("div", {
					className: c.scopeBox,
					children: [(0, react_jsx_runtime.jsx)("h4", { children: t("migrateTitle") }), (0, react_jsx_runtime.jsxs)("div", {
						className: c.field,
						children: [(0, react_jsx_runtime.jsx)("label", {
							className: c.fieldLabel,
							children: t("migrateFrom")
						}), (0, react_jsx_runtime.jsxs)("div", {
							className: c.targetBox,
							children: [(0, react_jsx_runtime.jsxs)("button", {
								type: "button",
								className: c.targetItem,
								"data-active": from === "global" ? "true" : void 0,
								onClick: () => { setFrom("global"); },
								children: [(0, react_jsx_runtime.jsx)("input", {
									type: "radio",
									name: "migrate-from",
									checked: from === "global",
									readOnly: true
								}), (0, react_jsx_runtime.jsx)("span", {
									className: c.skillName,
									children: t("scopeGlobal")
								})]
							}, "from-global"), ...known.map((option) => (0, react_jsx_runtime.jsxs)("button", {
								type: "button",
								className: c.targetItem,
								"data-active": from === option.path ? "true" : void 0,
								onClick: () => { setFrom(option.path); },
								children: [(0, react_jsx_runtime.jsx)("input", {
									type: "radio",
									name: "migrate-from",
									checked: from === option.path,
									readOnly: true
								}), (0, react_jsx_runtime.jsx)("span", {
									className: c.migrateOptionLabel,
									children: option.label
								}), (0, react_jsx_runtime.jsx)("span", {
									className: c.wsPath,
									title: option.path,
									children: option.path
								})]
							}, option.path))]
						}), from === "" ? (0, react_jsx_runtime.jsx)("p", {
							className: c.migrateHint,
							children: t("migratePickSource")
						}) : null]
					}), 
(0, react_jsx_runtime.jsxs)("div", {
						className: c.field,
						children: [(0, react_jsx_runtime.jsx)("label", {
							className: c.fieldLabel,
							children: t("migrateTo")
						}), (0, react_jsx_runtime.jsxs)("div", {
						className: c.targetBox,
						children: [(0, react_jsx_runtime.jsxs)("button", {
							type: "button",
							className: c.targetItem,
							"data-active": targets.has("global") ? "true" : void 0,
							onClick: () => {
								toggleTarget("global");
							},
							children: [(0, react_jsx_runtime.jsx)("input", {
								type: "checkbox",
								checked: targets.has("global"),
								readOnly: true
							}), (0, react_jsx_runtime.jsx)("span", {
								className: c.skillName,
								children: t("scopeGlobal")
							})]
						}), ...known.map((option) => (0, react_jsx_runtime.jsxs)("button", {
							type: "button",
							className: c.targetItem,
							"data-active": targets.has(option.path) ? "true" : void 0,
							onClick: () => {
								toggleTarget(option.path);
							},
							children: [(0, react_jsx_runtime.jsx)("input", {
								type: "checkbox",
								checked: targets.has(option.path),
								readOnly: true
							}), (0, react_jsx_runtime.jsx)("span", {
								className: c.migrateOptionLabel,
								children: option.label
							}), (0, react_jsx_runtime.jsx)("span", {
								className: c.wsPath,
								title: option.path,
								children: option.path
							})]
						}, option.path))]
					})]
					}), mode === "move" && targets.size > 1 ? (0, react_jsx_runtime.jsx)("p", {
						className: c.migrateHint,
						children: t("migrateMoveSingle")
					}) : null, (0, react_jsx_runtime.jsxs)("div", {
						className: c.field,
						children: [(0, react_jsx_runtime.jsx)("p", {
							className: c.fieldLabel,
							children: t("migrateMode")
						}), (0, react_jsx_runtime.jsxs)("div", {
							className: c.scopeOptions,
							children: [(0, react_jsx_runtime.jsxs)("button", {
								type: "button",
								className: c.scopeOption,
								"data-active": mode === "move" ? "true" : void 0,
								onClick: () => {
									setMode("move");
								},
								children: [(0, react_jsx_runtime.jsx)("input", {
									type: "radio",
									name: "migrate-mode",
									checked: mode === "move",
									readOnly: true
								}), (0, react_jsx_runtime.jsx)("span", { children: t("migrateModeMove") })]
							}), (0, react_jsx_runtime.jsxs)("button", {
								type: "button",
								className: c.scopeOption,
								"data-active": mode === "copy" ? "true" : void 0,
								onClick: () => {
									setMode("copy");
								},
								children: [(0, react_jsx_runtime.jsx)("input", {
									type: "radio",
									name: "migrate-mode",
									checked: mode === "copy",
									readOnly: true
								}), (0, react_jsx_runtime.jsx)("span", { children: t("migrateModeCopy") })]
							})]
						})]
					}), from === "" ? null : result === null ? (0, react_jsx_runtime.jsxs)("div", {
						className: c.field,
						children: [(0, react_jsx_runtime.jsxs)("div", {
							className: c.countRow,
							children: [(0, react_jsx_runtime.jsx)("p", {
								className: c.countText,
								children: t("skillCountLabel") + " " + selected.size + "/" + skills.length
							}), (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: c.migrateSelectAll,
								onClick: selectAll,
								children: allChecked ? t("selectNone") : t("migrateSelectAll")
							})]
						}),
						(0, react_jsx_runtime.jsx)("input", {
							className: c.textInput,
							type: "text",
							value: query,
							placeholder: t("skillFilterPlaceholder"),
							onChange: (event) => {
								setQuery(event.currentTarget.value);
							}
						}), (0, react_jsx_runtime.jsxs)("div", {
							className: c.skillListBox,
							children: skills.length === 0 ? [(0, react_jsx_runtime.jsx)("p", {
								className: c.migrateHint,
								children: t("migrateNoSkills")
							}, "no-skills")] : visible.length === 0 ? [(0, react_jsx_runtime.jsx)("p", {
								className: c.migrateHint,
								children: t("emptySearch")
							}, "no-match")] : visible.map((skill) => (0, react_jsx_runtime.jsxs)("label", {
								className: c.skillRow,
								children: [(0, react_jsx_runtime.jsx)("input", {
									type: "checkbox",
									checked: selected.has(skill.name),
									onChange: () => {
										toggle(skill.name);
									}
								}), (0, react_jsx_runtime.jsx)("span", {
									className: c.skillName,
									children: skill.name
								}), (0, react_jsx_runtime.jsx)("span", {
									className: c.skillBadge,
									"data-on": skill.enabled !== false ? "true" : "false",
									children: skill.enabled !== false ? t("enabledTag") : t("disabledTag")
								})]
							}, skill.name))
						})]
					}) : null, error !== null && error !== undefined ? (0, react_jsx_runtime.jsx)("p", {
						className: c.migrateHint,
						role: "alert",
						children: error
					}) : null, result !== null ? (0, react_jsx_runtime.jsxs)("div", {
						className: c.migrateSection,
						children: [(0, react_jsx_runtime.jsxs)("p", {
							className: c.migrateResult,
							"data-ok": failCount === 0 ? "true" : "false",
							children: [failCount === 0 ? (0, react_jsx_runtime.jsxs)("svg", {
								width: "13",
								height: "13",
								viewBox: "0 0 16 16",
								fill: "none",
								"aria-hidden": "true",
								children: [(0, react_jsx_runtime.jsx)("circle", { cx: "8", cy: "8", r: "6.5", stroke: "currentColor", strokeWidth: 1.3 }), (0, react_jsx_runtime.jsx)("path", { d: "M5.5 8.2l1.8 1.8 3.2-4", stroke: "currentColor", strokeWidth: 1.3, strokeLinecap: "round", strokeLinejoin: "round" })]
							}) : (0, react_jsx_runtime.jsxs)("svg", {
								width: "13",
								height: "13",
								viewBox: "0 0 16 16",
								fill: "none",
								"aria-hidden": "true",
								children: [(0, react_jsx_runtime.jsx)("path", { d: "M8 2.5l6.5 11.2h-13z", stroke: "currentColor", strokeWidth: 1.3, strokeLinejoin: "round" }), (0, react_jsx_runtime.jsx)("path", { d: "M8 6.5v3.2", stroke: "currentColor", strokeWidth: 1.3, strokeLinecap: "round" }), (0, react_jsx_runtime.jsx)("circle", { cx: "8", cy: "11.6", r: "0.6", fill: "currentColor" })]
							}), t("migrateDoneOk") + okCount + t("migrateDoneFail") + failCount + t("migrateDoneSuffix")]
						}), failCount > 0 ? (0, react_jsx_runtime.jsxs)("div", {
							children: [(0, react_jsx_runtime.jsx)("p", { className: c.migrateLabel, children: t("migrateErrors") }), (0, react_jsx_runtime.jsxs)("ul", {
								className: c.migrateResultList,
								children: result.filter((item) => item.ok !== true).map((item) => (0, react_jsx_runtime.jsx)("li", {
									key: item.name + "-" + (item.target ?? ""),
									children: item.name + (item.target === null || item.target === undefined ? "" : " → " + targetLabelOf(item.target)) + "：" + (item.error ?? "")
								}, item.name + "-" + (item.target ?? "")))
							})]
						}) : null]
					}) : null, (0, react_jsx_runtime.jsxs)("div", {
						className: c.dialogFooter,
						children: [(0, react_jsx_runtime.jsx)("span", {}), (0, react_jsx_runtime.jsxs)("div", {
							className: c.scopeActions,
							children: result === null ? [(0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: c.scopeAction + " " + c.scopeCancel,
								disabled: busy,
								onClick: onCancel,
								children: t("migrateCancel")
							}), (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: c.scopeAction + " " + c.scopeConfirm,
								disabled: busy || from === "" || targets.size === 0 || selected.size === 0 || targets.has(from) || (mode === "move" && targets.size > 1),
								onClick: onConfirm,
								children: busy ? t("migrateBusy") : t("migrateConfirm")
							})] : [(0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: c.scopeAction + " " + c.scopeConfirm,
								onClick: onClose,
								children: t("migrateClose")
							})]
						})]
					})]
				})
			});
		}

function SkillsSection(props) {
			const { t, currentSessionId, subscribeSession, useSessions, listSkills, loadContent, setSkillEnabled, removeSkill, addSkill, listWorkspaces, openFolder, batchMigrateSkill, listGroups, saveGroupSkill, deleteGroupSkill } = props;
			// 当前会话 id，仅用于会话级项目作用域与「随会话刷新列表」，
			// 不再门控任何 UI：技能页在没有会话时同样正常显示（服务端回退全局注册表）。
			// 宿主客户端以「主视图引用计数」定义当前会话，判据是
			//   sessions.list 快照 byId[id].retainedBy.mainView > 0
			//（settings-general、layout、workspace 等宿主自己的代码用的都是这一条）。
			// 该快照既没有 current 也没有 sessionId 字段，早先按 currentProvideInfo →
			// selection → list.current 逐级探测的写法在本版恒为 undefined。
			//
			// 首选宿主为 root 作用域槽位注入的标准 hook prop useSessions（响应式，会话
			// 切换自动重渲染）；旧外壳若未注入，则退回自行订阅 sessions.list 快照。
			const selectMainSessionId = (state) => {
				const rows = state !== null && typeof state === "object" ? state.byId : undefined;
				if (rows === null || typeof rows !== "object") return undefined;
				for (const id of Object.keys(rows)) {
					const row = rows[id];
					if (((row && row.retainedBy && row.retainedBy.mainView) || 0) > 0) return id;
				}
				return undefined;
			};
			const useHostSessions = typeof useSessions === "function";
			const hostSessionId = useHostSessions ? useSessions(selectMainSessionId) : undefined;
			const [fallbackSessionId, setFallbackSessionId] = react.useState(() => currentSessionId());
			react.useEffect(() => {
				if (useHostSessions) return undefined;
				const sync = () => setFallbackSessionId(currentSessionId());
				sync();
				return subscribeSession(sync);
			}, [useHostSessions]);
			const sessionId = useHostSessions ? hostSessionId : fallbackSessionId;
			const [query, setQuery] = react.useState("");
			const [listState, setListState] = react.useState({ status: "loading" });
			const [request, setRequest] = react.useState(0);
			const [expanded, setExpanded] = react.useState(null);
			// 树形折叠状态（默认全部展开；路径为 key）。
			const [collapsed, setCollapsed] = react.useState(() => new Set());
			const toggleCollapsed = (path) => {
				setCollapsed((prev) => {
					const next = new Set(prev);
					if (next.has(path)) next.delete(path);
					else next.add(path);
					return next;
				});
			};
			const [bodies, setBodies] = react.useState({});
			const [ops, setOps] = react.useState({});
			const [adding, setAdding] = react.useState({ status: "idle" });
			const [dragActive, setDragActive] = react.useState(false);
			const [wsOptions, setWsOptions] = react.useState(null);
			const [scopeFilter, setScopeFilter] = react.useState("global");
			const [migrator, setMigrator] = react.useState(null);
			const [groupsList, setGroupsList] = react.useState(null);
			const [groupFilter, setGroupFilter] = react.useState("all");
			const [groupEditor, setGroupEditor] = react.useState(null);
			// Issue #82：批量迁移 / 分组编辑器这两个对话框挂在页面层，Esc 在这里兜底关掉
			// （保存中不关，避免把正在写的请求丢在半路）。
			useEscapeClose(() => setMigrator(null), migrator !== null && migrator.busy !== true);
			useEscapeClose(() => setGroupEditor(null), groupEditor !== null && groupEditor.busy !== true);
			const [bulkGroup, setBulkGroup] = react.useState(null);
			const [addMenuOpen, setAddMenuOpen] = react.useState(false);
			// Issue #82：添加技能菜单点外部 / 按 Esc 关闭。菜单是定位弹层（不是全屏遮罩），
			// 所以用 document 上的 pointerdown 判「点在哪」——落在按钮 + 菜单这个 wrap 里不算外部。
			react.useEffect(() => {
				if (!addMenuOpen || !canListenDocument()) return undefined;
				const onPointerDown = (event: any) => {
					const target = event === null || event === undefined ? null : event.target;
					const inside = target !== null && target !== undefined && typeof target.closest === "function" && target.closest("." + c.addMenuWrap) !== null;
					if (!inside) setAddMenuOpen(false);
				};
				const onKeyDown = (event: any) => {
					if (event !== null && event !== undefined && event.key === "Escape") setAddMenuOpen(false);
				};
				document.addEventListener("pointerdown", onPointerDown);
				document.addEventListener("keydown", onKeyDown);
				return () => {
					document.removeEventListener("pointerdown", onPointerDown);
					document.removeEventListener("keydown", onKeyDown);
				};
			}, [addMenuOpen]);
			const inflight = react.useRef(new Set());
			const singleFileInput = react.useRef(null);
			const zipFileInput = react.useRef(null);
			// 插件自带技能（随包提供、不在技能文件夹里）默认跟随列表显示，可一键隐藏。
			// 勾选状态记在 localStorage（Issue #59 附带问题：此前每次重进都回到默认勾选）。
			const SHOW_PLUGIN_SKILLS_KEY = "dsh-skill-mcp-panel:show-plugin-skills";
			const [showPluginSkills, setShowPluginSkills] = react.useState(() => {
				try {
					return typeof localStorage === "undefined" || localStorage.getItem(SHOW_PLUGIN_SKILLS_KEY) !== "off";
				} catch {
					return true;
				}
			});
			const toggleShowPluginSkills = (next) => {
				setShowPluginSkills(next);
				try {
					if (typeof localStorage !== "undefined") localStorage.setItem(SHOW_PLUGIN_SKILLS_KEY, next ? "on" : "off");
				} catch {
					// 存不了就只在本次会话生效，不影响功能。
				}
			};
			// ── v2.1.6 三栏外壳相关状态 ───────────────────────────────────────
			// 中栏两种维度（分组 / 来源）；两者各自记筛选值，切换回来不丢。
			const [paneMode, setPaneMode] = react.useState("groups");
			const [providerFilter, setProviderFilter] = react.useState("all");
			// 批量模式：勾选框 + 底部操作栏（迁移到… / 取消）。
			const [batchMode, setBatchMode] = react.useState(false);
			const [selected, setSelected] = react.useState(() => new Set());
			const [batchMenuOpen, setBatchMenuOpen] = react.useState(false);
			const [batchGroupOpen, setBatchGroupOpen] = react.useState(false);
			const [draggingSkills, setDraggingSkills] = react.useState(null);
			const draggingRef = react.useRef(null);
			const [dropTarget, setDropTarget] = react.useState(null);
			// 正在淡出右移、等 RPC 落地的行（key = opKeyOf）。
			const [removing, setRemoving] = react.useState(() => new Set());
			// 顶部居中 Toast：{ text, action: { label, run } | null }。
			const [toast, setToast] = react.useState(null);
			const toastTimer = react.useRef(null);
			// 通知条（打开目录的回显、迁移结果等）。
			const [shellNotice, setShellNotice] = react.useState(null);
			// #27 入口位置偏好（前端读写骨架 + 设置浮层）。
			const railListRef = react.useRef(null);
			// 左轨竖条位置：行高 34px + 上下各 2px 外边距 = 38px 节距，
			// 列表 padding-top 4px（与 cssShell 的 .SKV_railItem / .SKV_railList 对齐）。
			const RAIL_LIST_PAD_TOP = 4;
			const RAIL_ITEM_PITCH = 38;
			const [railBarY, setRailBarY] = react.useState(RAIL_LIST_PAD_TOP + 8);

			// ── 布局开关（Issue #50）：三栏 / 简洁 ────────────────────────────
			// 简洁模式 = 收起左轨（工作区）与中栏（分组），把两者做成列表上方的两条筛选条，
			// 卡片、批量、撤销、迁移、添加全部沿用同一套组件——只有外壳不同，不写第二套前端。
			// 选择记在 localStorage，键与页签同一个前缀；读不到就当三栏（默认）。
			const LAYOUT_KEY = "dsh-skill-mcp-panel:layout";
			const [layoutPreferredCompact, setLayoutPreferredCompact] = react.useState(() => {
				try {
					return typeof localStorage !== "undefined" && localStorage.getItem(LAYOUT_KEY) === "compact";
				} catch {
					return false;
				}
			});
			// ── 窄屏自动切简洁（Issue #71）────────────────────────────────────
			// 手机远控时三栏会把主区挤成一列图标、内容右侧被裁掉，连布局开关都推出屏幕外，
			// 所以可用宽度窄于阈值就直接用简洁那套外壳（结构不同，只能靠 JS 切，纯 CSS 藏不掉）。
			// 「可用宽度」= min(视口宽, 面板自己的宽)：面板挂在宿主主区里，窗口宽 ≠ 面板宽
			// （左侧会话栏要占掉一截），只按窗口判断会在 900–1100 的窗口下漏掉——那时面板
			// 只有 ~650px，三栏照样挤。两层判据都留着：视口宽供首帧直接用（手机上不闪一下三栏），
			// 面板宽由 ResizeObserver 事后校准。这里只是展示层的覆盖，不写回 localStorage。
			const NARROW_LAYOUT_QUERY = "(max-width:820px)";
			const NARROW_LAYOUT_WIDTH = 820;
			const readNarrowViewport = () => {
				try {
					if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
					return window.matchMedia(NARROW_LAYOUT_QUERY).matches === true;
				} catch {
					return false;
				}
			};
			const [narrowViewport, setNarrowViewport] = react.useState(readNarrowViewport);
			const [narrowPanel, setNarrowPanel] = react.useState(false);
			const sectionRef = react.useRef(null);
			react.useEffect(() => {
				try {
					if (typeof window === "undefined" || typeof window.matchMedia !== "function") return undefined;
					const media = window.matchMedia(NARROW_LAYOUT_QUERY);
					if (media === null || typeof media !== "object") return undefined;
					const onChange = () => setNarrowViewport(media.matches === true);
					if (typeof media.addEventListener === "function") media.addEventListener("change", onChange);
					else if (typeof media.addListener === "function") media.addListener(onChange);
					return () => {
						if (typeof media.removeEventListener === "function") media.removeEventListener("change", onChange);
						else if (typeof media.removeListener === "function") media.removeListener(onChange);
					};
				} catch {
					return undefined;
				}
			}, []);
			// 面板自身宽度：挂载后量一次，之后跟着容器变。量不到（宿主没给 DOM / 宽度 0）就当宽屏。
			react.useEffect(() => {
				try {
					const node = sectionRef.current;
					if (node === null || typeof node !== "object" || typeof node.getBoundingClientRect !== "function") return undefined;
					const measure = () => {
						const width = node.getBoundingClientRect().width;
						if (typeof width === "number" && width > 0) setNarrowPanel(width < NARROW_LAYOUT_WIDTH);
					};
					measure();
					if (typeof ResizeObserver !== "function") return undefined;
					const observer = new ResizeObserver(measure);
					observer.observe(node);
					return () => observer.disconnect();
				} catch {
					return undefined;
				}
			}, []);
			const narrowLayout = narrowViewport || narrowPanel;
			const layoutCompact = layoutPreferredCompact || narrowLayout;
			// 窄屏被自动切过去时同样没有「来源」入口，筛选口径也要统一到分组，
			// 否则会出现「筛选条显示的是分组、列表却按来源过滤」的错位。
			react.useEffect(() => {
				if (layoutCompact && paneMode !== "groups") setPaneMode("groups");
			}, [layoutCompact, paneMode]);
			// 简洁模式里工作区下拉的展开状态（宿主 Menu 以 portal 渲染）。
			const [scopeMenuOpen, setScopeMenuOpen] = react.useState(false);
			const toggleLayout = () => {
				// 窄屏下这枚开关根本不渲染；这里再兜一道，别让三栏被别处塞回来。
				if (narrowLayout) return;
				const next = !layoutCompact;
				// 简洁模式下没有「分组 / 来源」切换入口，口径统一到分组维度，
				// 否则会出现「筛选条显示的是分组、列表却按来源过滤」的错位。
				if (next && paneMode !== "groups") setPaneMode("groups");
				setScopeMenuOpen(false);
				setLayoutPreferredCompact(next);
				try {
					if (typeof localStorage !== "undefined") localStorage.setItem(LAYOUT_KEY, next ? "compact" : "three");
				} catch {
					// 存不了就只在本次会话生效，不影响功能。
				}
			};

			// 列表拉取：首次显示加载态；此后静默刷新，保留旧列表避免闪烁。
			// 合并结果按名称排序——启停切换不会改变卡片位置。
			react.useEffect(() => {
				let current = true;
				setListState((prev) => (prev.status === "ready" ? prev : { status: "loading" }));
				Promise.resolve().then(() => listSkills()).then((snapshot) => {
					if (!current) return;
					const skills = snapshot !== null && typeof snapshot === "object" && Array.isArray(snapshot.skills) ? [...snapshot.skills].sort((a, b) => a.name.localeCompare(b.name)) : [];
					setListState({ status: "ready", skills });
				}, () => {
					if (current) setListState({ status: "error" });
				});
				return () => {
					current = false;
				};
				// 会话变化后重取：listSkills 现在会把会话 id 传给服务端，用于解析会话级项目作用域。
			}, [listSkills, request, sessionId]);
			// 工作区列表与分组列表：加载一次，供两条横栏与各对话框使用。
			react.useEffect(() => {
				let current = true;
				Promise.all([Promise.resolve().then(() => listWorkspaces()), Promise.resolve().then(() => listGroups())]).then(([wsSnapshot, groupSnapshot]) => {
					if (!current) return;
					setWsOptions(wsSnapshot !== null && typeof wsSnapshot === "object" && Array.isArray(wsSnapshot.workspaces) ? wsSnapshot.workspaces : []);
					setGroupsList(groupSnapshot !== null && typeof groupSnapshot === "object" && Array.isArray(groupSnapshot.groups) ? groupSnapshot.groups : []);
				}, () => {
					if (current) setWsOptions([]);
					if (current) setGroupsList([]);
				});
				return () => {
					current = false;
				};
			}, [listWorkspaces, listGroups]);

			// 错误态“重试”与显式全量刷新。
			const refresh = () => {
				setBodies({});
				setExpanded(null);
				setRequest((value) => value + 1);
			};

			// 热操作后延迟静默刷新：等网关文件监听器（约 200ms 防抖）失效缓存。
			const reloadAfterHot = () => {
				setTimeout(() => setRequest((value) => value + 1), 450);
			};

			// 启用/停用（设定目标值）：乐观更新本地状态，随后后台对齐。
			// 整组开关复用这一条 RPC 路径，只是不在这里逐次挂热刷新。
			const runSetEnabled = (skill, target) => {
				setOps((prev) => ({ ...prev, [opKeyOf(skill)]: { status: "busy" } }));
				return Promise.resolve().then(() => setSkillEnabled(skill.name, target, scopeOf(skill))).then(() => {
					setListState((prev) => (prev.status === "ready" ? { status: "ready", skills: prev.skills.map((s) => (s.name === skill.name && scopeOf(s) === scopeOf(skill) ? { ...s, enabled: target } : s)) } : prev));
					setOps((prev) => ({ ...prev, [opKeyOf(skill)]: { status: "ok" } }));
					return true;
				}, () => {
					setOps((prev) => ({ ...prev, [opKeyOf(skill)]: { status: "error" } }));
					return false;
				});
			};

			// 单卡开关：按当前状态取反。
			const applySetEnabled = (skill) => {
				runSetEnabled(skill, skill.enabled !== true).then((ok) => {
					if (ok) reloadAfterHot();
				});
			};

			// ── Toast / 通知条 ────────────────────────────────────────────────
			// 顶部居中 Toast，3.8s 自动消失；action 存在时带一个按钮（目前只用于「撤销」）。
			const dismissToast = () => {
				if (toastTimer.current !== null) clearTimeout(toastTimer.current);
				toastTimer.current = null;
				setToast(null);
			};
			const showToast = (text, action: any = null) => {
				if (toastTimer.current !== null) clearTimeout(toastTimer.current);
				setToast({ text: text, action: action });
				toastTimer.current = setTimeout(() => {
					toastTimer.current = null;
					setToast(null);
				}, 3800);
			};

			// ── 删除：乐观删除 + Toast「撤销」，不再二次确认（v2.1.6）─────────
			// 为什么撤销是「尽力还原」而不是「原样恢复」：
			//   宿主只给了 deleteSkill / addSkill 两条 RPC，没有「读原始技能目录里的任意
			//   文件」的能力——content 只回 SKILL.md 正文。所以撤销走 addSkill 把删除前
			//   抓到的正文按原来的 rel 路径回填：单文件技能与「只有一个 SKILL.md 的技能
			//   目录」能完整回来，带脚本/资源的技能目录只能拿回 SKILL.md。
			//   正文也抓不到（技能在删除前的 content 调用就失败）时不做假承诺，
			//   Toast 的撤销按钮会明确回报「还原失败，请重新添加」。
			const sameKeySelected = (rows, key) => rows.filter((s) => opKeyOf(s) !== key);
			const undoDelete = (snapshot) => {
				if (snapshot.content === null) {
					showToast(t("toastUndoFailed"));
					return;
				}
				const files = [{ path: snapshot.rel === "" ? snapshot.name + "/SKILL.md" : snapshot.rel, base64: utf8ToBase64(snapshot.content) }];
				Promise.resolve().then(() => addSkill({ kind: "auto", files: files, workspace: snapshot.scope === "global" ? null : snapshot.scope })).then((result) => {
					const added = result !== null && typeof result === "object" && Array.isArray(result.added) ? result.added : [];
					if (added.length === 0) {
						showToast(t("toastUndoFailed"));
						return;
					}
					showToast(t("toastUndoDone").replace("{name}", snapshot.name));
					reloadAfterHot();
				}, () => {
					showToast(t("toastUndoFailed"));
				});
			};
			const applyRemove = (skill) => {
				const key = opKeyOf(skill);
				// 删除前把「还原所需的一切」抓在手里：名称、作用域、rel 路径，以及正文。
				const snapshot = {
					name: skill.name,
					scope: scopeOf(skill),
					rel: String(skill.rel ?? "").replaceAll("\\", "/").replace(/^\/+/, ""),
					content: bodies[key] !== undefined && bodies[key].status === "ready" && typeof bodies[key].skill?.content === "string" ? bodies[key].skill.content : null
				};
				setOps((prev) => ({ ...prev, [key]: { status: "busy" } }));
				// 乐观：行立刻淡出右移（cssRow .SKV_card[data-removing=true]）。
				setRemoving((prev) => {
					const next = new Set(prev);
					next.add(key);
					return next;
				});
				const contentReady = snapshot.content !== null
					? Promise.resolve(snapshot.content)
					: Promise.resolve().then(() => loadContent(snapshot.name, snapshot.scope)).then(
						(body) => (body !== null && typeof body === "object" && typeof body.content === "string" ? body.content : null),
						() => null
					);
				contentReady.then((content) => {
					snapshot.content = content;
					return Promise.resolve().then(() => removeSkill(snapshot.name, snapshot.scope)).then(() => {
						setListState((prev) => (prev.status === "ready" ? { status: "ready", skills: sameKeySelected(prev.skills, key) } : prev));
						setOps((prev) => ({ ...prev, [key]: { status: "ok" } }));
						setRemoving((prev) => {
							const next = new Set(prev);
							next.delete(key);
							return next;
						});
						setSelected((prev) => {
							if (!prev.has(snapshot.name)) return prev;
							const next = new Set(prev);
							next.delete(snapshot.name);
							return next;
						});
						setExpanded((current) => (current === key ? null : current));
						showToast(t("toastDeleted").replace("{name}", snapshot.name), { label: t("toastUndo"), run: () => { undoDelete(snapshot); } });
						reloadAfterHot();
					}, () => {
						setRemoving((prev) => {
							const next = new Set(prev);
							next.delete(key);
							return next;
						});
						setOps((prev) => ({ ...prev, [key]: { status: "error" } }));
					});
				});
			};


			// ── 添加技能：读取本地文件并上传（宿主负责校验与落盘）──────────────
			const readFileAsBase64 = (file) => new Promise((resolve, reject) => {
				const reader = new FileReader();
				reader.onload = () => {
					const bytes = new Uint8Array(reader.result as ArrayBuffer);
					let binary = "";
					for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
					resolve(btoa(binary));
				};
				reader.onerror = () => reject(new Error("file read failed"));
				reader.readAsArrayBuffer(file);
			});

			// 把宿主的业务报错从 RPC 信封前缀里剥出来（提示语已经是面向用户的中文）。
			const cleanHostError = (error) => String(error?.message ?? error).replace(/^skillsViewer\.[a-zA-Z]+ failed: [a-zA-Z0-9_-]+: /, "");

			// 同名技能可能存在于多个作用域：操作状态与目标都按（名称, 作用域）区分。
			const opKeyOf = (skill) => skill.name + "\u0000" + (skill.scope !== undefined && skill.scope !== null && skill.scope.kind === "workspace" ? skill.scope.path : "global");

			// 三个入口（单文件 / 文件夹·zip / 拖放）共用同一条路径：只负责把
			// 原始选择上传，结构完全由宿主的统一分类器判定（kind 恒为 "auto"）。
			const summarizeAdd = (result) => {
				const added = result !== null && typeof result === "object" && Array.isArray(result.added) ? result.added : [];
				const skipped = result !== null && typeof result === "object" && Array.isArray(result.skipped) ? result.skipped : [];
				const warnings = result !== null && typeof result === "object" && Array.isArray(result.warnings) ? result.warnings : [];
				let message = t("addDone").replace("{count}", String(added.length));
				if (warnings.length > 0) {
					const detail = warnings.slice(0, 3).map((item) => item.name + "（" + item.reason + "）").join("；");
					message += t("addWarned").replace("{count}", String(warnings.length)) + detail + (warnings.length > 3 ? "；…" : "");
				}
				if (skipped.length > 0) {
					const detail = skipped.slice(0, 3).map((item) => item.name + "（" + item.reason + "）").join("；");
					message += t("addSkipped").replace("{count}", String(skipped.length)) + detail + (skipped.length > 3 ? "；…" : "");
				}
				return message;
			};

			const runAdd = (items) => {
				if (items.length === 0) return;
				if (items.length > 200) {
					setAdding({ status: "error", message: t("addTooMany") });
					return;
				}
				setAdding({ status: "busy" });
				const workspace = scopeFilter === "global" ? null : scopeFilter;
				Promise.all(items.map((item) => readFileAsBase64(item.file))).then((blobs) => {
					const payloadFiles = items.map((item, index) => ({ path: item.path.replaceAll("\\", "/"), base64: blobs[index] }));
					return addSkill({ kind: "auto", files: payloadFiles, workspace });
				}).then((result) => {
					setAdding({ status: "ok", message: summarizeAdd(result) });
					setTimeout(() => setRequest((value) => value + 1), 700);
					setTimeout(() => setAdding((prev) => (prev.status === "ok" ? { status: "idle" } : prev)), 8000);
				}, (error) => {
					setAdding({ status: "error", message: cleanHostError(error) });
				});
			};
			// 无论来源（选择器/拖放）、无论类型（.md/.zip/文件夹），统一交给宿主。
			const ingestItems = (items) => {
				runAdd(items);
			};

			// 批量迁移：打开对话框，源/目标/技能均由用户手动选择。
			// prefill：批量栏的「更多选项…」把当前作用域与已勾选项带进对话框，
			// 想复制或多目标时不用再选一遍；工具栏直接打开时仍是一切空白。
			const openMigrator = (prefill: any = null) => {
				setMigrator({
					from: prefill !== null && typeof prefill.from === "string" ? prefill.from : "",
					targets: prefill !== null && prefill.targets instanceof Set ? prefill.targets : new Set(),
					mode: "move",
					selected: prefill !== null && prefill.selected instanceof Set ? prefill.selected : new Set(),
					busy: false,
					result: null,
					error: null
				});
			};

			const applyBatchMigrate = () => {
				const m = migrator;
				if (m === null) return;
				if (m.from === "") {
					setMigrator({ ...m, error: t("migratePickSource") });
					return;
				}
				if (m.targets.size === 0) {
					setMigrator({ ...m, error: t("migratePickTarget") });
					return;
				}
				if (m.targets.has(m.from)) {
					setMigrator({ ...m, error: t("migrateSameScope") });
					return;
				}
				if (m.mode === "move" && m.targets.size > 1) {
					setMigrator({ ...m, error: t("migrateMoveSingle") });
					return;
				}
				if (m.selected.size === 0) {
					setMigrator({ ...m, error: t("migratePickSkills") });
					return;
				}
				setMigrator({ ...m, busy: true, error: null });
				const payload = {
					from: m.from === "global" ? null : m.from,
					targets: [...m.targets].map((value) => (value === "global" ? null : value)),
					mode: m.mode,
					names: [...m.selected]
				};
				Promise.resolve().then(() => batchMigrateSkill(payload)).then((snapshot) => {
					const results = snapshot !== null && typeof snapshot === "object" && Array.isArray(snapshot.results) ? snapshot.results : [];
					setMigrator((prev) => (prev === null ? prev : { ...prev, busy: false, result: results }));
					reloadAfterHot();
				}, (error) => {
					setMigrator((prev) => (prev === null ? prev : { ...prev, busy: false, error: cleanHostError(error) }));
				});
			};

			// 分组：打开完整分组编辑器（#83：工具栏与中栏底部「＋ 新建分组」共用此入口；中栏行编辑也走这里）。
			const openGroupEditor = (groupId: any = null, presetScope: any = scopeFilter, presetSelected: any = null) => {
				const targetScope = typeof presetScope === "string" && presetScope !== "" ? presetScope : scopeFilter;
				const existing = groupId !== null && groupId !== undefined
					? (Array.isArray(groupsList) ? groupsList : []).find((item) => item.id === groupId)
					: undefined;
				const initialNames = presetSelected !== null
					? [...presetSelected]
					: (existing !== undefined && existing.scopes !== undefined && Array.isArray(existing.scopes[targetScope]) ? existing.scopes[targetScope] : []);
				setGroupEditor({
					groupId: existing !== undefined ? existing.id : null,
					name: existing !== undefined ? existing.name : "",
					scope: targetScope,
					selected: new Set(initialNames),
					busy: false,
					error: null
				});
			};

			const applyGroupSave = () => {
				const editor = groupEditor;
				if (editor === null) return;
				const trimmed = String(editor.name ?? "").trim();
				if (trimmed === "") {
					setGroupEditor({ ...editor, error: t("groupPickName") });
					return;
				}
				if (editor.scope === "") {
					setGroupEditor({ ...editor, error: t("groupPickScope") });
					return;
				}
				setGroupEditor({ ...editor, busy: true, error: null });
				const payload = {
					id: editor.groupId ?? undefined,
					name: trimmed,
					scope: editor.scope === "global" ? null : editor.scope,
					names: [...editor.selected]
				};
				Promise.resolve().then(() => saveGroupSkill(payload)).then((snapshot) => {
					const rows = snapshot !== null && typeof snapshot === "object" && Array.isArray(snapshot.groups) ? snapshot.groups : [];
					setGroupsList(rows);
					setPaneMode("groups");
					if (editor.scope === scopeFilter) setGroupFilter(trimmed);
					setProviderFilter("all");
					setGroupEditor(null);
					reloadAfterHot();
				}, (error) => {
					setGroupEditor((prev) => (prev === null ? prev : { ...prev, busy: false, error: cleanHostError(error) }));
				});
			};

			const applyGroupDelete = () => {
				const editor = groupEditor;
				if (editor === null || editor.groupId === null || editor.groupId === undefined) return;
				setGroupEditor({ ...editor, busy: true, error: null });
				Promise.resolve().then(() => deleteGroupSkill({ id: editor.groupId })).then((snapshot) => {
					const rows = snapshot !== null && typeof snapshot === "object" && Array.isArray(snapshot.groups) ? snapshot.groups : [];
					setGroupsList(rows);
					if (groupFilter === editor.name) setGroupFilter("all");
					setGroupEditor(null);
					reloadAfterHot();
				}, (error) => {
					setGroupEditor((prev) => (prev === null ? prev : { ...prev, busy: false, error: cleanHostError(error) }));
				});
			};

// 文件选择：单文件入口。
			const pickSingleFiles = (event) => {
				const input = event.currentTarget;
				const files = [...input.files];
				input.value = "";
				setAddMenuOpen(false);
				if (files.length === 0) return;
				ingestItems(files.map((file) => ({ name: file.name, path: file.name, file })));
			};

			const pickZipFiles = (event) => {
				const input = event.currentTarget;
				const files = [...input.files];
				input.value = "";
				if (files.length === 0) return;
				ingestItems(files.map((file) => ({ name: file.name, path: file.name, file })));
			};

			// 文件夹 / zip 入口：优先使用 File System Access API 选择文件夹；
			// 取消或不可用时回退到 .zip 文件选择，最终交给宿主自动识别结构。
			const readHandleDir = async (handle, prefix, out) => {
				for await (const [name, child] of handle.entries()) {
					if (child.kind === "file") {
						const file = await child.getFile();
						out.push({ name, path: prefix === "" ? name : prefix + "/" + name, file });
					} else if (child.kind === "directory") {
						await readHandleDir(child, prefix === "" ? name : prefix + "/" + name, out);
					}
				}
			};
			const pickFolderOrZip = async () => {
				setAddMenuOpen(false);
				const picker = (window as any).showDirectoryPicker;
				if (typeof picker === "function") {
					try {
						const dir = await picker.call(window, { mode: "read" });
						const items: any[] = [];
						// 相对路径必须带被选中文件夹自己的名字：这样「文件夹选择器」
						// 与「拖放」得到的选择范围完全一致（否则技能包会被误判）。
						await readHandleDir(dir, dir.name ?? "", items);
						if (items.length > 0) ingestItems(items);
						return;
					} catch (error) {
						// 用户取消：回退到 zip 文件选择。
						zipFileInput.current?.click();
						return;
					}
				}
				zipFileInput.current?.click();
			};

// 拖放：支持拖入 .md / .zip 文件与技能文件夹（自动识别结构）。
			const readDirEntries = (dirEntry) => new Promise<any[]>((resolve, reject) => {
				const reader = dirEntry.createReader();
				const all: any[] = [];
				const readBatch = () => reader.readEntries((batch) => {
					if (batch.length === 0) resolve(all);
					else {
						all.push(...batch);
						readBatch();
					}
				}, reject);
				readBatch();
			});
			const collectDropItems = async (dataTransfer) => {
				const items: any[] = [];
				const walk = async (entry, prefix) => {
					if (entry.isFile) {
						const file = await new Promise<any>((resolve, reject) => entry.file(resolve, reject));
						items.push({ name: entry.name, path: prefix + entry.name, file });
					} else if (entry.isDirectory) {
						for (const child of await readDirEntries(entry)) await walk(child, prefix + entry.name + "/");
					}
				};
				const entries: any[] = [];
				for (const item of dataTransfer.items) {
					const entry = item.webkitGetAsEntry ? item.webkitGetAsEntry() : null;
					if (entry !== null) entries.push(entry);
				}
				if (entries.length === 0) {
					for (const file of dataTransfer.files) items.push({ name: file.name, path: file.name, file });
				} else {
					for (const entry of entries) await walk(entry, "");
				}
				return items;
			};
			const activeDragNames = () => draggingRef.current ?? draggingSkills;
			const parseDraggedNames = (dataTransfer) => {
				const live = activeDragNames();
				if (Array.isArray(live) && live.length > 0) return live;
				try {
					const raw = dataTransfer?.getData?.("application/x-dsh-skills") || dataTransfer?.getData?.("text/plain") || "";
					if (raw.startsWith("[")) {
						const parsed = JSON.parse(raw);
						if (Array.isArray(parsed)) return parsed.filter((n) => typeof n === "string" && n !== "");
					}
					if (raw !== "") return raw.split(",").map((s) => s.trim()).filter(Boolean);
				} catch {
					// ignore
				}
				return [];
			};
			const onDrop = (event) => {
				event.preventDefault();
				setDragActive(false);
				setDropTarget(null);
				if (activeDragNames() !== null) {
					draggingRef.current = null;
					setDraggingSkills(null);
					return;
				}
				if (adding.status === "busy" || event.dataTransfer === null) return;
				collectDropItems(event.dataTransfer).then((items) => {
					if (items.length > 0) ingestItems(items);
				}, (error) => {
					setAdding({ status: "error", message: cleanHostError(error) });
				});
			};
			const onDragOver = (event) => {
				event.preventDefault();
				if (activeDragNames() !== null) {
					setDragActive(false);
					return;
				}
				if (adding.status !== "busy") setDragActive(true);
			};
			const onDragLeave = (event) => {
				if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
				setDragActive(false);
			};

			const normalizedQuery = query.trim().toLocaleLowerCase();
			const skills = listState.status === "ready" ? listState.skills : [];
						const scopeOf = (skill) => (skill.scope !== undefined && skill.scope !== null && skill.scope.kind === "workspace" ? skill.scope.path : "global");
			const labelOf = (path) => {
				// 优先用 DSH 注册表的工作区名称（与文件夹名解耦），取不到回退文件夹名。
				const hit = (Array.isArray(wsOptions) ? wsOptions : []).find((workspace) => workspace.path === path);
				if (hit !== undefined && typeof hit.label === "string" && hit.label !== "") return hit.label;
				const parts = String(path).replaceAll("\\", "/").split("/").filter(Boolean);
				return parts.length > 0 ? parts[parts.length - 1] : String(path);
			};
			const knownPaths = (Array.isArray(wsOptions) ? wsOptions : []).map((workspace) => workspace.path);
			const scopeKeys = ["global", ...knownPaths.filter((path) => path !== "global")];
			if (scopeFilter !== "global" && !scopeKeys.includes(scopeFilter)) scopeKeys.push(scopeFilter);
			// 插件自带技能由宿主打标（pluginProvided）：它们在技能文件夹之外，面板也改不动，
			// 默认显示，但可以一键隐藏——只留下自己管理的文件技能。
			const scopedAll = skills.filter((skill) => scopeOf(skill) === scopeFilter);
			const hiddenPluginCount = showPluginSkills ? 0 : scopedAll.reduce((sum, skill) => sum + (skill.pluginProvided === true ? 1 : 0), 0);
			const scoped = showPluginSkills ? scopedAll : scopedAll.filter((skill) => skill.pluginProvided !== true);

			// ── 左轨：工作区（全局恒显示，其余只显示计数 > 0 的）+ 发光竖条 ────
			// 计数与中栏「全部」一致：按当前作用域统计，插件技能被隐藏时同步扣掉。
			// 分组的中栏数据源：当前作用域里建过组的分组（与 2.0.2 语义一致）；
			// 另外把「一个成员都还没有的分组」也放进来——中栏底部「＋ 新建分组」建的
			// 就是这种空组，宿主侧 upsertGroup 在 names 为空时不会写 scope 键，
			// 不放行的话用户新建完就什么也看不见（计数恒为 0，点进去是空态）。
			const scopeGroupRows = (Array.isArray(groupsList) ? groupsList : []).filter((group) => group.scopes !== undefined && group.scopes !== null && (Object.prototype.hasOwnProperty.call(group.scopes, scopeFilter) || Object.keys(group.scopes).length === 0));
			// 组成员：取 scopes[当前作用域] 里的名字，且该技能确实在当前作用域中。
			const membersOfGroup = (group) => {
				const names = group !== undefined && group.scopes !== undefined && Array.isArray(group.scopes[scopeFilter]) ? group.scopes[scopeFilter] : [];
				return scoped.filter((skill) => names.includes(skill.name));
			};
			const countInScope = (scopeKey) => skills.reduce((sum, skill) => sum + (scopeOf(skill) === scopeKey && (showPluginSkills || skill.pluginProvided !== true) ? 1 : 0), 0);
			// 左轨列出**全部**工作区（全局恒在首位），计数为 0 的也列——列表放不下就滚动，
			// 不再用「计数 > 0」过滤 + 「其他工作区」菜单兜底（用户 2026-10-15 定案：
			// 元素太多、菜单不如直接滚；藏起来的工作区还会让「往新工作区加技能」没有入口）。
			const railEntries = [{ key: "global", label: t("scopeGlobal"), count: countInScope("global") }];
			for (const path of knownPaths) {
				if (path === "global") continue;
				if (railEntries.some((entry) => entry.key === path)) continue;
				railEntries.push({ key: path, label: labelOf(path), count: countInScope(path) });
			}
			// 会话锚定的工作区可能还没进 knownPaths：补一行，别让当前作用域在界面上消失。
			if (!railEntries.some((entry) => entry.key === scopeFilter)) railEntries.push({ key: scopeFilter, label: labelOf(scopeFilter), count: countInScope(scopeFilter) });
			const countOfScope = (scopeKey) => (scopeKey === "global" ? t("scopeGlobal") : labelOf(scopeKey));

			// ── 中栏：分组（默认）或来源（#42）────────────────────────────────
			// 来源 = 技能的 provider；pluginProvided 的技能归到「插件自带」一组。
			const PROVIDER_PLUGIN = "\u0000plugin";
			const PROVIDER_PREFIX = "\u0000provider:";
			const providerKeyOf = (skill) => (skill.pluginProvided === true ? PROVIDER_PLUGIN : PROVIDER_PREFIX + (typeof skill.provider === "string" && skill.provider !== "" ? skill.provider : t("paneProviderUnknown")));
			const providerLabelOf = (key) => (key === PROVIDER_PLUGIN ? t("panePluginProvided") : key.slice(PROVIDER_PREFIX.length));
			const sourceCounts = new Map();
			for (const skill of scoped) {
				const key = providerKeyOf(skill);
				sourceCounts.set(key, (sourceCounts.get(key) ?? 0) + 1);
			}
			const grouped = paneMode === "provider"
				? (providerFilter === "all" ? scoped : scoped.filter((skill) => providerKeyOf(skill) === providerFilter))
				: (groupFilter === "all" ? scoped : scoped.filter((skill) => (Array.isArray(skill.groups) ? skill.groups : []).includes(groupFilter)));
			// 「未分组」：不属于当前作用域里任何一个分组的技能。
			const groupedNames = new Set();
			for (const group of scopeGroupRows) {
				const names = group.scopes !== undefined && group.scopes !== null && Array.isArray(group.scopes[scopeFilter]) ? group.scopes[scopeFilter] : [];
				for (const name of names) groupedNames.add(name);
			}
			const groupFiltered = paneMode !== "groups" || groupFilter === "all" ? scoped : groupFilter === "" ? scoped.filter((skill) => !groupedNames.has(skill.name)) : grouped;
			const activeList = paneMode === "provider" ? grouped : groupFiltered;
			const filtered = activeList.filter((skill) => skillMatchesQuery(skill, normalizedQuery));
			// 中栏行：全部 / 各分组（或各来源）/ 未分组，行尾都带计数。
			// 「未分组」只在**有意义**时出现：这个作用域确实建过分组，且真的还有没进分组的技能。
			// 没建分组时它等于「全部」，全部分组后它点进去是空列表——两种都是纯噪音。
			const ungroupedCount = scoped.reduce((sum, skill) => sum + (groupedNames.has(skill.name) ? 0 : 1), 0);
			const showUngrouped = paneMode === "groups" && scopeGroupRows.length > 0 && ungroupedCount > 0;
			const paneRows = paneMode === "provider"
				? [
					{ key: "all", label: t("groupAll"), count: scoped.length },
					...[...sourceCounts.entries()]
						.sort((left, right) => right[1] - left[1] || providerLabelOf(left[0]).localeCompare(providerLabelOf(right[0])))
						.map(([key, count]) => ({ key: key, label: providerLabelOf(key), count: count }))
				]
				: [
					{ key: "all", label: t("groupAll"), count: scoped.length },
					...scopeGroupRows.map((group) => ({ key: group.name, label: group.name, count: membersOfGroup(group).length, group })),
					...(showUngrouped ? [{ key: "", label: t("paneUngrouped"), count: ungroupedCount }] : [])
				];
			const activePaneKey = paneMode === "provider" ? providerFilter : groupFilter;
			// 「未分组」行消失时不能把列表留在那个看不见的筛选上：所有技能都进了分组、
			// 或者用户把分组删光了，都要退回「全部」。
			react.useEffect(() => {
				if (paneMode === "groups" && groupFilter === "" && !showUngrouped) setGroupFilter("all");
			}, [paneMode, groupFilter, showUngrouped]);
			const selectPaneRow = (key) => {
				if (paneMode === "provider") setProviderFilter(key);
				else setGroupFilter(key);
				setBatchMenuOpen(false);
				setBatchGroupOpen(false);
			};

			// ── 批量模式：勾选 / 迁移 / 批量分组 ────────────────────────────────
			const exitBatch = () => {
				setBatchMode(false);
				setSelected(new Set());
				setBatchMenuOpen(false);
				setBatchGroupOpen(false);
			};
			// 「迁移到…」菜单：除当前工作区外的全部工作区（全局恒在），末项回落到完整的
			// 批量迁移对话框（复制模式 / 多目标 / 失败明细）。
			// 宿主 Menu 的条目契约是 { id, label }——别把内部用的 key 直接塞进去，
			// 否则菜单能画出来但 onSelect 拿到 undefined。哨兵用 ASCII：它会作为
			// item.id 进宿主的渲染层，不要塞控制字符；工作区路径不可能是这个值。
			const BATCH_ADVANCED = "panel:advanced";
			const BATCH_GROUP_NEW = "panel:group-new";
			const targetWorkspaces = [{ id: "global", label: t("scopeGlobal") }, ...knownPaths.filter((path) => path !== "global").map((path) => ({ id: path, label: labelOf(path) }))].filter((entry) => entry.id !== scopeFilter);
			const toggleSelected = (name) => {
				setSelected((prev) => {
					const next = new Set(prev);
					if (next.has(name)) next.delete(name);
					else next.add(name);
					return next;
				});
			};
			// 共用的工作区移动（快捷迁移 & 拖拽到左轨工作区 #78 共用）。
			const moveSkillsToWorkspace = (targetKey, names, fromBatch) => {
				if (names.length === 0 || targetKey === scopeFilter) return;
				const currentByName = new Map(scoped.map((skill) => [skill.name, skill]));
				const editableNames = names.filter((name) => {
					const skill = currentByName.get(name);
					return skill === undefined || isEditableSkill(skill);
				});
				const skippedCount = names.length - editableNames.length;
				if (editableNames.length === 0) {
					showToast(t("dropReadOnlyAll"));
					return;
				}
				const payload = {
					from: scopeFilter === "global" ? null : scopeFilter,
					targets: [targetKey === "global" ? null : targetKey],
					mode: "move",
					names: editableNames
				};
				Promise.resolve().then(() => batchMigrateSkill(payload)).then((snapshot) => {
					const results = snapshot !== null && typeof snapshot === "object" && Array.isArray(snapshot.results) ? snapshot.results : [];
					const done = results.filter((row) => row !== null && typeof row === "object" && row.ok !== false).map((row) => row.name);
					const moved = done.length > 0 ? done : editableNames;
					setListState((prev) => (prev.status === "ready" ? { status: "ready", skills: prev.skills.filter((skill) => !(scopeOf(skill) === scopeFilter && moved.includes(skill.name))) } : prev));
					const targetName = countOfScope(targetKey);
					if (skippedCount > 0) {
						showToast(t("dropReadOnlySkipped").replace("{moved}", String(moved.length)).replace("{skipped}", String(skippedCount)));
					} else {
						showToast(t(fromBatch ? "batchMigrated" : "dropMoved").replace("{count}", String(moved.length)).replace("{target}", targetName));
					}
					if (fromBatch) exitBatch();
					reloadAfterHot();
				}, (error) => {
					setShellNotice({ kind: "error", text: cleanHostError(error) });
				});
			};
			const runQuickMigrate = (targetKey) => moveSkillsToWorkspace(targetKey, [...selected], true);
			// 共用的分组加/减成员 helper（批量栏「分组…」#76 与拖拽到分组 #78 共用）。
			const saveGroupMembership = (group, names, add, fromBatch = false) => {
				if (group === undefined || names.length === 0) return;
				const existing = group.scopes !== undefined && Array.isArray(group.scopes[scopeFilter]) ? group.scopes[scopeFilter] : [];
				const nameSet = new Set(names);
				const merged = add
					? [...new Set([...existing, ...names])]
					: existing.filter((name) => !nameSet.has(name));
				Promise.resolve().then(() => saveGroupSkill({
					id: group.id,
					name: group.name,
					scope: scopeFilter === "global" ? null : scopeFilter,
					names: merged
				})).then((snapshot) => {
					const rows = snapshot !== null && typeof snapshot === "object" && Array.isArray(snapshot.groups) ? snapshot.groups : [];
					setGroupsList(rows);
					showToast(t(add ? "batchGroupAdded" : "batchGroupRemoved").replace("{count}", String(names.length)).replace("{name}", group.name));
					if (fromBatch) exitBatch();
					reloadAfterHot();
				}, (error) => {
					setShellNotice({ kind: "error", text: cleanHostError(error) });
				});
			};
			const batchGroupMenuItems = [
				{ id: BATCH_GROUP_NEW, label: t("batchGroupNew") },
				...scopeGroupRows.flatMap((group) => {
					const members = new Set(group.scopes !== undefined && Array.isArray(group.scopes[scopeFilter]) ? group.scopes[scopeFilter] : []);
					const selNames = [...selected];
					const anyIn = selNames.some((name) => members.has(name));
					const allIn = selNames.length > 0 && selNames.every((name) => members.has(name));
					const out: any[] = [];
					if (!allIn) out.push({ id: "add:" + group.id, label: t("batchGroupAdd").replace("{name}", group.name) });
					if (anyIn) out.push({ id: "rm:" + group.id, label: t("batchGroupRemove").replace("{name}", group.name) });
					return out;
				})
			];

			// ── 「打开目录」（宿主没有打开文件管理器的 API）──────────────────
			// 宿主既没有「在系统文件管理器里打开路径」的 RPC，也没有回传技能根路径的接口，
			// 所以这一版把根路径复制到剪贴板、并在通知条里回显，用户自己粘贴到资源管理器。
			//
			// 关键点：`rel` 是**相对技能根的目录路径**（"cat/beta"，目录型技能包），
			// 扁平 `.md` 技能则是空串；而 `content` 回的是 SKILL.md 的绝对路径。
			// 早先只按「path 以 rel 结尾」判断，两者对不上，于是每个工作区都报
			// 「暂时拿不到技能根路径」（2026-10-19 用户复现）。
			const skillRootOf = (filePath, rel) => {
				const normalized = String(filePath ?? "").replaceAll("\\", "/");
				if (normalized === "") return null;
				const lower = normalized.toLocaleLowerCase();
				const suffix = String(rel ?? "").replaceAll("\\", "/").replace(/^\/+/, "").replace(/\/+$/, "");
				const cut = (tail) => normalized.slice(0, normalized.length - tail.length - 1).replace(/\/+$/, "");
				if (suffix !== "") {
					for (const tail of [suffix + "/SKILL.md", suffix + "/SKILL.md.disabled", suffix]) {
						if (lower.endsWith("/" + tail.toLocaleLowerCase())) return cut(tail);
					}
				}
				// 根层的扁平技能：rel 为空，根目录就是文件所在目录。
				if (suffix === "") return normalized.replace(/\/[^/]+$/, "");
				return null;
			};
			const resolveSkillRoot = () => {
				// 1) 已经展开过的技能正文里带着 SKILL.md 的绝对路径。
				for (const skill of scopedAll) {
					const body = bodies[opKeyOf(skill)];
					if (body === undefined || body.status !== "ready") continue;
					const root = skillRootOf(body.skill?.path, skill.rel);
					if (root) return Promise.resolve(root);
				}
				// 2) 没展开过：拿当前作用域里第一个技能调一次 content，只为读它的 path。
				//    失败不早退——继续走第 3 步的兜底，否则（只要有技能存在）兜底永远走不到。
				const probe = scopedAll.find((skill) => typeof skill.name === "string" && skill.name !== "");
				const probeRoot = probe === undefined
					? Promise.resolve(null)
					: Promise.resolve().then(() => loadContent(probe.name, scopeOf(probe))).then(
						(body) => skillRootOf(body?.path, probe.rel),
						() => null
					);
				return probeRoot.then((root) => {
					if (root) return root;
					// 3) 兜底：工作区作用域按 src/scope.ts 的规则拼 <工作区根>/.dsh/skills；
					//    全局作用域没有可推导的锚点，宁可直说拿不到，也不猜一个路径给用户。
					if (scopeFilter !== "global") return String(scopeFilter).replaceAll("\\", "/").replace(/\/+$/, "") + "/.dsh/skills";
					return null;
				});
			};
			const openSkillFolder = () => {
				resolveSkillRoot().then((root) => {
					if (root === null || root === "") {
						setShellNotice({ kind: "error", text: t("openFolderUnavailable") });
						return;
					}
					// 宿主侧真的去弹资源管理器；宿主打不开（目录还没建出来、没有 xdg-open 等）
					// 再退回「复制路径」，不让按钮变成死路。
					// 提示条里的路径用宿主回传的那份：宿主会把它换成本机分隔符
					// （Windows 的 explorer.exe 不认正斜杠，见 src/reveal.ts），
					// 这里跟着显示同一份，用户复制出来粘进资源管理器也直接可用。
					return openFolder(root).then(
						(result) => {
							const opened = result !== null && typeof result === "object" && typeof result.opened === "string" && result.opened !== "" ? result.opened : root;
							setShellNotice({ kind: "info", text: t("openFolderRevealed").replace("{path}", opened) });
						},
						() => copyTextToClipboard(root).then((ok) => {
							setShellNotice({ kind: "info", text: (ok ? t("openFolderCopied") : t("openFolderManual")).replace("{path}", root) });
						})
					);
				});
			};

			// 切换工作区：分组/来源筛选归位，批量选择作废（选择是按作用域算的）。
			react.useEffect(() => {
				setGroupFilter("all");
				setProviderFilter("all");
				setSelected(new Set());
				setBatchMode(false);
				setBatchMenuOpen(false);
				setBatchGroupOpen(false);
			}, [scopeFilter]);
			// 左轨竖条位置：优先按 DOM 实测（字体/缩放下最稳），实测不到时用节距推算。
			react.useEffect(() => {
				const host = railListRef.current;
				if (host === null || typeof host.querySelector !== "function") return undefined;
				const active = host.querySelector("[data-active=true]");
				if (active === null) return undefined;
				const offset = typeof active.offsetTop === "number" ? active.offsetTop : 0;
				const height = typeof active.offsetHeight === "number" && active.offsetHeight > 0 ? active.offsetHeight : 34;
				setRailBarY(offset + (height - 18) / 2);
				return undefined;
			}, [scopeFilter, railEntries.length, showPluginSkills]);


			// ── 树形渲染（嵌套技能按文件树显示；搜索时扁平化）──────────────────
			const querying = normalizedQuery.trim() !== "";
			const treeRoot = buildSkillTree(filtered);
			// 可编辑判定：bundled / runtime / 插件随包自带（pluginProvided）技能不可就地启停或删除。
			const isEditableSkill = (skill) => skill.source !== "bundled" && skill.source !== "runtime" && skill.pluginProvided !== true;
			// 卡片行（v2.1.6）：[勾选框][图标][名称 + 描述][红绿灯 + 删除]。
			// 展开详情的入口是中间那块文字按钮；批量模式下点它等于勾选（与设计稿一致）。
			const renderCard = (skill) => {
				const key = opKeyOf(skill);
				const open = expanded === key;
				const body = bodies[key];
				const enabled = skill.enabled !== false;
				const editable = isEditableSkill(skill);
				const op = ops[key];
				const checked = selected.has(skill.name);
				return (0, react_jsx_runtime.jsxs)("li", {
					key: skill.name,
					className: c.card,
					draggable: true,
					"data-skill-name": skill.name,
					"data-open": open ? "true" : void 0,
					"data-selected": batchMode && checked ? "true" : void 0,
					"data-dragging": draggingSkills !== null && draggingSkills.includes(skill.name) ? "true" : void 0,
					"data-removing": removing.has(key) ? "true" : void 0,
					onDragStart: (event) => {
						const names = batchMode && checked && selected.size > 0 ? [...selected] : [skill.name];
						draggingRef.current = names;
						setDraggingSkills(names);
						setDragActive(false);
						if (event?.dataTransfer !== null && event?.dataTransfer !== undefined) {
							try {
								event.dataTransfer.effectAllowed = "copyMove";
								event.dataTransfer.setData("application/x-dsh-skills", JSON.stringify(names));
								event.dataTransfer.setData("text/plain", names.join(","));
							} catch {
								// ignore synthetic events
							}
						}
					},
					onDragEnd: () => {
						draggingRef.current = null;
						setDraggingSkills(null);
						setDropTarget(null);
						setDragActive(false);
					},
					children: [(0, react_jsx_runtime.jsxs)("div", {
						className: c.cardRow,
						children: [(0, react_jsx_runtime.jsx)("span", {
							className: c.check,
							children: (0, react_jsx_runtime.jsx)("input", {
								type: "checkbox",
								className: c.checkBox,
								checked: checked,
								tabIndex: batchMode ? 0 : -1,
								"aria-label": t("batchSelect") + " " + skill.name,
								onChange: () => {
									toggleSelected(skill.name);
								}
							})
						}), (0, react_jsx_runtime.jsx)("span", {
							className: c.rowIcon,
							"aria-hidden": "true",
							children: hostIcon(primitiveIcon("IconSkillOutlineRegular"), 16, ICON_PATHS.skill)
						}), (0, react_jsx_runtime.jsxs)("button", {
							type: "button",
							className: c.rowText,
							title: skill.name,
							"aria-expanded": batchMode ? void 0 : open,
							onClick: () => {
								if (batchMode) toggleSelected(skill.name);
								else toggle(skill);
							},
							children: [(0, react_jsx_runtime.jsx)("span", {
								className: c.rowName,
								"data-disabled": enabled ? void 0 : "true",
								children: skill.name
							}), typeof skill.description === "string" && skill.description !== "" ? (0, react_jsx_runtime.jsx)("span", {
								className: c.rowDesc,
								children: skill.description
							}) : null]
						}), (0, react_jsx_runtime.jsxs)("span", {
							className: c.rowControls,
							children: [editable ? (0, react_jsx_runtime.jsxs)("button", {
								type: "button",
								role: "switch",
								className: c.traffic,
								"data-on": enabled ? "true" : "false",
								"aria-checked": enabled,
								"aria-label": (enabled ? t("switchDisable") : t("switchEnable")) + " " + skill.name,
								title: enabled ? t("switchDisable") : t("switchEnable"),
								disabled: op?.status === "busy",
								onClick: () => {
									applySetEnabled(skill);
								},
								children: [(0, react_jsx_runtime.jsx)("i", { className: c.trafficDot + " " + c.trafficRed }), (0, react_jsx_runtime.jsx)("i", { className: c.trafficDot + " " + c.trafficGreen })]
							}) : (0, react_jsx_runtime.jsx)("span", {
								className: c.configTag,
								"data-enabled": enabled ? "true" : "false",
								children: enabled ? t("enabledTag") : t("disabledTag")
							}), op?.status === "error" ? (0, react_jsx_runtime.jsx)("span", {
								className: c.opError,
								children: t("opFailed")
							}) : null, editable ? (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: c.rowDelete,
								"aria-label": t("deleteLabel") + " " + skill.name,
								title: t("deleteLabel"),
								disabled: op?.status === "busy",
								onClick: () => {
									applyRemove(skill);
								},
								children: hostIcon(primitiveIcon("IconTrashOutlineRegular"), 14, ICON_PATHS.trash)
							}) : null]
						})]
					}), open ? (0, react_jsx_runtime.jsxs)("div", {
						className: c.cardDetails,
						children: [(0, react_jsx_runtime.jsxs)("p", {
							className: c.meta,
							children: [skill.description, (0, react_jsx_runtime.jsx)("span", {
								className: c.metaProvider,
								children: t("providerLabel") + ": " + skill.provider
							})]
						}), body === undefined || body.status === "loading" ? (0, react_jsx_runtime.jsx)("p", {
							className: c.status,
							children: t("contentLoading")
						}) : null,
						body !== undefined && body.status === "error" ? (0, react_jsx_runtime.jsx)("p", {
							className: c.failureText,
							children: t("contentError")
						}) : null,
						body !== undefined && body.status === "missing" ? (0, react_jsx_runtime.jsx)("p", {
							className: c.failureText,
							children: t("contentMissing")
						}) : null,
						body !== undefined && body.status === "ready" ? (0, react_jsx_runtime.jsx)("div", {
							className: c.contentBox,
							children: (0, react_jsx_runtime.jsx)("pre", {
								className: c.content,
								children: body.skill.content
							})
						}) : null]
					}) : null]
				}, skill.name);
			};
			const renderFolder = (folder) => (0, react_jsx_runtime.jsxs)("li", {
				className: c.treeFolder,
				children: [(0, react_jsx_runtime.jsx)("button", {
					type: "button",
					className: c.treeFolderHeader,
					"aria-expanded": !collapsed.has(folder.path),
					onClick: () => {
						toggleCollapsed(folder.path);
					},
					children: [(0, react_jsx_runtime.jsx)(primitiveIcon("IconChevronDownOutlineRegular"), {
						className: collapsed.has(folder.path) ? c.treeChevron : c.treeChevronOpen,
						size: 12,
						"aria-hidden": "true"
					}), (0, react_jsx_runtime.jsx)("span", {
						className: c.treeFolderName,
						children: folder.name
					}), (0, react_jsx_runtime.jsx)("span", {
						className: c.treeFolderCount,
						children: String(folder.count)
					})]
				}), !collapsed.has(folder.path) ? (0, react_jsx_runtime.jsx)("ul", {
					className: c.cards,
					children: [...folder.folders.values()].map(renderFolder).concat(folder.skills.map(renderCard))
				}) : null]
			}, folder.path);

			

			// scopeGroupRows / membersOfGroup 已上移到中栏数据区（paneRows 需要它们）。
					const countOf = (rows) => ({
						total: rows.length,
						on: rows.reduce((sum, skill) => sum + (skill.enabled === true ? 1 : 0), 0),
						editable: rows.reduce((sum, skill) => sum + (isEditableSkill(skill) ? 1 : 0), 0),
						editableOn: rows.reduce((sum, skill) => sum + (isEditableSkill(skill) && skill.enabled === true ? 1 : 0), 0)
					});
					const groupCount = (group) => countOf(membersOfGroup(group));
					const allCounts = countOf(scoped);
					// 整组开关的作用对象跟随中栏当前那一样（分组 → 该组成员；来源 → 该来源的技能；
					// 未分组 → 未归入任何分组的技能）。
					const activeGroup = paneMode === "groups" && groupFilter !== "all" && groupFilter !== "" ? scopeGroupRows.find((group) => group.name === groupFilter) : undefined;
					const activeSkills = activeGroup !== undefined ? membersOfGroup(activeGroup) : activeList;
					const activeCounts = countOf(activeSkills);
					const bulkKey = paneMode + ":" + activePaneKey;
			// 整组开关：统一设成目标值（可编辑成员并非全部开启 → 全开，否则全关）。
			// 只对可编辑成员发 RPC；整批只挂一次热刷新；逐项失败记进 ops，成功的继续。
					const applyBulkToggle = (rows, key) => {
						const editable = rows.filter(isEditableSkill);
						if (editable.length === 0) return;
						const target = !editable.every((skill) => skill.enabled === true);
						const pending = editable.filter((skill) => (skill.enabled === true) !== target);
						if (pending.length === 0) return;
						setBulkGroup(key);
						Promise.all(pending.map((skill) => runSetEnabled(skill, target))).then((results) => {
							setBulkGroup(null);
							if (results.some((ok) => ok === true)) reloadAfterHot();
						});
					};
					const applyActiveToggle = () => applyBulkToggle(activeSkills, bulkKey);
			// 编辑器的组成员（按分组 id + 作用域取该作用域下的名字）。
			const membersOfGroupById = (groupId, scopeKey) => {
				if (groupId === null || groupId === undefined) return [];
				const group = (Array.isArray(groupsList) ? groupsList : []).find((item) => item.id === groupId);
				return group !== undefined && Array.isArray(group.scopes[scopeKey]) ? group.scopes[scopeKey] : [];
			};
			const groupEditorSkills = groupEditor !== null ? skills.filter((skill) => scopeOf(skill) === groupEditor.scope) : [];

			const migratorSkills = migrator !== null ? skills.filter((skill) => scopeOf(skill) === migrator.from) : [];

			// 搜索过滤掉已展开项时自动收起。
			react.useEffect(() => {
				if (expanded !== null && !filtered.some((skill) => opKeyOf(skill) === expanded)) setExpanded(null);
			}, [expanded, filtered]);

			// 展开/收起：展开时懒加载内容并缓存。缓存键与操作键一致，按
			// （名称+作用域）区分——同名技能在不同作用域各有独立展开与正文。
			const toggle = (skill) => {
				const key = opKeyOf(skill);
				const next = expanded === key ? null : key;
				setExpanded(next);
				if (next === null || bodies[key] !== undefined || inflight.current.has(key)) return;
				inflight.current.add(key);
				setBodies((prev) => ({ ...prev, [key]: { status: "loading" } }));
				Promise.resolve().then(() => loadContent(skill.name, scopeOf(skill))).then((skillBody) => {
					inflight.current.delete(key);
					setBodies((prev) => ({ ...prev, [key]: { status: skillBody === null ? "missing" : "ready", skill: skillBody } }));
				}, () => {
					inflight.current.delete(key);
					setBodies((prev) => ({ ...prev, [key]: { status: "error" } }));
				});
			};

			// ── 三栏外壳：左轨（工作区）/ 中栏（分组·来源）/ 主区 ────────────────
			// 加载态与错误态只占主区：外壳不闪、切页签回来也不用重新认路。
			// 简洁模式的工作区选择器：折叠式下拉表单。
			// 自带定位（wrap 用 relative + 菜单 absolute），不依赖宿主 Menu 的 portal/锚点测量——
			// 用宿主 Menu 时菜单会跑到页面最右侧（截图复现，2026-10-19）。
			// 打开时铺一层透明遮罩接住外部点击，菜单最多 11 行、超出在自身滚动。
			const compactWorkspacePicker = (0, react_jsx_runtime.jsxs)("div", {
				className: c.scopeMenuWrap,
				children: [(0, react_jsx_runtime.jsxs)("button", {
					type: "button",
					className: c.scopeSelect,
					"aria-haspopup": "menu",
					"aria-expanded": scopeMenuOpen,
					onClick: () => {
						setScopeMenuOpen((value) => !value);
					},
					children: [(0, react_jsx_runtime.jsx)("span", {
						className: c.scopeSelectLabel,
						children: scopeFilter === "global" ? t("scopeGlobal") : labelOf(scopeFilter)
					}), (0, react_jsx_runtime.jsx)(primitiveIcon("IconChevronDownOutlineRegular"), {
						size: 14,
						className: c.scopeSelectChevron
					})]
				}), scopeMenuOpen ? (0, react_jsx_runtime.jsx)("div", {
					className: c.scopeMenuOverlay,
					"aria-hidden": "true",
					onClick: () => {
						setScopeMenuOpen(false);
					}
				}) : null, scopeMenuOpen ? (0, react_jsx_runtime.jsx)("div", {
					className: c.scopeMenu,
					role: "menu",
					"aria-label": t("railWorkspaces"),
					children: railEntries.map((entry) => (0, react_jsx_runtime.jsxs)("button", {
						type: "button",
						key: entry.key,
						role: "menuitemradio",
						"aria-checked": scopeFilter === entry.key,
						className: c.scopeMenuItem,
						"data-active": scopeFilter === entry.key ? "true" : void 0,
						title: entry.label,
						onClick: () => {
							setScopeFilter(entry.key);
							setScopeMenuOpen(false);
						},
						children: [(0, react_jsx_runtime.jsx)("span", {
							className: c.scopeMenuItemLabel,
							children: entry.label
						}), (0, react_jsx_runtime.jsx)("span", {
							className: c.scopeMenuItemCount,
							children: String(entry.count)
						}), scopeFilter === entry.key ? (0, react_jsx_runtime.jsx)("span", {
							className: c.scopeMenuItemCheck,
							children: hostIcon(primitiveIcon("IconCheckOutlineRegular"), 14, ICON_PATHS.check)
						}) : null]
					}, entry.key))
				}) : null]
			});

			const mainColumnBody = (0, react_jsx_runtime.jsx)("div", {
				className: c.mainScroll,
				children: listState.status === "loading" ? (0, react_jsx_runtime.jsx)("p", {
					className: c.status,
					children: t("loading")
				}) : listState.status === "error" ? (0, react_jsx_runtime.jsxs)("div", {
					className: c.failure,
					children: [(0, react_jsx_runtime.jsx)("p", {
						role: "alert",
						children: t("error")
					}), (0, react_jsx_runtime.jsx)("button", {
						type: "button",
						onClick: refresh,
						children: t("retry")
					})]
				}) : (0, react_jsx_runtime.jsxs)("div", {
					className: c.catalog,
				children: [
				dragActive ? (0, react_jsx_runtime.jsx)("div", {
					className: c.dropHint,
					children: t("addDragHint")
				}) : null,
						// 「打开目录」等外壳动作的回显（剪贴板写不进去时把路径摊开给用户手抄）。
						shellNotice !== null ? (0, react_jsx_runtime.jsxs)("div", {
							className: c.notice,
							"data-kind": shellNotice.kind === "error" ? "error" : "info",
							role: shellNotice.kind === "error" ? "alert" : "status",
							children: [(0, react_jsx_runtime.jsx)("span", {
								className: c.noticeText,
								children: shellNotice.text
							}), (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: c.noticeButton,
								onClick: () => {
									setShellNotice(null);
								},
								children: t("addDismiss")
							})]
						}) : null,
						(0, react_jsx_runtime.jsxs)("div", {
							className: c.searchBox,
							children: [(0, react_jsx_runtime.jsx)("span", {
								className: c.searchIcon,
								"aria-hidden": "true",
								children: (0, react_jsx_runtime.jsx)(primitiveIcon("IconSearchOutlineRegular"), {})
							}), (0, react_jsx_runtime.jsx)("input", {
								type: "search",
								className: c.searchField,
								value: query,
								placeholder: t("search"),
								"aria-label": t("search"),
								onChange: (event) => {
									setQuery(event.currentTarget.value);
								}
							})]
						}),
						(0, react_jsx_runtime.jsxs)("div", {
							className: c.toolRow,
							children: [(0, react_jsx_runtime.jsxs)("h3", {
								children: [t("catalog"), (0, react_jsx_runtime.jsx)("span", {
									"data-skill-count": filtered.length,
									children: filtered.length
								})]
							}), (0, react_jsx_runtime.jsxs)("span", {
								className: c.toolButtons,
								children: [(0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: c.toolButton,
									"aria-label": t("toolbarOpenFolder"),
									onClick: openSkillFolder,
									children: hostIcon(primitiveIcon("IconFolderOpenOutlineRegular"), 15, ICON_PATHS.folder)
								}), (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: c.toolButton,
									"data-active": batchMode ? "true" : void 0,
									"aria-label": t("migrateButton"),
									"aria-pressed": batchMode,
									disabled: listState.status !== "ready" || skills.length === 0,
									onClick: () => {
										if (batchMode) exitBatch();
										else setBatchMode(true);
									},
									children: hostIcon(primitiveIcon("IconCopyOutlineRegular"), 15, ICON_PATHS.migrate)
								}), (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: c.toolButton,
									"aria-label": t("toolbarNewGroup"),
									disabled: listState.status !== "ready" || skills.length === 0,
									onClick: () => openGroupEditor(),
									children: hostIcon(primitiveIcon("IconProjectAddOutlineRegular"), 15, ICON_PATHS.group)
								}), (0, react_jsx_runtime.jsxs)("span", {
									className: c.addMenuWrap,
									children: [(0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: c.toolButton,
										"aria-label": t("addButton"),
										"aria-expanded": addMenuOpen,
										disabled: adding.status === "busy",
										onClick: () => { setAddMenuOpen((value) => !value); },
										children: hostIcon(primitiveIcon("IconPlusOutlineRegular"), 15, ICON_PATHS.plus)
									}), addMenuOpen ? (0, react_jsx_runtime.jsxs)("div", {
										className: c.addMenu,
										children: [(0, react_jsx_runtime.jsx)("p", {
											className: c.addMenuTitle,
											children: t("addTarget") + (scopeFilter === "global" ? t("scopeGlobal") : labelOf(scopeFilter))
										}), (0, react_jsx_runtime.jsx)("button", {
											type: "button",
											className: c.addMenuButton,
											onClick: () => { singleFileInput.current?.click(); },
											children: t("addSingle")
										}), (0, react_jsx_runtime.jsx)("button", {
											type: "button",
											className: c.addMenuButton,
											onClick: () => { pickFolderOrZip(); },
											children: t("addFolderZip")
										})]
									}) : null]
								}), narrowLayout ? null : (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: c.toolButton,
									"data-layout-toggle": "true",
									"data-active": layoutCompact ? "true" : void 0,
									"aria-pressed": layoutCompact,
									"aria-label": layoutCompact ? t("layoutToThree") : t("layoutToCompact"),
									onClick: toggleLayout,
									children: hostIcon(primitiveIcon("IconSettingsOutlineRegular"), 15, ICON_PATHS.layout)
								})]
							})]
						}),
						// ── 简洁模式（Issue #50）────────────────────────────────────────────
						// 照旧版（v2.1.x）的两条横栏来：工作区是**折叠式下拉表单**（宿主 Menu，超 11 项滚动），
						// 分组是横排 chip。两者与三栏共用同一份筛选状态，切回三栏不会丢选择。
						layoutCompact ? (0, react_jsx_runtime.jsx)("div", {
							className: c.filterBar,
							children: [compactWorkspacePicker, paneRows.length > 1 ? (0, react_jsx_runtime.jsx)("div", {
								className: c.groupBar,
								role: "group",
								"aria-label": t("paneGroups"),
								children: paneRows.map((row) => (0, react_jsx_runtime.jsxs)("button", {
									type: "button",
									className: c.groupItem,
									"data-active": activePaneKey === row.key ? "true" : void 0,
									"aria-pressed": activePaneKey === row.key,
									title: row.label,
									onClick: () => {
										selectPaneRow(row.key);
									},
									children: [row.label, (0, react_jsx_runtime.jsx)("span", {
										className: c.groupItemCount,
										children: String(row.count)
									})]
								}, "grp:" + row.key))
							}) : null]
						}) : null,
						adding.status === "busy" ? (0, react_jsx_runtime.jsx)("p", {
							className: c.addStatus,
							children: t("addBusy")
						}) : null,
						adding.status === "ok" ? (0, react_jsx_runtime.jsxs)("div", {
							className: c.notice,
							"data-kind": "info",
							role: "status",
							children: [(0, react_jsx_runtime.jsx)("span", {
								className: c.noticeText,
								children: adding.message
							}), (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: c.noticeButton,
								onClick: () => {
									setAdding({ status: "idle" });
								},
								children: t("addDismiss")
							})]
						}) : null,
						adding.status === "error" ? (0, react_jsx_runtime.jsxs)("div", {
							className: c.notice,
							"data-kind": "error",
							role: "alert",
							children: [(0, react_jsx_runtime.jsx)("span", {
								className: c.noticeText,
								children: adding.message
							}), (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: c.noticeButton,
								onClick: () => {
									setAdding({ status: "idle" });
								},
								children: t("addDismiss")
							})]
						}) : null,
						// 技能列表不再依赖「是否打开了会话」——没有会话时服务端回退全局注册表。
						// 一个技能都没有时用居中的空态（设计稿文案）；其余空态仍逐条区分原因。
						skills.length === 0 ? (0, react_jsx_runtime.jsx)("p", {
							className: c.empty,
							children: t("emptyList")
						}) : null,
						skills.length > 0 && scoped.length === 0 && hiddenPluginCount > 0 ? (0, react_jsx_runtime.jsx)("p", {
							className: c.status,
							children: t("pluginSkillsHidden").replace("{count}", String(hiddenPluginCount))
						}) : null,
						skills.length > 0 && scoped.length === 0 ? (0, react_jsx_runtime.jsx)("p", {
							className: c.status,
							children: t("emptyScope")
						}) : null,
						scoped.length > 0 && activeList.length === 0 ? (0, react_jsx_runtime.jsx)("p", {
							className: c.status,
							children: paneMode === "provider" ? t("emptyProvider") : t("groupEmpty")
						}) : null,
						activeList.length > 0 && filtered.length === 0 ? (0, react_jsx_runtime.jsx)("p", {
							className: c.status,
							children: t("emptySearch")
						}) : null,
										scopedAll.length > 0 ? (0, react_jsx_runtime.jsxs)("div", {
											className: c.groupBulkRow,
											children: [activeSkills.length > 0 && filtered.length > 0 ? (0, react_jsx_runtime.jsx)("button", {
												type: "button",
												className: c.groupBulkBtn,
												disabled: activeCounts.editable === 0 || bulkGroup === bulkKey,
												title: activeCounts.editable === 0 ? t("groupBulkBlocked") : undefined,
												onClick: applyActiveToggle,
												children: (activeCounts.editable > 0 && activeCounts.editableOn === activeCounts.editable ? t("groupBulkOff") : t("groupBulkOn")) + " · " + activeCounts.on + "/" + activeCounts.total
											}) : null, (0, react_jsx_runtime.jsxs)("label", {
												className: c.pluginToggle,
												title: t("pluginSkillsToggleHint"),
												children: [(0, react_jsx_runtime.jsx)("input", {
													type: "checkbox",
													checked: showPluginSkills,
													onChange: (event) => toggleShowPluginSkills(event.target.checked)
												}), (0, react_jsx_runtime.jsx)("span", { children: t("pluginSkillsToggle") })]
											})]
										}) : null,
						filtered.length > 0 ? (0, react_jsx_runtime.jsx)("ul", {
							className: c.cards,
							children: querying ? filtered.map(renderCard) : [...treeRoot.folders.values()].map(renderFolder).concat(treeRoot.skills.map(renderCard))
						}) : null,
												(0, react_jsx_runtime.jsx)("input", {
                                                        ref: singleFileInput,
                                                        className: c.fileInput,
                                                        type: "file",
                                                        accept: ".md,text/markdown",
                                                        multiple: true,
                                                        onChange: pickSingleFiles
                                                }), (0, react_jsx_runtime.jsx)("input", {
                                                        ref: zipFileInput,
                                                        className: c.fileInput,
                                                        type: "file",
                                                        accept: ".zip,application/zip,application/x-zip-compressed",
                                                        multiple: true,
                                                        onChange: pickZipFiles
                                                }),
groupEditor !== null ? (0, react_jsx_runtime.jsx)(GroupDialog, {
						t,
						options: wsOptions,
						groups: groupsList,
						groupId: groupEditor.groupId,
						setGroupId: (value, presetName) => {
							setGroupEditor((prev) => (prev === null ? prev : { ...prev, groupId: value, name: value === null ? "" : presetName, selected: new Set(membersOfGroupById(value, prev.scope)), error: null }));
						},
						name: groupEditor.name,
						setName: (value) => {
							setGroupEditor((prev) => (prev === null ? prev : { ...prev, name: value, error: null }));
						},
						scope: groupEditor.scope,
						setScope: (value) => {
							setGroupEditor((prev) => (prev === null ? prev : { ...prev, scope: value, selected: new Set(membersOfGroupById(prev.groupId, value)), error: null }));
						},
						skills: groupEditorSkills,
						selected: groupEditor.selected,
						toggle: (skillName) => {
							setGroupEditor((prev) => {
								if (prev === null) return prev;
								const next = new Set(prev.selected);
								if (next.has(skillName)) next.delete(skillName);
								else next.add(skillName);
								return { ...prev, selected: next };
							});
						},
						selectAll: () => {
							setGroupEditor((prev) => {
								if (prev === null) return prev;
								const all = new Set(groupEditorSkills.map((skill) => skill.name));
								return { ...prev, selected: prev.selected.size === all.size ? new Set() : all };
							});
						},
						busy: groupEditor.busy,
						error: groupEditor.error,
						onSave: applyGroupSave,
						onDelete: applyGroupDelete,
						onCancel: () => {
							setGroupEditor(null);
						}
					}) : null,
migrator !== null ? (0, react_jsx_runtime.jsx)(MigrateDialog, {
						t,
						options: wsOptions,
						from: migrator.from,
						setFrom: (value) => {
							// 换源工作区时清空已选项：选择是按（源作用域, 技能名）算的，
							// 留着上一份名单会把不属于该作用域的名字发出去。
							setMigrator((prev) => (prev === null ? prev : { ...prev, from: value, selected: prev.from === value ? prev.selected : new Set(), error: null }));
						},
						targets: migrator.targets,
						toggleTarget: (value) => {
							setMigrator((prev) => {
								if (prev === null) return prev;
								const next = new Set(prev.targets);
								if (next.has(value)) next.delete(value);
								else next.add(value);
								return { ...prev, targets: next, error: null, ...(next.size > 1 && prev.mode === "move" ? { mode: "copy" } : {}) };
							});
						},
						mode: migrator.mode,
						setMode: (value) => {
							setMigrator((prev) => (prev === null ? prev : { ...prev, mode: value }));
						},
						skills: migratorSkills,
						selected: migrator.selected,
						toggle: (skillName) => {
							setMigrator((prev) => {
								if (prev === null) return prev;
								const next = new Set(prev.selected);
								if (next.has(skillName)) next.delete(skillName);
								else next.add(skillName);
								return { ...prev, selected: next };
							});
						},
						selectAll: () => {
							setMigrator((prev) => {
								if (prev === null) return prev;
								const all = new Set(migratorSkills.map((skill) => skill.name));
								return { ...prev, selected: prev.selected.size === all.size ? new Set() : all };
							});
						},
						busy: migrator.busy,
						result: migrator.result,
						error: migrator.error,
						onConfirm: applyBatchMigrate,
						onCancel: () => {
							setMigrator(null);
						},
						onClose: () => {
							setMigrator(null);
						}
					}) : null
					]
				})
			});

			// ── 左轨：工作区列表 + 跟随选中项滑动的发光竖条 ──────────────────
			// 竖条位置优先用 DOM 实测（见上面的 effect），点选时立即按被点元素校正一次，
			// 这样连续点选不会等一次渲染。
			const railNode = (0, react_jsx_runtime.jsxs)("nav", {
				className: c.rail,
				"aria-label": t("railWorkspaces"),
				children: [(0, react_jsx_runtime.jsx)("div", {
					className: c.railHead,
					children: t("railWorkspaces")
				}), (0, react_jsx_runtime.jsxs)("div", {
					className: c.railList,
					ref: railListRef,
					children: [(0, react_jsx_runtime.jsx)("i", {
						className: c.railBar,
						"aria-hidden": "true",
						style: { transform: "translateY(" + railBarY + "px)" }
					}), ...railEntries.map((entry) => {
						const canDropHere = entry.key !== scopeFilter;
						const railDropId = "rail:" + entry.key;
						return (0, react_jsx_runtime.jsxs)("button", {
							type: "button",
							className: c.railItem,
							"data-active": scopeFilter === entry.key ? "true" : void 0,
							"data-drop-hover": canDropHere && dropTarget === railDropId ? "true" : void 0,
							"aria-pressed": scopeFilter === entry.key,
							title: entry.label,
							onDragOver: (event) => {
								if (!canDropHere || activeDragNames() === null) return;
								event.preventDefault();
								if (dropTarget !== railDropId) setDropTarget(railDropId);
							},
							onDragLeave: () => {
								if (dropTarget === railDropId) setDropTarget(null);
							},
							onDrop: (event) => {
								if (!canDropHere) return;
								const names = parseDraggedNames(event?.dataTransfer);
								draggingRef.current = null;
								setDraggingSkills(null);
								setDropTarget(null);
								setDragActive(false);
								if (names.length === 0) return;
								event?.preventDefault?.();
								event?.stopPropagation?.();
								moveSkillsToWorkspace(entry.key, names, false);
							},
							onClick: (event) => {
								const node = event.currentTarget;
								if (node !== null && typeof node.offsetTop === "number") setRailBarY(node.offsetTop + ((node.offsetHeight || 34) - 18) / 2);
								setScopeFilter(entry.key);
							},
							children: [(0, react_jsx_runtime.jsx)("span", {
								className: c.railItemName,
								children: entry.label
							}), (0, react_jsx_runtime.jsx)("small", {
								className: c.railItemCount,
								children: String(entry.count)
							})]
						}, entry.key);
					})]
				})]
			});

			// ── 中栏：分组 / 来源 + 内联新建分组 ──────────────────────────────
			const paneNode = (0, react_jsx_runtime.jsxs)("aside", {
				className: c.pane,
				"aria-label": paneMode === "provider" ? t("paneSources") : t("paneGroups"),
				children: [(0, react_jsx_runtime.jsxs)("div", {
					className: c.paneHead,
					children: [(0, react_jsx_runtime.jsx)("h3", {
						className: c.paneTitle,
						title: countOfScope(scopeFilter),
						children: countOfScope(scopeFilter)
					}), (0, react_jsx_runtime.jsxs)("span", {
						className: c.paneModes,
						children: [(0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: c.paneMode,
							"data-active": paneMode === "groups" ? "true" : void 0,
							"aria-pressed": paneMode === "groups",
							onClick: () => {
								setPaneMode("groups");
							},
							children: t("paneGroups")
						}), (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: c.paneMode,
							"data-active": paneMode === "provider" ? "true" : void 0,
							"aria-pressed": paneMode === "provider",
							onClick: () => {
								setPaneMode("provider");
							},
							children: t("paneSources")
						})]
					})]
				}), (0, react_jsx_runtime.jsx)("div", {
					className: c.paneList,
					children: paneRows.map((row: any) => {
						const group = row.group;
						const groupDropId = group !== undefined ? "group:" + group.id : null;
						const gCounts = group !== undefined ? groupCount(group) : null;
						const groupOn = gCounts !== null && gCounts.editable > 0 && gCounts.editableOn === gCounts.editable;
						return (0, react_jsx_runtime.jsxs)("div", {
							className: c.paneRow,
							"data-drop-hover": groupDropId !== null && dropTarget === groupDropId ? "true" : void 0,
							onDragOver: (event) => {
								if (groupDropId === null || activeDragNames() === null) return;
								event.preventDefault();
								if (dropTarget !== groupDropId) setDropTarget(groupDropId);
							},
							onDragLeave: () => {
								if (groupDropId !== null && dropTarget === groupDropId) setDropTarget(null);
							},
							onDrop: (event) => {
								if (group === undefined) return;
								const names = parseDraggedNames(event?.dataTransfer);
								draggingRef.current = null;
								setDraggingSkills(null);
								setDropTarget(null);
								setDragActive(false);
								if (names.length === 0) return;
								event?.preventDefault?.();
								event?.stopPropagation?.();
								saveGroupMembership(group, names, true, false);
							},
							children: [(0, react_jsx_runtime.jsxs)("button", {
								type: "button",
								className: c.paneItem,
								"data-active": activePaneKey === row.key ? "true" : void 0,
								"aria-pressed": activePaneKey === row.key,
								onClick: () => {
									selectPaneRow(row.key);
								},
								children: [(0, react_jsx_runtime.jsx)("span", {
									className: c.paneItemName,
									children: row.label
								}), (0, react_jsx_runtime.jsx)("span", {
									className: c.paneItemCount,
									children: String(row.count)
								})]
							}), group !== undefined && gCounts !== null ? (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: c.paneGroupToggle,
								"data-on": groupOn ? "true" : void 0,
								title: t("paneToggleGroup").replace("{name}", group.name),
								"aria-label": t("paneToggleGroup").replace("{name}", group.name),
								disabled: gCounts.editable === 0 || bulkGroup === "pane:" + group.id,
								onClick: (event) => {
									event?.stopPropagation?.();
									applyBulkToggle(membersOfGroup(group), "pane:" + group.id);
								},
								children: gCounts.on + "/" + gCounts.total
							}) : null, group !== undefined ? (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: c.paneGroupEdit,
								title: t("paneEditGroup"),
								"aria-label": t("paneEditGroup") + " " + group.name,
								onClick: (event) => {
									event?.stopPropagation?.();
									openGroupEditor(group.id, scopeFilter);
								},
								children: "✎"
							}) : null]
						}, paneMode + "\u0000" + row.key);
					})
				}), paneMode === "groups" ? (0, react_jsx_runtime.jsx)("button", {
					type: "button",
					className: c.paneNew,
					onClick: () => {
						openGroupEditor(null, scopeFilter);
					},
					children: ["＋ ", t("groupNew")]
				}) : null]
			});

			// ── 主区：滚动区 + 底部居中批量栏 + 顶部居中 Toast ─────────────────
			const batchBar = (0, react_jsx_runtime.jsxs)("div", {
				className: c.batchBar,
				role: "region",
				"aria-label": t("batchSelected").replace("{count}", String(selected.size)),
				children: [(0, react_jsx_runtime.jsx)("span", {
					className: c.batchCount,
					children: t("batchSelected").replace("{count}", String(selected.size))
				}), (0, react_jsx_runtime.jsx)(primitives.Menu, {
					open: batchGroupOpen,
					onClose: () => {
						setBatchGroupOpen(false);
					},
					items: batchGroupMenuItems,
					onSelect: (key) => {
						setBatchGroupOpen(false);
						if (key === BATCH_GROUP_NEW) {
							const carry = new Set(selected);
							exitBatch();
							openGroupEditor(null, scopeFilter, carry);
							return;
						}
						if (typeof key === "string" && key.startsWith("add:")) {
							const g = scopeGroupRows.find((item) => item.id === key.slice(4));
							saveGroupMembership(g, [...selected], true, true);
							return;
						}
						if (typeof key === "string" && key.startsWith("rm:")) {
							const g = scopeGroupRows.find((item) => item.id === key.slice(3));
							saveGroupMembership(g, [...selected], false, true);
						}
					},
					align: "end",
					portal: true,
					anchor: (0, react_jsx_runtime.jsx)("button", {
						type: "button",
						className: c.batchBtn,
						"aria-haspopup": "menu",
						"aria-expanded": batchGroupOpen,
						disabled: selected.size === 0,
						onClick: () => {
							setBatchGroupOpen((value) => !value);
						},
						children: t("batchGroupTo")
					})
				}), (0, react_jsx_runtime.jsx)(primitives.Menu, {
					open: batchMenuOpen,
					onClose: () => {
						setBatchMenuOpen(false);
					},
					items: [...targetWorkspaces, { id: BATCH_ADVANCED, label: t("batchAdvanced") }],
					onSelect: (key) => {
						setBatchMenuOpen(false);
						if (key === BATCH_ADVANCED) {
							const carry = new Set(selected);
							exitBatch();
							openMigrator({ from: scopeFilter, selected: carry });
							return;
						}
						runQuickMigrate(key);
					},
					align: "end",
					portal: true,
					anchor: (0, react_jsx_runtime.jsx)("button", {
						type: "button",
						className: c.batchBtn + " " + c.batchGo,
						"aria-haspopup": "menu",
						"aria-expanded": batchMenuOpen,
						disabled: selected.size === 0,
						onClick: () => {
							setBatchMenuOpen((value) => !value);
						},
						children: t("batchMigrateTo")
					})
				}), (0, react_jsx_runtime.jsx)("button", {
					type: "button",
					className: c.batchBtn,
					onClick: exitBatch,
					children: t("migrateCancel")
				})]
			});
			const toastNode = (0, react_jsx_runtime.jsxs)("div", {
				className: c.toast,
				"data-show": toast !== null ? "true" : "false",
				role: "status",
				"aria-live": "polite",
				children: [toast !== null ? (0, react_jsx_runtime.jsx)("span", {
					className: c.toastText,
					children: toast.text
				}) : null, toast !== null && toast.action !== null && toast.action !== undefined ? (0, react_jsx_runtime.jsx)("button", {
					type: "button",
					className: c.toastAction,
					onClick: () => {
						const action = toast.action;
						dismissToast();
						if (action !== null && action !== undefined) action.run();
					},
					children: toast.action.label
				}) : null]
			});

			return (0, react_jsx_runtime.jsx)("div", {
				className: c.section,
				ref: sectionRef,
				"aria-busy": listState.status === "loading",
				"data-batch": batchMode ? "true" : void 0,
				"data-dragging": dragActive ? "true" : void 0,
				"data-layout": layoutCompact ? "compact" : "three",
				// 窄屏（Issue #71）：布局是被可用宽度强制切过去的，不是在工具栏里选的。
				"data-layout-forced": narrowLayout && !layoutPreferredCompact ? "true" : void 0,
				onDragOver: onDragOver,
				onDragLeave: onDragLeave,
				onDrop: onDrop,
				children: [layoutCompact ? null : railNode, layoutCompact ? null : paneNode, (0, react_jsx_runtime.jsxs)("div", {
					className: c.mainCol,
					children: [mainColumnBody, batchBar, toastNode]
				})]
			});
		}


                // ── MCP 工作台：字典 / 样式 / 结构化编辑器 / 主从双栏工作台 ───────────
                const MCP_NS = "settings.mcp";
                const mcpZh = {
                        nav: "MCP",
                        back: "返回会话",
                        backToList: "返回服务器列表",
                        title: "MCP 服务器",
                        add: "添加服务器",
                        addFirst: "添加第一个 MCP 服务器",
                        refresh: "刷新",
                        docButton: "机制说明",
                        docTitle: "DSH 的 MCP 注册与运行机制",
                        docLead: "DSH 支持两种官方 MCP 配置来源：DSH 0.2.2+ 推荐由 @deepseek-ai/dsh-mcp-manager 的 config.servers 统一托管；同时兼容 Profile 与 $DSH_HOME 的 cordis.patch.yml 中独立的 @deepseek-ai/dsh-mcp-client 行。",
                        docWhere: "工作台统一管理 dsh-mcp-manager（含插件通过 mcpManager.register() 贡献的只读服务器）与双层 cordis.patch.yml 中的独立行。常规设置在「配置」页完成；未建模字段会自动保留，也可随时切到「YAML 配置」页按源码微调。所有保存自动热生效，无需重启。",
                        docTools: "连接后，全量加载（eager）模式的工具名为 mcp__<serverName>__<工具名>；DSH 0.2.3+ 按需加载（on-demand）模式只向模型暴露路由加载器 mcp__<serverName>__load_tools 与简短目录。serverName 仅允许 1-32 位字母、数字、下划线或连字符。",
                        docEnv: "变量与凭据模板：独立 mcp-client 行支持 ${NAME}（落盘为 YAML 的 !!js 表达式，由宿主装载时求值）与 ${credential:REF}；dsh-mcp-manager 仅支持普通字符串与 ${credential:REF}，不支持 !!js：",
                        docEnvCode: "Authorization = Bearer ${MCP_TOKEN}\n        ↓ 独立行保存后写入 cordis.patch.yml\nAuthorization: !!js '`Bearer ${process.env.MCP_TOKEN}`'",
                        docEnvNote: "环境变量读取自 DSH 进程环境（~/.dsh/.env 或启动环境）；stdio 子进程不继承含 KEY / PASSWORD / SECRET / TOKEN 的变量，需在环境变量区显式声明。DSH 0.2.3+ 远程 OAuth 推荐使用原生 oauth 块（与 Authorization 头互斥）。",
                        docSecret: "密钥保护：环境变量与请求头的值只写不读，列表与 RPC 仅回传键名，编辑时不改动即保留原值。",
                        docCode: "- id: panel-mcp-github\n  name: '@deepseek-ai/dsh-mcp-client'\n  config:\n    serverName: github\n    transport: stdio\n    command: npx\n    args: ['-y', '@modelcontextprotocol/server-github']\n    env:\n      GITHUB_TOKEN: !!js '`${process.env.GITHUB_TOKEN}`'",
                        searchPlaceholder: "搜索名称、地址或命令…",
                        clearSearch: "清空搜索",
                        noMatch: "没有匹配的 MCP 服务器",
                        loading: "正在加载 MCP 服务器…",
                        loadError: "无法读取 MCP 服务器列表。",
                        retry: "重试",
                        close: "关闭",
                        cancel: "取消",
                        save: "保存更改",
                        saving: "正在保存…",
                        revert: "还原",
                        savedOk: "已保存并热加载。",
                        // 空态与引导
                        emptyTitle: "还没有配置 MCP 服务器",
                        emptyDesc: "连接远程 HTTP（GitHub、Figma、Linear 等）或本地命令行（npx、uvx、node）工具服务器，让代理直接调用外部能力。",
                        selectPromptTitle: "从左侧选择一台服务器",
                        selectPromptDesc: "点击左侧任意服务器即可管理连接配置、身份认证、工具权限与 YAML 源码，或直接添加新服务器。",
                        // 左侧分组
                        groupAll: "全部",
                        groupUngrouped: "未分组",
                        groupNew: "新建分组",
                        groupEdit: "编辑分组",
                        groupEnableAll: "整组启用",
                        groupDisableAll: "整组停用",
                        groupName: "分组名称",
                        groupNameRequired: "请填写分组名称",
                        groupServers: "包含服务器",
                        groupDelete: "删除分组",
                        groupEmpty: "该分组下暂无服务器",
                        groupBulkResult: "已更新组内 {done} 台服务器。",
                        // 状态与徽章
                        enable: "启用",
                        disable: "停用",
                        stateEnabled: "已启用",
                        stateDisabled: "已停用",
                        stateActive: "已连接",
                        stateLoading: "加载中",
                        statePending: "等待中",
                        stateConnecting: "连接中",
                        stateReconnecting: "重连中",
                        stateWaitingCredentials: "等待凭据",
                        stateWaitingAuth: "等待授权",
                        stateClosed: "已关闭",
                        stateFailed: "连接失败",
                        stateStopped: "已停用",
                        stateUnknown: "状态未知",
                        sourceManager: "manager",
                        sourceProfile: "Profile 层",
                        sourceHome: "全局层",
                        sourcePlugin: "插件只读",
                        toolLoadingBadge: "按需",
                        disabledExprBadge: "表达式控制",
                        disabledExprHint: "该行的 disabled 由 !!js 表达式动态控制，无法直接切换开关，请前往「YAML 配置」页修改。",
                        readOnlyTitle: "插件动态注册的只读服务器",
                        readOnlyHint: "该服务器由已安装插件通过 mcpManager.register() 动态注册，配置与生命周期归该插件管理。你可以在此查看运行状态、测试连接或配置工具权限。",
                        toolCount: "{count} 工具",
                        toolCountShort: "{count}",
                        // 顶部动作与测试
                        test: "测试连接",
                        testing: "测试中…",
                        testOk: "连接成功 · 发现 {count} 个工具",
                        testFailed: "连接失败：",
                        restart: "重启",
                        restarting: "重启中…",
                        restarted: "已触发服务器重启。",
                        // 详情子页签
                        tabConfigure: "配置",
                        tabOverview: "概览",
                        tabTools: "工具权限",
                        tabYaml: "YAML 配置",
                        // 概览只读字段
                        overviewSource: "来源",
                        overviewTransport: "传输协议",
                        overviewStatus: "运行状态",
                        overviewToolMode: "工具加载",
                        overviewTools: "暴露工具",
                        overviewGoTools: "前往管理「工具权限」",
                        // 新建向导
                        createTitle: "新建 MCP 服务器",
                        createManagedBadge: "官方 dsh-mcp-manager 托管",
                        createLegacyFallbackBadge: "兼容模式 · cordis.patch.yml",
                        createModeForm: "向导配置",
                        createModeJson: "粘贴 JSON 导入",
                        createSubmit: "创建服务器",
                        createAndOAuth: "创建并开始 OAuth 授权",
                        createOnly: "仅创建配置",
                        creating: "正在创建…",
                        // JSON 快速导入
                        jsonLead: "直接粘贴标准 MCP 配置 JSON（支持 Claude Desktop / Cursor 的 mcpServers 格式、dsh-mcp-manager 的 servers 格式或单台服务器对象），自动解析并填充到向导表单。",
                        jsonPlaceholder: "{\n  \"mcpServers\": {\n    \"github\": {\n      \"command\": \"npx\",\n      \"args\": [\"-y\", \"@modelcontextprotocol/server-github\"],\n      \"env\": {\n        \"GITHUB_TOKEN\": \"${credential:GITHUB_TOKEN}\"\n      }\n    }\n  }\n}",
                        jsonPickServer: "检测到多台服务器，选择要导入的一项：",
                        jsonApply: "解析并填充表单",
                        jsonApplied: "已解析「{name}」并填入向导表单，核对后点击下方按钮即可创建。",
                        jsonEmpty: "请先粘贴 JSON 配置内容。",
                        jsonInvalid: "JSON 解析失败：",
                        jsonNoServer: "未识别到有效的 MCP 服务器配置（需包含 command 或 url 字段）。",
                        // 区块标题
                        secConnection: "连接配置",
                        secAuth: "身份认证",
                        secSecretsEnv: "环境变量",
                        secSecretsHeaders: "自定义请求头",
                        secToolLoading: "工具加载策略",
                        secAdvanced: "连接与高级选项",
                        secStorage: "存储与管理",
                        secDanger: "危险操作",
                        // 连接表单字段
                        fieldServerName: "服务器名称",
                        phServerName: "例如 github、figma、local-fs",
                        nameHint: "1-32 位字母、数字、下划线或连字符（不含空格与中文）",
                        nameRequired: "请填写服务器名称",
                        fieldTransport: "连接方式",
                        transportHttpTitle: "远程 HTTP 服务",
                        transportHttpDesc: "Streamable HTTP · 连接云端或内网服务，支持 OAuth / Bearer 令牌",
                        transportStdioTitle: "本地命令进程",
                        transportStdioDesc: "STDIO · 启动 npx / uvx / node / python 等本地命令行工具",
                        fieldUrl: "服务器地址 (URL)",
                        phUrl: "https://mcp.example.com/mcp",
                        fieldCommand: "启动命令",
                        phCommand: "npx",
                        splitCommandBtn: "拆分为命令 + 参数",
                        fieldArgs: "命令参数",
                        phArgItem: "单个参数，例如 -y 或 @scope/server",
                        addArgBtn: "+ 添加参数",
                        argsEmptyHint: "暂无参数，点击下方按钮添加，或直接在命令中粘贴整行后点击拆分。",
                        fieldCwd: "工作目录（可选）",
                        phCwd: "留空默认当前工作目录",
                        // 结构化 KV 编辑器
                        kvSavedTag: "已保存",
                        kvUpdateBtn: "更新值",
                        kvDeleteBtn: "删除",
                        kvUndoBtn: "撤销",
                        kvPendingDelete: "保存后删除",
                        kvAddEnv: "+ 添加环境变量",
                        kvAddHeader: "+ 添加请求头",
                        kvPhKeyEnv: "变量名，如 GITHUB_TOKEN",
                        kvPhValEnv: "值，支持 ${credential:REF} 或 ${ENV}",
                        kvPhKeyHeader: "Header 名称，如 X-Api-Key",
                        kvPhValHeader: "值，支持 ${credential:REF}",
                        kvEmptyEnv: "尚未配置环境变量。stdio 子进程默认不继承含 TOKEN / KEY / SECRET 的环境变量，需要在此显式传入。",
                        kvEmptyHeaders: "尚未配置额外请求头（认证相关的 Authorization 由上方「身份认证」区管理）。",
                        kvAuthManagedHint: "提示：Authorization 请求头由上方「身份认证」区统一托管，无需在此重复填写。",
                        hintManagerPlain: "dsh-mcp-manager 仅支持普通字符串与 ${credential:REF} 凭据模板，不支持 !!js 表达式。",
                        hintClientExpr: "支持 ${credential:REF} 凭据模板、${NAME} 环境变量（自动保存为 !!js）及 !!js 表达式。",
                        // 认证区
                        authNone: "无需认证",
                        authNoneDesc: "直接连接，不附带鉴权头",
                        authBearer: "Bearer 令牌",
                        authBearerDesc: "通过固定令牌或凭据模板鉴权",
                        authOAuth: "OAuth 2.0",
                        authOAuthDesc: "浏览器登录，支持动态注册与自动刷新",
                        authNoneWillClear: "该服务器此前已配置认证信息；保存后将清除已有 Authorization 头与 OAuth 块。",
                        authBearerSaved: "已配置 Authorization 令牌（留空保持不变，输入新值即覆盖，切回「无需认证」可清除）。",
                        authBearerLabel: "Bearer 令牌",
                        phAuthToken: "输入令牌或 ${credential:API_TOKEN} / ${MCP_TOKEN}",
                        // OAuth 体验区
                        oauthModeNative: "DSH 原生 OAuth",
                        oauthModeLegacy: "兼容模式 OAuth",
                        oauthNativeBadge: "原生 OAuth",
                        authBadge: "已认证",
                        oauthStatusReady: "已认证",
                        oauthStatusExpired: "令牌已过期",
                        oauthStatusNeedsReauth: "需重新认证",
                        oauthStatusNone: "尚未授权",
                        oauthWaitingBadge: "待授权",
                        oauthStatusExpiresAt: " · 有效期至 ",
                        oauthNativeHint: "令牌由 DSH 宿主凭据库加密托管并自动刷新，不会向 YAML 写入明文 Authorization 头。",
                        oauthLegacyHint: "当前宿主使用兼容模式（本地令牌库 + Authorization 头同步），支持刷新与随时断开。",
                        oauthAdvancedToggle: "高级 OAuth 参数（Client ID / Scope）",
                        oauthFieldClientId: "Client ID（可选）",
                        oauthPhClientId: "支持动态注册（DCR）时留空",
                        oauthFieldScope: "Scope（可选）",
                        oauthPhScope: "例如 mcp.read mcp.write，留空自动协商",
                        oauthStartBtn: "开始 OAuth 授权",
                        oauthSaveAndStartBtn: "保存并开始授权",
                        oauthReauthBtn: "重新授权",
                        oauthRefreshBtn: "刷新令牌",
                        oauthDisconnectBtn: "断开登录",
                        oauthCancelBtn: "取消授权",
                        oauthOpenLink: "打开授权页",
                        oauthCopyLink: "复制授权链接",
                        oauthLinkCopied: "已复制链接",
                        oauthStepDiscover: "1. 发现授权服务",
                        oauthStepBrowser: "2. 浏览器确认",
                        oauthStepCommit: "3. 交换并保存凭据",
                        oauthPhaseStarting: "正在发现授权服务器并准备回调…",
                        oauthPhaseWaiting: "请在打开的浏览器页面中完成授权；若未自动弹出，可点击下方按钮打开或复制链接。",
                        oauthPhaseExchanging: "已收到回调，正在交换访问令牌…",
                        oauthPhaseCommitting: "正在写入 DSH 凭据仓库…",
                        oauthDone: "授权成功，凭据已保存并热加载。",
                        oauthDisconnected: "已断开 OAuth 并清除本地令牌。",
                        oauthCancelled: "已取消本次 OAuth 授权。",
                        oauthTimeout: "等待浏览器授权超时，请重新点击授权。",
                        oauthFailed: "OAuth 授权失败。",
                        oauthRefreshOk: "令牌已刷新并生效。",
                        oauthRefreshFailed: "刷新令牌失败：",
                        oauthNeedUrl: "请先填写有效的服务器 URL 再发起 OAuth 授权。",
                        oauthMigrateBanner: "当前宿主支持 DSH 0.2.3+ 原生 OAuth，可一键升级为凭据库托管并移除明文 Authorization 头。",
                        migrateOAuthToNative: "升级为原生 OAuth",
                        // 工具加载与高级设置
                        toolLoadingEager: "全量加载 (Eager)",
                        toolLoadingEagerDesc: "连接后将所有工具完整 schema 直接暴露给模型（默认）",
                        toolLoadingOnDemand: "按需加载 (On-demand)",
                        toolLoadingOnDemandDesc: "仅暴露路由加载器与简短目录，按需拉取 schema，大幅节省上下文（DSH 0.2.3+）",
                        fieldCatalogMaxLength: "目录简介截断长度",
                        hintCatalogMaxLength: "on-demand 目录下每条工具简介最大字符数（≥ 4 的整数，留空默认 160）。",
                        fieldTimeout: "单次调用超时 (ms)",
                        fieldReconnect: "断开后自动重连",
                        fieldInitialDelay: "首次重连延迟 (ms)",
                        fieldMaxDelay: "最大重连延迟 (ms)",
                        fieldMaxAttempts: "最大重连次数",
                        fieldFailOnStartup: "启动失败时中止加载",
                        fieldExpandTemplates: "展开 ${credential:REF} 凭据模板",
                        hintExpandTemplates: "保存时自动注入 credentials 服务，在 URL / 请求头 / 命令 / 环境变量中展开凭据引用。",
                        // 存储与迁移
                        fieldTargetSource: "存储方式",
                        targetManager: "dsh-mcp-manager（推荐）",
                        targetManagerDesc: "官方托管 · 支持实时状态、单服重启、官方探针与原生 OAuth",
                        targetClient: "独立 cordis.patch.yml 行",
                        targetClientDesc: "传统独立插件行 · 支持 !!js 表达式与自定义补丁字段",
                        storageLocationLabel: "当前存储位置",
                        storageManagerDesc: "由官方 @deepseek-ai/dsh-mcp-manager 在 config.servers 中托管。",
                        storageProfileDesc: "位于当前 Profile 的 cordis.patch.yml 中（独立 @deepseek-ai/dsh-mcp-client 行）。",
                        storageHomeDesc: "位于全局层 $DSH_HOME/cordis.patch.yml 中（跨 Profile 共享的独立行）。",
                        migrateToManagerTitle: "可迁移至官方 dsh-mcp-manager",
                        migrateToManagerDesc: "迁移后可享受统一状态监控、单服重启与官方探针；仅当迁移校验通过后才删除原行。",
                        migrateToManager: "迁移到 dsh-mcp-manager",
                        migrating: "正在迁移…",
                        migrateAllTitle: "检测到 {count} 台位于 cordis.patch.yml 的旧版 MCP 服务器",
                        migrateAllDesc: "现已统一由官方 dsh-mcp-manager 托管（支持实时状态、单服重启与原生 OAuth），可一键迁移 {list}。",
                        migrateAllBtn: "一键迁移到官方托管",
                        migrateAllBusy: "正在一键迁移…",
                        migrateAllDone: "已将 {count} 台 MCP 服务器迁移到官方 dsh-mcp-manager。",
                        migrateAllPartial: "已迁移 {ok} 台，另有 {fail} 台未能自动迁移（原配置已保留）：",
                        // 危险区
                        dangerDeleteTitle: "删除此服务器",
                        dangerDeleteDesc: "立即从配置中移除并热卸载该 MCP 服务器，此操作不可撤销。",
                        delete: "删除服务器",
                        confirmDelete: "确认永久删除",
                        // 未保存吸底栏
                        unsavedChanges: "有未保存的更改",
                        // 工具权限页签
                        toolsLoading: "正在读取工具列表与过滤策略…",
                        toolsEmpty: "当前服务器尚未注册任何工具（可能尚未连接或已停用）。",
                        toolsDisconnected: "服务器未连接：请先启用并确保连接成功后再管理单工具权限。",
                        toolsOnDemandBanner: "此服务器处于按需加载（on-demand）模式：DSH 只向模型暴露路由加载器 {loader} 与简要目录，不支持单工具粒度隐藏。取消勾选下方加载器将同步隐藏该加载器与 mcp:{server}:tools 目录。",
                        toolsOnDemandLoaderLabel: "允许模型通过 {loader} 按需加载此服务器工具",
                        toolScopeLabel: "生效作用域",
                        toolScopeGlobal: "全局默认",
                        toolScopeWorkspace: "工作区",
                        toolScopeSession: "当前会话",
                        toolScopeSubagent: "子代理例外",
                        toolScopeNoWorkspace: "暂无可选工作区",
                        toolScopeNoSession: "未检测到活跃会话（进入任意对话后可配置会话级临时覆盖）",
                        toolScopeGlobalHint: "对本 Profile 下所有会话与代理生效；取消勾选即从模型工具清单中隐藏。",
                        toolScopeWorkspaceHint: "仅在工作区 {ws} 内追加隐藏未勾选的工具。",
                        toolScopeSessionHint: "仅在当前会话生效（可临时放行全局隐藏的工具），会话关闭后自动清理，不落盘。",
                        toolScopeSubagentHint: "单独控制子代理可见性：勾选 = 允许子代理使用（可放行全局隐藏项），取消 = 禁止。",
                        toolScopeInheritedBlocked: "全局已隐藏",
                        toolsSearchPlaceholder: "搜索工具名称或描述…",
                        toolsSelectAll: "全选",
                        toolsSelectNone: "全不选",
                        toolsNoMatch: "没有匹配的工具",
                        toolsVisibilitySummary: "模型可见 {visible}/{total} · 已隐藏 {disabled}",
                        toolsVisibilityStopped: "服务器已停用 · 预设隐藏 {disabled} 个",
                        toolsSave: "保存工具权限",
                        toolsSaving: "正在保存…",
                        toolsSaved: "工具权限已保存：共隐藏 {count} 项，已同步至 {applied} 个活跃代理。",
                        // YAML 配置页签
                        yamlLoading: "正在读取 YAML 配置…",
                        yamlLeadClient: "直接编辑当前条目在 cordis.patch.yml 中的 YAML 定义（文件其余内容逐字节保留；name 须为 @deepseek-ai/dsh-mcp-client，且 oauth 与 Authorization 头互斥）。",
                        yamlLeadManager: "直接编辑 dsh-mcp-manager 中当前服务器的 YAML 映射（「服务器名: 配置」格式；不支持 !!js，且 oauth 与 Authorization 头互斥）。",
                        yamlReload: "重新读取",
                        yamlSave: "保存 YAML",
                        yamlSaved: "YAML 已保存并热加载。",
                        // 异常与诊断横幅
                        patchBroken: "Profile 的 cordis.patch.yml 解析异常：",
                        homePatchBroken: "全局层 $DSH_HOME/cordis.patch.yml 读取异常（不影响当前 Profile）：",
                        foreignOthers: "受管块内有 {count} 条非 MCP 条目（{list}），面板不会改动它们。",
                        foreignMine: "另有 {count} 条面板行位于外来 insert 列表中（{list}）。",
                        foreignEvacuate: "移出受管块",
                        foreignEvacuating: "移出中…",
                        foreignEvacuated: "已将 {count} 条外来行移至受管块外。",
                        foreignEvacuateNone: "块内已无外来行。",
                        foreignEvacuateFailed: "移出失败：",
                        foreignDoc: "详情",
                        foreignDocTitle: "受管块与外来条目说明",
                        foreignDocWhat: "面板在 cordis.patch.yml 中使用 begin / end 注释标记管理区域，保存时仅更新区域内属于面板的行，区域外逐字节保留。",
                        foreignDocWhy: "当 DSH 配置编辑器向文件末尾追加新插件配置时，可能落在 end 注释之前。",
                        foreignDocEffect: "留在块内不影响任何功能；点击「移出受管块」会将其原样移至 begin 之前，内容完全不变。",
                        foreignDocKeep: "非 MCP 行不会被改写；所有 @deepseek-ai/dsh-mcp-client 行无论在块内块外均可在工作台统一管理。",
                        foreignMore: "等",
                        rowErrorBadge: "数据异常",
                        rowErrorName: "（未命名服务器）",
                        rowErrorHint: "该条目数据异常，已安全跳过。"
                };

                const mcpEn = {
                        nav: "MCP",
                        back: "Back to session",
                        backToList: "Back to servers",
                        title: "MCP Servers",
                        add: "Add server",
                        addFirst: "Add your first MCP server",
                        refresh: "Refresh",
                        docButton: "How it works",
                        docTitle: "How DSH registers & runs MCP servers",
                        docLead: "DSH supports two official MCP sources: DSH 0.2.2+ recommends managing servers via @deepseek-ai/dsh-mcp-manager (config.servers), while also supporting standalone @deepseek-ai/dsh-mcp-client rows in Profile and $DSH_HOME cordis.patch.yml.",
                        docWhere: "This workbench manages dsh-mcp-manager entries (plus read-only servers registered by plugins via mcpManager.register()) alongside standalone rows across both patch layers. Configure common fields in Configure, or switch to the YAML tab for direct source edits. Saves hot-reload without restart.",
                        docTools: "Connected eager servers expose mcp__<serverName>__<tool>; DSH 0.2.3+ on-demand servers expose only mcp__<serverName>__load_tools plus a compact catalog. serverName allows 1-32 letters, digits, underscore, or hyphen.",
                        docEnv: "Templates & secrets: standalone mcp-client rows accept ${NAME} (saved as YAML !!js expressions evaluated at load time) and ${credential:REF}; dsh-mcp-manager accepts plain strings and ${credential:REF} only (no !!js):",
                        docEnvCode: "Authorization = Bearer ${MCP_TOKEN}\n        -> standalone row written to cordis.patch.yml\nAuthorization: !!js '`Bearer ${process.env.MCP_TOKEN}`'",
                        docEnvNote: "Environment variables are read from the DSH process environment (~/.dsh/.env); stdio child processes do not inherit KEY / PASSWORD / SECRET / TOKEN vars automatically and require explicit entries. On DSH 0.2.3+, native oauth blocks are preferred and mutually exclusive with an Authorization header.",
                        docSecret: "Secret safety: env and header values are write-only; only key names are sent to the UI, and untouched keys keep their stored values.",
                        docCode: "- id: panel-mcp-github\n  name: '@deepseek-ai/dsh-mcp-client'\n  config:\n    serverName: github\n    transport: stdio\n    command: npx\n    args: ['-y', '@modelcontextprotocol/server-github']\n    env:\n      GITHUB_TOKEN: !!js '`${process.env.GITHUB_TOKEN}`'",
                        searchPlaceholder: "Search name, URL, or command…",
                        clearSearch: "Clear search",
                        noMatch: "No matching MCP servers",
                        loading: "Loading MCP servers…",
                        loadError: "Could not load MCP servers.",
                        retry: "Retry",
                        close: "Close",
                        cancel: "Cancel",
                        save: "Save changes",
                        saving: "Saving…",
                        revert: "Revert",
                        savedOk: "Saved and hot-reloaded.",
                        emptyTitle: "No MCP servers configured",
                        emptyDesc: "Connect remote HTTP servers (GitHub, Figma, Linear) or local stdio commands (npx, uvx, node) to give agents external tools.",
                        selectPromptTitle: "Select a server from the list",
                        selectPromptDesc: "Pick any server on the left to configure connections, authentication, tool permissions, and YAML, or add a new server.",
                        groupAll: "All",
                        groupUngrouped: "Ungrouped",
                        groupNew: "New group",
                        groupEdit: "Edit group",
                        groupEnableAll: "Enable group",
                        groupDisableAll: "Disable group",
                        groupName: "Group name",
                        groupNameRequired: "Group name is required",
                        groupServers: "Servers in group",
                        groupDelete: "Delete group",
                        groupEmpty: "No servers in this group",
                        groupBulkResult: "Updated {done} server(s) in group.",
                        enable: "Enable",
                        disable: "Disable",
                        stateEnabled: "Enabled",
                        stateDisabled: "Disabled",
                        stateActive: "Connected",
                        stateLoading: "Loading",
                        statePending: "Pending",
                        stateConnecting: "Connecting",
                        stateReconnecting: "Reconnecting",
                        stateWaitingCredentials: "Waiting credentials",
                        stateWaitingAuth: "Waiting auth",
                        stateClosed: "Closed",
                        stateFailed: "Failed",
                        stateStopped: "Stopped",
                        stateUnknown: "Unknown",
                        sourceManager: "manager",
                        sourceProfile: "Profile",
                        sourceHome: "Global",
                        sourcePlugin: "Plugin",
                        toolLoadingBadge: "on-demand",
                        disabledExprBadge: "expr-controlled",
                        disabledExprHint: "disabled is controlled by a !!js expression; switch to the YAML tab to edit it.",
                        readOnlyTitle: "Plugin-registered read-only server",
                        readOnlyHint: "This server is registered dynamically by a plugin via mcpManager.register(). You can inspect its live status, run connection tests, and manage tool access here.",
                        toolCount: "{count} tools",
                        toolCountShort: "{count}",
                        test: "Test",
                        testing: "Testing…",
                        testOk: "Connected · {count} tool(s) discovered",
                        testFailed: "Connection failed: ",
                        restart: "Restart",
                        restarting: "Restarting…",
                        restarted: "Restart requested.",
                        tabConfigure: "Configure",
                        tabOverview: "Overview",
                        tabTools: "Tools",
                        tabYaml: "YAML",
                        overviewSource: "Source",
                        overviewTransport: "Transport",
                        overviewStatus: "Status",
                        overviewToolMode: "Tool loading",
                        overviewTools: "Exposed tools",
                        overviewGoTools: "Manage tool access",
                        createTitle: "New MCP Server",
                        createManagedBadge: "Managed by official dsh-mcp-manager",
                        createLegacyFallbackBadge: "Compat mode · cordis.patch.yml",
                        createModeForm: "Guided setup",
                        createModeJson: "Paste JSON",
                        createSubmit: "Create server",
                        createAndOAuth: "Create & sign in with OAuth",
                        createOnly: "Create only",
                        creating: "Creating…",
                        jsonLead: "Paste any standard MCP JSON config (Claude Desktop / Cursor mcpServers, dsh-mcp-manager servers, or a single server object) to auto-fill the guided form.",
                        jsonPlaceholder: "{\n  \"mcpServers\": {\n    \"github\": {\n      \"command\": \"npx\",\n      \"args\": [\"-y\", \"@modelcontextprotocol/server-github\"],\n      \"env\": {\n        \"GITHUB_TOKEN\": \"${credential:GITHUB_TOKEN}\"\n      }\n    }\n  }\n}",
                        jsonPickServer: "Multiple servers detected — choose one to import:",
                        jsonApply: "Parse & fill form",
                        jsonApplied: "Parsed \"{name}\" into the form. Review and click Create below.",
                        jsonEmpty: "Paste JSON configuration first.",
                        jsonInvalid: "Invalid JSON: ",
                        jsonNoServer: "No valid MCP server entry found (expected a command or url field).",
                        secConnection: "Connection",
                        secAuth: "Authentication",
                        secSecretsEnv: "Environment variables",
                        secSecretsHeaders: "Custom headers",
                        secToolLoading: "Tool loading",
                        secAdvanced: "Connection & advanced",
                        secStorage: "Storage & management",
                        secDanger: "Danger zone",
                        fieldServerName: "Server name",
                        phServerName: "e.g. github, figma, local-fs",
                        nameHint: "1-32 letters, digits, underscore, or hyphen (no spaces)",
                        nameRequired: "Server name is required",
                        fieldTransport: "Transport",
                        transportHttpTitle: "Remote HTTP",
                        transportHttpDesc: "Streamable HTTP · Cloud or LAN MCP services with OAuth or Bearer auth",
                        transportStdioTitle: "Local process",
                        transportStdioDesc: "STDIO · Run local CLI tools such as npx, uvx, node, or python",
                        fieldUrl: "Server URL",
                        phUrl: "https://mcp.example.com/mcp",
                        fieldCommand: "Command",
                        phCommand: "npx",
                        splitCommandBtn: "Split into command + args",
                        fieldArgs: "Arguments",
                        phArgItem: "Single argument, e.g. -y or @scope/server",
                        addArgBtn: "+ Add argument",
                        argsEmptyHint: "No arguments yet. Add rows below or paste a full command line above and click Split.",
                        fieldCwd: "Working directory (optional)",
                        phCwd: "Leave blank for default working directory",
                        kvSavedTag: "Saved",
                        kvUpdateBtn: "Replace",
                        kvDeleteBtn: "Remove",
                        kvUndoBtn: "Undo",
                        kvPendingDelete: "Will remove on save",
                        kvAddEnv: "+ Add variable",
                        kvAddHeader: "+ Add header",
                        kvPhKeyEnv: "Variable name, e.g. GITHUB_TOKEN",
                        kvPhValEnv: "Value, supports ${credential:REF} or ${ENV}",
                        kvPhKeyHeader: "Header name, e.g. X-Api-Key",
                        kvPhValHeader: "Value, supports ${credential:REF}",
                        kvEmptyEnv: "No environment variables configured. stdio child processes do not inherit TOKEN / KEY / SECRET vars unless listed here.",
                        kvEmptyHeaders: "No custom headers configured (Authorization is managed by the Authentication section above).",
                        kvAuthManagedHint: "Note: Authorization is managed by the Authentication section above.",
                        hintManagerPlain: "dsh-mcp-manager accepts plain strings and ${credential:REF} only (no !!js).",
                        hintClientExpr: "Supports ${credential:REF}, ${NAME} env templates (saved as !!js), and !!js expressions.",
                        authNone: "None",
                        authNoneDesc: "Connect without an Authorization header",
                        authBearer: "Bearer token",
                        authBearerDesc: "Static token or ${credential:REF} reference",
                        authOAuth: "OAuth 2.0",
                        authOAuthDesc: "Browser sign-in with DCR & token refresh",
                        authNoneWillClear: "This server currently has auth configured; saving will clear its Authorization header and OAuth block.",
                        authBearerSaved: "Authorization token is stored (leave blank to keep, type to replace, or switch to None to remove).",
                        authBearerLabel: "Bearer token",
                        phAuthToken: "Token or ${credential:API_TOKEN} / ${MCP_TOKEN}",
                        oauthModeNative: "DSH native OAuth",
                        oauthModeLegacy: "Legacy OAuth",
                        oauthNativeBadge: "Native OAuth",
                        authBadge: "Authed",
                        oauthStatusReady: "Authorized",
                        oauthStatusExpired: "Token expired",
                        oauthStatusNeedsReauth: "Re-auth required",
                        oauthStatusNone: "Not authorized",
                        oauthWaitingBadge: "Auth pending",
                        oauthStatusExpiresAt: " · expires ",
                        oauthNativeHint: "Managed by DSH credentials with automatic refresh; no plaintext Authorization header is written to YAML.",
                        oauthLegacyHint: "Managed via legacy local token store + Authorization header sync with refresh & disconnect support.",
                        oauthAdvancedToggle: "Advanced OAuth options (Client ID / Scope)",
                        oauthFieldClientId: "Client ID (optional)",
                        oauthPhClientId: "Leave blank for dynamic registration (DCR)",
                        oauthFieldScope: "Scope (optional)",
                        oauthPhScope: "e.g. mcp.read mcp.write (auto-negotiated if blank)",
                        oauthStartBtn: "Sign in with OAuth",
                        oauthSaveAndStartBtn: "Save & sign in",
                        oauthReauthBtn: "Re-authorize",
                        oauthRefreshBtn: "Refresh token",
                        oauthDisconnectBtn: "Sign out",
                        oauthCancelBtn: "Cancel sign-in",
                        oauthOpenLink: "Open auth page",
                        oauthCopyLink: "Copy link",
                        oauthLinkCopied: "Copied",
                        oauthStepDiscover: "1. Discover",
                        oauthStepBrowser: "2. Browser sign-in",
                        oauthStepCommit: "3. Save credentials",
                        oauthPhaseStarting: "Discovering authorization server and preparing callback…",
                        oauthPhaseWaiting: "Complete sign-in in your browser; if no tab opened automatically, open or copy the link below.",
                        oauthPhaseExchanging: "Callback received, exchanging authorization code…",
                        oauthPhaseCommitting: "Committing credentials to DSH store…",
                        oauthDone: "Authorized and hot-reloaded.",
                        oauthDisconnected: "Signed out and cleared local OAuth tokens.",
                        oauthCancelled: "OAuth authorization cancelled.",
                        oauthTimeout: "Timed out waiting for browser authorization. Please try again.",
                        oauthFailed: "OAuth sign-in failed.",
                        oauthRefreshOk: "Token refreshed and applied.",
                        oauthRefreshFailed: "Token refresh failed: ",
                        oauthNeedUrl: "Enter a valid server URL before starting OAuth.",
                        oauthMigrateBanner: "DSH 0.2.3+ native OAuth is available. Upgrade to move tokens into DSH credentials and remove plaintext headers.",
                        migrateOAuthToNative: "Upgrade to native OAuth",
                        toolLoadingEager: "Eager loading",
                        toolLoadingEagerDesc: "Expose every tool schema to agents on connect (default)",
                        toolLoadingOnDemand: "On-demand loading",
                        toolLoadingOnDemandDesc: "Expose only a loader tool and short catalog to save context tokens (DSH 0.2.3+)",
                        fieldCatalogMaxLength: "Catalog summary max length",
                        hintCatalogMaxLength: "Max characters per tool summary in on-demand catalogs (integer >= 4, default 160).",
                        fieldTimeout: "Tool call timeout (ms)",
                        fieldReconnect: "Auto-reconnect on disconnect",
                        fieldInitialDelay: "Initial retry delay (ms)",
                        fieldMaxDelay: "Max retry delay (ms)",
                        fieldMaxAttempts: "Max retry attempts",
                        fieldFailOnStartup: "Fail on startup error",
                        fieldExpandTemplates: "Expand ${credential:REF} templates",
                        hintExpandTemplates: "Injects credentials service and resolves credential refs in URL, headers, command, args, and env.",
                        fieldTargetSource: "Storage target",
                        targetManager: "dsh-mcp-manager (recommended)",
                        targetManagerDesc: "Official manager · Live status, restart, official probe, and native OAuth",
                        targetClient: "Standalone cordis.patch.yml row",
                        targetClientDesc: "Traditional plugin row · Supports !!js expressions and custom patch fields",
                        storageLocationLabel: "Storage location",
                        storageManagerDesc: "Managed by official @deepseek-ai/dsh-mcp-manager in config.servers.",
                        storageProfileDesc: "Stored in this Profile's cordis.patch.yml as a standalone @deepseek-ai/dsh-mcp-client row.",
                        storageHomeDesc: "Stored in global $DSH_HOME/cordis.patch.yml (shared across profiles).",
                        migrateToManagerTitle: "Migrate to official dsh-mcp-manager",
                        migrateToManagerDesc: "Gain live status monitoring, per-server restart, and native probes. The old row is removed only after migration succeeds.",
                        migrateToManager: "Migrate to dsh-mcp-manager",
                        migrating: "Migrating…",
                        migrateAllTitle: "Detected {count} legacy MCP server(s) in cordis.patch.yml",
                        migrateAllDesc: "MCP servers are now unified under official dsh-mcp-manager (live status, restart, native OAuth). Migrate {list} in one click.",
                        migrateAllBtn: "Migrate all to official manager",
                        migrateAllBusy: "Migrating all…",
                        migrateAllDone: "Migrated {count} MCP server(s) to official dsh-mcp-manager.",
                        migrateAllPartial: "Migrated {ok}, with {fail} server(s) preserved in cordis.patch.yml:",
                        dangerDeleteTitle: "Delete this server",
                        dangerDeleteDesc: "Immediately removes this server from config and hot-unloads it. This cannot be undone.",
                        delete: "Delete server",
                        confirmDelete: "Confirm permanent delete",
                        unsavedChanges: "You have unsaved changes",
                        toolsLoading: "Loading tools and filter policy…",
                        toolsEmpty: "No tools registered yet (server may be stopped or disconnected).",
                        toolsDisconnected: "Server disconnected: enable and connect it first to manage tools.",
                        toolsOnDemandBanner: "On-demand mode: DSH exposes only the router loader {loader} and a short catalog (per-tool hiding is unavailable). Unchecking the loader hides both {loader} and the mcp:{server}:tools catalog.",
                        toolsOnDemandLoaderLabel: "Allow agents to load tools on demand via {loader}",
                        toolScopeLabel: "Scope",
                        toolScopeGlobal: "Global",
                        toolScopeWorkspace: "Workspace",
                        toolScopeSession: "Session",
                        toolScopeSubagent: "Subagents",
                        toolScopeNoWorkspace: "No workspaces available",
                        toolScopeNoSession: "No active session detected (open a conversation for per-session overrides)",
                        toolScopeGlobalHint: "Applies to all sessions and agents in this Profile; unchecked tools are hidden from models.",
                        toolScopeWorkspaceHint: "Additionally hides unchecked tools inside workspace {ws}.",
                        toolScopeSessionHint: "Temporary in-memory override for the current session (can allow globally hidden tools); cleared on close.",
                        toolScopeSubagentHint: "Override visibility for subagents: checked = allowed (can override global hides), unchecked = denied.",
                        toolScopeInheritedBlocked: "hidden globally",
                        toolsSearchPlaceholder: "Filter tools by name or description…",
                        toolsSelectAll: "Select all",
                        toolsSelectNone: "Select none",
                        toolsNoMatch: "No matching tools",
                        toolsVisibilitySummary: "Visible {visible}/{total} · {disabled} hidden",
                        toolsVisibilityStopped: "Server stopped · {disabled} pre-hidden",
                        toolsSave: "Save tool access",
                        toolsSaving: "Saving…",
                        toolsSaved: "Saved: {count} tool(s) hidden, synced to {applied} active agent(s).",
                        yamlLoading: "Loading YAML…",
                        yamlLeadClient: "Edit this entry's YAML directly in cordis.patch.yml (all other bytes stay untouched; name must stay @deepseek-ai/dsh-mcp-client, and oauth cannot coexist with Authorization).",
                        yamlLeadManager: "Edit this server's YAML mapping in dsh-mcp-manager (\"serverName: config\" format; !!js is unsupported, and oauth cannot coexist with Authorization).",
                        yamlReload: "Reload",
                        yamlSave: "Save YAML",
                        yamlSaved: "YAML saved and hot-reloaded.",
                        patchBroken: "Profile cordis.patch.yml error: ",
                        homePatchBroken: "Global $DSH_HOME/cordis.patch.yml error (Profile unaffected): ",
                        foreignOthers: "{count} non-MCP row(s) inside managed block ({list}); left untouched.",
                        foreignMine: "{count} panel row(s) inside a foreign insert list ({list}).",
                        foreignEvacuate: "Move out",
                        foreignEvacuating: "Moving…",
                        foreignEvacuated: "Moved {count} foreign row(s) outside the managed block.",
                        foreignEvacuateNone: "No foreign rows remain inside the block.",
                        foreignEvacuateFailed: "Move failed: ",
                        foreignDoc: "Details",
                        foreignDocTitle: "Managed block & foreign rows",
                        foreignDocWhat: "The panel marks its region in cordis.patch.yml with begin/end comments and only rewrites its own rows, preserving everything outside byte for byte.",
                        foreignDocWhy: "When DSH's config editor appends another plugin's config at EOF, it can land before the trailing end comment.",
                        foreignDocEffect: "It has no functional impact. Moving it out relocates the row verbatim above begin with identical semantics.",
                        foreignDocKeep: "Non-MCP rows are never modified; every @deepseek-ai/dsh-mcp-client row is managed directly in this workbench.",
                        foreignMore: "…",
                        rowErrorBadge: "Invalid",
                        rowErrorName: "(Unnamed server)",
                        rowErrorHint: "Malformed entry skipped safely."
                };

                const cssMcp =
                        ".MCP_section{position:relative;flex:1;min-height:0;width:100%;display:flex;flex-direction:column;overflow:hidden;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1)}"
                        // 顶部一键迁移横条（仅当检测到 cordis.patch.yml 旧条目或刚完成迁移时出现）
                        + ".MCP_topBar{flex:none;display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap;padding:10px clamp(16px,2.5vw,28px);border-bottom:1px solid color-mix(in srgb,var(--dsw-alias-state-business-primary) 28%,var(--dsw-alias-border-l2));background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 7%,var(--dsw-alias-bg-layer-2))}"
                        + ".MCP_topBar[data-tone=ok]{border-bottom-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 32%,var(--dsw-alias-border-l2));background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 8%,var(--dsw-alias-bg-layer-2))}"
                        + ".MCP_topBar[data-tone=warn]{border-bottom-color:color-mix(in srgb,var(--dsw-alias-state-warning-primary) 34%,var(--dsw-alias-border-l2));background:color-mix(in srgb,var(--dsw-alias-state-warning-primary) 9%,var(--dsw-alias-bg-layer-2))}"
                        + ".MCP_topBar[data-tone=error]{border-bottom-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 34%,var(--dsw-alias-border-l2));background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,var(--dsw-alias-bg-layer-2))}"
                        + ".MCP_topBarInfo{flex:1;min-width:220px;display:flex;flex-direction:column;gap:2px}"
                        + ".MCP_topBarTitle{font-size:13px;font-weight:600;line-height:19px;color:var(--dsw-alias-label-primary);display:flex;align-items:center;gap:8px;flex-wrap:wrap}"
                        + ".MCP_topBarSub{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}"
                        + ".MCP_topBarActions{flex:none;display:flex;align-items:center;gap:8px;flex-wrap:wrap}"
                        + ".MCP_topBarList{margin:4px 0 0;padding-left:16px;font-size:11.5px;line-height:17px;color:var(--dsw-alias-state-error-primary)}"
                        // 主从双栏主体容器
                        + ".MCP_body{flex:1;min-height:0;width:100%;display:flex;flex-direction:row;overflow:hidden}"
                        // 左侧服务器目录
                        + ".MCP_sidebar{flex:none;width:304px;min-width:264px;max-width:340px;display:flex;flex-direction:column;min-height:0;overflow:hidden;background:var(--dsw-alias-bg-layer-2);border-right:1px solid var(--dsw-alias-border-l2)}"
                        + ".MCP_sideTop{flex:none;display:flex;align-items:center;gap:6px;padding:14px 12px 10px}"
                        + ".MCP_primaryBtn{font:inherit;font-size:13px;font-weight:500;line-height:20px;height:34px;padding:0 14px;border:0;border-radius:9px;background:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-state-business-on-primary,#fff);cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:6px;white-space:nowrap;transition:background-color .18s ease,opacity .18s ease,transform .1s ease}"
                        + ".MCP_primaryBtn:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-state-business-primary));opacity:.94}"
                        + ".MCP_primaryBtn:active:not(:disabled){transform:scale(.97)}"
                        + ".MCP_primaryBtn:disabled{opacity:.48;cursor:default}"
                        + ".MCP_addBtn{flex:1;min-width:0}"
                        + ".MCP_sideIconBtn{flex:none;width:34px;height:34px;padding:0;border:1px solid var(--dsw-alias-border-l2);border-radius:9px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);cursor:pointer;display:inline-flex;align-items:center;justify-content:center;transition:background-color .18s ease,color .18s ease,border-color .18s ease}"
                        + ".MCP_sideIconBtn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-solid);color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l1)}"
                        + ".MCP_sideIconBtn[data-active=true]{color:var(--dsw-alias-state-business-primary);border-color:var(--dsw-alias-state-business-primary)}"
                        + ".MCP_sideSearch{flex:none;padding:0 12px 8px;position:relative}"
                        + ".MCP_sideSearchIcon{position:absolute;left:22px;top:50%;transform:translateY(calc(-50% - 4px));color:var(--dsw-alias-label-tertiary);pointer-events:none;display:inline-flex}"
                        + ".MCP_sideSearchInput{box-sizing:border-box;width:100%;height:32px;padding:0 28px 0 32px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;outline:0;transition:border-color .16s ease,box-shadow .16s ease}"
                        + ".MCP_sideSearchInput::placeholder{color:var(--dsw-alias-label-tertiary)}"
                        + ".MCP_sideSearchInput:focus-visible{border-color:var(--dsw-alias-state-business-primary);box-shadow:0 0 0 2px color-mix(in srgb,var(--dsw-alias-state-business-primary) 18%,transparent)}"
                        + ".MCP_sideSearchClear{position:absolute;right:18px;top:50%;transform:translateY(calc(-50% - 4px));width:20px;height:20px;border:0;border-radius:999px;background:0 0;color:var(--dsw-alias-label-tertiary);cursor:pointer;display:inline-flex;align-items:center;justify-content:center;font-size:13px;padding:0}"
                        + ".MCP_sideSearchClear:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}"
                        + ".MCP_sideGroups{flex:none;display:flex;align-items:center;gap:4px;padding:0 12px 8px;overflow-x:auto;scrollbar-width:thin}"
                        + ".MCP_groupChip{flex:none;font:inherit;font-size:11.5px;line-height:16px;padding:4px 9px;border:1px solid transparent;border-radius:999px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);cursor:pointer;display:inline-flex;align-items:center;gap:4px;white-space:nowrap;transition:background-color .16s ease,color .16s ease,border-color .16s ease}"
                        + ".MCP_groupChip:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}"
                        + ".MCP_groupChip[data-active=true]{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 14%,transparent);color:var(--dsw-alias-state-business-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary) 35%,transparent);font-weight:500}"
                        + ".MCP_groupChipCount{font-size:10.5px;opacity:.75;font-variant-numeric:tabular-nums}"
                        + ".MCP_groupActions{flex:none;display:flex;align-items:center;gap:6px;padding:0 12px 8px}"
                        + ".MCP_sideAlerts{flex:none;display:flex;flex-direction:column;gap:6px;padding:0 12px 8px}"
                        + ".MCP_alert{border-radius:8px;padding:7px 10px;font-size:11.5px;line-height:17px;display:flex;flex-direction:column;gap:6px;border:1px solid transparent}"
                        + ".MCP_alert[data-kind=error]{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 9%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 32%,transparent);color:var(--dsw-alias-state-error-primary)}"
                        + ".MCP_alert[data-kind=info]{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 8%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary) 28%,transparent);color:var(--dsw-alias-state-business-primary)}"
                        + ".MCP_alert[data-kind=warn]{background:color-mix(in srgb,var(--dsw-alias-state-warning-primary) 10%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-warning-primary) 34%,transparent);color:var(--dsw-alias-state-warning-primary)}"
                        + ".MCP_alert[data-kind=ok]{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 10%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 34%,transparent);color:var(--dsw-alias-state-success-primary)}"
                        + ".MCP_alertRow{display:flex;align-items:center;gap:6px;flex-wrap:wrap}"
                        + ".MCP_list{flex:1;min-height:0;overflow-y:auto;padding:4px 10px 20px;display:flex;flex-direction:column;gap:3px;scrollbar-width:thin}"
                        + ".MCP_row{position:relative;display:flex;align-items:center;gap:10px;padding:9px 10px 9px 12px;border-radius:9px;border:1px solid transparent;background:transparent;cursor:pointer;transition:background-color .16s ease,border-color .16s ease}"
                        + ".MCP_row:hover{background:var(--dsw-alias-interactive-bg-hover)}"
                        + ".MCP_row[data-selected=true]{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 11%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary) 28%,transparent);box-shadow:inset 3px 0 0 var(--dsw-alias-state-business-primary)}"
                        + ".MCP_row[data-disabled=true] .MCP_rowName{color:var(--dsw-alias-label-tertiary)}"
                        + ".MCP_led{flex:none;width:8px;height:8px;border-radius:999px;background:var(--dsw-alias-label-tertiary);opacity:.55;transition:background-color .2s ease,box-shadow .2s ease,opacity .2s ease}"
                        + ".MCP_led[data-state=on]{background:var(--dsw-alias-state-success-primary);opacity:1;box-shadow:0 0 8px color-mix(in srgb,var(--dsw-alias-state-success-primary) 55%,transparent)}"
                        + ".MCP_led[data-state=warn]{background:var(--dsw-alias-state-warning-primary);opacity:1;box-shadow:0 0 8px color-mix(in srgb,var(--dsw-alias-state-warning-primary) 50%,transparent)}"
                        + ".MCP_led[data-state=err]{background:var(--dsw-alias-state-error-primary);opacity:1;box-shadow:0 0 8px color-mix(in srgb,var(--dsw-alias-state-error-primary) 50%,transparent)}"
                        + ".MCP_rowMain{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;background:0 0;border:0;padding:0;margin:0;color:inherit;font:inherit;text-align:left;cursor:pointer}"
                        + ".MCP_rowTop{display:flex;align-items:center;gap:6px;min-width:0}"
                        + ".MCP_rowName{flex:1;min-width:0;font-size:13px;font-weight:600;line-height:18px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}"
                        + ".MCP_rowSub{font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}"
                        + ".MCP_rowTag{flex:none;font-size:10.5px;line-height:15px;padding:1px 6px;border-radius:999px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}"
                        + ".MCP_rowTag[data-tone=warn]{background:color-mix(in srgb,var(--dsw-alias-state-warning-primary) 16%,transparent);color:var(--dsw-alias-state-warning-primary)}"
                        + ".MCP_rowTag[data-tone=err]{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 14%,transparent);color:var(--dsw-alias-state-error-primary)}"
                        + ".MCP_rowTag[data-tone=accent]{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 14%,transparent);color:var(--dsw-alias-state-business-primary)}"
                        + ".MCP_sideEmpty{padding:28px 14px;text-align:center;font-size:12.5px;line-height:18px;color:var(--dsw-alias-label-tertiary);margin:0}"
                        // 右侧工作区
                        + ".MCP_workspace{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;overflow:hidden;position:relative;background:var(--dsw-alias-bg-layer-1)}"
                        + ".MCP_mobileBack{display:none;flex:none;align-items:center;gap:6px;padding:10px 18px;border-bottom:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2)}"
                        + ".MCP_hero{flex:none;padding:18px clamp(20px,3vw,34px) 14px;border-bottom:1px solid var(--dsw-alias-border-l2);display:flex;flex-direction:column;gap:10px;background:var(--dsw-alias-bg-layer-1)}"
                        + ".MCP_heroTop{display:flex;align-items:center;gap:12px;flex-wrap:wrap;min-width:0}"
                        + ".MCP_heroTitleWrap{flex:1;min-width:0;display:flex;align-items:center;gap:10px;flex-wrap:wrap}"
                        + ".MCP_heroTitle{margin:0;font-size:18px;font-weight:600;line-height:24px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}"
                        + ".MCP_heroActions{flex:none;display:flex;align-items:center;gap:8px;flex-wrap:wrap}"
                        + ".MCP_heroMeta{display:flex;align-items:center;gap:10px;flex-wrap:wrap;min-width:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}"
                        + ".MCP_endpoint{font-family:ui-monospace,SFMono-Regular,Consolas,Menlo,monospace;font-size:11.5px;color:var(--dsw-alias-label-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:460px}"
                        + ".MCP_pills{display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap}"
                        + ".MCP_pill{display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:6px;font-size:11px;line-height:16px;background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-secondary);border:1px solid var(--dsw-alias-border-l2)}"
                        + ".MCP_pill[data-tone=accent]{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 12%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary) 28%,transparent);color:var(--dsw-alias-state-business-primary)}"
                        + ".MCP_pill[data-tone=ok]{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 12%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 28%,transparent);color:var(--dsw-alias-state-success-primary)}"
                        + ".MCP_pill[data-tone=warn]{background:color-mix(in srgb,var(--dsw-alias-state-warning-primary) 14%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-warning-primary) 34%,transparent);color:var(--dsw-alias-state-warning-primary)}"
                        + ".MCP_pill[data-tone=err]{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 30%,transparent);color:var(--dsw-alias-state-error-primary)}"
                        + ".MCP_pillBtn{cursor:pointer;font:inherit;transition:opacity .16s ease}"
                        + ".MCP_pillBtn:hover{opacity:.85}"
                        // 子页签栏
                        + ".MCP_subTabs{flex:none;display:flex;align-items:center;gap:20px;padding:0 clamp(20px,3vw,34px);border-bottom:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1)}"
                        + ".MCP_subTab{position:relative;font:inherit;font-size:13px;line-height:20px;padding:10px 2px;border:0;background:0 0;color:var(--dsw-alias-label-secondary);cursor:pointer;display:inline-flex;align-items:center;gap:6px;transition:color .16s ease}"
                        + ".MCP_subTab:hover{color:var(--dsw-alias-label-primary)}"
                        + ".MCP_subTab[data-active=true]{color:var(--dsw-alias-label-primary);font-weight:600}"
                        + ".MCP_subTab[data-active=true]::after{content:\"\";position:absolute;left:0;right:0;bottom:-1px;height:2px;border-radius:2px;background:var(--dsw-alias-state-business-primary)}"
                        + ".MCP_subTabCount{font-size:11px;padding:0 6px;border-radius:999px;background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}"
                        // 工作区滚动体与区块卡片
                        + ".MCP_wsScroll{flex:1;min-height:0;overflow-y:auto;padding:20px clamp(20px,3vw,34px) 104px;scrollbar-width:thin}"
                        + ".MCP_wsInner{width:100%;max-width:760px;display:flex;flex-direction:column;gap:16px}"
                        + ".MCP_panel{border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-layer-3);padding:16px 18px;display:flex;flex-direction:column;gap:14px}"
                        + ".MCP_panel[data-danger=true]{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 28%,transparent)}"
                        + ".MCP_panelHead{display:flex;align-items:center;justify-content:space-between;gap:10px}"
                        + ".MCP_panelTitle{margin:0;font-size:13.5px;font-weight:600;line-height:20px}"
                        + ".MCP_panelSub{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}"
                        // 表单与选择器
                        + ".MCP_grid2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}"
                        + ".MCP_grid3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}"
                        + ".MCP_field{display:flex;flex-direction:column;gap:6px;min-width:0}"
                        + ".MCP_labelRow{display:flex;align-items:center;justify-content:space-between;gap:8px}"
                        + ".MCP_label{font-size:12px;font-weight:500;line-height:18px;color:var(--dsw-alias-label-secondary);margin:0}"
                        + ".MCP_hint{font-size:11.5px;line-height:17px;color:var(--dsw-alias-label-tertiary);margin:0}"
                        + ".MCP_hint[data-error=true]{color:var(--dsw-alias-state-error-primary)}"
                        + ".MCP_input{box-sizing:border-box;width:100%;height:34px;padding:0 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;outline:0;transition:border-color .16s ease,box-shadow .16s ease}"
                        + ".MCP_input::placeholder,.MCP_textarea::placeholder{color:var(--dsw-alias-label-tertiary)}"
                        + ".MCP_input:focus-visible,.MCP_textarea:focus-visible{border-color:var(--dsw-alias-state-business-primary);box-shadow:0 0 0 2px color-mix(in srgb,var(--dsw-alias-state-business-primary) 18%,transparent)}"
                        + ".MCP_textarea{box-sizing:border-box;width:100%;min-height:120px;padding:10px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:9px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-family:ui-monospace,SFMono-Regular,Consolas,Menlo,monospace;font-size:12px;line-height:19px;outline:0;resize:vertical;white-space:pre;tab-size:2}"
                        + ".MCP_yamlEditor{min-height:360px;flex:1}"
                        // 选择卡片（传输方式 / 鉴权方式 / 工具加载模式 / 存储目标）
                        + ".MCP_choiceCard{font:inherit;text-align:left;padding:11px 13px;border-radius:10px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);cursor:pointer;display:flex;flex-direction:column;gap:3px;transition:border-color .16s ease,background-color .16s ease,box-shadow .16s ease}"
                        + ".MCP_choiceCard:hover{border-color:var(--dsw-alias-border-l1);background:var(--dsw-alias-interactive-bg-hover)}"
                        + ".MCP_choiceCard[data-active=true]{border-color:var(--dsw-alias-state-business-primary);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 10%,transparent);box-shadow:0 0 0 1px color-mix(in srgb,var(--dsw-alias-state-business-primary) 26%,transparent)}"
                        + ".MCP_choiceTitle{font-size:13px;font-weight:600;line-height:18px}"
                        + ".MCP_choiceDesc{font-size:11.5px;line-height:16px;color:var(--dsw-alias-label-tertiary)}"
                        // 分段切换条（新建向导模式）
                        + ".MCP_seg{display:inline-flex;padding:2px;border-radius:9px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);gap:2px}"
                        + ".MCP_segBtn{font:inherit;font-size:12px;line-height:18px;padding:4px 11px;border:0;border-radius:7px;background:0 0;color:var(--dsw-alias-label-secondary);cursor:pointer;transition:background-color .16s ease,color .16s ease}"
                        + ".MCP_segBtn[data-active=true]{background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);font-weight:500;box-shadow:var(--dsw-shadow-lv1)}"
                        // 按钮体系
                        + ".MCP_btn{font:inherit;font-size:12.5px;line-height:18px;height:30px;padding:0 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:6px;white-space:nowrap;text-decoration:none;box-sizing:border-box;transition:background-color .16s ease,border-color .16s ease,transform .1s ease}"
                        + ".MCP_btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-solid);border-color:var(--dsw-alias-border-l1)}"
                        + ".MCP_btn:active:not(:disabled){transform:scale(.97)}"
                        + ".MCP_btn:disabled{opacity:.48;cursor:default}"
                        + ".MCP_btn[data-tone=danger]{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 35%,transparent)}"
                        + ".MCP_btn[data-tone=danger]:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent)}"
                        + ".MCP_btn[data-tone=accent]{color:var(--dsw-alias-state-business-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary) 40%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 8%,transparent)}"
                        + ".MCP_btn[data-tone=accent]:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 15%,transparent)}"
                        + ".MCP_linkBtn{font:inherit;font-size:12px;line-height:18px;color:var(--dsw-alias-state-business-primary);background:0 0;border:0;padding:0;cursor:pointer;display:inline-flex;align-items:center;gap:4px}"
                        + ".MCP_linkBtn:hover{text-decoration:underline}"
                        // 结构化 KV & 参数列表
                        + ".MCP_kvList{display:flex;flex-direction:column;gap:7px}"
                        + ".MCP_kvRow{display:flex;align-items:center;gap:8px;min-width:0}"
                        + ".MCP_kvSavedRow{display:flex;align-items:center;gap:8px;padding:7px 10px;border-radius:8px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2)}"
                        + ".MCP_kvSavedRow[data-removed=true]{opacity:.55}"
                        + ".MCP_kvSavedRow[data-removed=true] .MCP_kvKey{text-decoration:line-through}"
                        + ".MCP_kvKey{font-family:ui-monospace,SFMono-Regular,Consolas,Menlo,monospace;font-size:12px;font-weight:500;color:var(--dsw-alias-label-primary);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}"
                        + ".MCP_kvMask{font-family:ui-monospace,SFMono-Regular,Consolas,Menlo,monospace;font-size:11.5px;color:var(--dsw-alias-label-tertiary);margin-right:auto}"
                        + ".MCP_kvInputKey{flex:0 0 36%;min-width:120px}"
                        + ".MCP_kvInputVal{flex:1;min-width:0}"
                        + ".MCP_kvDelBtn{flex:none;width:28px;height:28px;border:0;border-radius:7px;background:0 0;color:var(--dsw-alias-label-tertiary);cursor:pointer;display:inline-flex;align-items:center;justify-content:center;font-size:15px}"
                        + ".MCP_kvDelBtn:hover{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent);color:var(--dsw-alias-state-error-primary)}"
                        // OAuth 卡片与进度步进
                        + ".MCP_oauthBox{display:flex;flex-direction:column;gap:10px;padding:12px 14px;border-radius:10px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2)}"
                        + ".MCP_oauthSteps{display:flex;align-items:center;gap:6px;flex-wrap:wrap}"
                        + ".MCP_oauthStep{font-size:11.5px;line-height:16px;padding:3px 9px;border-radius:999px;background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-tertiary);border:1px solid var(--dsw-alias-border-l2)}"
                        + ".MCP_oauthStep[data-state=active]{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 14%,transparent);color:var(--dsw-alias-state-business-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary) 40%,transparent);font-weight:500}"
                        + ".MCP_oauthStep[data-state=done]{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 12%,transparent);color:var(--dsw-alias-state-success-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 35%,transparent)}"
                        + ".MCP_oauthUrlRow{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 10px;border-radius:8px;background:var(--dsw-alias-bg-layer-3);border:1px solid var(--dsw-alias-border-l2)}"
                        + ".MCP_oauthUrlText{flex:1;min-width:140px;font-family:ui-monospace,SFMono-Regular,Consolas,Menlo,monospace;font-size:11.5px;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}"
                        // 折叠区
                        + ".MCP_collapseBtn{font:inherit;font-size:12.5px;font-weight:500;color:var(--dsw-alias-label-secondary);background:0 0;border:0;padding:0;cursor:pointer;display:inline-flex;align-items:center;gap:6px}"
                        + ".MCP_collapseBtn:hover{color:var(--dsw-alias-label-primary)}"
                        + ".MCP_checkRow{display:inline-flex;align-items:center;gap:8px;font-size:12.5px;line-height:18px;color:var(--dsw-alias-label-primary);cursor:pointer}"
                        + ".MCP_checkRow input{margin:0;accent-color:var(--dsw-alias-state-business-primary)}"
                        // 迁移与危险区行
                        + ".MCP_callout{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap;padding:12px 14px;border-radius:10px;background:var(--dsw-alias-bg-layer-1);border:1px dashed var(--dsw-alias-border-l1)}"
                        + ".MCP_calloutText{flex:1;min-width:180px;display:flex;flex-direction:column;gap:2px}"
                        + ".MCP_dangerRow{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap}"
                        // 吸底操作条
                        + ".MCP_stickyBar{position:absolute;left:0;right:0;bottom:0;z-index:15;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:12px clamp(20px,3vw,34px);background:color-mix(in srgb,var(--dsw-alias-bg-layer-2) 94%,transparent);backdrop-filter:blur(8px);border-top:1px solid var(--dsw-alias-border-l2);animation:skvFadeIn .18s ease}"
                        + ".MCP_stickyLeft{display:flex;align-items:center;gap:8px;min-width:0;font-size:12.5px;color:var(--dsw-alias-label-secondary)}"
                        + ".MCP_stickyActions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-left:auto}"
                        // 工具权限页签
                        + ".MCP_scopeBar{display:flex;align-items:center;gap:6px;flex-wrap:wrap}"
                        + ".MCP_scopeTab{font:inherit;font-size:12px;line-height:18px;padding:5px 11px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-secondary);cursor:pointer;transition:background-color .16s ease,border-color .16s ease,color .16s ease}"
                        + ".MCP_scopeTab:hover{color:var(--dsw-alias-label-primary)}"
                        + ".MCP_scopeTab[data-active=true]{color:var(--dsw-alias-state-business-primary);border-color:var(--dsw-alias-state-business-primary);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 12%,transparent);font-weight:500}"
                        + ".MCP_toolsToolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}"
                        + ".MCP_toolsList{display:flex;flex-direction:column;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-3);overflow:hidden}"
                        + ".MCP_toolRow{display:flex;align-items:flex-start;gap:10px;padding:10px 14px;cursor:pointer;border-bottom:1px solid color-mix(in srgb,var(--dsw-alias-border-l2) 55%,transparent);transition:background-color .14s ease}"
                        + ".MCP_toolRow:last-child{border-bottom:none}"
                        + ".MCP_toolRow:hover{background:var(--dsw-alias-interactive-bg-hover)}"
                        + ".MCP_toolRow input{margin:3px 0 0;accent-color:var(--dsw-alias-state-business-primary);flex:none}"
                        + ".MCP_toolInfo{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}"
                        + ".MCP_toolHead{display:flex;align-items:center;gap:8px;flex-wrap:wrap}"
                        + ".MCP_toolShort{font-size:13px;font-weight:600;line-height:18px;color:var(--dsw-alias-label-primary)}"
                        + ".MCP_toolName{font-family:ui-monospace,SFMono-Regular,Consolas,Menlo,monospace;font-size:11px;color:var(--dsw-alias-label-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}"
                        + ".MCP_toolDesc{font-size:12px;line-height:17px;color:var(--dsw-alias-label-secondary);word-break:break-word}"
                        // 空态与概览表
                        + ".MCP_emptyCanvas{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:40px 28px;gap:12px}"
                        + ".MCP_emptyIcon{width:48px;height:48px;border-radius:14px;background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 12%,transparent);color:var(--dsw-alias-state-business-primary);display:inline-flex;align-items:center;justify-content:center}"
                        + ".MCP_emptyTitle{margin:0;font-size:16px;font-weight:600;line-height:22px}"
                        + ".MCP_emptyDesc{margin:0;max-width:420px;font-size:13px;line-height:20px;color:var(--dsw-alias-label-tertiary)}"
                        + ".MCP_kvGrid{display:grid;grid-template-columns:130px minmax(0,1fr);gap:10px 14px;font-size:13px;line-height:20px}"
                        + ".MCP_kvGridLabel{color:var(--dsw-alias-label-tertiary)}"
                        // 机制说明弹窗正文
                        + ".MCP_doc{display:flex;flex-direction:column;gap:10px}"
                        + ".MCP_doc h4{font-size:15px;font-weight:600;line-height:22px;margin:0}"
                        + ".MCP_doc p{margin:0;color:var(--dsw-alias-label-secondary);font-size:12.5px;line-height:19px}"
                        + ".MCP_docCode{margin:0;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:10px 12px;font-family:ui-monospace,SFMono-Regular,Consolas,Menlo,monospace;font-size:11.5px;line-height:17px;color:var(--dsw-alias-label-primary);white-space:pre-wrap;word-break:break-all;overflow-x:auto}"
                        // 测试结果条
                        + ".MCP_probeBox{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border-radius:9px;font-size:12px;line-height:18px;border:1px solid var(--dsw-alias-border-l2);animation:skvFadeIn .18s ease}"
                        + ".MCP_probeBox[data-ok=true]{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 8%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 35%,transparent)}"
                        + ".MCP_probeBox[data-ok=false]{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 35%,transparent)}"
                        + ".MCP_probeTools{display:flex;flex-wrap:wrap;gap:5px;max-height:90px;overflow-y:auto}"
                        + ".MCP_probeToolChip{font-family:ui-monospace,SFMono-Regular,Consolas,Menlo,monospace;font-size:11px;padding:1px 7px;border-radius:5px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary)}"
                        // 响应式：窄屏切单栏主从视图
                        + "@media (max-width:860px){.MCP_sidebar{width:100%;max-width:none;border-right:0}.MCP_section[data-mobile-view=detail] .MCP_sidebar{display:none}.MCP_section[data-mobile-view=list] .MCP_workspace{display:none}.MCP_mobileBack{display:flex}.MCP_grid2,.MCP_grid3{grid-template-columns:minmax(0,1fr)}}"
                        + "@media (prefers-reduced-motion: reduce){.MCP_section *{animation-duration:.001ms!important;animation-iteration-count:1!important;transition-duration:.001ms!important}}";

                const mcpTagId = "dsh-skill-mcp-panel/McpSection.module.css";
                if (typeof document !== "undefined") {
                        let mcpTag = document.querySelector("style[data-plugin-css=" + JSON.stringify(mcpTagId) + "]") as HTMLElement | null;
                        if (mcpTag === null) {
                                mcpTag = document.createElement("style");
                                mcpTag.dataset.plugin = "dsh-skill-mcp-panel";
                                mcpTag.dataset.pluginCss = mcpTagId;
                                document.head.appendChild(mcpTag);
                        }
                        mcpTag.textContent = cssMcp;
                }

                const m = {
                        section: "MCP_section",
                        topBar: "MCP_topBar",
                        topBarInfo: "MCP_topBarInfo",
                        topBarTitle: "MCP_topBarTitle",
                        topBarSub: "MCP_topBarSub",
                        topBarActions: "MCP_topBarActions",
                        topBarList: "MCP_topBarList",
                        body: "MCP_body",
                        sidebar: "MCP_sidebar",
                        sideTop: "MCP_sideTop",
                        primaryBtn: "MCP_primaryBtn",
                        addBtn: "MCP_addBtn",
                        sideIconBtn: "MCP_sideIconBtn",
                        sideSearch: "MCP_sideSearch",
                        sideSearchIcon: "MCP_sideSearchIcon",
                        sideSearchInput: "MCP_sideSearchInput",
                        sideSearchClear: "MCP_sideSearchClear",
                        sideGroups: "MCP_sideGroups",
                        groupChip: "MCP_groupChip",
                        groupChipCount: "MCP_groupChipCount",
                        groupActions: "MCP_groupActions",
                        sideAlerts: "MCP_sideAlerts",
                        alert: "MCP_alert",
                        alertRow: "MCP_alertRow",
                        list: "MCP_list",
                        row: "MCP_row",
                        led: "MCP_led",
                        rowMain: "MCP_rowMain",
                        rowTop: "MCP_rowTop",
                        rowName: "MCP_rowName",
                        rowSub: "MCP_rowSub",
                        rowTag: "MCP_rowTag",
                        sideEmpty: "MCP_sideEmpty",
                        workspace: "MCP_workspace",
                        mobileBack: "MCP_mobileBack",
                        hero: "MCP_hero",
                        heroTop: "MCP_heroTop",
                        heroTitleWrap: "MCP_heroTitleWrap",
                        heroTitle: "MCP_heroTitle",
                        heroActions: "MCP_heroActions",
                        heroMeta: "MCP_heroMeta",
                        endpoint: "MCP_endpoint",
                        pills: "MCP_pills",
                        pill: "MCP_pill",
                        pillBtn: "MCP_pillBtn",
                        subTabs: "MCP_subTabs",
                        subTab: "MCP_subTab",
                        subTabCount: "MCP_subTabCount",
                        wsScroll: "MCP_wsScroll",
                        wsInner: "MCP_wsInner",
                        panel: "MCP_panel",
                        panelHead: "MCP_panelHead",
                        panelTitle: "MCP_panelTitle",
                        panelSub: "MCP_panelSub",
                        grid2: "MCP_grid2",
                        grid3: "MCP_grid3",
                        field: "MCP_field",
                        labelRow: "MCP_labelRow",
                        label: "MCP_label",
                        hint: "MCP_hint",
                        input: "MCP_input",
                        textarea: "MCP_textarea",
                        yamlEditor: "MCP_textarea MCP_yamlEditor",
                        choiceCard: "MCP_choiceCard",
                        choiceTitle: "MCP_choiceTitle",
                        choiceDesc: "MCP_choiceDesc",
                        seg: "MCP_seg",
                        segBtn: "MCP_segBtn",
                        btn: "MCP_btn",
                        linkBtn: "MCP_linkBtn",
                        kvList: "MCP_kvList",
                        kvRow: "MCP_kvRow",
                        kvSavedRow: "MCP_kvSavedRow",
                        kvKey: "MCP_kvKey",
                        kvMask: "MCP_kvMask",
                        kvInputKey: "MCP_kvInputKey",
                        kvInputVal: "MCP_kvInputVal",
                        kvDelBtn: "MCP_kvDelBtn",
                        oauthBox: "MCP_oauthBox",
                        oauthSteps: "MCP_oauthSteps",
                        oauthStep: "MCP_oauthStep",
                        oauthUrlRow: "MCP_oauthUrlRow",
                        oauthUrlText: "MCP_oauthUrlText",
                        collapseBtn: "MCP_collapseBtn",
                        checkRow: "MCP_checkRow",
                        callout: "MCP_callout",
                        calloutText: "MCP_calloutText",
                        dangerRow: "MCP_dangerRow",
                        stickyBar: "MCP_stickyBar",
                        stickyLeft: "MCP_stickyLeft",
                        stickyActions: "MCP_stickyActions",
                        scopeBar: "MCP_scopeBar",
                        scopeTab: "MCP_scopeTab",
                        toolsToolbar: "MCP_toolsToolbar",
                        toolsList: "MCP_toolsList",
                        toolRow: "MCP_toolRow",
                        toolInfo: "MCP_toolInfo",
                        toolHead: "MCP_toolHead",
                        toolShort: "MCP_toolShort",
                        toolName: "MCP_toolName",
                        toolDesc: "MCP_toolDesc",
                        emptyCanvas: "MCP_emptyCanvas",
                        emptyIcon: "MCP_emptyIcon",
                        emptyTitle: "MCP_emptyTitle",
                        emptyDesc: "MCP_emptyDesc",
                        kvGrid: "MCP_kvGrid",
                        kvGridLabel: "MCP_kvGridLabel",
                        doc: "MCP_doc",
                        docCode: "MCP_docCode",
                        probeBox: "MCP_probeBox",
                        probeTools: "MCP_probeTools",
                        probeToolChip: "MCP_probeToolChip"
                };

                /**
                 * 服务名校验规则，必须与 src/mcp/model.ts 的 SERVER_NAME_RE 完全一致：
                 * 两边各写一份字面量，由 test-mcp-naming.mjs 交叉校验。
                 */
                const MCP_NAME_RE = /^[A-Za-z0-9_-]{1,32}$/;
                const MCP_JS_EXPR_PREFIX = "!!js";
                const MCP_ENV_REF_RE = /\$\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}/g;
                const MCP_CRED_REF_TEST_RE = /\$\{credential:[A-Za-z_][A-Za-z0-9_]*\}/;

                const cleanMcpError = (error) => String(error?.message ?? error)
                        .replace(/^[A-Za-z]+Manager\.[A-Za-z]+ failed: /, "")
                        .replace(/^[a-z]+\/[a-z-]+: typert gateway: [^:]+: /, "");

                function mcpEnvRefs(value) {
                        return value.replace(MCP_ENV_REF_RE, (_match, name) => "${process.env." + name + "}");
                }

                function mcpWireScalar(text) {
                        const raw = String(text ?? "");
                        const trimmed = raw.trim();
                        if (trimmed === MCP_JS_EXPR_PREFIX || trimmed.startsWith(MCP_JS_EXPR_PREFIX + " ")) {
                                const expression = trimmed.slice(MCP_JS_EXPR_PREFIX.length).trim();
                                return expression === "" ? raw : { __jsExpr: expression };
                        }
                        const isBacktickTemplate = trimmed.length > 1 && trimmed.startsWith("`") && trimmed.endsWith("`") && trimmed.includes("${");
                        const hasEnvRef = new RegExp(MCP_ENV_REF_RE.source).test(raw) || raw.includes("${process.env.");
                        if (!isBacktickTemplate && !hasEnvRef) return raw;
                        if (trimmed.length > 1 && trimmed.startsWith("`") && trimmed.endsWith("`")) return { __jsExpr: mcpEnvRefs(trimmed) };
                        return { __jsExpr: "`" + mcpEnvRefs(raw) + "`" };
                }

                function mcpNumber(value, fallback) {
                        const n = parseInt(String(value ?? ""), 10);
                        return Number.isFinite(n) && n > 0 ? n : fallback;
                }

                function sanitizeMcpSlug(raw) {
                        const cleaned = String(raw ?? "").trim().replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32);
                        return cleaned;
                }

                /** 简易命令行拆分（支持单/双引号，供用户粘贴整行命令时一键拆分为 command + args）。 */
                function splitCommandLine(raw) {
                        const out: string[] = [];
                        let cur = "";
                        let quote = "";
                        const s = String(raw ?? "").trim();
                        for (let i = 0; i < s.length; i += 1) {
                                const ch = s[i];
                                if (quote !== "") {
                                        if (ch === quote) quote = "";
                                        else cur += ch;
                                } else if (ch === "\"" || ch === "'") {
                                        quote = ch;
                                } else if (/\s/.test(ch)) {
                                        if (cur !== "") { out.push(cur); cur = ""; }
                                } else {
                                        cur += ch;
                                }
                        }
                        if (cur !== "") out.push(cur);
                        return out;
                }

                /** 解析粘贴的标准 MCP JSON（兼容 mcpServers / servers / 单服务器对象）。 */
                function parseImportedMcpJson(rawText): Array<{ name: string; draft: any }> {
                        const trimmed = String(rawText ?? "").trim();
                        if (trimmed === "") throw new Error("EMPTY");
                        const parsed = JSON.parse(trimmed);
                        if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
                                throw new Error("NO_SERVER");
                        }
                        const mapSource =
                                (parsed.mcpServers && typeof parsed.mcpServers === "object" && !Array.isArray(parsed.mcpServers) ? parsed.mcpServers : null) ??
                                (parsed.servers && typeof parsed.servers === "object" && !Array.isArray(parsed.servers) ? parsed.servers : null);
                        const entries: Array<[string, any]> = [];
                        if (mapSource !== null) {
                                for (const [k, v] of Object.entries(mapSource)) {
                                        if (v !== null && typeof v === "object" && !Array.isArray(v)) entries.push([k, v]);
                                }
                        } else if (typeof parsed.command === "string" || typeof parsed.url === "string" || typeof parsed.serverUrl === "string") {
                                entries.push([typeof parsed.serverName === "string" ? parsed.serverName : typeof parsed.name === "string" ? parsed.name : "", parsed]);
                        } else {
                                // 可能是 { "github": { "command": ... } } 裸映射
                                for (const [k, v] of Object.entries(parsed)) {
                                        if (v !== null && typeof v === "object" && !Array.isArray(v) && (typeof (v as any).command === "string" || typeof (v as any).url === "string" || typeof (v as any).serverUrl === "string")) {
                                                entries.push([k, v]);
                                        }
                                }
                        }
                        const results: Array<{ name: string; draft: any }> = [];
                        for (const [rawName, cfg] of entries) {
                                const urlStr = typeof cfg.url === "string" ? cfg.url : typeof cfg.serverUrl === "string" ? cfg.serverUrl : "";
                                const cmdStr = typeof cfg.command === "string" ? cfg.command : "";
                                if (urlStr === "" && cmdStr === "") continue;
                                const isHttp = urlStr !== "" && (cfg.transport === "streamable-http" || cfg.type === "http" || cfg.type === "streamable-http" || cmdStr === "");
                                const serverName = sanitizeMcpSlug(cfg.serverName ?? rawName);
                                const envRows: Array<{ key: string; value: string }> = [];
                                if (cfg.env && typeof cfg.env === "object" && !Array.isArray(cfg.env)) {
                                        for (const [ek, ev] of Object.entries(cfg.env)) envRows.push({ key: ek, value: String(ev ?? "") });
                                }
                                const headerRows: Array<{ key: string; value: string }> = [];
                                let authMode = "none";
                                let authToken = "";
                                if (cfg.headers && typeof cfg.headers === "object" && !Array.isArray(cfg.headers)) {
                                        for (const [hk, hv] of Object.entries(cfg.headers)) {
                                                const strVal = String(hv ?? "");
                                                if (hk.toLowerCase() === "authorization" && /^Bearer\s+/i.test(strVal)) {
                                                        authMode = "bearer";
                                                        authToken = strVal.replace(/^Bearer\s+/i, "").trim();
                                                } else {
                                                        headerRows.push({ key: hk, value: strVal });
                                                }
                                        }
                                }
                                let oauthClientId = "";
                                let oauthScope = "";
                                let oauthCredentialKey = "";
                                if (cfg.oauth && typeof cfg.oauth === "object") {
                                        authMode = "oauth";
                                        oauthCredentialKey = typeof cfg.oauth.credentialKey === "string" ? cfg.oauth.credentialKey : "";
                                        oauthClientId = typeof cfg.oauth.clientId === "string" ? cfg.oauth.clientId : "";
                                        oauthScope = typeof cfg.oauth.scope === "string" ? cfg.oauth.scope : "";
                                }
                                const argsList = Array.isArray(cfg.args) ? cfg.args.map((a) => String(a ?? "")) : [];
                                const allStrings = [urlStr, cmdStr, String(cfg.cwd ?? ""), authToken, ...argsList, ...envRows.map((r) => r.value), ...headerRows.map((r) => r.value)];
                                const hasCred = allStrings.some((s) => MCP_CRED_REF_TEST_RE.test(s));
                                results.push({
                                        name: rawName || serverName || "mcp",
                                        draft: {
                                                serverName,
                                                transport: isHttp ? "streamable-http" : "stdio",
                                                toolLoading: cfg.toolLoading === "on-demand" ? "on-demand" : "eager",
                                                catalogDescriptionMaxLength: typeof cfg.catalogDescriptionMaxLength === "number" ? String(cfg.catalogDescriptionMaxLength) : "",
                                                command: cmdStr,
                                                args: argsList,
                                                cwd: typeof cfg.cwd === "string" ? cfg.cwd : "",
                                                url: urlStr,
                                                envRows,
                                                headerRows,
                                                authMode: isHttp ? authMode : "none",
                                                authToken,
                                                oauthCredentialKey,
                                                oauthClientId,
                                                oauthScope,
                                                expandTemplates: cfg.expandTemplates === true || hasCred
                                        }
                                });
                        }
                        if (results.length === 0) throw new Error("NO_SERVER");
                        return results;
                }

                function createEmptyDraft(defaultTarget = "client") {
                        return {
                                serverName: "",
                                transport: "streamable-http",
                                targetSource: defaultTarget === "manager" ? "manager" : "client",
                                toolLoading: "eager",
                                catalogDescriptionMaxLength: "",
                                command: "",
                                args: [] as string[],
                                cwd: "",
                                url: "",
                                envRows: [] as Array<{ key: string; value: string }>,
                                headerRows: [] as Array<{ key: string; value: string }>,
                                deletedEnv: [] as string[],
                                deletedHeaders: [] as string[],
                                authMode: "none",
                                authToken: "",
                                oauthCredentialKey: "",
                                oauthClientId: "",
                                oauthScope: "",
                                timeout: "60000",
                                failOnStartup: false,
                                expandTemplates: false,
                                reconnectEnabled: true,
                                initialDelay: "500",
                                maxDelay: "30000",
                                maxAttempts: "10"
                        };
                }

                function draftFromServer(server) {
                        const d = createEmptyDraft(server?.source === "manager" ? "manager" : "client");
                        d.serverName = server?.serverName ?? "";
                        d.transport = server?.transport === "streamable-http" ? "streamable-http" : "stdio";
                        d.targetSource = server?.source === "manager" ? "manager" : "client";
                        d.toolLoading = server?.toolLoading === "on-demand" ? "on-demand" : "eager";
                        d.catalogDescriptionMaxLength = typeof server?.catalogDescriptionMaxLength === "number" ? String(server.catalogDescriptionMaxLength) : "";
                        d.command = server?.command ?? "";
                        d.args = Array.isArray(server?.args) ? server.args.map((a) => String(a ?? "")) : [];
                        d.cwd = server?.cwd ?? "";
                        d.url = server?.url ?? "";
                        d.timeout = String(server?.toolCallTimeoutMs ?? 60000);
                        d.failOnStartup = server?.failOnStartupError === true;
                        d.expandTemplates = server?.expandTemplates === true;
                        d.reconnectEnabled = server?.reconnect?.enabled !== false;
                        d.initialDelay = String(server?.reconnect?.initialDelayMs ?? 500);
                        d.maxDelay = String(server?.reconnect?.maxDelayMs ?? 30000);
                        d.maxAttempts = String(server?.reconnect?.maxAttempts ?? 10);
                        if (d.transport === "streamable-http") {
                                const headerKeys = Array.isArray(server?.headerKeys) ? server.headerKeys : [];
                                const hasAuth = headerKeys.some((k) => String(k).toLowerCase() === "authorization");
                                const hasNativeOAuth = server?.oauthConfig !== undefined || server?.oauth?.mode === "native";
                                const hasLegacyOAuth = server?.oauth !== undefined && server?.oauth !== null && (server.oauth.connected === true || server.oauth.needsReauth === true || server.oauth.canRefresh === true);
                                if (hasNativeOAuth) {
                                        d.authMode = "oauth";
                                        d.oauthCredentialKey = server?.oauthConfig?.credentialKey ?? server?.oauth?.credentialKey ?? "";
                                        d.oauthClientId = server?.oauthConfig?.clientId ?? server?.oauth?.clientId ?? "";
                                        d.oauthScope = server?.oauthConfig?.scope ?? server?.oauth?.scope ?? "";
                                } else if (hasLegacyOAuth) {
                                        d.authMode = "oauth";
                                } else if (hasAuth) {
                                        d.authMode = "bearer";
                                } else {
                                        d.authMode = "none";
                                }
                        }
                        return d;
                }

                function buildInputFromDraft(draft, options: {
                        isManager?: boolean;
                        supportsToolLoading?: boolean;
                        useNativeOAuth?: boolean;
                        existingHeaderKeys?: string[];
                        hadOAuthConfig?: boolean;
                } = {}) {
                        const isManager = options.isManager === true;
                        const supportsToolLoading = options.supportsToolLoading !== false;
                        const existingHeaderKeys = Array.isArray(options.existingHeaderKeys) ? options.existingHeaderKeys : [];
                        const hadOAuthConfig = options.hadOAuthConfig === true;
                        const serverName = String(draft.serverName ?? "").trim();
                        const catalogMaxRaw = parseInt(String(draft.catalogDescriptionMaxLength ?? "").trim(), 10);
                        const catalogMax = Number.isFinite(catalogMaxRaw) && catalogMaxRaw >= 4 ? catalogMaxRaw : undefined;
                        const common: any = {
                                serverName,
                                toolCallTimeoutMs: mcpNumber(draft.timeout, 60000),
                                failOnStartupError: !!draft.failOnStartup,
                                ...(isManager ? {} : { expandTemplates: !!draft.expandTemplates }),
                                ...(supportsToolLoading ? { toolLoading: draft.toolLoading === "on-demand" ? "on-demand" : "eager" } : {}),
                                ...(supportsToolLoading && catalogMax !== undefined ? { catalogDescriptionMaxLength: catalogMax } : {}),
                                reconnect: {
                                        enabled: !!draft.reconnectEnabled,
                                        initialDelayMs: mcpNumber(draft.initialDelay, 500),
                                        maxDelayMs: mcpNumber(draft.maxDelay, 30000),
                                        maxAttempts: mcpNumber(draft.maxAttempts, 10)
                                }
                        };
                        if (draft.transport === "stdio") {
                                const env: Record<string, any> = {};
                                for (const key of draft.deletedEnv ?? []) env[key] = null;
                                for (const row of draft.envRows ?? []) {
                                        const k = String(row?.key ?? "").trim();
                                        if (k !== "") env[k] = mcpWireScalar(row?.value ?? "");
                                }
                                const args = (Array.isArray(draft.args) ? draft.args : [])
                                        .map((line) => String(line ?? "").trim())
                                        .filter((line) => line !== "")
                                        .map((line) => mcpWireScalar(line));
                                return {
                                        ...common,
                                        transport: "stdio",
                                        command: mcpWireScalar(String(draft.command ?? "").trim()),
                                        args,
                                        env,
                                        cwd: mcpWireScalar(String(draft.cwd ?? "").trim())
                                };
                        }
                        const headers: Record<string, any> = {};
                        for (const key of draft.deletedHeaders ?? []) headers[key] = null;
                        for (const row of draft.headerRows ?? []) {
                                const k = String(row?.key ?? "").trim();
                                if (k === "") continue;
                                if (k.toLowerCase() === "authorization" && draft.authMode !== "bearer") continue;
                                headers[k] = mcpWireScalar(row?.value ?? "");
                        }
                        const token = String(draft.authToken ?? "").trim();
                        if (draft.authMode === "bearer" && token !== "") {
                                for (const key of existingHeaderKeys) {
                                        if (String(key).toLowerCase() === "authorization" && key !== "Authorization") headers[key] = null;
                                }
                                headers.Authorization = mcpWireScalar("Bearer " + token);
                        } else if (draft.authMode === "none") {
                                for (const key of existingHeaderKeys) {
                                        if (String(key).toLowerCase() === "authorization") headers[key] = null;
                                }
                        }
                        let oauthField: any = undefined;
                        if (draft.authMode === "oauth" && options.useNativeOAuth === true) {
                                for (const key of existingHeaderKeys) {
                                        if (String(key).toLowerCase() === "authorization") headers[key] = null;
                                }
                                for (const k of Object.keys(headers)) {
                                        if (k.toLowerCase() === "authorization" && headers[k] !== null) delete headers[k];
                                }
                                const credKey = String(draft.oauthCredentialKey ?? "").trim() || ("mcp-client/" + serverName);
                                const cid = String(draft.oauthClientId ?? "").trim();
                                const scope = String(draft.oauthScope ?? "").trim();
                                oauthField = {
                                        credentialKey: credKey,
                                        ...(cid !== "" ? { clientId: cid } : {}),
                                        ...(scope !== "" ? { scope } : {})
                                };
                        } else if (hadOAuthConfig) {
                                oauthField = null;
                        }
                        return {
                                ...common,
                                transport: "streamable-http",
                                url: mcpWireScalar(String(draft.url ?? "").trim()),
                                headers,
                                ...(oauthField !== undefined ? { oauth: oauthField } : {})
                        };
                }

                function formatExpiryShort(expiresAt) {
                        if (typeof expiresAt !== "number" || !Number.isFinite(expiresAt)) return "";
                        const delta = expiresAt - Date.now();
                        if (delta <= 0) return "0m";
                        if (delta < 3600_000) return Math.max(1, Math.round(delta / 60_000)) + "m";
                        if (delta < 86400_000) return Math.round(delta / 3600_000) + "h";
                        return Math.round(delta / 86400_000) + "d";
                }

                function shortToolNameOf(serverName, fullName) {
                        const prefix = "mcp__" + serverName + "__";
                        return typeof fullName === "string" && fullName.startsWith(prefix) ? fullName.slice(prefix.length) : String(fullName ?? "");
                }

                // ── 内置轻量化图标（纯 SVG，不额外要求宿主图标导出）────────────────────
                const mcpSvg = (size, paths) => (0, react_jsx_runtime.jsx)("svg", {
                        width: size,
                        height: size,
                        viewBox: "0 0 24 24",
                        fill: "none",
                        stroke: "currentColor",
                        strokeWidth: 1.75,
                        strokeLinecap: "round",
                        strokeLinejoin: "round",
                        "aria-hidden": "true",
                        children: paths.map((d, idx) => (0, react_jsx_runtime.jsx)("path", { d }, idx))
                });
                const MCP_ICONS = {
                        refresh: ["M21 12a9 9 0 1 1-2.64-6.36", "M21 3v6h-6"],
                        help: ["M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z", "M9.1 9a3 3 0 0 1 5.8 1c0 2-3 2.5-3 4", "M12 17h.01"],
                        plug: ["M12 22v-5", "M9 8V2", "M15 8V2", "M18 8v5a6 6 0 0 1-12 0V8z"],
                        plus: ["M12 5v14", "M5 12h14"],
                        back: ["M15 18l-6-6 6-6"]
                };

                // ── 主从双栏 MCP 工作台 ─────────────────────────────────────────────
                function McpSection({
                        t,
                        listMcp,
                        saveMcp,
                        removeMcp,
                        setEnabledMcp,
                        restartMcp,
                        migrateMcp,
                        testMcp,
                        reloadMcp,
                        oauthStart,
                        oauthPoll,
                        oauthCancel,
                        oauthRefresh,
                        oauthDisconnect,
                        listMcpTools,
                        getToolFilter,
                        setToolFilter,
                        listMcpGroups,
                        saveMcpGroup,
                        deleteMcpGroup,
                        listWorkspaces,
                        currentSessionId,
                        subscribeSession,
                        useSessions,
                        evacuateForeign,
                        readRawMcp,
                        writeRawMcp
                }) {
                        const selectMainSession = (state) => {
                                const rows = state !== null && typeof state === "object" ? state.byId : undefined;
                                if (rows === null || typeof rows !== "object") return undefined;
                                for (const id of Object.keys(rows)) {
                                        const row = rows[id];
                                        if (((row && row.retainedBy && row.retainedBy.mainView) || 0) > 0) {
                                                const cwd = row?.header?.cwd ?? row?.cwd ?? row?.workspace;
                                                return { id, cwd: typeof cwd === "string" && cwd !== "" ? cwd : undefined };
                                        }
                                }
                                return undefined;
                        };
                        const useHostSessions = typeof useSessions === "function";
                        const hostSession = useHostSessions ? useSessions(selectMainSession) : undefined;
                        const [fallbackSessionId, setFallbackSessionId] = react.useState(() => (typeof currentSessionId === "function" ? currentSessionId() : undefined));
                        react.useEffect(() => {
                                if (useHostSessions || typeof subscribeSession !== "function" || typeof currentSessionId !== "function") return undefined;
                                const sync = () => setFallbackSessionId(currentSessionId());
                                sync();
                                return subscribeSession(sync);
                        }, [useHostSessions]);
                        const activeSessionId = useHostSessions ? hostSession?.id : fallbackSessionId;
                        const activeSessionCwd = useHostSessions ? hostSession?.cwd : undefined;

                        // 核心数据状态
                        const [loadState, setLoadState] = react.useState({ kind: "loading" } as any);
                        const [data, setData] = react.useState(null as any);
                        const [request, setRequest] = react.useState(0);
                        const [mcpGroups, setMcpGroups] = react.useState([] as any[]);
                        const [mcpGroupFilter, setMcpGroupFilter] = react.useState("all");
                        const [mcpGroupDialog, setMcpGroupDialog] = react.useState(null as any);
                        const [groupToggleBusy, setGroupToggleBusy] = react.useState(false);
                        const [mcpWorkspaces, setMcpWorkspaces] = react.useState([] as any[]);
                        const [mcpFilter, setMcpFilter] = react.useState("");
                        const [toolDenyList, setToolDenyList] = react.useState([] as string[]);
                        const [toolPolicy, setToolPolicy] = react.useState({ deny: [] as string[], workspaces: {} as any, roles: { subagentAllow: [] as string[], subagentDeny: [] as string[] }, sessionOverrides: {} as any });

                        // 导航与工作区模式：inspect（查看/编辑选中服务器）| create（新建工作台）
                        const [mode, setMode] = react.useState("inspect" as "inspect" | "create");
                        const [selectedKey, setSelectedKey] = react.useState(null as string | null);
                        const [activeTab, setActiveTab] = react.useState("configure" as "configure" | "tools" | "yaml");
                        const [mobileView, setMobileView] = react.useState("list" as "list" | "detail");

                        // 辅助弹窗（机制说明 / 外来行说明）
                        const [docOpen, setDocOpen] = react.useState(false);
                        const [foreignDocOpen, setForeignDocOpen] = react.useState(false);
                        const [evacBusy, setEvacBusy] = react.useState(false);
                        const [bannerNotice, setBannerNotice] = react.useState(null as { kind: "info" | "error" | "ok"; text: string } | null);

                        // 编辑草稿状态（与选中服务器或新建工作台绑定）
                        const [draft, setDraft] = react.useState(() => createEmptyDraft("client"));
                        const [draftBaseline, setDraftBaseline] = react.useState("");
                        const [expandTouched, setExpandTouched] = react.useState(false);
                        const [advancedOpen, setAdvancedOpen] = react.useState(false);
                        const [oauthAdvOpen, setOauthAdvOpen] = react.useState(false);
                        const [saveBusy, setSaveBusy] = react.useState(false);
                        const [saveNotice, setSaveNotice] = react.useState(null as { ok: boolean; text: string } | null);
                        const [confirmDelete, setConfirmDelete] = react.useState(false);
                        const [migrating, setMigrating] = react.useState(false);
                        const [batchMigrating, setBatchMigrating] = react.useState(false);
                        const [batchMigrateResult, setBatchMigrateResult] = react.useState(null as { ok: boolean; migrated: string[]; failed: Array<{ serverName: string; error: string }>; message: string } | null);
                        const [testing, setTesting] = react.useState(false);
                        const [probeResult, setProbeResult] = react.useState(null as any);
                        const [restarting, setRestarting] = react.useState(false);

                        // 新建 JSON 导入状态
                        const [createInputMode, setCreateInputMode] = react.useState("form" as "form" | "json");
                        const [jsonInput, setJsonInput] = react.useState("");
                        const [jsonError, setJsonError] = react.useState(null as string | null);
                        const [jsonCandidates, setJsonCandidates] = react.useState(null as Array<{ name: string; draft: any }> | null);
                        const [jsonPickedIndex, setJsonPickedIndex] = react.useState(0);

                        // OAuth 交互状态（可中断 + 卸载清理）
                        const [oauthState, setOauthState] = react.useState({
                                busy: false,
                                flowId: null as string | null,
                                phase: "",
                                authUrl: "",
                                copied: false,
                                notice: null as { ok: boolean; text: string } | null
                        });
                        const oauthAbortRef = react.useRef({ cancelled: false, flowId: null as string | null });

                        // 工具权限页签状态
                        const [toolsPanel, setToolsPanel] = react.useState(null as any);
                        const [toolsFilter, setToolsFilter] = react.useState("");
                        const [toolsBusy, setToolsBusy] = react.useState(false);

                        // YAML 配置页签状态
                        const [yamlState, setYamlState] = react.useState({ loading: false, busy: false, text: "", baseline: "", error: null as string | null, notice: null as { ok: boolean; text: string } | null });

                        useEscapeClose(() => setDocOpen(false), docOpen);
                        useEscapeClose(() => setForeignDocOpen(false), foreignDocOpen);
                        useEscapeClose(() => setMcpGroupDialog(null), mcpGroupDialog !== null && mcpGroupDialog.busy !== true);

                        // 卸载时终止活跃 OAuth 轮询
                        react.useEffect(() => () => {
                                const cur = oauthAbortRef.current;
                                cur.cancelled = true;
                                if (cur.flowId !== null && typeof oauthCancel === "function") {
                                        Promise.resolve(oauthCancel({ flowId: cur.flowId })).catch(() => {});
                                        cur.flowId = null;
                                }
                        }, []);

                        const abortActiveOAuth = async () => {
                                const cur = oauthAbortRef.current;
                                cur.cancelled = true;
                                const fid = cur.flowId;
                                cur.flowId = null;
                                if (fid !== null && typeof oauthCancel === "function") {
                                        await Promise.resolve(oauthCancel({ flowId: fid })).catch(() => {});
                                }
                                setOauthState({ busy: false, flowId: null, phase: "", authUrl: "", copied: false, notice: null });
                        };

                        // 统一复合身份键：source:layer:entryId||serverName
                        const cardKey = (server) =>
                                (server?.source ?? "client") +
                                ":" +
                                (server?.layer ?? "profile") +
                                ":" +
                                (server?.entryId !== undefined && server?.entryId !== null && server?.entryId !== ""
                                        ? String(server.entryId)
                                        : String(server?.serverName ?? ""));

                        const usableServer = (server) =>
                                server !== null && server !== undefined && typeof server === "object" && typeof server.serverName === "string" && server.serverName !== "";

                        /** 不仅要求有合法 serverName，还要校验关键字段读取不抛错，避免异常行被自动选中导致详情区崩溃。 */
                        const safeUsableServer = (server) => {
                                if (!usableServer(server)) return false;
                                try {
                                        void server.enabled;
                                        void server.transport;
                                        void server.source;
                                        void server.layer;
                                        return true;
                                } catch {
                                        return false;
                                }
                        };

                        // 加载数据
                        react.useEffect(() => {
                                let cancelled = false;
                                listMcp().then((value) => {
                                        if (cancelled) return;
                                        setData(value);
                                        setLoadState({ kind: "ready" });
                                }).catch((error) => {
                                        if (cancelled) return;
                                        setLoadState({ kind: "error", message: cleanMcpError(error) });
                                });
                                if (typeof getToolFilter === "function") {
                                        Promise.resolve().then(() => getToolFilter()).then((filter) => {
                                                if (cancelled) return;
                                                setToolDenyList(Array.isArray(filter?.deny) ? filter.deny : []);
                                                setToolPolicy({
                                                        deny: Array.isArray(filter?.deny) ? filter.deny : [],
                                                        workspaces: filter?.workspaces && typeof filter.workspaces === "object" ? filter.workspaces : {},
                                                        roles: {
                                                                subagentAllow: Array.isArray(filter?.roles?.subagentAllow) ? filter.roles.subagentAllow : [],
                                                                subagentDeny: Array.isArray(filter?.roles?.subagentDeny) ? filter.roles.subagentDeny : []
                                                        },
                                                        sessionOverrides: filter?.sessionOverrides && typeof filter.sessionOverrides === "object" ? filter.sessionOverrides : {}
                                                });
                                        }).catch(() => {});
                                }
                                if (typeof listMcpGroups === "function") {
                                        Promise.resolve().then(() => listMcpGroups()).then((res) => {
                                                if (cancelled) return;
                                                setMcpGroups(Array.isArray(res?.groups) ? res.groups : []);
                                        }).catch(() => {});
                                }
                                if (typeof listWorkspaces === "function") {
                                        Promise.resolve().then(() => listWorkspaces()).then((wsRes) => {
                                                if (cancelled) return;
                                                setMcpWorkspaces(Array.isArray(wsRes?.workspaces) ? wsRes.workspaces : []);
                                        }).catch(() => {});
                                }
                                return () => { cancelled = true; };
                        }, [listMcp, getToolFilter, listMcpGroups, listWorkspaces, request]);

                        const servers = Array.isArray(data?.servers) ? data.servers : [];
                        const patch = data?.patch ?? {};
                        const homePatch = data?.homePatch;
                        const capabilities = data?.capabilities ?? null;
                        const defaultTarget = capabilities?.managerWritable === true ? "manager" : "client";
                        const legacyPatchServers = servers.filter((srv) => safeUsableServer(srv) && (srv.source ?? "client") !== "manager");

                        // 自动保持选中有效服务器
                        const selectedServer = mode === "inspect"
                                ? servers.find((srv) => cardKey(srv) === selectedKey) ?? null
                                : null;

                        const hydrateDraftForServer = (srv) => {
                                const next = draftFromServer(srv);
                                setDraft(next);
                                setDraftBaseline(JSON.stringify(next));
                                setExpandTouched(false);
                                setAdvancedOpen(false);
                                setOauthAdvOpen(next.oauthClientId !== "" || next.oauthScope !== "");
                                setSaveNotice(null);
                                setConfirmDelete(false);
                                setProbeResult(null);
                                setToolsPanel(null);
                                setToolsFilter("");
                                setYamlState({ loading: false, busy: false, text: "", baseline: "", error: null, notice: null });
                        };

                        // 数据加载后若尚未选中任何服务器，自动选中第一台健康条目
                        react.useEffect(() => {
                                if (mode !== "inspect" || servers.length === 0) return;
                                const existing = selectedKey !== null ? servers.find((srv) => safeUsableServer(srv) && cardKey(srv) === selectedKey) : undefined;
                                if (existing !== undefined) return;
                                const first = servers.find((srv) => safeUsableServer(srv));
                                if (first !== undefined) {
                                        const k = cardKey(first);
                                        setSelectedKey(k);
                                        hydrateDraftForServer(first);
                                }
                        }, [servers, mode, selectedKey]);

                        const refresh = () => setRequest((v) => v + 1);
                        const reloadNow = async () => {
                                if (typeof reloadMcp === "function") {
                                        const fresh = await reloadMcp();
                                        setData(fresh);
                                        return fresh;
                                }
                                const fresh = await listMcp();
                                setData(fresh);
                                return fresh;
                        };

                        const selectServer = (srv, initialTab?: "configure" | "tools" | "yaml") => {
                                if (!usableServer(srv)) return;
                                const k = cardKey(srv);
                                if (oauthState.busy) void abortActiveOAuth();
                                setMode("inspect");
                                setSelectedKey(k);
                                setMobileView("detail");
                                const nextTab = initialTab ?? (srv.readOnly === true && activeTab === "yaml" ? "configure" : activeTab);
                                setActiveTab(nextTab);
                                hydrateDraftForServer(srv);
                        };

                        const enterCreateMode = () => {
                                if (oauthState.busy) void abortActiveOAuth();
                                const next = createEmptyDraft(defaultTarget);
                                setMode("create");
                                setMobileView("detail");
                                setCreateInputMode("form");
                                setJsonInput("");
                                setJsonError(null);
                                setJsonCandidates(null);
                                setJsonPickedIndex(0);
                                setDraft(next);
                                setDraftBaseline(JSON.stringify(next));
                                setExpandTouched(false);
                                setAdvancedOpen(false);
                                setOauthAdvOpen(false);
                                setSaveNotice(null);
                                setProbeResult(null);
                                setOauthState({ busy: false, flowId: null, phase: "", authUrl: "", copied: false, notice: null });
                        };

                        // 分组与搜索过滤
                        const groupedMcpNames = new Set();
                        for (const grp of mcpGroups) {
                                for (const sName of Array.isArray(grp.servers) ? grp.servers : []) groupedMcpNames.add(sName);
                        }
                        const activeMcpGroup = mcpGroupFilter !== "all" && mcpGroupFilter !== ""
                                ? mcpGroups.find((grp) => grp.id === mcpGroupFilter)
                                : undefined;
                        react.useEffect(() => {
                                if (mcpGroupFilter !== "all" && mcpGroupFilter !== "" && activeMcpGroup === undefined) {
                                        setMcpGroupFilter("all");
                                }
                        }, [mcpGroupFilter, activeMcpGroup]);
                        const groupScopedServers = activeMcpGroup !== undefined
                                ? servers.filter((srv) => Array.isArray(activeMcpGroup.servers) && activeMcpGroup.servers.includes(srv.serverName))
                                : mcpGroupFilter === ""
                                        ? servers.filter((srv) => !groupedMcpNames.has(srv.serverName))
                                        : servers;
                        const ungroupedCount = servers.reduce((sum, srv) => sum + (groupedMcpNames.has(srv.serverName) ? 0 : 1), 0);
                        const mcpQuery = mcpFilter.trim().toLocaleLowerCase();
                        const filteredServers = mcpQuery === "" ? groupScopedServers : groupScopedServers.filter((srv) => {
                                const fields = [srv.serverName, srv.transport, srv.source, srv.layer, srv.toolLoading, srv.url, srv.command, srv.cwd]
                                        .concat(Array.isArray(srv.args) ? srv.args : [])
                                        .concat(Array.isArray(srv.headerKeys) ? srv.headerKeys : [])
                                        .concat(Array.isArray(srv.envKeys) ? srv.envKeys : []);
                                return fields.some((f) => typeof f === "string" && f.toLocaleLowerCase().includes(mcpQuery));
                        });

                        // 外来受管块行诊断
                        const describeForeignRow = (entry) => String(entry?.id ?? entry?.name ?? "?");
                        const foreignListText = (rows) => rows.slice(0, 3).map(describeForeignRow).join("、") + (rows.length > 3 ? " " + t("foreignMore") : "");
                        const foreignOthers = (Array.isArray(patch.foreign) ? patch.foreign : []).filter((e) => e && typeof e === "object" && e.managed !== true);
                        const foreignMine = (Array.isArray(patch.foreign) ? patch.foreign : []).filter((e) => e && typeof e === "object" && e.managed === true);
                        const foreignNoticeLines = [
                                foreignOthers.length > 0 ? t("foreignOthers").replace("{count}", String(foreignOthers.length)).replace("{list}", foreignListText(foreignOthers)) : null,
                                foreignMine.length > 0 ? t("foreignMine").replace("{count}", String(foreignMine.length)).replace("{list}", foreignListText(foreignMine)) : null
                        ].filter((x) => x !== null);

                        const applyEvacuate = async () => {
                                if (evacBusy || typeof evacuateForeign !== "function") return;
                                setEvacBusy(true);
                                try {
                                        const res = await evacuateForeign();
                                        const moved = Number(res?.moved ?? 0);
                                        setBannerNotice({ kind: "ok", text: moved > 0 ? t("foreignEvacuated").replace("{count}", String(moved)) : t("foreignEvacuateNone") });
                                        refresh();
                                } catch (err: any) {
                                        setBannerNotice({ kind: "error", text: t("foreignEvacuateFailed") + cleanMcpError(err) });
                                } finally {
                                        setEvacBusy(false);
                                }
                        };

                        // 状态语义辅助
                        const stateLabel = (srv) => {
                                if (!srv.enabled) return t("stateStopped");
                                const rt = srv.runtimeStatus;
                                if (rt && typeof rt.state === "string") {
                                        if (rt.state === "connected") return t("stateActive");
                                        if (rt.state === "connecting") return t("stateConnecting");
                                        if (rt.state === "reconnecting") {
                                                const extra = typeof rt.attempt === "number" && typeof rt.maxAttempts === "number" ? " (" + rt.attempt + "/" + rt.maxAttempts + ")" : "";
                                                return t("stateReconnecting") + extra;
                                        }
                                        if (rt.state === "waiting-credentials") return t("stateWaitingCredentials");
                                        if (rt.state === "waiting-authorization") return t("stateWaitingAuth");
                                        if (rt.state === "disabled") return t("stateStopped");
                                        if (rt.state === "closed") return t("stateClosed");
                                        if (rt.state === "failed") {
                                                const err = typeof rt.lastError === "string" && rt.lastError !== "" ? " — " + rt.lastError.slice(0, 60) : "";
                                                return t("stateFailed") + err;
                                        }
                                }
                                const phase = srv.fiberPhase;
                                if (phase === "active") return t("stateActive");
                                if (phase === "loading" || phase === "unloading") return t("stateLoading");
                                if (phase === "failed") return t("stateFailed");
                                if (phase === "pending") return t("statePending");
                                return t("stateUnknown");
                        };

                        const ledStateOf = (srv): "on" | "warn" | "err" | "off" => {
                                if (srv?.enabled !== true) return "off";
                                const rt = srv?.runtimeStatus?.state;
                                if (rt === "failed" || srv?.fiberPhase === "failed") return "err";
                                if (rt === "waiting-authorization" || rt === "waiting-credentials" || rt === "reconnecting" || srv?.oauth?.needsReauth === true) return "warn";
                                if (rt === "connected" || srv?.fiberPhase === "active") return "on";
                                return "on";
                        };

                        const endpointOf = (srv) => {
                                if (srv?.transport === "streamable-http") return typeof srv.url === "string" ? srv.url : "";
                                if (srv?.transport === "stdio") {
                                        const cmd = typeof srv.command === "string" ? srv.command : "";
                                        const args = Array.isArray(srv.args) && srv.args.length > 0 ? " " + srv.args.join(" ") : "";
                                        return (cmd + args).trim();
                                }
                                return "";
                        };

                        const sourceLabelOf = (srv) => {
                                if (srv?.registeredByPlugin === true) return t("sourcePlugin");
                                if (srv?.source === "manager") return t("sourceManager");
                                if (srv?.layer === "home") return t("sourceHome");
                                return t("sourceProfile");
                        };

                        // 启停开关
                        const applyToggle = async (srv) => {
                                if (!usableServer(srv) || srv.readOnly === true || srv.disabledExpr === true) return;
                                const key = cardKey(srv);
                                const prev = srv.enabled === true;
                                const next = !prev;
                                setData((cur) => cur === null ? cur : { ...cur, servers: cur.servers.map((it) => cardKey(it) === key ? { ...it, enabled: next } : it) });
                                try {
                                        const res = await setEnabledMcp(srv.serverName, next, srv.entryId, { source: srv.source, layer: srv.layer });
                                        const updated = res?.server;
                                        setData((cur) => cur === null ? cur : {
                                                ...cur,
                                                servers: cur.servers.map((it) => cardKey(it) === key ? (usableServer(updated) ? updated : { ...it, enabled: next }) : it)
                                        });
                                } catch (err: any) {
                                        setData((cur) => cur === null ? cur : { ...cur, servers: cur.servers.map((it) => cardKey(it) === key ? { ...it, enabled: prev } : it) });
                                        setBannerNotice({ kind: "error", text: cleanMcpError(err) });
                                }
                        };

                        // 分组操作
                        const applyMcpGroupBulkToggle = async (group) => {
                                if (group === undefined || groupToggleBusy) return;
                                const members = servers.filter((srv) => Array.isArray(group.servers) && group.servers.includes(srv.serverName) && srv.disabledExpr !== true && srv.readOnly !== true);
                                if (members.length === 0) return;
                                const targetEnabled = !members.every((srv) => srv.enabled === true);
                                const pending = members.filter((srv) => srv.enabled !== targetEnabled);
                                if (pending.length === 0) return;
                                setGroupToggleBusy(true);
                                let done = 0;
                                try {
                                        await Promise.all(pending.map(async (srv) => {
                                                await setEnabledMcp(srv.serverName, targetEnabled, srv.entryId, { source: srv.source, layer: srv.layer });
                                                done += 1;
                                        }));
                                        await reloadNow();
                                        setBannerNotice({ kind: "info", text: t("groupBulkResult").replace("{done}", String(done)) });
                                } catch (err: any) {
                                        setBannerNotice({ kind: "error", text: cleanMcpError(err) });
                                } finally {
                                        setGroupToggleBusy(false);
                                }
                        };

                        const applyMcpGroupSave = async () => {
                                const dlg = mcpGroupDialog;
                                if (dlg === null || dlg.busy || typeof saveMcpGroup !== "function") return;
                                const trimmed = String(dlg.name ?? "").trim();
                                if (trimmed === "") {
                                        setMcpGroupDialog({ ...dlg, error: t("groupNameRequired") });
                                        return;
                                }
                                setMcpGroupDialog({ ...dlg, busy: true, error: null });
                                try {
                                        const res = await saveMcpGroup({ id: dlg.id ?? undefined, name: trimmed, servers: [...dlg.servers] });
                                        const groups = Array.isArray(res?.groups) ? res.groups : [];
                                        setMcpGroups(groups);
                                        const created = groups.find((g) => g.id === dlg.id) ?? groups.find((g) => g.name === trimmed);
                                        if (created !== undefined) setMcpGroupFilter(created.id);
                                        setMcpGroupDialog(null);
                                } catch (err: any) {
                                        setMcpGroupDialog({ ...dlg, busy: false, error: cleanMcpError(err) });
                                }
                        };

                        const applyMcpGroupDelete = async () => {
                                const dlg = mcpGroupDialog;
                                if (dlg === null || dlg.busy || dlg.id === null || typeof deleteMcpGroup !== "function") return;
                                setMcpGroupDialog({ ...dlg, busy: true, error: null });
                                try {
                                        const res = await deleteMcpGroup({ id: dlg.id });
                                        setMcpGroups(Array.isArray(res?.groups) ? res.groups : []);
                                        if (mcpGroupFilter === dlg.id) setMcpGroupFilter("all");
                                        setMcpGroupDialog(null);
                                } catch (err: any) {
                                        setMcpGroupDialog({ ...dlg, busy: false, error: cleanMcpError(err) });
                                }
                        };

                        // 编辑草稿辅助：新建统一走官方 dsh-mcp-manager（仅旧宿主不支持 manager 时兼容回退）
                        const editing = mode === "inspect" && selectedServer !== null;
                        const effectiveSource = editing ? (selectedServer.source ?? "client") : defaultTarget;
                        const isManager = effectiveSource === "manager";
                        const supportsToolLoading = !isManager || capabilities?.managerSupportsToolLoading !== false;
                        const hostSupportsNativeOAuth = isManager
                                ? capabilities?.managerSupportsNativeOAuth === true
                                : capabilities?.clientSupportsNativeOAuth === true;
                        const useNativeOAuth =
                                (editing && (selectedServer.oauthConfig !== undefined || selectedServer.oauth?.mode === "native")) ||
                                hostSupportsNativeOAuth;

                        const patchDraft = (updates) => {
                                setDraft((prev) => {
                                        const next = { ...prev, ...updates };
                                        if (!isManager && !expandTouched && !("expandTemplates" in updates)) {
                                                const candidates = [
                                                        next.url,
                                                        next.command,
                                                        next.cwd,
                                                        next.authToken,
                                                        ...(next.args ?? []),
                                                        ...(next.envRows ?? []).map((r) => r.value),
                                                        ...(next.headerRows ?? []).map((r) => r.value)
                                                ];
                                                if (candidates.some((v) => typeof v === "string" && MCP_CRED_REF_TEST_RE.test(v))) {
                                                        next.expandTemplates = true;
                                                }
                                        }
                                        return next;
                                });
                                setSaveNotice(null);
                        };

                        const trimmedName = String(draft.serverName ?? "").trim();
                        const nameIssue = trimmedName === "" ? t("nameRequired") : MCP_NAME_RE.test(trimmedName) ? null : t("nameHint");
                        const isDirty = mode === "create" || JSON.stringify(draft) !== draftBaseline;

                        const buildCurrentInput = () =>
                                buildInputFromDraft(draft, {
                                        isManager,
                                        supportsToolLoading,
                                        useNativeOAuth: draft.authMode === "oauth" && useNativeOAuth,
                                        existingHeaderKeys: editing && Array.isArray(selectedServer?.headerKeys) ? selectedServer.headerKeys : [],
                                        hadOAuthConfig: editing && selectedServer?.oauthConfig !== undefined
                                });

                        // 保存（新建或编辑）
                        const commitSave = async (): Promise<any> => {
                                if (nameIssue !== null) {
                                        setSaveNotice({ ok: false, text: nameIssue });
                                        return null;
                                }
                                setSaveBusy(true);
                                setSaveNotice(null);
                                try {
                                        const input = buildCurrentInput();
                                        const extra = editing
                                                ? { previousSource: selectedServer.source, previousLayer: selectedServer.layer }
                                                : { targetSource: effectiveSource };
                                        const res = await saveMcp(
                                                input,
                                                editing ? selectedServer.serverName : undefined,
                                                editing ? selectedServer.entryId : undefined,
                                                extra
                                        );
                                        const saved = res?.server;
                                        const fresh = await reloadNow().catch(() => null);
                                        const targetSrv =
                                                (fresh?.servers ?? []).find((s) =>
                                                        saved !== undefined
                                                                ? cardKey(s) === cardKey(saved)
                                                                : s.serverName === input.serverName && (s.source ?? "client") === effectiveSource
                                                ) ?? saved;
                                        if (usableServer(targetSrv)) {
                                                setMode("inspect");
                                                setSelectedKey(cardKey(targetSrv));
                                                const nextDraft = draftFromServer(targetSrv);
                                                setDraft(nextDraft);
                                                setDraftBaseline(JSON.stringify(nextDraft));
                                                setSaveNotice({ ok: true, text: t("savedOk") });
                                                return targetSrv;
                                        }
                                        setSaveNotice({ ok: true, text: t("savedOk") });
                                        return saved ?? { serverName: input.serverName, source: effectiveSource };
                                } catch (err: any) {
                                        setSaveNotice({ ok: false, text: cleanMcpError(err) });
                                        return null;
                                } finally {
                                        setSaveBusy(false);
                                }
                        };

                        // 测试连接（支持已有服务器 & 新建前直接探针当前草稿！）
                        const runProbe = async (forDraft = false) => {
                                if (testing) return;
                                setTesting(true);
                                setProbeResult(null);
                                try {
                                        const payload = forDraft || !editing
                                                ? { input: buildCurrentInput() }
                                                : { serverName: selectedServer.serverName, entryId: selectedServer.entryId, source: selectedServer.source, layer: selectedServer.layer };
                                        const res = await testMcp(payload);
                                        setProbeResult(res ?? { ok: false, error: "empty result", tools: [] });
                                } catch (err: any) {
                                        setProbeResult({ ok: false, error: cleanMcpError(err), tools: [] });
                                } finally {
                                        setTesting(false);
                                }
                        };

                        // 重启 manager 服务器
                        const runRestart = async () => {
                                if (!editing || restarting || typeof restartMcp !== "function") return;
                                setRestarting(true);
                                setSaveNotice(null);
                                try {
                                        const res = await restartMcp({
                                                serverName: selectedServer.serverName,
                                                source: selectedServer.source,
                                                layer: selectedServer.layer,
                                                entryId: selectedServer.entryId
                                        });
                                        if (usableServer(res?.server)) {
                                                const key = cardKey(selectedServer);
                                                setData((cur) => cur === null ? cur : { ...cur, servers: cur.servers.map((it) => cardKey(it) === key ? res.server : it) });
                                        }
                                        setSaveNotice({ ok: true, text: t("restarted") });
                                        setTimeout(() => refresh(), 500);
                                } catch (err: any) {
                                        setSaveNotice({ ok: false, text: cleanMcpError(err) });
                                } finally {
                                        setRestarting(false);
                                }
                        };

                        // 迁移操作（client -> manager 或 legacy OAuth -> native OAuth）
                        const runMigrate = async (action: "to-manager" | "oauth-to-native") => {
                                if (!editing || migrating || typeof migrateMcp !== "function") return;
                                setMigrating(true);
                                setSaveNotice(null);
                                try {
                                        const res = await migrateMcp({
                                                action,
                                                serverName: selectedServer.serverName,
                                                entryId: selectedServer.entryId,
                                                source: selectedServer.source,
                                                layer: selectedServer.layer
                                        });
                                        const fresh = await reloadNow().catch(() => null);
                                        const nextSrv = res?.server ?? (fresh?.servers ?? []).find((s) => s.serverName === selectedServer.serverName);
                                        if (usableServer(nextSrv)) {
                                                setSelectedKey(cardKey(nextSrv));
                                                hydrateDraftForServer(nextSrv);
                                        }
                                        setSaveNotice({ ok: true, text: String(res?.message ?? t("savedOk")) });
                                } catch (err: any) {
                                        setSaveNotice({ ok: false, text: cleanMcpError(err) });
                                } finally {
                                        setMigrating(false);
                                }
                        };

                        // 顶部一键批量迁移：把所有 cordis.patch.yml 中的旧版 MCP 条目统一迁入官方 dsh-mcp-manager
                        const runMigrateAll = async () => {
                                if (batchMigrating || typeof migrateMcp !== "function") return;
                                setBatchMigrating(true);
                                setBatchMigrateResult(null);
                                const prevSelectedName = selectedServer?.serverName;
                                try {
                                        const res = await migrateMcp({ action: "all-to-manager" });
                                        const migrated = Array.isArray(res?.migrated) ? res.migrated.map((x) => String(x)) : [];
                                        const failed = Array.isArray(res?.failed)
                                                ? res.failed.map((f) => ({ serverName: String(f?.serverName ?? "?"), error: String(f?.error ?? "") }))
                                                : [];
                                        const fresh = await reloadNow().catch(() => null);
                                        if (prevSelectedName !== undefined && migrated.includes(prevSelectedName)) {
                                                const nextSrv = (fresh?.servers ?? []).find((s) => s.serverName === prevSelectedName && s.source === "manager");
                                                if (safeUsableServer(nextSrv)) {
                                                        setSelectedKey(cardKey(nextSrv));
                                                        hydrateDraftForServer(nextSrv);
                                                }
                                        }
                                        const msg = typeof res?.message === "string" && res.message !== ""
                                                ? res.message
                                                : failed.length === 0
                                                        ? t("migrateAllDone").replace("{count}", String(migrated.length))
                                                        : t("migrateAllPartial").replace("{ok}", String(migrated.length)).replace("{fail}", String(failed.length));
                                        setBatchMigrateResult({ ok: res?.ok !== false && failed.length === 0, migrated, failed, message: msg });
                                } catch (err: any) {
                                        setBatchMigrateResult({ ok: false, migrated: [], failed: [], message: cleanMcpError(err) });
                                } finally {
                                        setBatchMigrating(false);
                                }
                        };

                        // 删除服务器
                        const runDelete = async () => {
                                if (!editing || selectedServer.readOnly === true) return;
                                if (!confirmDelete) {
                                        setConfirmDelete(true);
                                        return;
                                }
                                setSaveBusy(true);
                                try {
                                        const key = cardKey(selectedServer);
                                        await removeMcp(selectedServer.serverName, selectedServer.entryId, { source: selectedServer.source, layer: selectedServer.layer });
                                        const remaining = servers.filter((it) => cardKey(it) !== key);
                                        setData((cur) => cur === null ? cur : { ...cur, servers: remaining });
                                        setConfirmDelete(false);
                                        if (remaining.length > 0 && usableServer(remaining[0])) {
                                                setSelectedKey(cardKey(remaining[0]));
                                                hydrateDraftForServer(remaining[0]);
                                        } else {
                                                setSelectedKey(null);
                                                setMobileView("list");
                                        }
                                } catch (err: any) {
                                        setSaveNotice({ ok: false, text: cleanMcpError(err) });
                                } finally {
                                        setSaveBusy(false);
                                }
                        };

                        // OAuth 授权流程（新建保存+授权 / 编辑保存+授权 / 已保存直接授权）
                        const startOAuthFlow = async (mustSaveFirst: boolean) => {
                                if (oauthState.busy || saveBusy) return;
                                if (String(draft.url ?? "").trim() === "") {
                                        setOauthState((prev) => ({ ...prev, notice: { ok: false, text: t("oauthNeedUrl") } }));
                                        return;
                                }
                                let target = editing ? selectedServer : null;
                                if (mustSaveFirst || !editing || isDirty) {
                                        const saved = await commitSave();
                                        if (saved === null) return;
                                        target = saved;
                                }
                                if (target === null) return;

                                oauthAbortRef.current.cancelled = true;
                                const signal = { cancelled: false, flowId: null as string | null };
                                oauthAbortRef.current = signal;
                                setOauthState({
                                        busy: true,
                                        flowId: null,
                                        phase: "starting",
                                        authUrl: "",
                                        copied: false,
                                        notice: { ok: true, text: t("oauthPhaseStarting") }
                                });

                                let openedUrl = "";
                                const tryOpenUrl = (url) => {
                                        if (typeof url !== "string" || url === "" || url === openedUrl) return;
                                        openedUrl = url;
                                        try {
                                                if (typeof window !== "undefined" && typeof window.open === "function") window.open(url, "_blank", "noopener,noreferrer");
                                        } catch {
                                                // 浏览器拦截弹窗时，下方始终展示可点击链接与复制按钮
                                        }
                                };

                                try {
                                        const start = await oauthStart({
                                                serverName: target.serverName,
                                                entryId: target.entryId,
                                                source: target.source ?? effectiveSource,
                                                layer: target.layer,
                                                clientId: String(draft.oauthClientId ?? "").trim() || undefined,
                                                scope: String(draft.oauthScope ?? "").trim() || undefined
                                        });
                                        if (signal.cancelled) {
                                                if (typeof oauthCancel === "function" && start?.flowId) await oauthCancel({ flowId: start.flowId }).catch(() => {});
                                                return;
                                        }
                                        signal.flowId = start?.flowId ?? null;
                                        if (start?.authUrl) tryOpenUrl(start.authUrl);
                                        setOauthState((prev) => ({
                                                ...prev,
                                                flowId: start?.flowId ?? null,
                                                phase: start?.phase ?? "waiting-browser",
                                                authUrl: start?.authUrl ?? "",
                                                notice: { ok: true, text: t("oauthPhaseWaiting") }
                                        }));

                                        for (let attempt = 0; attempt < 360; attempt += 1) {
                                                await new Promise((r) => setTimeout(r, 1200));
                                                if (signal.cancelled) {
                                                        if (typeof oauthCancel === "function" && start?.flowId) await oauthCancel({ flowId: start.flowId }).catch(() => {});
                                                        return;
                                                }
                                                const poll = await oauthPoll({ flowId: start.flowId });
                                                if (poll?.authUrl) tryOpenUrl(poll.authUrl);
                                                if (poll?.status === "pending") {
                                                        const p = poll.phase ?? "waiting-browser";
                                                        const msg = p === "exchanging" ? t("oauthPhaseExchanging") : p === "committing" ? t("oauthPhaseCommitting") : t("oauthPhaseWaiting");
                                                        setOauthState((prev) => ({
                                                                ...prev,
                                                                phase: p,
                                                                authUrl: poll.authUrl ?? prev.authUrl,
                                                                notice: { ok: true, text: msg }
                                                        }));
                                                        continue;
                                                }
                                                if (poll?.status === "cancelled") {
                                                        signal.flowId = null;
                                                        setOauthState({ busy: false, flowId: null, phase: "", authUrl: "", copied: false, notice: { ok: true, text: t("oauthCancelled") } });
                                                        return;
                                                }
                                                if (poll?.status === "failed") {
                                                        throw new Error(String(poll.error ?? t("oauthFailed")));
                                                }
                                                signal.flowId = null;
                                                const fresh = await reloadNow().catch(() => null);
                                                const updated = (fresh?.servers ?? []).find((s) => s.serverName === target.serverName && (s.source ?? "client") === (target.source ?? effectiveSource));
                                                if (usableServer(updated)) {
                                                        setSelectedKey(cardKey(updated));
                                                        const nextD = draftFromServer(updated);
                                                        setDraft(nextD);
                                                        setDraftBaseline(JSON.stringify(nextD));
                                                }
                                                setOauthState({ busy: false, flowId: null, phase: "", authUrl: "", copied: false, notice: { ok: true, text: t("oauthDone") } });
                                                return;
                                        }
                                        if (typeof oauthCancel === "function" && start?.flowId) await oauthCancel({ flowId: start.flowId }).catch(() => {});
                                        throw new Error(t("oauthTimeout"));
                                } catch (err: any) {
                                        if (signal.cancelled) return;
                                        signal.flowId = null;
                                        setOauthState({ busy: false, flowId: null, phase: "", authUrl: "", copied: false, notice: { ok: false, text: cleanMcpError(err) } });
                                }
                        };

                        const refreshOAuth = async () => {
                                if (!editing || oauthState.busy || typeof oauthRefresh !== "function") return;
                                setOauthState((prev) => ({ ...prev, busy: true, notice: null }));
                                try {
                                        const res = await oauthRefresh({ serverName: selectedServer.serverName, entryId: selectedServer.entryId, source: selectedServer.source, layer: selectedServer.layer });
                                        if (res?.ok) {
                                                await reloadNow().catch(() => {});
                                                setOauthState({ busy: false, flowId: null, phase: "", authUrl: "", copied: false, notice: { ok: true, text: t("oauthRefreshOk") } });
                                        } else {
                                                setOauthState({ busy: false, flowId: null, phase: "", authUrl: "", copied: false, notice: { ok: false, text: t("oauthRefreshFailed") + String(res?.error ?? "") } });
                                        }
                                } catch (err: any) {
                                        setOauthState({ busy: false, flowId: null, phase: "", authUrl: "", copied: false, notice: { ok: false, text: t("oauthRefreshFailed") + cleanMcpError(err) } });
                                }
                        };

                        const disconnectOAuth = async () => {
                                if (!editing || oauthState.busy || typeof oauthDisconnect !== "function") return;
                                setOauthState((prev) => ({ ...prev, busy: true, notice: null }));
                                try {
                                        await oauthDisconnect({ serverName: selectedServer.serverName, entryId: selectedServer.entryId, source: selectedServer.source, layer: selectedServer.layer });
                                        await reloadNow().catch(() => {});
                                        setOauthState({ busy: false, flowId: null, phase: "", authUrl: "", copied: false, notice: { ok: true, text: t("oauthDisconnected") } });
                                } catch (err: any) {
                                        setOauthState({ busy: false, flowId: null, phase: "", authUrl: "", copied: false, notice: { ok: false, text: cleanMcpError(err) } });
                                }
                        };

                        // ── 工具权限页签逻辑 ──────────────────────────────────────────
                        const workspaceChoices: Array<{ path: string; label: string }> = (() => {
                                const seen = new Set<string>();
                                const out: Array<{ path: string; label: string }> = [];
                                if (typeof activeSessionCwd === "string" && activeSessionCwd !== "") {
                                        seen.add(activeSessionCwd);
                                        out.push({ path: activeSessionCwd, label: activeSessionCwd });
                                }
                                for (const ws of mcpWorkspaces) {
                                        if (ws && typeof ws.path === "string" && ws.path !== "" && !seen.has(ws.path)) {
                                                seen.add(ws.path);
                                                out.push({ path: ws.path, label: ws.label || ws.path });
                                        }
                                }
                                for (const wsKey of Object.keys(toolPolicy?.workspaces ?? {})) {
                                        if (wsKey !== "" && !seen.has(wsKey)) {
                                                seen.add(wsKey);
                                                out.push({ path: wsKey, label: wsKey });
                                        }
                                }
                                return out;
                        })();

                        const computeToolDisabledSet = (panel, scopeKind, scopeWs) => {
                                const rows = panel?.tools ?? [];
                                const globalDeny = panel.globalDeny ?? new Set();
                                const prefix = "mcp__" + panel.serverName + "__";
                                const isBlockedIn = (setObj, toolName) => {
                                        if (setObj.has(toolName)) return true;
                                        if (panel.toolLoading === "on-demand" && toolName === panel.loaderToolName) {
                                                for (const item of setObj) {
                                                        if (typeof item === "string" && item.startsWith(prefix)) return true;
                                                }
                                        }
                                        return false;
                                };
                                if (scopeKind === "global") {
                                        return new Set(rows.filter((tool) => isBlockedIn(globalDeny, tool.name) || (Array.isArray(panel.rawDisabled) && panel.rawDisabled.includes(tool.name))).map((tool) => tool.name));
                                }
                                if (scopeKind === "workspace") {
                                        const wsDeny = new Set(panel.policy?.workspaces?.[scopeWs] ?? []);
                                        return new Set(rows.filter((tool) => isBlockedIn(wsDeny, tool.name)).map((tool) => tool.name));
                                }
                                if (scopeKind === "session") {
                                        const ov = activeSessionId !== undefined ? panel.policy?.sessionOverrides?.[activeSessionId] : undefined;
                                        const ovDeny = new Set(ov?.deny ?? []);
                                        const ovAllow = new Set(ov?.allow ?? []);
                                        const wsDeny = new Set(activeSessionCwd !== undefined ? (panel.policy?.workspaces?.[activeSessionCwd] ?? []) : []);
                                        return new Set(rows.filter((tool) => (isBlockedIn(globalDeny, tool.name) || isBlockedIn(wsDeny, tool.name) || isBlockedIn(ovDeny, tool.name)) && !ovAllow.has(tool.name)).map((tool) => tool.name));
                                }
                                const subAllow = new Set(panel.policy?.roles?.subagentAllow ?? []);
                                const subDeny = new Set(panel.policy?.roles?.subagentDeny ?? []);
                                return new Set(rows.filter((tool) => (isBlockedIn(globalDeny, tool.name) && !subAllow.has(tool.name)) || isBlockedIn(subDeny, tool.name)).map((tool) => tool.name));
                        };

                        const loadToolsForServer = async (srv) => {
                                const key = cardKey(srv);
                                setToolsPanel({ key, serverName: srv.serverName, loading: true, notice: null });
                                try {
                                        const [tools, filter] = await Promise.all([
                                                listMcpTools({ serverName: srv.serverName, source: srv.source, layer: srv.layer, entryId: srv.entryId }),
                                                typeof getToolFilter === "function" ? getToolFilter() : Promise.resolve({ deny: [] })
                                        ]);
                                        const deny = new Set(Array.isArray(filter?.deny) ? filter.deny : []);
                                        const policyObj = {
                                                deny: [...deny],
                                                workspaces: filter?.workspaces && typeof filter.workspaces === "object" ? filter.workspaces : {},
                                                roles: {
                                                        subagentAllow: Array.isArray(filter?.roles?.subagentAllow) ? filter.roles.subagentAllow : [],
                                                        subagentDeny: Array.isArray(filter?.roles?.subagentDeny) ? filter.roles.subagentDeny : []
                                                },
                                                sessionOverrides: filter?.sessionOverrides && typeof filter.sessionOverrides === "object" ? filter.sessionOverrides : {}
                                        };
                                        const toolLoading = tools?.toolLoading === "on-demand" || srv.toolLoading === "on-demand" ? "on-demand" : "eager";
                                        const loaderToolName = tools?.loaderToolName ?? srv.loaderToolName ?? ("mcp__" + srv.serverName + "__load_tools");
                                        let rows = Array.isArray(tools?.tools) ? tools.tools : [];
                                        if (toolLoading === "on-demand" && rows.length === 0) {
                                                rows = [{ name: loaderToolName, description: t("toolsOnDemandLoaderLabel").replace("{loader}", loaderToolName) }];
                                        }
                                        const rawDisabled = Array.isArray(tools?.disabled) ? [...tools.disabled] : [];
                                        if (toolLoading === "on-demand" && tools?.loaderDisabled === true && !rawDisabled.includes(loaderToolName)) {
                                                rawDisabled.push(loaderToolName);
                                        }
                                        const defaultWs = workspaceChoices[0]?.path ?? "";
                                        const initialPanel = {
                                                key,
                                                serverName: srv.serverName,
                                                loading: false,
                                                connected: tools?.connected !== false,
                                                toolLoading,
                                                loaderToolName,
                                                tools: rows,
                                                rawDisabled,
                                                globalDeny: deny,
                                                policy: policyObj,
                                                scopeKind: "global",
                                                scopeWs: defaultWs,
                                                notice: null
                                        };
                                        setToolsPanel({
                                                ...initialPanel,
                                                disabled: computeToolDisabledSet(initialPanel, "global", defaultWs)
                                        });
                                } catch (err: any) {
                                        setToolsPanel({ key, serverName: srv.serverName, loading: false, error: cleanMcpError(err) });
                                }
                        };

                        const loadYamlForServer = async (srv) => {
                                if (srv.readOnly === true || typeof readRawMcp !== "function") return;
                                setYamlState({ loading: true, busy: false, text: "", baseline: "", error: null, notice: null });
                                try {
                                        const res = await readRawMcp({ serverName: srv.serverName, entryId: srv.entryId, source: srv.source, layer: srv.layer });
                                        const text = String(res?.text ?? "");
                                        setYamlState({ loading: false, busy: false, text, baseline: text, error: null, notice: null });
                                } catch (err: any) {
                                        setYamlState({ loading: false, busy: false, text: "", baseline: "", error: cleanMcpError(err), notice: null });
                                }
                        };

                        // 切换到「工具权限」或「YAML 配置」页签时按需加载
                        const selectedServerKey = selectedServer !== null ? cardKey(selectedServer) : null;
                        react.useEffect(() => {
                                if (!editing || selectedServer === null) return;
                                if (activeTab === "tools" && (toolsPanel === null || toolsPanel.key !== selectedServerKey)) {
                                        void loadToolsForServer(selectedServer);
                                }
                                if (activeTab === "yaml" && selectedServer.readOnly !== true && yamlState.text === "" && !yamlState.loading && yamlState.error === null) {
                                        void loadYamlForServer(selectedServer);
                                }
                        }, [editing, selectedServerKey, activeTab]);

                        const saveTools = async () => {
                                const panel = toolsPanel;
                                if (panel === null || panel.globalDeny === undefined || typeof setToolFilter !== "function") return;
                                const scope = panel.scopeKind ?? "global";
                                if (scope === "workspace" && !panel.scopeWs) return;
                                if (scope === "session" && !activeSessionId) return;
                                setToolsBusy(true);
                                try {
                                        const mine = new Set((panel.tools ?? []).map((tool) => tool.name));
                                        const prefix = "mcp__" + panel.serverName + "__";
                                        const belongsToServer = (name) => mine.has(name) || (panel.toolLoading === "on-demand" && typeof name === "string" && name.startsWith(prefix));
                                        let result;
                                        let savedCount = 0;
                                        if (scope === "global") {
                                                const deny = [...panel.globalDeny].filter((name) => !belongsToServer(name)).concat([...panel.disabled]).sort();
                                                savedCount = deny.length;
                                                result = await setToolFilter({ deny });
                                                setToolDenyList(deny);
                                        } else if (scope === "workspace") {
                                                const existingWs = panel.policy?.workspaces?.[panel.scopeWs] ?? [];
                                                const deny = existingWs.filter((name) => !belongsToServer(name)).concat([...panel.disabled]).sort();
                                                savedCount = deny.length;
                                                result = await setToolFilter({ scopeKind: "workspace", scopeKey: panel.scopeWs, deny });
                                        } else if (scope === "session") {
                                                const prevOv = panel.policy?.sessionOverrides?.[activeSessionId] ?? { deny: [], allow: [] };
                                                const otherDeny = (prevOv.deny ?? []).filter((name) => !belongsToServer(name));
                                                const otherAllow = (prevOv.allow ?? []).filter((name) => !belongsToServer(name));
                                                const wsDeny = new Set(activeSessionCwd !== undefined ? (panel.policy?.workspaces?.[activeSessionCwd] ?? []) : []);
                                                const mineDeny: string[] = [];
                                                const mineAllow: string[] = [];
                                                for (const tool of panel.tools ?? []) {
                                                        const baseBlocked = panel.globalDeny.has(tool.name) || wsDeny.has(tool.name);
                                                        const nowBlocked = panel.disabled.has(tool.name);
                                                        if (nowBlocked && !baseBlocked) mineDeny.push(tool.name);
                                                        if (!nowBlocked && baseBlocked) mineAllow.push(tool.name);
                                                }
                                                savedCount = otherDeny.length + mineDeny.length;
                                                result = await setToolFilter({ scopeKind: "session", scopeKey: activeSessionId, deny: [...otherDeny, ...mineDeny].sort(), allow: [...otherAllow, ...mineAllow].sort() });
                                        } else {
                                                const prevAllow = (panel.policy?.roles?.subagentAllow ?? []).filter((name) => !belongsToServer(name));
                                                const prevDeny = (panel.policy?.roles?.subagentDeny ?? []).filter((name) => !belongsToServer(name));
                                                const mineAllow: string[] = [];
                                                const mineDeny: string[] = [];
                                                for (const tool of panel.tools ?? []) {
                                                        const baseBlocked = panel.globalDeny.has(tool.name);
                                                        const nowBlocked = panel.disabled.has(tool.name);
                                                        if (!nowBlocked && baseBlocked) mineAllow.push(tool.name);
                                                        if (nowBlocked && !baseBlocked) mineDeny.push(tool.name);
                                                }
                                                savedCount = prevDeny.length + mineDeny.length;
                                                result = await setToolFilter({ scopeKind: "subagent", roles: { subagentAllow: [...prevAllow, ...mineAllow].sort(), subagentDeny: [...prevDeny, ...mineDeny].sort() } });
                                        }
                                        const nextPolicy = {
                                                deny: Array.isArray(result?.deny) ? result.deny : toolPolicy.deny,
                                                workspaces: result?.workspaces && typeof result.workspaces === "object" ? result.workspaces : toolPolicy.workspaces,
                                                roles: result?.roles && typeof result.roles === "object" ? result.roles : toolPolicy.roles,
                                                sessionOverrides: result?.sessionOverrides && typeof result.sessionOverrides === "object" ? result.sessionOverrides : toolPolicy.sessionOverrides
                                        };
                                        setToolPolicy(nextPolicy);
                                        setToolsPanel((prev) => prev === null ? null : {
                                                ...prev,
                                                globalDeny: new Set(nextPolicy.deny),
                                                policy: nextPolicy,
                                                notice: { ok: true, text: t("toolsSaved").replace("{count}", String(savedCount)).replace("{applied}", String(result?.applied ?? 0)) }
                                        });
                                } catch (err: any) {
                                        setToolsPanel((prev) => prev === null ? null : { ...prev, notice: { ok: false, text: cleanMcpError(err) } });
                                } finally {
                                        setToolsBusy(false);
                                }
                        };

                        const saveYaml = async () => {
                                if (!editing || yamlState.busy || yamlState.loading || typeof writeRawMcp !== "function") return;
                                setYamlState((prev) => ({ ...prev, busy: true, error: null, notice: null }));
                                try {
                                        const res = await writeRawMcp({
                                                serverName: selectedServer.serverName,
                                                entryId: selectedServer.entryId,
                                                source: selectedServer.source,
                                                layer: selectedServer.layer,
                                                text: yamlState.text
                                        });
                                        const fresh = await reloadNow().catch(() => null);
                                        const updated = res?.server ?? (fresh?.servers ?? []).find((s) => s.serverName === selectedServer.serverName);
                                        if (usableServer(updated)) {
                                                setSelectedKey(cardKey(updated));
                                                const nextD = draftFromServer(updated);
                                                setDraft(nextD);
                                                setDraftBaseline(JSON.stringify(nextD));
                                        }
                                        setYamlState((prev) => ({ ...prev, busy: false, baseline: prev.text, notice: { ok: true, text: t("yamlSaved") } }));
                                } catch (err: any) {
                                        setYamlState((prev) => ({ ...prev, busy: false, error: cleanMcpError(err) }));
                                }
                        };

                        // ── 结构化 KV 编辑器渲染器 ────────────────────────────────────
                        const renderKvEditor = (kind: "env" | "headers") => {
                                const isEnv = kind === "env";
                                const savedKeys: string[] = editing
                                        ? (isEnv ? (selectedServer?.envKeys ?? []) : (selectedServer?.headerKeys ?? []).filter((k) => String(k).toLowerCase() !== "authorization"))
                                        : [];
                                const deletedList: string[] = isEnv ? (draft.deletedEnv ?? []) : (draft.deletedHeaders ?? []);
                                const rows: Array<{ key: string; value: string }> = isEnv ? (draft.envRows ?? []) : (draft.headerRows ?? []);
                                const setRows = (nextRows) => patchDraft(isEnv ? { envRows: nextRows } : { headerRows: nextRows });
                                const toggleDeleted = (k) => {
                                        const set = new Set(deletedList);
                                        if (set.has(k)) set.delete(k);
                                        else set.add(k);
                                        patchDraft(isEnv ? { deletedEnv: [...set] } : { deletedHeaders: [...set] });
                                };
                                const startReplaceKey = (k) => {
                                        if (rows.some((r) => r.key === k)) return;
                                        setRows([...rows, { key: k, value: "" }]);
                                };

                                return (0, react_jsx_runtime.jsxs)("div", {
                                        className: m.kvList,
                                        children: [
                                                savedKeys.map((k) => {
                                                        const removed = deletedList.includes(k);
                                                        const replacing = rows.some((r) => r.key === k);
                                                        return (0, react_jsx_runtime.jsxs)("div", {
                                                                className: m.kvSavedRow,
                                                                "data-removed": removed ? "true" : void 0,
                                                                children: [
                                                                        (0, react_jsx_runtime.jsx)("span", { className: m.kvKey, children: k }),
                                                                        (0, react_jsx_runtime.jsx)("span", { className: m.kvMask, children: removed ? t("kvPendingDelete") : "•••••••• (" + t("kvSavedTag") + ")" }),
                                                                        !removed && !replacing ? (0, react_jsx_runtime.jsx)("button", {
                                                                                type: "button",
                                                                                className: m.btn,
                                                                                onClick: () => startReplaceKey(k),
                                                                                children: t("kvUpdateBtn")
                                                                        }) : null,
                                                                        (0, react_jsx_runtime.jsx)("button", {
                                                                                type: "button",
                                                                                className: m.btn,
                                                                                "data-tone": removed ? void 0 : "danger",
                                                                                onClick: () => toggleDeleted(k),
                                                                                children: removed ? t("kvUndoBtn") : t("kvDeleteBtn")
                                                                        })
                                                                ]
                                                        }, "saved-" + k);
                                                }),
                                                rows.map((row, idx) => (0, react_jsx_runtime.jsxs)("div", {
                                                        className: m.kvRow,
                                                        children: [
                                                                (0, react_jsx_runtime.jsx)("input", {
                                                                        className: m.input + " " + m.kvInputKey,
                                                                        type: "text",
                                                                        placeholder: isEnv ? t("kvPhKeyEnv") : t("kvPhKeyHeader"),
                                                                        value: row.key,
                                                                        onChange: (event) => {
                                                                                const val = event.target.value;
                                                                                // 粘贴 KEY=VALUE 时自动拆成两列
                                                                                const eq = val.indexOf("=");
                                                                                const next = rows.slice();
                                                                                if (eq > 0 && row.value === "") {
                                                                                        next[idx] = { key: val.slice(0, eq).trim(), value: val.slice(eq + 1).trim() };
                                                                                } else {
                                                                                        next[idx] = { ...row, key: val };
                                                                                }
                                                                                setRows(next);
                                                                        }
                                                                }),
                                                                (0, react_jsx_runtime.jsx)("input", {
                                                                        className: m.input + " " + m.kvInputVal,
                                                                        type: "text",
                                                                        placeholder: isEnv ? t("kvPhValEnv") : t("kvPhValHeader"),
                                                                        value: row.value,
                                                                        onChange: (event) => {
                                                                                const next = rows.slice();
                                                                                next[idx] = { ...row, value: event.target.value };
                                                                                setRows(next);
                                                                        }
                                                                }),
                                                                (0, react_jsx_runtime.jsx)("button", {
                                                                        type: "button",
                                                                        className: m.kvDelBtn,
                                                                        "aria-label": t("kvDeleteBtn"),
                                                                        onClick: () => setRows(rows.filter((_r, i) => i !== idx)),
                                                                        children: "×"
                                                                })
                                                        ]
                                                }, "row-" + idx)),
                                                savedKeys.length === 0 && rows.length === 0 ? (0, react_jsx_runtime.jsx)("p", {
                                                        className: m.hint,
                                                        children: isEnv ? t("kvEmptyEnv") : t("kvEmptyHeaders")
                                                }) : null,
                                                (0, react_jsx_runtime.jsxs)("div", {
                                                        className: m.alertRow,
                                                        children: [
                                                                (0, react_jsx_runtime.jsx)("button", {
                                                                        type: "button",
                                                                        className: m.btn,
                                                                        onClick: () => setRows([...rows, { key: "", value: "" }]),
                                                                        children: isEnv ? t("kvAddEnv") : t("kvAddHeader")
                                                                }),
                                                                (0, react_jsx_runtime.jsx)("span", {
                                                                        className: m.hint,
                                                                        children: isManager ? t("hintManagerPlain") : t("hintClientExpr")
                                                                })
                                                        ]
                                                })
                                        ]
                                });
                        };

                        // ── 共享表单区块（新建向导 & 编辑配置共用）──────────────────────
                        const renderConfigSections = (isCreate: boolean) => {
                                const existingAuthHeader = editing && Array.isArray(selectedServer?.headerKeys) && selectedServer.headerKeys.some((k) => String(k).toLowerCase() === "authorization");
                                const oauthSummary = editing ? selectedServer?.oauth : null;
                                const authed = oauthSummary?.connected === true;
                                const needsReauth = oauthSummary?.needsReauth === true;
                                const expired = oauthSummary?.expired === true;
                                const canRefresh = oauthSummary?.canRefresh === true;
                                const canMigrateOAuth = editing && oauthSummary?.canMigrateToNative === true;
                                const expiresAt = typeof oauthSummary?.expiresAt === "number" ? oauthSummary.expiresAt : null;
                                const canSplitCmd = draft.transport === "stdio" && String(draft.command ?? "").trim().includes(" ") && (draft.args ?? []).length === 0;

                                const stepState = (step: 1 | 2 | 3) => {
                                        const p = oauthState.phase;
                                        if (step === 1) return p === "starting" ? "active" : p !== "" ? "done" : "idle";
                                        if (step === 2) return p === "waiting-browser" ? "active" : (p === "exchanging" || p === "committing") ? "done" : "idle";
                                        return (p === "exchanging" || p === "committing") ? "active" : "idle";
                                };

                                return (0, react_jsx_runtime.jsxs)("div", {
                                        className: m.wsInner,
                                        children: [
                                                // 1. 连接配置卡片
                                                (0, react_jsx_runtime.jsxs)("section", {
                                                        className: m.panel,
                                                        children: [
                                                                (0, react_jsx_runtime.jsx)("h4", { className: m.panelTitle, children: t("secConnection") }),
                                                                // 传输协议大卡片选择
                                                                (0, react_jsx_runtime.jsxs)("div", {
                                                                        className: m.grid2,
                                                                        children: [
                                                                                (0, react_jsx_runtime.jsxs)("button", {
                                                                                        type: "button",
                                                                                        className: m.choiceCard,
                                                                                        "data-active": draft.transport === "streamable-http" ? "true" : "false",
                                                                                        onClick: () => patchDraft({ transport: "streamable-http" }),
                                                                                        children: [
                                                                                                (0, react_jsx_runtime.jsx)("span", { className: m.choiceTitle, children: t("transportHttpTitle") }),
                                                                                                (0, react_jsx_runtime.jsx)("span", { className: m.choiceDesc, children: t("transportHttpDesc") })
                                                                                        ]
                                                                                }),
                                                                                (0, react_jsx_runtime.jsxs)("button", {
                                                                                        type: "button",
                                                                                        className: m.choiceCard,
                                                                                        "data-active": draft.transport === "stdio" ? "true" : "false",
                                                                                        onClick: () => patchDraft({ transport: "stdio" }),
                                                                                        children: [
                                                                                                (0, react_jsx_runtime.jsx)("span", { className: m.choiceTitle, children: t("transportStdioTitle") }),
                                                                                                (0, react_jsx_runtime.jsx)("span", { className: m.choiceDesc, children: t("transportStdioDesc") })
                                                                                        ]
                                                                                })
                                                                        ]
                                                                }),
                                                                // 名称 + URL / Command
                                                                (0, react_jsx_runtime.jsxs)("div", {
                                                                        className: m.field,
                                                                        children: [
                                                                                (0, react_jsx_runtime.jsx)("label", { className: m.label, children: t("fieldServerName") }),
                                                                                (0, react_jsx_runtime.jsx)("input", {
                                                                                        className: m.input,
                                                                                        type: "text",
                                                                                        "data-field": "serverName",
                                                                                        placeholder: t("phServerName"),
                                                                                        value: draft.serverName,
                                                                                        onChange: (e) => patchDraft({ serverName: e.target.value })
                                                                                }),
                                                                                (0, react_jsx_runtime.jsx)("p", {
                                                                                        className: m.hint,
                                                                                        "data-error": nameIssue !== null && (draft.serverName !== "" || !isCreate) ? "true" : void 0,
                                                                                        children: nameIssue !== null && (draft.serverName !== "" || !isCreate) ? nameIssue : t("nameHint")
                                                                                })
                                                                        ]
                                                                }),
                                                                draft.transport === "streamable-http"
                                                                        ? (0, react_jsx_runtime.jsxs)("div", {
                                                                                className: m.field,
                                                                                children: [
                                                                                        (0, react_jsx_runtime.jsx)("label", { className: m.label, children: t("fieldUrl") }),
                                                                                        (0, react_jsx_runtime.jsx)("input", {
                                                                                                className: m.input,
                                                                                                type: "text",
                                                                                                "data-field": "url",
                                                                                                placeholder: t("phUrl"),
                                                                                                value: draft.url,
                                                                                                onChange: (e) => patchDraft({ url: e.target.value })
                                                                                        })
                                                                                ]
                                                                        })
                                                                        : (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, {
                                                                                children: [
                                                                                        (0, react_jsx_runtime.jsxs)("div", {
                                                                                                className: m.field,
                                                                                                children: [
                                                                                                        (0, react_jsx_runtime.jsxs)("div", {
                                                                                                                className: m.labelRow,
                                                                                                                children: [
                                                                                                                        (0, react_jsx_runtime.jsx)("label", { className: m.label, children: t("fieldCommand") }),
                                                                                                                        canSplitCmd ? (0, react_jsx_runtime.jsx)("button", {
                                                                                                                                type: "button",
                                                                                                                                className: m.linkBtn,
                                                                                                                                onClick: () => {
                                                                                                                                        const parts = splitCommandLine(draft.command);
                                                                                                                                        if (parts.length > 1) patchDraft({ command: parts[0], args: parts.slice(1) });
                                                                                                                                },
                                                                                                                                children: t("splitCommandBtn")
                                                                                                                        }) : null
                                                                                                                ]
                                                                                                        }),
                                                                                                        (0, react_jsx_runtime.jsx)("input", {
                                                                                                                className: m.input,
                                                                                                                type: "text",
                                                                                                                "data-field": "command",
                                                                                                                placeholder: t("phCommand"),
                                                                                                                value: draft.command,
                                                                                                                onChange: (e) => patchDraft({ command: e.target.value })
                                                                                                        })
                                                                                                ]
                                                                                        }),
                                                                                        (0, react_jsx_runtime.jsxs)("div", {
                                                                                                className: m.field,
                                                                                                children: [
                                                                                                        (0, react_jsx_runtime.jsx)("label", { className: m.label, children: t("fieldArgs") }),
                                                                                                        (0, react_jsx_runtime.jsxs)("div", {
                                                                                                                className: m.kvList,
                                                                                                                children: [
                                                                                                                        (draft.args ?? []).map((arg, idx) => (0, react_jsx_runtime.jsxs)("div", {
                                                                                                                                className: m.kvRow,
                                                                                                                                children: [
                                                                                                                                        (0, react_jsx_runtime.jsx)("input", {
                                                                                                                                                className: m.input,
                                                                                                                                                type: "text",
                                                                                                                                                placeholder: t("phArgItem"),
                                                                                                                                                value: arg,
                                                                                                                                                onChange: (e) => {
                                                                                                                                                        const next = (draft.args ?? []).slice();
                                                                                                                                                        next[idx] = e.target.value;
                                                                                                                                                        patchDraft({ args: next });
                                                                                                                                                }
                                                                                                                                        }),
                                                                                                                                        (0, react_jsx_runtime.jsx)("button", {
                                                                                                                                                type: "button",
                                                                                                                                                className: m.kvDelBtn,
                                                                                                                                                "aria-label": t("kvDeleteBtn"),
                                                                                                                                                onClick: () => patchDraft({ args: (draft.args ?? []).filter((_a, i) => i !== idx) }),
                                                                                                                                                children: "×"
                                                                                                                                        })
                                                                                                                                ]
                                                                                                                        }, "arg-" + idx)),
                                                                                                                        (draft.args ?? []).length === 0 ? (0, react_jsx_runtime.jsx)("p", { className: m.hint, children: t("argsEmptyHint") }) : null,
                                                                                                                        (0, react_jsx_runtime.jsx)("div", {
                                                                                                                                children: (0, react_jsx_runtime.jsx)("button", {
                                                                                                                                        type: "button",
                                                                                                                                        className: m.btn,
                                                                                                                                        onClick: () => patchDraft({ args: [...(draft.args ?? []), ""] }),
                                                                                                                                        children: t("addArgBtn")
                                                                                                                                })
                                                                                                                        })
                                                                                                                ]
                                                                                                        })
                                                                                                ]
                                                                                        }),
                                                                                        (0, react_jsx_runtime.jsxs)("div", {
                                                                                                className: m.field,
                                                                                                children: [
                                                                                                        (0, react_jsx_runtime.jsx)("label", { className: m.label, children: t("fieldCwd") }),
                                                                                                        (0, react_jsx_runtime.jsx)("input", {
                                                                                                                className: m.input,
                                                                                                                type: "text",
                                                                                                                placeholder: t("phCwd"),
                                                                                                                value: draft.cwd,
                                                                                                                onChange: (e) => patchDraft({ cwd: e.target.value })
                                                                                                        })
                                                                                                ]
                                                                                        })
                                                                                ]
                                                                        })
                                                        ]
                                                }),

                                                // 2. HTTP 身份认证卡片 或 STDIO 环境变量卡片
                                                draft.transport === "streamable-http"
                                                        ? (0, react_jsx_runtime.jsxs)("section", {
                                                                className: m.panel,
                                                                children: [
                                                                        (0, react_jsx_runtime.jsx)("h4", { className: m.panelTitle, children: t("secAuth") }),
                                                                        (0, react_jsx_runtime.jsxs)("div", {
                                                                                className: m.grid3,
                                                                                children: [
                                                                                        (0, react_jsx_runtime.jsxs)("button", {
                                                                                                type: "button",
                                                                                                className: m.choiceCard,
                                                                                                "data-auth": "none",
                                                                                                "data-active": draft.authMode === "none" ? "true" : "false",
                                                                                                onClick: () => patchDraft({ authMode: "none" }),
                                                                                                children: [
                                                                                                        (0, react_jsx_runtime.jsx)("span", { className: m.choiceTitle, children: t("authNone") }),
                                                                                                        (0, react_jsx_runtime.jsx)("span", { className: m.choiceDesc, children: t("authNoneDesc") })
                                                                                                ]
                                                                                        }),
                                                                                        (0, react_jsx_runtime.jsxs)("button", {
                                                                                                type: "button",
                                                                                                className: m.choiceCard,
                                                                                                "data-auth": "bearer",
                                                                                                "data-active": draft.authMode === "bearer" ? "true" : "false",
                                                                                                onClick: () => patchDraft({ authMode: "bearer" }),
                                                                                                children: [
                                                                                                        (0, react_jsx_runtime.jsx)("span", { className: m.choiceTitle, children: t("authBearer") }),
                                                                                                        (0, react_jsx_runtime.jsx)("span", { className: m.choiceDesc, children: t("authBearerDesc") })
                                                                                                ]
                                                                                        }),
                                                                                        (0, react_jsx_runtime.jsxs)("button", {
                                                                                                type: "button",
                                                                                                className: m.choiceCard,
                                                                                                "data-auth": "oauth",
                                                                                                "data-active": draft.authMode === "oauth" ? "true" : "false",
                                                                                                onClick: () => patchDraft({ authMode: "oauth" }),
                                                                                                children: [
                                                                                                        (0, react_jsx_runtime.jsx)("span", { className: m.choiceTitle, children: t("authOAuth") }),
                                                                                                        (0, react_jsx_runtime.jsx)("span", { className: m.choiceDesc, children: t("authOAuthDesc") })
                                                                                                ]
                                                                                        })
                                                                                ]
                                                                        }),
                                                                        draft.authMode === "none" && (existingAuthHeader || (editing && selectedServer?.oauthConfig !== undefined))
                                                                                ? (0, react_jsx_runtime.jsx)("div", { className: m.alert, "data-kind": "warn", children: t("authNoneWillClear") })
                                                                                : null,
                                                                        draft.authMode === "bearer"
                                                                                ? (0, react_jsx_runtime.jsxs)("div", {
                                                                                        className: m.field,
                                                                                        children: [
                                                                                                (0, react_jsx_runtime.jsx)("label", { className: m.label, children: t("authBearerLabel") }),
                                                                                                (0, react_jsx_runtime.jsx)("input", {
                                                                                                        className: m.input,
                                                                                                        type: "text",
                                                                                                        "data-field": "authToken",
                                                                                                        placeholder: t("phAuthToken"),
                                                                                                        value: draft.authToken,
                                                                                                        onChange: (e) => patchDraft({ authToken: e.target.value })
                                                                                                }),
                                                                                                existingAuthHeader ? (0, react_jsx_runtime.jsx)("p", { className: m.hint, children: t("authBearerSaved") }) : null
                                                                                        ]
                                                                                })
                                                                                : null,
                                                                        draft.authMode === "oauth"
                                                                                ? (0, react_jsx_runtime.jsxs)("div", {
                                                                                        className: m.oauthBox,
                                                                                        children: [
                                                                                                (0, react_jsx_runtime.jsxs)("div", {
                                                                                                        className: m.alertRow,
                                                                                                        children: [
                                                                                                                (0, react_jsx_runtime.jsx)("span", {
                                                                                                                        className: m.pill,
                                                                                                                        "data-tone": useNativeOAuth ? "accent" : void 0,
                                                                                                                        children: useNativeOAuth ? t("oauthModeNative") : t("oauthModeLegacy")
                                                                                                                }),
                                                                                                                editing ? (0, react_jsx_runtime.jsx)("span", {
                                                                                                                        className: m.pill,
                                                                                                                        "data-tone": needsReauth || expired ? "warn" : authed ? "ok" : void 0,
                                                                                                                        children: (needsReauth ? t("oauthStatusNeedsReauth") : expired ? t("oauthStatusExpired") : authed ? t("oauthStatusReady") : t("oauthStatusNone"))
                                                                                                                                + (expiresAt !== null ? t("oauthStatusExpiresAt") + formatExpiryShort(expiresAt) : "")
                                                                                                                }) : null
                                                                                                        ]
                                                                                                }),
                                                                                                (0, react_jsx_runtime.jsx)("p", {
                                                                                                        className: m.hint,
                                                                                                        children: useNativeOAuth ? t("oauthNativeHint") : t("oauthLegacyHint")
                                                                                                }),
                                                                                                // OAuth 进行中的三步进度与授权链接条
                                                                                                oauthState.busy ? (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, {
                                                                                                        children: [
                                                                                                                (0, react_jsx_runtime.jsxs)("div", {
                                                                                                                        className: m.oauthSteps,
                                                                                                                        children: [
                                                                                                                                (0, react_jsx_runtime.jsx)("span", { className: m.oauthStep, "data-state": stepState(1), children: t("oauthStepDiscover") }),
                                                                                                                                (0, react_jsx_runtime.jsx)("span", { className: m.oauthStep, "data-state": stepState(2), children: t("oauthStepBrowser") }),
                                                                                                                                (0, react_jsx_runtime.jsx)("span", { className: m.oauthStep, "data-state": stepState(3), children: t("oauthStepCommit") })
                                                                                                                        ]
                                                                                                                }),
                                                                                                                oauthState.authUrl !== "" ? (0, react_jsx_runtime.jsxs)("div", {
                                                                                                                        className: m.oauthUrlRow,
                                                                                                                        children: [
                                                                                                                                (0, react_jsx_runtime.jsx)("span", { className: m.oauthUrlText, title: oauthState.authUrl, children: oauthState.authUrl }),
                                                                                                                                (0, react_jsx_runtime.jsx)("a", {
                                                                                                                                        className: m.btn,
                                                                                                                                        "data-tone": "accent",
                                                                                                                                        href: oauthState.authUrl,
                                                                                                                                        target: "_blank",
                                                                                                                                        rel: "noopener noreferrer",
                                                                                                                                        children: t("oauthOpenLink")
                                                                                                                                }),
                                                                                                                                (0, react_jsx_runtime.jsx)("button", {
                                                                                                                                        type: "button",
                                                                                                                                        className: m.btn,
                                                                                                                                        onClick: () => {
                                                                                                                                                void copyTextToClipboard(oauthState.authUrl).then((ok) => {
                                                                                                                                                        if (ok) setOauthState((prev) => ({ ...prev, copied: true }));
                                                                                                                                                });
                                                                                                                                        },
                                                                                                                                        children: oauthState.copied ? t("oauthLinkCopied") : t("oauthCopyLink")
                                                                                                                                })
                                                                                                                        ]
                                                                                                                }) : null
                                                                                                        ]
                                                                                                }) : null,
                                                                                                // OAuth 操作按钮
                                                                                                (0, react_jsx_runtime.jsxs)("div", {
                                                                                                        className: m.alertRow,
                                                                                                        children: [
                                                                                                                editing && !oauthState.busy ? (0, react_jsx_runtime.jsx)("button", {
                                                                                                                        type: "button",
                                                                                                                        className: m.btn,
                                                                                                                        "data-tone": "accent",
                                                                                                                        disabled: saveBusy || nameIssue !== null,
                                                                                                                        onClick: () => startOAuthFlow(isDirty),
                                                                                                                        children: isDirty ? t("oauthSaveAndStartBtn") : (authed || needsReauth || expired ? t("oauthReauthBtn") : t("oauthStartBtn"))
                                                                                                                }) : null,
                                                                                                                oauthState.busy ? (0, react_jsx_runtime.jsx)("button", {
                                                                                                                        type: "button",
                                                                                                                        className: m.btn,
                                                                                                                        "data-tone": "danger",
                                                                                                                        onClick: () => { void abortActiveOAuth().then(() => setOauthState((prev) => ({ ...prev, notice: { ok: true, text: t("oauthCancelled") } }))); },
                                                                                                                        children: t("oauthCancelBtn")
                                                                                                                }) : null,
                                                                                                                editing && !oauthState.busy && canRefresh ? (0, react_jsx_runtime.jsx)("button", {
                                                                                                                        type: "button",
                                                                                                                        className: m.btn,
                                                                                                                        disabled: saveBusy,
                                                                                                                        onClick: refreshOAuth,
                                                                                                                        children: t("oauthRefreshBtn")
                                                                                                                }) : null,
                                                                                                                editing && !oauthState.busy && (authed || needsReauth) ? (0, react_jsx_runtime.jsx)("button", {
                                                                                                                        type: "button",
                                                                                                                        className: m.btn,
                                                                                                                        "data-tone": "danger",
                                                                                                                        disabled: saveBusy,
                                                                                                                        onClick: disconnectOAuth,
                                                                                                                        children: t("oauthDisconnectBtn")
                                                                                                                }) : null
                                                                                                        ]
                                                                                                }),
                                                                                                canMigrateOAuth && !oauthState.busy ? (0, react_jsx_runtime.jsxs)("div", {
                                                                                                        className: m.callout,
                                                                                                        children: [
                                                                                                                (0, react_jsx_runtime.jsx)("span", { className: m.hint, children: t("oauthMigrateBanner") }),
                                                                                                                (0, react_jsx_runtime.jsx)("button", {
                                                                                                                        type: "button",
                                                                                                                        className: m.btn,
                                                                                                                        "data-tone": "accent",
                                                                                                                        disabled: migrating || saveBusy,
                                                                                                                        onClick: () => runMigrate("oauth-to-native"),
                                                                                                                        children: migrating ? t("migrating") : t("migrateOAuthToNative")
                                                                                                                })
                                                                                                        ]
                                                                                                }) : null,
                                                                                                oauthState.notice !== null ? (0, react_jsx_runtime.jsx)("div", {
                                                                                                        className: m.alert,
                                                                                                        "data-kind": oauthState.notice.ok ? "info" : "error",
                                                                                                        children: oauthState.notice.text
                                                                                                }) : null,
                                                                                                // 折叠高级 OAuth 参数（Client ID / Scope）
                                                                                                (0, react_jsx_runtime.jsx)("button", {
                                                                                                        type: "button",
                                                                                                        className: m.collapseBtn,
                                                                                                        onClick: () => setOauthAdvOpen((v) => !v),
                                                                                                        children: (oauthAdvOpen ? "▾ " : "▸ ") + t("oauthAdvancedToggle")
                                                                                                }),
                                                                                                oauthAdvOpen ? (0, react_jsx_runtime.jsxs)("div", {
                                                                                                        className: m.grid2,
                                                                                                        children: [
                                                                                                                (0, react_jsx_runtime.jsxs)("div", {
                                                                                                                        className: m.field,
                                                                                                                        children: [
                                                                                                                                (0, react_jsx_runtime.jsx)("label", { className: m.label, children: t("oauthFieldClientId") }),
                                                                                                                                (0, react_jsx_runtime.jsx)("input", { className: m.input, type: "text", placeholder: t("oauthPhClientId"), value: draft.oauthClientId, onChange: (e) => patchDraft({ oauthClientId: e.target.value }) })
                                                                                                                        ]
                                                                                                                }),
                                                                                                                (0, react_jsx_runtime.jsxs)("div", {
                                                                                                                        className: m.field,
                                                                                                                        children: [
                                                                                                                                (0, react_jsx_runtime.jsx)("label", { className: m.label, children: t("oauthFieldScope") }),
                                                                                                                                (0, react_jsx_runtime.jsx)("input", { className: m.input, type: "text", placeholder: t("oauthPhScope"), value: draft.oauthScope, onChange: (e) => patchDraft({ oauthScope: e.target.value }) })
                                                                                                                        ]
                                                                                                                })
                                                                                                        ]
                                                                                                }) : null
                                                                                        ]
                                                                                })
                                                                                : null
                                                                ]
                                                        })
                                                        : (0, react_jsx_runtime.jsxs)("section", {
                                                                className: m.panel,
                                                                children: [
                                                                        (0, react_jsx_runtime.jsx)("h4", { className: m.panelTitle, children: t("secSecretsEnv") }),
                                                                        renderKvEditor("env")
                                                                ]
                                                        }),

                                                // 3. HTTP 自定义请求头（编辑已有自定义头或新建展开后显示，始终结构化）
                                                draft.transport === "streamable-http" && (editing || (draft.headerRows ?? []).length > 0 || advancedOpen)
                                                        ? (0, react_jsx_runtime.jsxs)("section", {
                                                                className: m.panel,
                                                                children: [
                                                                        (0, react_jsx_runtime.jsxs)("div", {
                                                                                className: m.panelHead,
                                                                                children: [
                                                                                        (0, react_jsx_runtime.jsx)("h4", { className: m.panelTitle, children: t("secSecretsHeaders") }),
                                                                                        (0, react_jsx_runtime.jsx)("span", { className: m.hint, children: t("kvAuthManagedHint") })
                                                                                ]
                                                                        }),
                                                                        renderKvEditor("headers")
                                                                ]
                                                        })
                                                        : null,

                                                // 4. 工具加载策略（宿主支持或当前已为 on-demand 时展示）
                                                supportsToolLoading || draft.toolLoading === "on-demand"
                                                        ? (0, react_jsx_runtime.jsxs)("section", {
                                                                className: m.panel,
                                                                children: [
                                                                        (0, react_jsx_runtime.jsx)("h4", { className: m.panelTitle, children: t("secToolLoading") }),
                                                                        (0, react_jsx_runtime.jsxs)("div", {
                                                                                className: m.grid2,
                                                                                children: [
                                                                                        (0, react_jsx_runtime.jsxs)("button", {
                                                                                                type: "button",
                                                                                                className: m.choiceCard,
                                                                                                "data-active": draft.toolLoading !== "on-demand" ? "true" : "false",
                                                                                                onClick: () => patchDraft({ toolLoading: "eager" }),
                                                                                                children: [
                                                                                                        (0, react_jsx_runtime.jsx)("span", { className: m.choiceTitle, children: t("toolLoadingEager") }),
                                                                                                        (0, react_jsx_runtime.jsx)("span", { className: m.choiceDesc, children: t("toolLoadingEagerDesc") })
                                                                                                ]
                                                                                        }),
                                                                                        (0, react_jsx_runtime.jsxs)("button", {
                                                                                                type: "button",
                                                                                                className: m.choiceCard,
                                                                                                "data-active": draft.toolLoading === "on-demand" ? "true" : "false",
                                                                                                onClick: () => patchDraft({ toolLoading: "on-demand" }),
                                                                                                children: [
                                                                                                        (0, react_jsx_runtime.jsx)("span", { className: m.choiceTitle, children: t("toolLoadingOnDemand") }),
                                                                                                        (0, react_jsx_runtime.jsx)("span", { className: m.choiceDesc, children: t("toolLoadingOnDemandDesc") })
                                                                                                ]
                                                                                        })
                                                                                ]
                                                                        }),
                                                                        draft.toolLoading === "on-demand" ? (0, react_jsx_runtime.jsxs)("div", {
                                                                                className: m.field,
                                                                                children: [
                                                                                        (0, react_jsx_runtime.jsx)("label", { className: m.label, children: t("fieldCatalogMaxLength") }),
                                                                                        (0, react_jsx_runtime.jsx)("input", { className: m.input, type: "text", placeholder: "160", value: draft.catalogDescriptionMaxLength, onChange: (e) => patchDraft({ catalogDescriptionMaxLength: e.target.value }) }),
                                                                                        (0, react_jsx_runtime.jsx)("p", { className: m.hint, children: t("hintCatalogMaxLength") })
                                                                                ]
                                                                        }) : null
                                                                ]
                                                        })
                                                        : null,

                                                // 5. 高级设置（默认折叠）
                                                (0, react_jsx_runtime.jsxs)("section", {
                                                        className: m.panel,
                                                        children: [
                                                                (0, react_jsx_runtime.jsx)("button", {
                                                                        type: "button",
                                                                        className: m.collapseBtn,
                                                                        onClick: () => setAdvancedOpen((v) => !v),
                                                                        children: (advancedOpen ? "▾ " : "▸ ") + t("secAdvanced")
                                                                }),
                                                                advancedOpen ? (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, {
                                                                        children: [
                                                                                !isManager ? (0, react_jsx_runtime.jsxs)("div", {
                                                                                        className: m.kvList,
                                                                                        children: [
                                                                                                (0, react_jsx_runtime.jsxs)("label", {
                                                                                                        className: m.checkRow,
                                                                                                        children: [
                                                                                                                (0, react_jsx_runtime.jsx)("input", {
                                                                                                                        type: "checkbox",
                                                                                                                        checked: !!draft.expandTemplates,
                                                                                                                        onChange: (e) => { setExpandTouched(true); patchDraft({ expandTemplates: e.target.checked }); }
                                                                                                                }),
                                                                                                                t("fieldExpandTemplates")
                                                                                                        ]
                                                                                                }),
                                                                                                (0, react_jsx_runtime.jsx)("p", { className: m.hint, children: t("hintExpandTemplates") }),
                                                                                                (0, react_jsx_runtime.jsxs)("label", {
                                                                                                        className: m.checkRow,
                                                                                                        children: [
                                                                                                                (0, react_jsx_runtime.jsx)("input", {
                                                                                                                        type: "checkbox",
                                                                                                                        checked: !!draft.failOnStartup,
                                                                                                                        onChange: (e) => patchDraft({ failOnStartup: e.target.checked })
                                                                                                                }),
                                                                                                                t("fieldFailOnStartup")
                                                                                                        ]
                                                                                                })
                                                                                        ]
                                                                                }) : null,
                                                                                (0, react_jsx_runtime.jsxs)("label", {
                                                                                        className: m.checkRow,
                                                                                        children: [
                                                                                                (0, react_jsx_runtime.jsx)("input", {
                                                                                                        type: "checkbox",
                                                                                                        checked: !!draft.reconnectEnabled,
                                                                                                        onChange: (e) => patchDraft({ reconnectEnabled: e.target.checked })
                                                                                                }),
                                                                                                t("fieldReconnect")
                                                                                        ]
                                                                                }),
                                                                                (0, react_jsx_runtime.jsxs)("div", {
                                                                                        className: m.grid2,
                                                                                        children: [
                                                                                                (0, react_jsx_runtime.jsxs)("div", { className: m.field, children: [(0, react_jsx_runtime.jsx)("label", { className: m.label, children: t("fieldTimeout") }), (0, react_jsx_runtime.jsx)("input", { className: m.input, type: "text", value: draft.timeout, onChange: (e) => patchDraft({ timeout: e.target.value }) })] }),
                                                                                                (0, react_jsx_runtime.jsxs)("div", { className: m.field, children: [(0, react_jsx_runtime.jsx)("label", { className: m.label, children: t("fieldInitialDelay") }), (0, react_jsx_runtime.jsx)("input", { className: m.input, type: "text", value: draft.initialDelay, onChange: (e) => patchDraft({ initialDelay: e.target.value }) })] }),
                                                                                                (0, react_jsx_runtime.jsxs)("div", { className: m.field, children: [(0, react_jsx_runtime.jsx)("label", { className: m.label, children: t("fieldMaxDelay") }), (0, react_jsx_runtime.jsx)("input", { className: m.input, type: "text", value: draft.maxDelay, onChange: (e) => patchDraft({ maxDelay: e.target.value }) })] }),
                                                                                                (0, react_jsx_runtime.jsxs)("div", { className: m.field, children: [(0, react_jsx_runtime.jsx)("label", { className: m.label, children: t("fieldMaxAttempts") }), (0, react_jsx_runtime.jsx)("input", { className: m.input, type: "text", value: draft.maxAttempts, onChange: (e) => patchDraft({ maxAttempts: e.target.value }) })] })
                                                                                        ]
                                                                                })
                                                                        ]
                                                                }) : null
                                                        ]
                                                }),

                                                // 6. 存储信息、迁移与危险区（仅编辑模式展示）
                                                editing ? (0, react_jsx_runtime.jsxs)("section", {
                                                        className: m.panel,
                                                        children: [
                                                                (0, react_jsx_runtime.jsx)("h4", { className: m.panelTitle, children: t("secStorage") }),
                                                                (0, react_jsx_runtime.jsx)("p", {
                                                                        className: m.panelSub,
                                                                        children: selectedServer.source === "manager"
                                                                                ? t("storageManagerDesc")
                                                                                : selectedServer.layer === "home"
                                                                                        ? t("storageHomeDesc")
                                                                                        : t("storageProfileDesc")
                                                                }),
                                                                selectedServer.source !== "manager" && capabilities?.managerWritable === true ? (0, react_jsx_runtime.jsxs)("div", {
                                                                        className: m.callout,
                                                                        children: [
                                                                                (0, react_jsx_runtime.jsxs)("div", {
                                                                                        className: m.calloutText,
                                                                                        children: [
                                                                                                (0, react_jsx_runtime.jsx)("strong", { style: { fontSize: "12.5px" }, children: t("migrateToManagerTitle") }),
                                                                                                (0, react_jsx_runtime.jsx)("span", { className: m.hint, children: t("migrateToManagerDesc") })
                                                                                        ]
                                                                                }),
                                                                                (0, react_jsx_runtime.jsx)("button", {
                                                                                        type: "button",
                                                                                        className: m.btn,
                                                                                        "data-tone": "accent",
                                                                                        disabled: migrating || saveBusy,
                                                                                        onClick: () => runMigrate("to-manager"),
                                                                                        children: migrating ? t("migrating") : t("migrateToManager")
                                                                                })
                                                                        ]
                                                                }) : null
                                                        ]
                                                }) : null,

                                                editing && selectedServer.readOnly !== true ? (0, react_jsx_runtime.jsx)("section", {
                                                        className: m.panel,
                                                        "data-danger": "true",
                                                        children: (0, react_jsx_runtime.jsxs)("div", {
                                                                className: m.dangerRow,
                                                                children: [
                                                                        (0, react_jsx_runtime.jsxs)("div", {
                                                                                className: m.calloutText,
                                                                                children: [
                                                                                        (0, react_jsx_runtime.jsx)("h4", { className: m.panelTitle, children: t("dangerDeleteTitle") }),
                                                                                        (0, react_jsx_runtime.jsx)("p", { className: m.panelSub, children: t("dangerDeleteDesc") })
                                                                                ]
                                                                        }),
                                                                        confirmDelete ? (0, react_jsx_runtime.jsxs)("div", {
                                                                                className: m.alertRow,
                                                                                children: [
                                                                                        (0, react_jsx_runtime.jsx)("button", { type: "button", className: m.btn, disabled: saveBusy, onClick: () => setConfirmDelete(false), children: t("cancel") }),
                                                                                        (0, react_jsx_runtime.jsx)("button", { type: "button", className: m.btn, "data-tone": "danger", disabled: saveBusy, onClick: runDelete, children: t("confirmDelete") })
                                                                                ]
                                                                        }) : (0, react_jsx_runtime.jsx)("button", {
                                                                                type: "button",
                                                                                className: m.btn,
                                                                                "data-tone": "danger",
                                                                                disabled: saveBusy,
                                                                                onClick: runDelete,
                                                                                children: t("delete")
                                                                        })
                                                                ]
                                                        })
                                                }) : null
                                        ]
                                });
                        };

                        // ── 左侧目录行渲染（单行容错，零按钮杂音）────────────────────────
                        const renderSidebarRow = (srv) => {
                                try {
                                        if (!usableServer(srv)) throw new Error("missing serverName");
                                        const key = cardKey(srv);
                                        const isSel = mode === "inspect" && selectedKey === key;
                                        const led = ledStateOf(srv);
                                        const isRO = srv.readOnly === true;
                                        const oauthWarn = srv.runtimeStatus?.state === "waiting-authorization" || srv.oauth?.needsReauth === true;
                                        const hasErr = led === "err";
                                        const rightTag = !srv.enabled
                                                ? { text: t("stateStopped"), tone: void 0 }
                                                : hasErr
                                                        ? { text: t("stateFailed"), tone: "err" }
                                                        : oauthWarn
                                                                ? { text: srv.oauth?.needsReauth ? t("oauthStatusNeedsReauth") : t("oauthWaitingBadge"), tone: "warn" }
                                                                : srv.toolLoading === "on-demand"
                                                                        ? { text: t("toolLoadingBadge"), tone: "accent" }
                                                                        : typeof srv.toolCount === "number" && srv.toolCount > 0
                                                                                ? { text: String(srv.toolCount), tone: void 0 }
                                                                                : null;
                                        const subParts = [
                                                srv.transport === "streamable-http" ? "HTTP" : srv.transport === "stdio" ? "STDIO" : "MCP",
                                                sourceLabelOf(srv)
                                        ];
                                        if (srv.toolLoading === "on-demand" && rightTag?.text !== t("toolLoadingBadge")) subParts.push(t("toolLoadingBadge"));

                                        return (0, react_jsx_runtime.jsxs)("div", {
                                                className: m.row,
                                                "data-selected": isSel ? "true" : void 0,
                                                "data-disabled": srv.enabled !== true ? "true" : void 0,
                                                children: [
                                                        (0, react_jsx_runtime.jsx)("span", { className: m.led, "data-state": led }),
                                                        (0, react_jsx_runtime.jsxs)("button", {
                                                                type: "button",
                                                                className: m.rowMain,
                                                                onClick: () => selectServer(srv),
                                                                children: [
                                                                        (0, react_jsx_runtime.jsxs)("span", {
                                                                                className: m.rowTop,
                                                                                children: [
                                                                                        (0, react_jsx_runtime.jsx)("span", { className: m.rowName, title: srv.serverName, children: srv.serverName }),
                                                                                        rightTag !== null ? (0, react_jsx_runtime.jsx)("span", { className: m.rowTag, "data-tone": rightTag.tone, children: rightTag.text }) : null
                                                                                ]
                                                                        }),
                                                                        (0, react_jsx_runtime.jsx)("span", { className: m.rowSub, children: subParts.join(" · ") })
                                                                ]
                                                        }),
                                                        (0, react_jsx_runtime.jsx)("button", {
                                                                type: "button",
                                                                role: "switch",
                                                                className: c.switch,
                                                                "data-on": srv.enabled ? "true" : void 0,
                                                                "aria-checked": !!srv.enabled,
                                                                "aria-label": (srv.enabled ? t("disable") : t("enable")) + " " + srv.serverName,
                                                                disabled: isRO || srv.disabledExpr === true,
                                                                title: isRO ? t("readOnlyHint") : srv.disabledExpr === true ? t("disabledExprHint") : void 0,
                                                                onClick: (e) => { e.stopPropagation(); void applyToggle(srv); },
                                                                children: (0, react_jsx_runtime.jsx)("span", { className: c.switchThumb })
                                                        })
                                                ]
                                        }, key);
                                } catch {
                                        const label = typeof srv?.serverName === "string" && srv.serverName !== "" ? srv.serverName : t("rowErrorName");
                                        return (0, react_jsx_runtime.jsxs)("div", {
                                                className: m.row,
                                                "data-row-error": "true",
                                                children: [
                                                        (0, react_jsx_runtime.jsx)("span", { className: m.led, "data-state": "err" }),
                                                        (0, react_jsx_runtime.jsxs)("div", {
                                                                className: m.rowMain,
                                                                children: [
                                                                        (0, react_jsx_runtime.jsx)("span", { className: m.rowName, children: label }),
                                                                        (0, react_jsx_runtime.jsx)("span", { className: m.rowSub, children: t("rowErrorHint") })
                                                                ]
                                                        }),
                                                        (0, react_jsx_runtime.jsx)("span", { className: m.rowTag, "data-tone": "err", children: t("rowErrorBadge") })
                                                ]
                                        }, "err-" + label);
                                }
                        };

                        // ── 探针结果展示块（Hero 与新建工作台复用）────────────────────────
                        const probeNode = probeResult !== null ? (0, react_jsx_runtime.jsxs)("div", {
                                className: m.probeBox,
                                "data-ok": probeResult.ok ? "true" : "false",
                                children: [
                                        (0, react_jsx_runtime.jsxs)("div", {
                                                className: m.panelHead,
                                                children: [
                                                        (0, react_jsx_runtime.jsx)("strong", {
                                                                children: probeResult.ok
                                                                        ? t("testOk").replace("{count}", String(probeResult.tools?.length ?? 0))
                                                                        : t("testFailed") + String(probeResult.error ?? "")
                                                        }),
                                                        (0, react_jsx_runtime.jsx)("button", { type: "button", className: m.linkBtn, onClick: () => setProbeResult(null), children: t("close") })
                                                ]
                                        }),
                                        probeResult.ok && Array.isArray(probeResult.tools) && probeResult.tools.length > 0 ? (0, react_jsx_runtime.jsx)("div", {
                                                className: m.probeTools,
                                                children: probeResult.tools.map((tool, i) => (0, react_jsx_runtime.jsx)("span", { className: m.probeToolChip, children: tool.name }, String(tool.name ?? i)))
                                        }) : null
                                ]
                        }) : null;

                        // ── 右侧内容：1) 新建工作台 ────────────────────────────────────
                        const renderCreateWorkspace = () => {
                                const shouldOAuthSubmit = draft.transport === "streamable-http" && draft.authMode === "oauth";
                                const applyJsonImport = () => {
                                        setJsonError(null);
                                        try {
                                                const parsed = parseImportedMcpJson(jsonInput);
                                                if (parsed.length > 1 && jsonCandidates === null) {
                                                        setJsonCandidates(parsed);
                                                        setJsonPickedIndex(0);
                                                        return;
                                                }
                                                const chosen = (jsonCandidates ?? parsed)[jsonPickedIndex] ?? parsed[0];
                                                const next = { ...createEmptyDraft(defaultTarget), ...chosen.draft };
                                                setDraft(next);
                                                setCreateInputMode("form");
                                                setJsonCandidates(null);
                                                setSaveNotice({ ok: true, text: t("jsonApplied").replace("{name}", chosen.name) });
                                        } catch (err: any) {
                                                const msg = String(err?.message ?? err);
                                                if (msg === "EMPTY") setJsonError(t("jsonEmpty"));
                                                else if (msg === "NO_SERVER") setJsonError(t("jsonNoServer"));
                                                else setJsonError(t("jsonInvalid") + msg);
                                        }
                                };

                                return (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, {
                                        children: [
                                                (0, react_jsx_runtime.jsxs)("div", {
                                                        className: m.hero,
                                                        children: [
                                                                (0, react_jsx_runtime.jsxs)("div", {
                                                                        className: m.heroTop,
                                                                        children: [
                                                                                (0, react_jsx_runtime.jsxs)("div", {
                                                                                        className: m.heroTitleWrap,
                                                                                        children: [
                                                                                                (0, react_jsx_runtime.jsx)("h2", { className: m.heroTitle, children: t("createTitle") }),
                                                                                                capabilities?.managerWritable === true
                                                                                                        ? (0, react_jsx_runtime.jsx)("span", { className: m.pill, "data-tone": "accent", children: t("createManagedBadge") })
                                                                                                        : capabilities !== null && capabilities.managerWritable === false
                                                                                                                ? (0, react_jsx_runtime.jsx)("span", { className: m.pill, children: t("createLegacyFallbackBadge") })
                                                                                                                : null
                                                                                        ]
                                                                                }),
                                                                                (0, react_jsx_runtime.jsxs)("div", {
                                                                                        className: m.seg,
                                                                                        children: [
                                                                                                (0, react_jsx_runtime.jsx)("button", { type: "button", className: m.segBtn, "data-active": createInputMode === "form" ? "true" : "false", onClick: () => setCreateInputMode("form"), children: t("createModeForm") }),
                                                                                                (0, react_jsx_runtime.jsx)("button", { type: "button", className: m.segBtn, "data-active": createInputMode === "json" ? "true" : "false", onClick: () => setCreateInputMode("json"), children: t("createModeJson") })
                                                                                        ]
                                                                                })
                                                                        ]
                                                                }),
                                                                probeNode,
                                                                saveNotice !== null ? (0, react_jsx_runtime.jsx)("div", { className: m.alert, "data-kind": saveNotice.ok ? "ok" : "error", children: saveNotice.text }) : null
                                                        ]
                                                }),
                                                (0, react_jsx_runtime.jsx)("div", {
                                                        className: m.wsScroll,
                                                        children: createInputMode === "json"
                                                                ? (0, react_jsx_runtime.jsxs)("div", {
                                                                        className: m.wsInner,
                                                                        children: [
                                                                                (0, react_jsx_runtime.jsxs)("section", {
                                                                                        className: m.panel,
                                                                                        children: [
                                                                                                (0, react_jsx_runtime.jsx)("p", { className: m.panelSub, children: t("jsonLead") }),
                                                                                                (0, react_jsx_runtime.jsx)("textarea", {
                                                                                                        className: m.textarea,
                                                                                                        style: { minHeight: "240px" },
                                                                                                        placeholder: t("jsonPlaceholder"),
                                                                                                        value: jsonInput,
                                                                                                        onChange: (e) => { setJsonInput(e.target.value); setJsonCandidates(null); setJsonError(null); }
                                                                                                }),
                                                                                                jsonCandidates !== null && jsonCandidates.length > 1 ? (0, react_jsx_runtime.jsxs)("div", {
                                                                                                        className: m.field,
                                                                                                        children: [
                                                                                                                (0, react_jsx_runtime.jsx)("label", { className: m.label, children: t("jsonPickServer") }),
                                                                                                                (0, react_jsx_runtime.jsx)("div", {
                                                                                                                        className: m.alertRow,
                                                                                                                        children: jsonCandidates.map((cand, idx) => (0, react_jsx_runtime.jsx)("button", {
                                                                                                                                type: "button",
                                                                                                                                className: m.groupChip,
                                                                                                                                "data-active": jsonPickedIndex === idx ? "true" : "false",
                                                                                                                                onClick: () => setJsonPickedIndex(idx),
                                                                                                                                children: cand.name
                                                                                                                        }, cand.name + "-" + idx))
                                                                                                                })
                                                                                                        ]
                                                                                                }) : null,
                                                                                                jsonError !== null ? (0, react_jsx_runtime.jsx)("div", { className: m.alert, "data-kind": "error", children: jsonError }) : null,
                                                                                                (0, react_jsx_runtime.jsx)("div", {
                                                                                                        className: m.alertRow,
                                                                                                        children: (0, react_jsx_runtime.jsx)("button", { type: "button", className: m.primaryBtn, onClick: applyJsonImport, children: t("jsonApply") })
                                                                                                })
                                                                                        ]
                                                                                })
                                                                        ]
                                                                })
                                                                : renderConfigSections(true)
                                                }),
                                                createInputMode === "form" ? (0, react_jsx_runtime.jsxs)("div", {
                                                        className: m.stickyBar,
                                                        children: [
                                                                (0, react_jsx_runtime.jsx)("div", {
                                                                        className: m.stickyLeft,
                                                                        children: (0, react_jsx_runtime.jsx)("button", {
                                                                                type: "button",
                                                                                className: m.btn,
                                                                                disabled: testing || saveBusy || nameIssue !== null,
                                                                                onClick: () => runProbe(true),
                                                                                children: testing ? t("testing") : t("test")
                                                                        })
                                                                }),
                                                                (0, react_jsx_runtime.jsxs)("div", {
                                                                        className: m.stickyActions,
                                                                        children: [
                                                                                servers.length > 0 ? (0, react_jsx_runtime.jsx)("button", {
                                                                                        type: "button",
                                                                                        className: m.btn,
                                                                                        disabled: saveBusy || oauthState.busy,
                                                                                        onClick: () => {
                                                                                                if (oauthState.busy) void abortActiveOAuth();
                                                                                                setMode("inspect");
                                                                                                if (servers[0] && usableServer(servers[0])) selectServer(servers[0]);
                                                                                        },
                                                                                        children: t("cancel")
                                                                                }) : null,
                                                                                shouldOAuthSubmit ? (0, react_jsx_runtime.jsx)("button", {
                                                                                        type: "button",
                                                                                        className: m.btn,
                                                                                        disabled: saveBusy || oauthState.busy || nameIssue !== null,
                                                                                        onClick: () => { void commitSave(); },
                                                                                        children: t("createOnly")
                                                                                }) : null,
                                                                                (0, react_jsx_runtime.jsx)("button", {
                                                                                        type: "button",
                                                                                        className: m.primaryBtn,
                                                                                        disabled: saveBusy || oauthState.busy || nameIssue !== null,
                                                                                        onClick: () => { if (shouldOAuthSubmit) void startOAuthFlow(true); else void commitSave(); },
                                                                                        children: saveBusy ? t("creating") : (shouldOAuthSubmit ? t("createAndOAuth") : t("createSubmit"))
                                                                                })
                                                                        ]
                                                                })
                                                        ]
                                                }) : null
                                        ]
                                });
                        };

                        // ── 右侧内容：2) 选中服务器工作区（配置 / 工具权限 / YAML 配置）────
                        const renderInspectWorkspace = (srv) => {
                                const isRO = srv.readOnly === true;
                                const ep = endpointOf(srv);
                                const led = ledStateOf(srv);
                                const waitingAuth = srv.runtimeStatus?.state === "waiting-authorization";
                                const oauthWarn = waitingAuth || srv.oauth?.needsReauth === true || (srv.oauth?.expired === true && srv.oauth?.canRefresh !== true);
                                const isNativeOAuth = srv.oauth?.mode === "native" || srv.oauthConfig !== undefined;
                                const hasAuthHeader = Array.isArray(srv.headerKeys) && srv.headerKeys.some((k) => String(k).toLowerCase() === "authorization");
                                const prefix = "mcp__" + srv.serverName + "__";
                                const filteredToolCount = toolDenyList.reduce((sum, name) => sum + (typeof name === "string" && name.startsWith(prefix) ? 1 : 0), 0);
                                const totalTools = srv.toolCount ?? 0;
                                const toolsTabBadge = srv.toolLoading === "on-demand"
                                        ? t("toolLoadingBadge")
                                        : totalTools > 0
                                                ? (filteredToolCount > 0 ? Math.max(0, totalTools - filteredToolCount) + "/" + totalTools : String(totalTools))
                                                : null;

                                const renderReadOnlyOverview = () => (0, react_jsx_runtime.jsxs)("div", {
                                        className: m.wsInner,
                                        children: [
                                                (0, react_jsx_runtime.jsxs)("section", {
                                                        className: m.panel,
                                                        children: [
                                                                (0, react_jsx_runtime.jsx)("h4", { className: m.panelTitle, children: t("readOnlyTitle") }),
                                                                (0, react_jsx_runtime.jsx)("p", { className: m.panelSub, children: t("readOnlyHint") }),
                                                                (0, react_jsx_runtime.jsxs)("div", {
                                                                        className: m.kvGrid,
                                                                        children: [
                                                                                (0, react_jsx_runtime.jsx)("span", { className: m.kvGridLabel, children: t("overviewSource") }),
                                                                                (0, react_jsx_runtime.jsx)("span", { children: t("sourcePlugin") }),
                                                                                (0, react_jsx_runtime.jsx)("span", { className: m.kvGridLabel, children: t("overviewTransport") }),
                                                                                (0, react_jsx_runtime.jsx)("span", { children: srv.transport === "streamable-http" ? "HTTP" : srv.transport === "stdio" ? "STDIO" : "MCP" }),
                                                                                (0, react_jsx_runtime.jsx)("span", { className: m.kvGridLabel, children: t("overviewStatus") }),
                                                                                (0, react_jsx_runtime.jsx)("span", { children: stateLabel(srv) }),
                                                                                (0, react_jsx_runtime.jsx)("span", { className: m.kvGridLabel, children: t("overviewToolMode") }),
                                                                                (0, react_jsx_runtime.jsx)("span", { children: srv.toolLoading === "on-demand" ? t("toolLoadingOnDemand") : t("toolLoadingEager") }),
                                                                                (0, react_jsx_runtime.jsx)("span", { className: m.kvGridLabel, children: t("overviewTools") }),
                                                                                (0, react_jsx_runtime.jsx)("span", { children: t("toolCount").replace("{count}", String(totalTools)) })
                                                                        ]
                                                                }),
                                                                (0, react_jsx_runtime.jsx)("div", {
                                                                        children: (0, react_jsx_runtime.jsx)("button", { type: "button", className: m.btn, "data-tone": "accent", onClick: () => setActiveTab("tools"), children: t("overviewGoTools") })
                                                                })
                                                        ]
                                                })
                                        ]
                                });

                                const renderToolsTab = () => {
                                        const panel = toolsPanel;
                                        if (panel === null || panel.loading) {
                                                return (0, react_jsx_runtime.jsx)("div", { className: m.wsInner, children: (0, react_jsx_runtime.jsx)("p", { className: m.panelSub, children: t("toolsLoading") }) });
                                        }
                                        if (panel.error !== undefined) {
                                                return (0, react_jsx_runtime.jsx)("div", { className: m.wsInner, children: (0, react_jsx_runtime.jsx)("div", { className: m.alert, "data-kind": "error", children: panel.error }) });
                                        }
                                        const rows = panel.tools ?? [];
                                        const q = toolsFilter.trim().toLocaleLowerCase();
                                        const visibleRows = q === ""
                                                ? rows
                                                : rows.filter((tool) => String(tool.name).toLocaleLowerCase().includes(q) || String(tool.description ?? "").toLocaleLowerCase().includes(q));
                                        const scope = panel.scopeKind ?? "global";
                                        const scopeHint = scope === "workspace"
                                                ? (panel.scopeWs ? t("toolScopeWorkspaceHint").replace("{ws}", panel.scopeWs) : t("toolScopeNoWorkspace"))
                                                : scope === "session"
                                                        ? (activeSessionId ? t("toolScopeSessionHint") : t("toolScopeNoSession"))
                                                        : scope === "subagent"
                                                                ? t("toolScopeSubagentHint")
                                                                : t("toolScopeGlobalHint");
                                        const visibleEnabledCount = rows.reduce((sum, tool) => sum + (panel.disabled?.has?.(tool.name) ? 0 : 1), 0);
                                        const disabledCount = rows.length - visibleEnabledCount;

                                        const setScope = (nextScope) => setToolsPanel((prev) => prev === null ? null : { ...prev, scopeKind: nextScope, notice: null, disabled: computeToolDisabledSet(prev, nextScope, prev.scopeWs) });
                                        const setWs = (nextWs) => setToolsPanel((prev) => prev === null ? null : { ...prev, scopeWs: nextWs, notice: null, disabled: computeToolDisabledSet(prev, "workspace", nextWs) });
                                        const toggleOne = (name) => setToolsPanel((prev) => {
                                                if (prev === null) return null;
                                                const next = new Set(prev.disabled);
                                                if (next.has(name)) next.delete(name);
                                                else next.add(name);
                                                return { ...prev, disabled: next, notice: null };
                                        });
                                        const setVisibleAll = (allow) => setToolsPanel((prev) => {
                                                if (prev === null) return null;
                                                const next = new Set(prev.disabled);
                                                for (const tool of visibleRows) {
                                                        if (allow) next.delete(tool.name);
                                                        else next.add(tool.name);
                                                }
                                                return { ...prev, disabled: next, notice: null };
                                        });

                                        return (0, react_jsx_runtime.jsxs)("div", {
                                                className: m.wsInner,
                                                children: [
                                                        panel.toolLoading === "on-demand" ? (0, react_jsx_runtime.jsx)("div", {
                                                                className: m.alert,
                                                                "data-kind": "info",
                                                                children: t("toolsOnDemandBanner").replace("{loader}", panel.loaderToolName ?? ("mcp__" + srv.serverName + "__load_tools")).replace("{server}", srv.serverName)
                                                        }) : null,
                                                        panel.notice !== null && panel.notice !== undefined ? (0, react_jsx_runtime.jsx)("div", {
                                                                className: m.alert,
                                                                "data-kind": panel.notice.ok ? "ok" : "error",
                                                                children: panel.notice.text
                                                        }) : null,
                                                        (0, react_jsx_runtime.jsxs)("div", {
                                                                className: m.scopeBar,
                                                                children: [
                                                                        ["global", "workspace", "session", "subagent"].map((k) => (0, react_jsx_runtime.jsx)("button", {
                                                                                type: "button",
                                                                                className: m.scopeTab,
                                                                                "data-active": scope === k ? "true" : void 0,
                                                                                onClick: () => setScope(k),
                                                                                children: t(k === "global" ? "toolScopeGlobal" : k === "workspace" ? "toolScopeWorkspace" : k === "session" ? "toolScopeSession" : "toolScopeSubagent")
                                                                        }, k)),
                                                                        scope === "workspace" && workspaceChoices.length > 0 ? (0, react_jsx_runtime.jsx)("select", {
                                                                                className: c.select,
                                                                                style: { width: "auto", height: "28px", fontSize: "12px" },
                                                                                value: panel.scopeWs ?? "",
                                                                                onChange: (e) => setWs(e.currentTarget.value),
                                                                                children: workspaceChoices.map((ws) => (0, react_jsx_runtime.jsx)("option", { value: ws.path, children: ws.label }, ws.path))
                                                                        }) : null,
                                                                        rows.length > 0 ? (0, react_jsx_runtime.jsx)("span", {
                                                                                className: m.pill,
                                                                                style: { marginLeft: "auto" },
                                                                                children: srv.enabled === true
                                                                                        ? t("toolsVisibilitySummary").replace("{visible}", String(visibleEnabledCount)).replace("{total}", String(rows.length)).replace("{disabled}", String(disabledCount))
                                                                                        : t("toolsVisibilityStopped").replace("{disabled}", String(disabledCount))
                                                                        }) : null
                                                                ]
                                                        }),
                                                        (0, react_jsx_runtime.jsx)("p", { className: m.hint, children: scopeHint }),
                                                        rows.length === 0
                                                                ? (0, react_jsx_runtime.jsx)("div", { className: m.panel, children: (0, react_jsx_runtime.jsx)("p", { className: m.panelSub, children: panel.connected === false ? t("toolsDisconnected") : t("toolsEmpty") }) })
                                                                : (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, {
                                                                        children: [
                                                                                (0, react_jsx_runtime.jsxs)("div", {
                                                                                        className: m.toolsToolbar,
                                                                                        children: [
                                                                                                (0, react_jsx_runtime.jsx)("input", {
                                                                                                        className: m.input,
                                                                                                        type: "search",
                                                                                                        "data-role": "tool-search",
                                                                                                        style: { flex: "1", minWidth: "180px" },
                                                                                                        placeholder: t("toolsSearchPlaceholder"),
                                                                                                        value: toolsFilter,
                                                                                                        onChange: (e) => setToolsFilter(e.target.value)
                                                                                                }),
                                                                                                (0, react_jsx_runtime.jsx)("button", { type: "button", className: m.btn, disabled: toolsBusy || visibleRows.length === 0, onClick: () => setVisibleAll(true), children: t("toolsSelectAll") }),
                                                                                                (0, react_jsx_runtime.jsx)("button", { type: "button", className: m.btn, disabled: toolsBusy || visibleRows.length === 0, onClick: () => setVisibleAll(false), children: t("toolsSelectNone") })
                                                                                        ]
                                                                                }),
                                                                                (0, react_jsx_runtime.jsx)("div", {
                                                                                        className: m.toolsList,
                                                                                        children: visibleRows.length === 0
                                                                                                ? (0, react_jsx_runtime.jsx)("p", { className: m.sideEmpty, children: t("toolsNoMatch") })
                                                                                                : visibleRows.map((tool) => {
                                                                                                        const desc = typeof tool.description === "string" ? tool.description.trim() : "";
                                                                                                        const shortName = shortToolNameOf(srv.serverName, tool.name);
                                                                                                        const inherited = scope !== "global" && panel.globalDeny?.has?.(tool.name);
                                                                                                        return (0, react_jsx_runtime.jsxs)("label", {
                                                                                                                className: m.toolRow,
                                                                                                                children: [
                                                                                                                        (0, react_jsx_runtime.jsx)("input", { type: "checkbox", checked: !panel.disabled?.has?.(tool.name), onChange: () => toggleOne(tool.name) }),
                                                                                                                        (0, react_jsx_runtime.jsxs)("div", {
                                                                                                                                className: m.toolInfo,
                                                                                                                                children: [
                                                                                                                                        (0, react_jsx_runtime.jsxs)("div", {
                                                                                                                                                className: m.toolHead,
                                                                                                                                                children: [
                                                                                                                                                        (0, react_jsx_runtime.jsx)("span", { className: m.toolShort, children: shortName }),
                                                                                                                                                        shortName !== tool.name ? (0, react_jsx_runtime.jsx)("span", { className: m.toolName, children: tool.name }) : null,
                                                                                                                                                        inherited ? (0, react_jsx_runtime.jsx)("span", { className: m.pill, "data-tone": "warn", children: t("toolScopeInheritedBlocked") }) : null
                                                                                                                                                ]
                                                                                                                                        }),
                                                                                                                                        desc !== "" ? (0, react_jsx_runtime.jsx)("span", { className: m.toolDesc, children: desc }) : null
                                                                                                                                ]
                                                                                                                        })
                                                                                                                ]
                                                                                                        }, tool.name);
                                                                                                })
                                                                                })
                                                                        ]
                                                                })
                                                ]
                                        });
                                };

                                const renderYamlTab = () => (0, react_jsx_runtime.jsxs)("div", {
                                        className: m.wsInner,
                                        children: [
                                                (0, react_jsx_runtime.jsxs)("section", {
                                                        className: m.panel,
                                                        children: [
                                                                (0, react_jsx_runtime.jsx)("p", { className: m.panelSub, children: srv.source === "manager" ? t("yamlLeadManager") : t("yamlLeadClient") }),
                                                                yamlState.loading
                                                                        ? (0, react_jsx_runtime.jsx)("p", { className: m.hint, children: t("yamlLoading") })
                                                                        : (0, react_jsx_runtime.jsx)("textarea", {
                                                                                className: m.yamlEditor,
                                                                                "data-role": "yaml-editor",
                                                                                spellCheck: false,
                                                                                value: yamlState.text,
                                                                                onChange: (e) => setYamlState((prev) => ({ ...prev, text: e.target.value, error: null, notice: null }))
                                                                        }),
                                                                yamlState.error !== null ? (0, react_jsx_runtime.jsx)("div", { className: m.alert, "data-kind": "error", children: yamlState.error }) : null,
                                                                yamlState.notice !== null ? (0, react_jsx_runtime.jsx)("div", { className: m.alert, "data-kind": yamlState.notice.ok ? "ok" : "error", children: yamlState.notice.text }) : null
                                                        ]
                                                })
                                        ]
                                });

                                const yamlDirty = yamlState.text !== yamlState.baseline;
                                const toolsSaveDisabled = toolsBusy || toolsPanel === null || toolsPanel.loading || (toolsPanel.tools ?? []).length === 0 || (toolsPanel.scopeKind === "workspace" && !toolsPanel.scopeWs) || (toolsPanel.scopeKind === "session" && !activeSessionId);

                                return (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, {
                                        children: [
                                                (0, react_jsx_runtime.jsxs)("div", {
                                                        className: m.hero,
                                                        children: [
                                                                (0, react_jsx_runtime.jsxs)("div", {
                                                                        className: m.heroTop,
                                                                        children: [
                                                                                (0, react_jsx_runtime.jsxs)("div", {
                                                                                        className: m.heroTitleWrap,
                                                                                        children: [
                                                                                                (0, react_jsx_runtime.jsx)("span", { className: m.led, "data-state": led }),
                                                                                                (0, react_jsx_runtime.jsx)("h2", { className: m.heroTitle, title: srv.serverName, children: srv.serverName }),
                                                                                                (0, react_jsx_runtime.jsxs)("span", {
                                                                                                        className: m.pills,
                                                                                                        children: [
                                                                                                                (0, react_jsx_runtime.jsx)("span", { className: m.pill, children: srv.transport === "streamable-http" ? "HTTP" : srv.transport === "stdio" ? "STDIO" : "MCP" }),
                                                                                                                (0, react_jsx_runtime.jsx)("span", { className: m.pill, "data-tone": srv.source === "manager" && !isRO ? "accent" : void 0, children: sourceLabelOf(srv) }),
                                                                                                                srv.toolLoading === "on-demand" ? (0, react_jsx_runtime.jsx)("span", { className: m.pill, "data-tone": "accent", children: t("toolLoadingBadge") }) : null,
                                                                                                                srv.disabledExpr === true ? (0, react_jsx_runtime.jsx)("span", { className: m.pill, "data-tone": "warn", title: t("disabledExprHint"), children: t("disabledExprBadge") }) : null,
                                                                                                                srv.transport === "streamable-http" && oauthWarn
                                                                                                                        ? (0, react_jsx_runtime.jsx)("button", {
                                                                                                                                type: "button",
                                                                                                                                className: m.pill + " " + m.pillBtn,
                                                                                                                                "data-tone": "warn",
                                                                                                                                onClick: () => setActiveTab("configure"),
                                                                                                                                children: srv.oauth?.needsReauth ? t("oauthStatusNeedsReauth") : waitingAuth ? t("oauthWaitingBadge") : t("oauthStatusExpired")
                                                                                                                        })
                                                                                                                        : srv.transport === "streamable-http" && isNativeOAuth && srv.oauth?.connected === true
                                                                                                                                ? (0, react_jsx_runtime.jsx)("span", { className: m.pill, "data-tone": "ok", children: t("oauthNativeBadge") })
                                                                                                                                : srv.transport === "streamable-http" && (hasAuthHeader || srv.oauth?.connected === true)
                                                                                                                                        ? (0, react_jsx_runtime.jsx)("span", { className: m.pill, "data-tone": "ok", children: t("authBadge") })
                                                                                                                                        : null
                                                                                                        ]
                                                                                                })
                                                                                        ]
                                                                                }),
                                                                                (0, react_jsx_runtime.jsxs)("div", {
                                                                                        className: m.heroActions,
                                                                                        children: [
                                                                                                (0, react_jsx_runtime.jsx)("button", { type: "button", className: m.btn, disabled: testing, onClick: () => runProbe(false), children: testing ? t("testing") : t("test") }),
                                                                                                srv.source === "manager" && srv.enabled && typeof restartMcp === "function" ? (0, react_jsx_runtime.jsx)("button", { type: "button", className: m.btn, disabled: restarting, onClick: runRestart, children: restarting ? t("restarting") : t("restart") }) : null,
                                                                                                (0, react_jsx_runtime.jsx)("button", {
                                                                                                        type: "button",
                                                                                                        role: "switch",
                                                                                                        className: c.switch,
                                                                                                        "data-on": srv.enabled ? "true" : void 0,
                                                                                                        "aria-checked": !!srv.enabled,
                                                                                                        "aria-label": srv.enabled ? t("disable") : t("enable"),
                                                                                                        disabled: isRO || srv.disabledExpr === true,
                                                                                                        title: isRO ? t("readOnlyHint") : srv.disabledExpr === true ? t("disabledExprHint") : void 0,
                                                                                                        onClick: () => { void applyToggle(srv); },
                                                                                                        children: (0, react_jsx_runtime.jsx)("span", { className: c.switchThumb })
                                                                                                })
                                                                                        ]
                                                                                })
                                                                        ]
                                                                }),
                                                                (0, react_jsx_runtime.jsxs)("div", {
                                                                        className: m.heroMeta,
                                                                        children: [
                                                                                (0, react_jsx_runtime.jsx)("span", { children: stateLabel(srv) }),
                                                                                ep !== "" ? (0, react_jsx_runtime.jsx)("span", { className: m.endpoint, title: ep, children: ep }) : null
                                                                        ]
                                                                }),
                                                                probeNode,
                                                                saveNotice !== null && activeTab === "configure" ? (0, react_jsx_runtime.jsx)("div", { className: m.alert, "data-kind": saveNotice.ok ? "ok" : "error", children: saveNotice.text }) : null
                                                        ]
                                                }),
                                                // 子页签：配置（只读为概览）| 工具权限 | YAML 配置
                                                (0, react_jsx_runtime.jsxs)("div", {
                                                        className: m.subTabs,
                                                        role: "tablist",
                                                        children: [
                                                                (0, react_jsx_runtime.jsx)("button", {
                                                                        type: "button",
                                                                        className: m.subTab,
                                                                        "data-tab-id": "configure",
                                                                        "data-active": activeTab === "configure" ? "true" : "false",
                                                                        onClick: () => setActiveTab("configure"),
                                                                        children: isRO ? t("tabOverview") : t("tabConfigure")
                                                                }),
                                                                (0, react_jsx_runtime.jsxs)("button", {
                                                                        type: "button",
                                                                        className: m.subTab,
                                                                        "data-tab-id": "tools",
                                                                        "data-active": activeTab === "tools" ? "true" : "false",
                                                                        onClick: () => setActiveTab("tools"),
                                                                        children: [
                                                                                t("tabTools"),
                                                                                toolsTabBadge !== null ? (0, react_jsx_runtime.jsx)("span", { className: m.subTabCount, children: toolsTabBadge }) : null
                                                                        ]
                                                                }),
                                                                !isRO ? (0, react_jsx_runtime.jsx)("button", {
                                                                        type: "button",
                                                                        className: m.subTab,
                                                                        "data-tab-id": "yaml",
                                                                        "data-active": activeTab === "yaml" ? "true" : "false",
                                                                        onClick: () => setActiveTab("yaml"),
                                                                        children: t("tabYaml")
                                                                }) : null
                                                        ]
                                                }),
                                                (0, react_jsx_runtime.jsx)("div", {
                                                        className: m.wsScroll,
                                                        children: activeTab === "tools"
                                                                ? renderToolsTab()
                                                                : activeTab === "yaml" && !isRO
                                                                        ? renderYamlTab()
                                                                        : isRO
                                                                                ? renderReadOnlyOverview()
                                                                                : renderConfigSections(false)
                                                }),
                                                // 吸底操作条：配置页有修改时出现 / 工具页固定出现 / YAML 页有修改或随时保存
                                                activeTab === "configure" && !isRO && isDirty ? (0, react_jsx_runtime.jsxs)("div", {
                                                        className: m.stickyBar,
                                                        children: [
                                                                (0, react_jsx_runtime.jsx)("span", { className: m.stickyLeft, children: t("unsavedChanges") }),
                                                                (0, react_jsx_runtime.jsxs)("div", {
                                                                        className: m.stickyActions,
                                                                        children: [
                                                                                (0, react_jsx_runtime.jsx)("button", { type: "button", className: m.btn, disabled: saveBusy, onClick: () => hydrateDraftForServer(srv), children: t("revert") }),
                                                                                (0, react_jsx_runtime.jsx)("button", { type: "button", className: m.primaryBtn, disabled: saveBusy || nameIssue !== null, onClick: () => { void commitSave(); }, children: saveBusy ? t("saving") : t("save") })
                                                                        ]
                                                                })
                                                        ]
                                                }) : null,
                                                activeTab === "tools" && toolsPanel !== null && !toolsPanel.loading && (toolsPanel.tools ?? []).length > 0 ? (0, react_jsx_runtime.jsxs)("div", {
                                                        className: m.stickyBar,
                                                        children: [
                                                                (0, react_jsx_runtime.jsx)("span", { className: m.stickyLeft, children: t("toolScopeLabel") + ": " + t(toolsPanel.scopeKind === "workspace" ? "toolScopeWorkspace" : toolsPanel.scopeKind === "session" ? "toolScopeSession" : toolsPanel.scopeKind === "subagent" ? "toolScopeSubagent" : "toolScopeGlobal") }),
                                                                (0, react_jsx_runtime.jsx)("div", {
                                                                        className: m.stickyActions,
                                                                        children: (0, react_jsx_runtime.jsx)("button", { type: "button", className: m.primaryBtn, disabled: toolsSaveDisabled, onClick: saveTools, children: toolsBusy ? t("toolsSaving") : t("toolsSave") })
                                                                })
                                                        ]
                                                }) : null,
                                                activeTab === "yaml" && !isRO ? (0, react_jsx_runtime.jsxs)("div", {
                                                        className: m.stickyBar,
                                                        children: [
                                                                (0, react_jsx_runtime.jsx)("div", {
                                                                        className: m.stickyLeft,
                                                                        children: (0, react_jsx_runtime.jsx)("button", { type: "button", className: m.btn, disabled: yamlState.loading || yamlState.busy, onClick: () => { void loadYamlForServer(srv); }, children: t("yamlReload") })
                                                                }),
                                                                (0, react_jsx_runtime.jsxs)("div", {
                                                                        className: m.stickyActions,
                                                                        children: [
                                                                                yamlDirty ? (0, react_jsx_runtime.jsx)("button", { type: "button", className: m.btn, disabled: yamlState.busy, onClick: () => setYamlState((prev) => ({ ...prev, text: prev.baseline, error: null })), children: t("revert") }) : null,
                                                                                (0, react_jsx_runtime.jsx)("button", { type: "button", className: m.primaryBtn, disabled: yamlState.loading || yamlState.busy || !yamlDirty, onClick: saveYaml, children: yamlState.busy ? t("saving") : t("yamlSave") })
                                                                        ]
                                                                })
                                                        ]
                                                }) : null
                                        ]
                                });
                        };

                        // ── 右侧内容：3) 空态与未选中提示 ─────────────────────────────
                        const renderEmptyWorkspace = () => (0, react_jsx_runtime.jsxs)("div", {
                                className: m.emptyCanvas,
                                children: [
                                        (0, react_jsx_runtime.jsx)("span", { className: m.emptyIcon, children: mcpSvg(24, MCP_ICONS.plug) }),
                                        (0, react_jsx_runtime.jsx)("h3", { className: m.emptyTitle, children: servers.length === 0 ? t("emptyTitle") : t("selectPromptTitle") }),
                                        (0, react_jsx_runtime.jsx)("p", { className: m.emptyDesc, children: servers.length === 0 ? t("emptyDesc") : t("selectPromptDesc") }),
                                        (0, react_jsx_runtime.jsxs)("div", {
                                                className: m.alertRow,
                                                children: [
                                                        (0, react_jsx_runtime.jsx)("button", { type: "button", className: m.primaryBtn, onClick: enterCreateMode, children: servers.length === 0 ? t("addFirst") : t("add") }),
                                                        (0, react_jsx_runtime.jsx)("button", { type: "button", className: m.btn, onClick: () => setDocOpen(true), children: t("docButton") })
                                                ]
                                        })
                                ]
                        });

                        // ── 左侧目录栏 ────────────────────────────────────────────────
                        const sidebarNode = (0, react_jsx_runtime.jsxs)("aside", {
                                className: m.sidebar,
                                children: [
                                        (0, react_jsx_runtime.jsxs)("div", {
                                                className: m.sideTop,
                                                children: [
                                                        (0, react_jsx_runtime.jsxs)("button", {
                                                                type: "button",
                                                                className: m.primaryBtn + " " + m.addBtn,
                                                                onClick: enterCreateMode,
                                                                children: [mcpSvg(15, MCP_ICONS.plus), t("add")]
                                                        }),
                                                        (0, react_jsx_runtime.jsx)("button", {
                                                                type: "button",
                                                                className: m.sideIconBtn,
                                                                "aria-label": t("refresh"),
                                                                title: t("refresh"),
                                                                onClick: () => { reloadNow().catch(() => refresh()); },
                                                                children: mcpSvg(15, MCP_ICONS.refresh)
                                                        }),
                                                        (0, react_jsx_runtime.jsx)("button", {
                                                                type: "button",
                                                                className: m.sideIconBtn,
                                                                "aria-label": t("docButton"),
                                                                "aria-expanded": docOpen,
                                                                "data-active": docOpen ? "true" : void 0,
                                                                title: t("docButton"),
                                                                onClick: () => setDocOpen((v) => !v),
                                                                children: mcpSvg(15, MCP_ICONS.help)
                                                        })
                                                ]
                                        }),
                                        (0, react_jsx_runtime.jsxs)("div", {
                                                className: m.sideSearch,
                                                children: [
                                                        (0, react_jsx_runtime.jsx)("span", { className: m.sideSearchIcon, children: hostIcon(primitiveIcon("IconSearchOutlineRegular"), 14, ICON_PATHS.skill) }),
                                                        (0, react_jsx_runtime.jsx)("input", {
                                                                className: m.sideSearchInput,
                                                                type: "search",
                                                                "data-role": "mcp-search",
                                                                placeholder: t("searchPlaceholder"),
                                                                value: mcpFilter,
                                                                onChange: (e) => setMcpFilter(e.target.value)
                                                        }),
                                                        mcpFilter !== "" ? (0, react_jsx_runtime.jsx)("button", {
                                                                type: "button",
                                                                className: m.sideSearchClear,
                                                                "aria-label": t("clearSearch"),
                                                                onClick: () => setMcpFilter(""),
                                                                children: "×"
                                                        }) : null
                                                ]
                                        }),
                                        typeof saveMcpGroup === "function" ? (0, react_jsx_runtime.jsxs)("div", {
                                                className: m.sideGroups,
                                                children: [
                                                        (0, react_jsx_runtime.jsxs)("button", {
                                                                type: "button",
                                                                className: m.groupChip,
                                                                "data-active": mcpGroupFilter === "all" ? "true" : void 0,
                                                                onClick: () => setMcpGroupFilter("all"),
                                                                children: [t("groupAll"), (0, react_jsx_runtime.jsx)("span", { className: m.groupChipCount, children: String(servers.length) })]
                                                        }),
                                                        mcpGroups.map((grp) => {
                                                                const cnt = servers.reduce((s, srv) => s + (Array.isArray(grp.servers) && grp.servers.includes(srv.serverName) ? 1 : 0), 0);
                                                                return (0, react_jsx_runtime.jsxs)("button", {
                                                                        type: "button",
                                                                        className: m.groupChip,
                                                                        "data-active": mcpGroupFilter === grp.id ? "true" : void 0,
                                                                        onClick: () => setMcpGroupFilter(grp.id),
                                                                        children: [grp.name, (0, react_jsx_runtime.jsx)("span", { className: m.groupChipCount, children: String(cnt) })]
                                                                }, grp.id);
                                                        }),
                                                        mcpGroups.length > 0 && ungroupedCount > 0 ? (0, react_jsx_runtime.jsxs)("button", {
                                                                type: "button",
                                                                className: m.groupChip,
                                                                "data-active": mcpGroupFilter === "" ? "true" : void 0,
                                                                onClick: () => setMcpGroupFilter(""),
                                                                children: [t("groupUngrouped"), (0, react_jsx_runtime.jsx)("span", { className: m.groupChipCount, children: String(ungroupedCount) })]
                                                        }) : null,
                                                        (0, react_jsx_runtime.jsx)("button", {
                                                                type: "button",
                                                                className: m.groupChip,
                                                                title: t("groupNew"),
                                                                onClick: () => setMcpGroupDialog({ id: null, name: "", servers: new Set(), busy: false, error: null }),
                                                                children: "+"
                                                        })
                                                ]
                                        }) : null,
                                        activeMcpGroup !== undefined ? (0, react_jsx_runtime.jsxs)("div", {
                                                className: m.groupActions,
                                                children: [
                                                        (0, react_jsx_runtime.jsx)("button", {
                                                                type: "button",
                                                                className: m.btn,
                                                                style: { height: "25px", fontSize: "11.5px", padding: "0 9px" },
                                                                disabled: groupToggleBusy,
                                                                onClick: () => applyMcpGroupBulkToggle(activeMcpGroup),
                                                                children: servers.filter((srv) => activeMcpGroup.servers.includes(srv.serverName) && srv.disabledExpr !== true && srv.readOnly !== true).every((srv) => srv.enabled) ? t("groupDisableAll") : t("groupEnableAll")
                                                        }),
                                                        (0, react_jsx_runtime.jsx)("button", {
                                                                type: "button",
                                                                className: m.btn,
                                                                style: { height: "25px", fontSize: "11.5px", padding: "0 9px" },
                                                                onClick: () => setMcpGroupDialog({ id: activeMcpGroup.id, name: activeMcpGroup.name, servers: new Set(activeMcpGroup.servers ?? []), busy: false, error: null }),
                                                                children: t("groupEdit")
                                                        })
                                                ]
                                        }) : null,
                                        // 非阻塞诊断横幅（只在异常/外来行/操作通告时出现）
                                        patch?.ok === false || (homePatch?.ok === false && homePatch?.exists !== false) || foreignNoticeLines.length > 0 || bannerNotice !== null ? (0, react_jsx_runtime.jsxs)("div", {
                                                className: m.sideAlerts,
                                                children: [
                                                        patch?.ok === false ? (0, react_jsx_runtime.jsxs)("div", {
                                                                className: m.alert,
                                                                "data-kind": "error",
                                                                children: [
                                                                        (0, react_jsx_runtime.jsx)("span", { children: t("patchBroken") + String(patch.error ?? "") }),
                                                                        (0, react_jsx_runtime.jsx)("div", { className: m.alertRow, children: (0, react_jsx_runtime.jsx)("button", { type: "button", className: m.btn, onClick: refresh, children: t("retry") }) })
                                                                ]
                                                        }) : null,
                                                        homePatch?.ok === false && homePatch?.exists !== false ? (0, react_jsx_runtime.jsxs)("div", {
                                                                className: m.alert,
                                                                "data-kind": "error",
                                                                children: [
                                                                        (0, react_jsx_runtime.jsx)("span", { children: t("homePatchBroken") + String(homePatch.error ?? "") }),
                                                                        (0, react_jsx_runtime.jsx)("div", { className: m.alertRow, children: (0, react_jsx_runtime.jsx)("button", { type: "button", className: m.btn, onClick: refresh, children: t("retry") }) })
                                                                ]
                                                        }) : null,
                                                        foreignNoticeLines.length > 0 ? (0, react_jsx_runtime.jsxs)("div", {
                                                                className: m.alert,
                                                                "data-kind": "info",
                                                                children: [
                                                                        foreignNoticeLines.map((line, idx) => (0, react_jsx_runtime.jsx)("span", { children: line }, idx)),
                                                                        (0, react_jsx_runtime.jsxs)("div", {
                                                                                className: m.alertRow,
                                                                                children: [
                                                                                        foreignOthers.length > 0 ? (0, react_jsx_runtime.jsx)("button", { type: "button", className: m.btn, "data-action": "evacuate", disabled: evacBusy, onClick: applyEvacuate, children: evacBusy ? t("foreignEvacuating") : t("foreignEvacuate") }) : null,
                                                                                        (0, react_jsx_runtime.jsx)("button", { type: "button", className: m.btn, "data-action": "foreign-doc", onClick: () => setForeignDocOpen(true), children: t("foreignDoc") })
                                                                                ]
                                                                        })
                                                                ]
                                                        }) : null,
                                                        bannerNotice !== null ? (0, react_jsx_runtime.jsxs)("div", {
                                                                className: m.alert,
                                                                "data-kind": bannerNotice.kind,
                                                                children: [
                                                                        (0, react_jsx_runtime.jsx)("span", { children: bannerNotice.text }),
                                                                        (0, react_jsx_runtime.jsx)("div", { className: m.alertRow, children: (0, react_jsx_runtime.jsx)("button", { type: "button", className: m.linkBtn, onClick: () => setBannerNotice(null), children: t("close") }) })
                                                                ]
                                                        }) : null
                                                ]
                                        }) : null,
                                        (0, react_jsx_runtime.jsx)("div", {
                                                className: m.list,
                                                children: loadState.kind === "loading"
                                                        ? (0, react_jsx_runtime.jsx)("p", { className: m.sideEmpty, children: t("loading") })
                                                        : loadState.kind === "error"
                                                                ? (0, react_jsx_runtime.jsxs)("div", {
                                                                        className: m.sideAlerts,
                                                                        children: [
                                                                                (0, react_jsx_runtime.jsx)("div", { className: m.alert, "data-kind": "error", children: t("loadError") + " " + String(loadState.message ?? "") }),
                                                                                (0, react_jsx_runtime.jsx)("button", { type: "button", className: m.btn, onClick: refresh, children: t("retry") })
                                                                        ]
                                                                })
                                                                : filteredServers.length === 0
                                                                        ? (0, react_jsx_runtime.jsx)("p", { className: m.sideEmpty, children: mcpQuery !== "" ? t("noMatch") : activeMcpGroup !== undefined ? t("groupEmpty") : t("emptyTitle") })
                                                                        : filteredServers.map(renderSidebarRow)
                                        })
                                ]
                        });

                        // ── 辅助弹窗：机制说明 / 外来行说明 / 分组编辑 ────────────────────
                        const docModal = docOpen ? (0, react_jsx_runtime.jsx)("div", {
                                className: c.scopeOverlay,
                                role: "dialog",
                                "aria-modal": "true",
                                onClick: closeOnBackdrop(() => setDocOpen(false)),
                                children: (0, react_jsx_runtime.jsxs)("div", {
                                        className: c.scopeBox,
                                        style: { width: "620px" },
                                        children: [
                                                (0, react_jsx_runtime.jsxs)("div", {
                                                        className: m.doc,
                                                        children: [
                                                                (0, react_jsx_runtime.jsx)("h4", { children: t("docTitle") }),
                                                                (0, react_jsx_runtime.jsx)("p", { children: t("docLead") }),
                                                                (0, react_jsx_runtime.jsx)("pre", { className: m.docCode, children: t("docCode") }),
                                                                (0, react_jsx_runtime.jsx)("p", { children: t("docWhere") }),
                                                                (0, react_jsx_runtime.jsx)("p", { children: t("docTools") }),
                                                                (0, react_jsx_runtime.jsx)("p", { children: t("docEnv") }),
                                                                (0, react_jsx_runtime.jsx)("pre", { className: m.docCode, children: t("docEnvCode") }),
                                                                (0, react_jsx_runtime.jsx)("p", { children: t("docEnvNote") }),
                                                                (0, react_jsx_runtime.jsx)("p", { children: t("docSecret") })
                                                        ]
                                                }),
                                                (0, react_jsx_runtime.jsx)("div", {
                                                        className: c.scopeActions,
                                                        children: (0, react_jsx_runtime.jsx)("button", { type: "button", className: c.scopeAction + " " + c.scopeConfirm, onClick: () => setDocOpen(false), children: t("close") })
                                                })
                                        ]
                                })
                        }) : null;

                        const foreignModal = foreignDocOpen ? (0, react_jsx_runtime.jsx)("div", {
                                className: c.scopeOverlay,
                                role: "dialog",
                                "aria-modal": "true",
                                onClick: closeOnBackdrop(() => setForeignDocOpen(false)),
                                children: (0, react_jsx_runtime.jsxs)("div", {
                                        className: c.scopeBox,
                                        children: [
                                                (0, react_jsx_runtime.jsxs)("div", {
                                                        className: m.doc,
                                                        children: [
                                                                (0, react_jsx_runtime.jsx)("h4", { children: t("foreignDocTitle") }),
                                                                (0, react_jsx_runtime.jsx)("p", { children: t("foreignDocWhat") }),
                                                                (0, react_jsx_runtime.jsx)("p", { children: t("foreignDocWhy") }),
                                                                (0, react_jsx_runtime.jsx)("p", { children: t("foreignDocEffect") }),
                                                                (0, react_jsx_runtime.jsx)("p", { children: t("foreignDocKeep") })
                                                        ]
                                                }),
                                                (0, react_jsx_runtime.jsx)("div", {
                                                        className: c.scopeActions,
                                                        children: (0, react_jsx_runtime.jsx)("button", { type: "button", className: c.scopeAction + " " + c.scopeConfirm, onClick: () => setForeignDocOpen(false), children: t("close") })
                                                })
                                        ]
                                })
                        }) : null;

                        const groupModal = mcpGroupDialog !== null ? (0, react_jsx_runtime.jsx)("div", {
                                className: c.scopeOverlay,
                                role: "dialog",
                                "aria-modal": "true",
                                onClick: closeOnBackdrop(() => setMcpGroupDialog(null), mcpGroupDialog.busy),
                                children: (0, react_jsx_runtime.jsxs)("div", {
                                        className: c.scopeBox,
                                        children: [
                                                (0, react_jsx_runtime.jsx)("h4", { children: mcpGroupDialog.id !== null ? t("groupEdit") : t("groupNew") }),
                                                (0, react_jsx_runtime.jsxs)("div", {
                                                        className: m.field,
                                                        children: [
                                                                (0, react_jsx_runtime.jsx)("label", { className: m.label, children: t("groupName") }),
                                                                (0, react_jsx_runtime.jsx)("input", {
                                                                        className: m.input,
                                                                        type: "text",
                                                                        value: mcpGroupDialog.name,
                                                                        onChange: (e) => setMcpGroupDialog({ ...mcpGroupDialog, name: e.target.value, error: null })
                                                                })
                                                        ]
                                                }),
                                                (0, react_jsx_runtime.jsxs)("div", {
                                                        className: m.field,
                                                        children: [
                                                                (0, react_jsx_runtime.jsx)("label", { className: m.label, children: t("groupServers") }),
                                                                (0, react_jsx_runtime.jsx)("div", {
                                                                        className: m.toolsList,
                                                                        style: { maxHeight: "220px", overflowY: "auto" },
                                                                        children: servers.map((srv) => {
                                                                                const checked = mcpGroupDialog.servers.has(srv.serverName);
                                                                                return (0, react_jsx_runtime.jsxs)("label", {
                                                                                        className: m.toolRow,
                                                                                        children: [
                                                                                                (0, react_jsx_runtime.jsx)("input", {
                                                                                                        type: "checkbox",
                                                                                                        checked,
                                                                                                        onChange: () => {
                                                                                                                const next = new Set(mcpGroupDialog.servers);
                                                                                                                if (next.has(srv.serverName)) next.delete(srv.serverName);
                                                                                                                else next.add(srv.serverName);
                                                                                                                setMcpGroupDialog({ ...mcpGroupDialog, servers: next });
                                                                                                        }
                                                                                                }),
                                                                                                (0, react_jsx_runtime.jsx)("span", { className: m.toolShort, children: srv.serverName })
                                                                                        ]
                                                                                }, cardKey(srv));
                                                                        })
                                                                })
                                                        ]
                                                }),
                                                mcpGroupDialog.error !== null ? (0, react_jsx_runtime.jsx)("div", { className: m.alert, "data-kind": "error", children: mcpGroupDialog.error }) : null,
                                                (0, react_jsx_runtime.jsxs)("div", {
                                                        className: c.scopeActions,
                                                        children: [
                                                                mcpGroupDialog.id !== null ? (0, react_jsx_runtime.jsx)("button", { type: "button", className: m.btn, "data-tone": "danger", style: { marginRight: "auto" }, disabled: mcpGroupDialog.busy, onClick: applyMcpGroupDelete, children: t("groupDelete") }) : null,
                                                                (0, react_jsx_runtime.jsx)("button", { type: "button", className: c.scopeAction + " " + c.scopeCancel, disabled: mcpGroupDialog.busy, onClick: () => setMcpGroupDialog(null), children: t("cancel") }),
                                                                (0, react_jsx_runtime.jsx)("button", { type: "button", className: c.scopeAction + " " + c.scopeConfirm, disabled: mcpGroupDialog.busy, onClick: applyMcpGroupSave, children: t("save") })
                                                        ]
                                                })
                                        ]
                                })
                        }) : null;

                        const renderInspectWorkspaceSafe = (srv) => {
                                try {
                                        return renderInspectWorkspace(srv);
                                } catch {
                                        return (0, react_jsx_runtime.jsx)("div", {
                                                className: m.wsInner,
                                                children: (0, react_jsx_runtime.jsx)("div", {
                                                        className: m.alert,
                                                        "data-kind": "error",
                                                        children: t("rowErrorHint")
                                                })
                                        });
                                }
                        };

                        // 顶部一键迁移横条：当存在 cordis.patch.yml 旧条目且宿主支持官方 manager，或刚完成迁移时展示
                        const canBatchMigrate = legacyPatchServers.length > 0 && capabilities?.managerWritable === true && typeof migrateMcp === "function";
                        const legacyNameList = legacyPatchServers.slice(0, 4).map((s) => s.serverName).join("、")
                                + (legacyPatchServers.length > 4 ? " " + t("foreignMore") : "");
                        const topMigrateBar = canBatchMigrate || batchMigrateResult !== null
                                ? (0, react_jsx_runtime.jsxs)("div", {
                                        className: m.topBar,
                                        "data-tone": canBatchMigrate
                                                ? (batchMigrateResult !== null && !batchMigrateResult.ok ? "warn" : void 0)
                                                : (batchMigrateResult?.ok ? "ok" : "error"),
                                        children: [
                                                (0, react_jsx_runtime.jsxs)("div", {
                                                        className: m.topBarInfo,
                                                        children: [
                                                                (0, react_jsx_runtime.jsx)("div", {
                                                                        className: m.topBarTitle,
                                                                        children: canBatchMigrate
                                                                                ? t("migrateAllTitle").replace("{count}", String(legacyPatchServers.length))
                                                                                : String(batchMigrateResult?.message ?? "")
                                                                }),
                                                                canBatchMigrate ? (0, react_jsx_runtime.jsx)("div", {
                                                                        className: m.topBarSub,
                                                                        children: batchMigrateResult !== null && batchMigrateResult.message !== ""
                                                                                ? batchMigrateResult.message
                                                                                : t("migrateAllDesc").replace("{list}", legacyNameList)
                                                                }) : null,
                                                                batchMigrateResult !== null && batchMigrateResult.failed.length > 0 ? (0, react_jsx_runtime.jsx)("ul", {
                                                                        className: m.topBarList,
                                                                        children: batchMigrateResult.failed.map((item, idx) => (0, react_jsx_runtime.jsx)("li", {
                                                                                children: item.serverName + "：" + item.error
                                                                        }, item.serverName + "-" + idx))
                                                                }) : null
                                                        ]
                                                }),
                                                (0, react_jsx_runtime.jsxs)("div", {
                                                        className: m.topBarActions,
                                                        children: [
                                                                canBatchMigrate ? (0, react_jsx_runtime.jsx)("button", {
                                                                        type: "button",
                                                                        className: m.primaryBtn,
                                                                        "data-action": "migrate-all",
                                                                        disabled: batchMigrating || migrating || saveBusy,
                                                                        onClick: () => { void runMigrateAll(); },
                                                                        children: batchMigrating ? t("migrateAllBusy") : t("migrateAllBtn")
                                                                }) : null,
                                                                !canBatchMigrate && batchMigrateResult !== null ? (0, react_jsx_runtime.jsx)("button", {
                                                                        type: "button",
                                                                        className: m.btn,
                                                                        onClick: () => setBatchMigrateResult(null),
                                                                        children: t("close")
                                                                }) : null
                                                        ]
                                                })
                                        ]
                                })
                                : null;

                        return (0, react_jsx_runtime.jsxs)("div", {
                                className: m.section,
                                "data-mobile-view": mobileView,
                                children: [
                                        topMigrateBar,
                                        (0, react_jsx_runtime.jsxs)("div", {
                                                className: m.body,
                                                children: [
                                                        sidebarNode,
                                                        (0, react_jsx_runtime.jsxs)("main", {
                                                                className: m.workspace,
                                                                children: [
                                                                        (0, react_jsx_runtime.jsx)("div", {
                                                                                className: m.mobileBack,
                                                                                children: (0, react_jsx_runtime.jsxs)("button", {
                                                                                        type: "button",
                                                                                        className: m.linkBtn,
                                                                                        onClick: () => setMobileView("list"),
                                                                                        children: [mcpSvg(14, MCP_ICONS.back), t("backToList")]
                                                                                })
                                                                        }),
                                                                        mode === "create"
                                                                                ? renderCreateWorkspace()
                                                                                : selectedServer !== null
                                                                                        ? renderInspectWorkspaceSafe(selectedServer)
                                                                                        : renderEmptyWorkspace()
                                                                ]
                                                        })
                                                ]
                                        }),
                                        docModal,
                                        foreignModal,
                                        groupModal
                                ]
                        });
                }

		// ── 主页全局面板（sidebar.panellist + main）───────────────────────────
		// 宿主侧栏的「插件」那一行就是这两个槽位的产物：一个 list 槽位放图标/标题，
		// 一个 keyed 槽位放中央主区的整页内容。这里以同款方式把「技能」「MCP」挂进
		// 侧栏，点击即把中央主区切到对应页面（不是设置页那种模态框）。
		// 侧栏只占一行：技能与 MCP 合成一个入口（Skill/MCP），页签在面板内部切换。
		const PANEL_ID = "skill-mcp";
		/** 上次停留的页签；localStorage 不可用时静默退化为「技能」。 */
		const PANEL_TAB_KEY = "dsh-skill-mcp-panel:last-tab";
		function readLastTab() {
			try {
				return typeof localStorage !== "undefined" && localStorage.getItem(PANEL_TAB_KEY) === "mcp" ? "mcp" : "skills";
			} catch {
				return "skills";
			}
		}
		function writeLastTab(tab) {
			try {
				if (typeof localStorage !== "undefined") localStorage.setItem(PANEL_TAB_KEY, tab);
			} catch {
				// 隐私模式等场景：记不住就算了，不影响面板本身。
			}
		}

		/**
		 * 侧栏面板字形：技能 / MCP 合并成一个入口后共用同一枚图标。
		 * 图形是内联 SVG 蒙版（见 cssPanelIcon），背景取 currentColor，
		 * 尺寸与颜色都跟随宿主侧栏行（选中 / 折叠态自动变换）。
		 */
		function PanelGlyph({ size }) {
			const edge = typeof size === "number" && size > 0 ? size : 16;
			return (0, react_jsx_runtime.jsx)("span", {
				className: "SKV_panelIcon SKV_panelIconMerged",
				"aria-hidden": "true",
				style: { width: edge, height: edge }
			});
		}

		function PanelIcon(props) {
			return (0, react_jsx_runtime.jsx)(PanelGlyph, { size: props.size });
		}

		/**
		 * 页面左上角的返回箭头：回到会话视图。宿主 layout 服务的 `selectPanel(null)` 就是
		 * 「把主区还给 Conversation」，而且它不改当前选中会话——面板本来也没换过会话，
		 * 所以返回的就是进来之前那个会话。沿用宿主「面包屑」的外观（14px 左向折角 + 文案）。
		 */
		function PageBack({ label, onBack }) {
			const chevron = primitiveIcon("IconChevronLeftOutlineRegular");
			const glyph = chevron !== void 0
				? (0, react_jsx_runtime.jsx)(chevron, { size: 14 })
				: (0, react_jsx_runtime.jsx)("svg", {
					width: 14,
					height: 14,
					viewBox: "0 0 16 16",
					fill: "none",
					"aria-hidden": "true",
					children: (0, react_jsx_runtime.jsx)("path", { d: "M10 3.5 5.5 8l4.5 4.5", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round" })
				});
			return (0, react_jsx_runtime.jsxs)("button", {
				type: "button",
				className: c.pageBack,
				title: label,
				onClick: onBack,
				children: [glyph, (0, react_jsx_runtime.jsx)("span", { children: label })]
			});
		}

		/** 技能页：返回箭头 + 页头 + 既有的技能面板。 */
		/**
		 * 合并面板：返回箭头 + 「技能 / MCP」页签 + 当前页签的正文。
		 *
		 * 侧栏空间宝贵，两个面板本来就常一起用，所以只占一行；页签选择记在 localStorage，
		 * 下次点开侧栏这一行时停在上次离开的那一页。
		 */
		function CombinedPanelPage(props) {
			const t = props.t;
			const mt = props.mt;
			const checkUpdateRemote = props.checkUpdateRemote;
			const applyUpdateRemote = props.applyUpdateRemote;
			const tr = (key) => (t !== null && t !== undefined ? t(key) : "");
			const [tab, setTab] = react.useState(readLastTab);
			const [updateState, setUpdateState] = react.useState({
				phase: "idle",
				current: "",
				latest: null,
				updatedTo: null,
				canSelfUpdate: true,
				manual: false,
				error: null
			});
			const applyCheckSnapshot = (snapshot, manual) => {
				const s = snapshot !== null && typeof snapshot === "object" ? snapshot : null;
				const current = s !== null && typeof s.current === "string" ? s.current : "";
				const latest = s !== null && typeof s.latest === "string" ? s.latest : null;
				const available = s !== null && s.updateAvailable === true && latest !== null;
				const canSelfUpdate = s !== null && typeof s.canSelfUpdate === "boolean" ? s.canSelfUpdate : true;
				const checkErr = s !== null && typeof s.error === "string" && s.error !== "" ? s.error : null;
				setUpdateState((prev) => {
					if (prev.phase === "updating" || prev.phase === "done") return prev;
					if (available) {
						return { phase: "available", current, latest, updatedTo: null, canSelfUpdate, manual, error: null };
					}
					if (manual && checkErr !== null) {
						return { phase: "error", current, latest, updatedTo: null, canSelfUpdate, manual: true, error: checkErr };
					}
					return {
						phase: current !== "" ? "latest" : "idle",
						current,
						latest,
						updatedTo: null,
						canSelfUpdate,
						manual,
						error: null
					};
				});
			};
			const runCheckUpdate = (manual = false) => {
				if (typeof checkUpdateRemote !== "function") return;
				if (manual) {
					setUpdateState((prev) => ({ ...prev, phase: "checking", manual: true, error: null }));
				}
				Promise.resolve().then(() => checkUpdateRemote()).then((snapshot) => {
					applyCheckSnapshot(snapshot, manual);
				}, (err) => {
					if (!manual) return;
					const msg = err instanceof Error ? err.message : String(err ?? "network error");
					setUpdateState((prev) => ({ ...prev, phase: "error", manual: true, error: msg }));
				});
			};
			react.useEffect(() => {
				let active = true;
				if (typeof checkUpdateRemote !== "function") return;
				Promise.resolve().then(() => checkUpdateRemote()).then((snapshot) => {
					if (active) applyCheckSnapshot(snapshot, false);
				}, () => {
					// 启动静默检查遇到网络问题不弹窗，保留右上角按钮供手动检查/更新。
				});
				return () => { active = false; };
			}, [checkUpdateRemote]);
			const triggerApplyUpdate = (targetLatest) => {
				setUpdateState((prev) => ({ ...prev, phase: "updating", manual: true, error: null }));
				Promise.resolve().then(() => applyUpdateRemote()).then((res) => {
					const r = res !== null && typeof res === "object" ? res : null;
					if (r !== null && r.ok === true) {
						const updatedTo = typeof r.updatedTo === "string" && r.updatedTo !== "" ? r.updatedTo : targetLatest;
						setUpdateState((prev) => ({
							...prev,
							phase: r.alreadyLatest === true ? "latest" : "done",
							current: r.alreadyLatest === true ? (updatedTo ?? prev.current) : prev.current,
							latest: r.alreadyLatest === true ? updatedTo : prev.latest,
							updatedTo,
							manual: true,
							error: null
						}));
						return;
					}
					const errMsg = r !== null && typeof r.error === "string" && r.error !== "" ? r.error : "unknown error";
					setUpdateState((prev) => ({ ...prev, phase: "error", manual: true, error: errMsg }));
				}, (err) => {
					const msg = err instanceof Error ? err.message : String(err ?? "unknown error");
					setUpdateState((prev) => ({ ...prev, phase: "error", manual: true, error: msg }));
				});
			};
			const onUpdateClick = () => {
				if (updateState.phase === "checking" || updateState.phase === "updating") return;
				if ((updateState.phase === "available" || updateState.phase === "error") && updateState.latest !== null && typeof applyUpdateRemote === "function") {
					triggerApplyUpdate(updateState.latest);
					return;
				}
				runCheckUpdate(true);
			};
			const updateBtnLabel = updateState.phase === "checking"
				? tr("updateCheckingBtn")
				: updateState.phase === "updating"
					? tr("updateApplyingBtn")
					: updateState.phase === "done"
						? tr("updateDoneBtn") + (updateState.updatedTo ?? updateState.latest ?? "")
						: updateState.phase === "available"
							? tr("updateApplyBtn") + (updateState.latest ?? "")
							: updateState.phase === "error" && updateState.latest !== null
								? tr("updateRetryBtn") + updateState.latest
								: tr("updateCheckBtn");
			const updateHintText = updateState.phase === "error"
				? tr("updateFailed") + (updateState.error ?? "")
				: updateState.phase === "done"
					? tr("updateDoneHint")
					: updateState.phase === "latest" && updateState.manual && (updateState.current !== "" || updateState.latest !== null)
						? tr("updateUpToDate") + (updateState.current !== "" ? updateState.current : updateState.latest)
						: updateState.phase === "available" && updateState.canSelfUpdate === false
							? tr("updateCliHint")
							: updateState.phase === "available" && updateState.current !== ""
								? "v" + updateState.current + " → v" + updateState.latest
								: "";
			const select = (next) => {
				setTab(next);
				writeLastTab(next);
			};
			const tabButton = (id, label) => (0, react_jsx_runtime.jsx)("button", {
				type: "button",
				className: c.tab,
				"data-active": tab === id ? "true" : "false",
				"aria-pressed": tab === id,
				onClick: () => select(id),
				children: label
			}, id);
			// data-tab 只是给外壳样式用（cssShell）：
			//   技能页签 → 去掉页面内边距、整页交给三栏自己排版；
			//   MCP 页签 → 单列、内容放宽到 ~1040px（左轨与中栏随技能页签一起卸载）。
			// 页头与页签保持为页面的第 1、2 个孩子（槽位契约：test-panel-slots.mjs）。
			return (0, react_jsx_runtime.jsxs)("div", {
				className: c.page,
				"data-tab": tab,
				children: [(0, react_jsx_runtime.jsxs)("div", {
					className: c.pageTop,
					children: [(0, react_jsx_runtime.jsx)(PageBack, { label: tr("back"), onBack: props.backToConversation }), (0, react_jsx_runtime.jsxs)("div", {
						className: c.updateWrap,
						children: [updateHintText !== "" ? (0, react_jsx_runtime.jsx)("span", {
							className: c.updateHint,
							"data-kind": updateState.phase === "error" ? "error" : "info",
							title: updateState.error ?? updateHintText,
							children: updateHintText
						}) : null, (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: c.updateBtn,
							"data-available": updateState.phase === "available" ? "true" : "false",
							"data-done": updateState.phase === "done" ? "true" : "false",
							disabled: updateState.phase === "checking" || updateState.phase === "updating",
							title: updateState.current !== "" ? "v" + updateState.current : tr("updateCheckBtn"),
							onClick: onUpdateClick,
							children: updateBtnLabel
						})]
					})]
				}), (0, react_jsx_runtime.jsxs)("div", {
					className: c.tabs,
					role: "tablist",
					children: [tabButton("skills", tr("nav")), tabButton("mcp", mt("nav"))]
				}), tab === "mcp" ? (0, react_jsx_runtime.jsx)(McpSection, { ...props, t: mt }) : (0, react_jsx_runtime.jsx)(SkillsSection, { ...props })]
			});
		}

		// ── cordis 插件体 ─────────────────────────────────────────────────────
		const inject = ["slots", "locale", "remote", "sessions", "layout"];

		function apply(ctx) {
			// 字典注册（生命周期随插件 fiber）
			ctx.effect(() => ctx.locale.register(NS, { zh, en }), "ui-skill-mcp-panel: skill dictionaries");
			ctx.effect(() => ctx.locale.register(MCP_NS, { zh: mcpZh, en: mcpEn }), "ui-skill-mcp-panel: mcp dictionaries");


			const t = ctx.locale.bind(NS);
			const mt = ctx.locale.bind(MCP_NS);
			// 挂载远程贡献；所有远程调用都等待挂载完成后再取命名空间服务。
			const mount = ctx.remote.$mount(CONTRIBUTION);
			// 当前会话 id，仅用于把会话级项目作用域传给服务端；技能页不再以「是否
			// 打开会话」门控 UI。宿主客户端以「主视图引用计数」定义当前会话：
			//   sessions.list 快照的 byId[id].retainedBy.mainView > 0
			// （dsh-client-ui-session 的 isMain、settings-general 等用的都是这条判据）。
			// 该快照既没有 current 也没有 sessionId 字段，早先按
			// currentProvideInfo → selection → list.current 逐级探测的写法在本版恒为
			// undefined。这里按 mainView 引用判定，并保留历史探测作为其它外壳的兜底。
			// 都取不到时返回 undefined：服务端把 sessionId 视为可选，会回退全局注册表并
			// 自行枚举工作区，仅丢失会话级项目作用域，功能仍可用。
			const currentSessionId = () => {
				const sessions = ctx.get("sessions");
				const snapshotOf = (store) => store !== null && typeof store === "object" && typeof store.getSnapshot === "function" ? store.getSnapshot() : undefined;
				try {
					const rows = snapshotOf(sessions?.list)?.byId;
					if (rows) {
						for (const id of Object.keys(rows)) {
							const row = rows[id];
							if (((row && row.retainedBy && row.retainedBy.mainView) || 0) > 0) return id;
						}
					}
				} catch {
					// 快照不可用：继续走下面的历史探测
				}
				for (const store of [sessions?.currentProvideInfo, sessions?.selection, sessions?.list]) {
					const snapshot = snapshotOf(store);
					const direct = snapshot?.sessionId;
					if (typeof direct === "string" && direct !== "") return direct;
					const current = snapshot?.current;
					if (typeof current === "string" && current !== "") return current;
				}
				return undefined;
			};
			
			// 订阅「当前会话」变化：宿主 list 快照没有 current 字段，只能订阅它自行推导。
			const subscribeSession = (listener) => {
				const store = ctx.get("sessions")?.list;
				if (store === null || typeof store !== "object" || typeof store.subscribe !== "function") return () => {};
				const dispose = store.subscribe(listener);
				return typeof dispose === "function" ? dispose : () => {};
			};
			const callRemote = async (method, ...args) => {
				await mount;
				const remote = ctx.get("remote.skillsViewer");
				const result = await remote[method](...args);
				if (!result.ok) throw new Error("skillsViewer." + method + " failed: " + result.error.code + ": " + result.error.message);
				return result.value;
			};
			const callMcp = async (method, ...args) => {
				await mount;
				const remote = ctx.get("remote.skillMcpPanel");
				const result = await remote[method](...args);
				if (!result.ok) throw new Error("skillMcpPanel." + method + " failed: " + result.error.code + ": " + result.error.message);
				return result.value;
			};
			// 返回会话：layout 服务由宿主 shell 提供（已声明进 inject）；取不到时箭头是空操作，
			// 不影响其它功能。
			const backToConversation = () => {
				const layout = ctx.get("layout");
				if (layout === null || typeof layout !== "object") return;
				if (typeof layout.selectPanel === "function") layout.selectPanel(null);
			};
			const sectionFace = () => ({
				backToConversation,
				currentSessionId,
				subscribeSession,
				listSkills: () => callRemote("list", currentSessionId()),
				listWorkspaces: () => callRemote("workspaces"),
				openFolder: (path) => callRemote("openFolder", path),
				loadContent: (name, scope) => callRemote("content", name, currentSessionId(), scope),
				setSkillEnabled: (name, enabled, scope) => callRemote("setEnabled", name, currentSessionId(), enabled, scope),
				batchMigrateSkill: (payload) => callRemote("batchMigrate", currentSessionId(), payload),
				listGroups: () => callRemote("groups"),
				saveGroupSkill: (payload) => callRemote("saveGroup", payload),
				deleteGroupSkill: (payload) => callRemote("deleteGroup", payload),
				checkUpdateRemote: () => callRemote("checkUpdate"),
				applyUpdateRemote: (payload) => callRemote("applyUpdate", payload),
				removeSkill: (name, scope) => callRemote("deleteSkill", name, currentSessionId(), scope),
				addSkill: (payload) => callRemote("addSkill", currentSessionId(), payload)
			});
			const mcpSectionFace = () => ({
				backToConversation,
				listMcp: () => callMcp("list"),
				saveMcp: (input, previousServerName, previousEntryId, extra) => callMcp("save", { input, previousServerName, previousEntryId, ...(extra !== null && typeof extra === "object" ? extra : {}) }),
				removeMcp: (serverName, entryId, extra) => callMcp("removeServer", { serverName, entryId, ...(extra !== null && typeof extra === "object" ? extra : {}) }),
				setEnabledMcp: (serverName, enabled, entryId, extra) => callMcp("setEnabled", { serverName, enabled, entryId, ...(extra !== null && typeof extra === "object" ? extra : {}) }),
				restartMcp: (payload) => callMcp("restart", payload),
				migrateMcp: (payload) => callMcp("migrate", payload),
				readRawMcp: (payload) => callMcp("readRaw", payload),
				writeRawMcp: (payload) => callMcp("writeRaw", payload),
				testMcp: (payload) => callMcp("test", payload),
				reloadMcp: () => callMcp("reload"),
				oauthStart: (payload) => callMcp("oauthStart", payload),
				oauthPoll: (payload) => callMcp("oauthPoll", payload),
				oauthCancel: (payload) => callMcp("oauthCancel", payload),
				oauthRefresh: (payload) => callMcp("oauthRefresh", payload),
				oauthDisconnect: (payload) => callMcp("oauthDisconnect", payload),
				listMcpTools: (payload) => callMcp("listTools", payload),
				getToolFilter: () => callMcp("getToolFilter"),
				setToolFilter: (payload) => callMcp("setToolFilter", payload),
				listMcpGroups: () => callMcp("listGroups"),
				saveMcpGroup: (payload) => callMcp("saveGroup", payload),
				deleteMcpGroup: (payload) => callMcp("deleteGroup", payload),
				evacuateForeign: () => callMcp("evacuateForeign"),
			});
			// 技能与 MCP 合成一个侧栏入口：注入面同时带两边的动作与字典绑定，
			// 页面内部的页签决定渲染哪一个 section。
			const combinedFace = () => ({
				...sectionFace(),
				...mcpSectionFace(),
				t,
				mt
			});
			// 侧栏面板行：order 1 紧跟在宿主「插件」行（order 0）下方；
			// 行标题由侧栏从 label 投影，locale 变化时会重新投影。
			// 2026-10-15 定案：**只做侧栏一个入口**。曾经试过「入口位置开关 + 设置页页签」，
			// 但面板元素太多、设置页塞不下，两处渲染等于要维护两套前端，直接不要了。
			ctx.slots.inject("sidebar.panellist", () => ctx.slots.register({
				name: "sidebar.panellist",
				id: PANEL_ID,
				order: 1,
				label: () => t("navCombined"),
				locale: NS
			}, PanelIcon));
			// 中央主区页面：key 必须与上面的行 id 一致，选中缺失 key 宿主会直接抛错。
			ctx.slots.inject("main", () => ctx.slots.register({
				name: "main",
				key: PANEL_ID,
				locale: NS,
				inject: combinedFace
			}, CombinedPanelPage));
		}

		bundleModule.exports.NS = NS;
		bundleModule.exports.apply = apply;
		bundleModule.exports.inject = inject;
		return bundleModule.exports;
	}
});
