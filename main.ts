import { App, Plugin, PluginSettingTab, Setting, WorkspaceLeaf } from "obsidian";

type FocusMode = "center" | "center-and-zoom";

interface GraphSpotlightSettings {
	focusMode: FocusMode;
}

const DEFAULT_SETTINGS: GraphSpotlightSettings = {
	focusMode: "center",
};

type GraphNode = {
	id: string;
	getDisplayText: () => string;
	x: number;
	y: number;
	getSize: () => number;
	circle: { tint: number; alpha: number; scale: { x: number; y: number }; visible: boolean; destroyed?: boolean; zIndex: number };
	render: () => void;
};

type GlowGraphic = {
	position: { set: (x: number, y: number) => void };
	visible: boolean;
	zIndex: number;
	beginFill: (color: number, alpha: number) => GlowGraphic;
	drawCircle: (x: number, y: number, radius: number) => GlowGraphic;
	endFill: () => GlowGraphic;
	clear: () => GlowGraphic;
	destroy: () => void;
};

type GraphContainer = {
	children: Array<{ zIndex: number }>;
	x: number;
	y: number;
	addChildAt: (child: GlowGraphic, index: number) => void;
	removeChild: (child: GlowGraphic) => void;
};

type GraphRenderer = {
	nodes: GraphNode[];
	changed: () => void;
	hanger: GraphContainer;
	nodeScale: number;
	scale: number;
	width: number;
	height: number;
	setScale: (scale: number) => void;
	setPan: (x: number, y: number) => void;
};

type GraphLeafView = {
	renderer?: GraphRenderer;
	containerEl: HTMLElement;
};

type RenderPatch = {
	original: GraphNode["render"];
	patched: GraphNode["render"];
	glow?: GlowGraphic;
};

class GraphSearchSession {
	private readonly wrapper = document.createElement("div");
	private readonly input = document.createElement("input");
	private readonly results = document.createElement("div");
	private readonly resultToggle = document.createElement("button");
	private readonly resultList = document.createElement("div");
	private patches = new Map<GraphNode, RenderPatch>();
	private focusAnimationFrame: number | null = null;
	private stopped = false;

	constructor(
		private readonly leaf: WorkspaceLeaf,
		private readonly getFocusMode: () => FocusMode,
	) {
		this.wrapper.className = "graph-spotlight";
		this.input.type = "search";
		this.input.placeholder = "ノードを検索";
		this.input.setAttribute("aria-label", "グラフ内のノードを検索");
		this.results.className = "graph-spotlight-results";
		this.results.hidden = true;
		this.resultToggle.className = "graph-spotlight-result-toggle";
		this.resultToggle.type = "button";
		this.resultToggle.setAttribute("aria-expanded", "true");
		this.resultList.className = "graph-spotlight-result-list";
		this.resultList.setAttribute("role", "list");
		this.results.append(this.resultToggle, this.resultList);
		this.wrapper.append(this.input, this.results);
		this.leaf.view.containerEl.append(this.wrapper);
		this.input.addEventListener("input", this.onInput);
		this.resultToggle.addEventListener("click", this.onToggleResults);
	}

	private get view(): GraphLeafView {
		return this.leaf.view as unknown as GraphLeafView;
	}

	private get renderer(): GraphRenderer | null {
		return this.view.renderer ?? null;
	}

	private onInput = (): void => this.apply();

	private onToggleResults = (): void => {
		this.resultList.hidden = !this.resultList.hidden;
		this.resultToggle.setAttribute("aria-expanded", String(!this.resultList.hidden));
		this.results.classList.toggle("is-collapsed", this.resultList.hidden);
	};

	private updateResults(nodes: GraphNode[], query: string): void {
		this.resultList.replaceChildren();
		if (!query) {
			this.results.hidden = true;
			return;
		}
		const normalize = (value: string): string => value.normalize("NFC").toLocaleLowerCase();
		const matches = nodes
			.map((node) => ({ node, name: node.getDisplayText() || node.id }))
			.filter(({ name }) => normalize(name).includes(query));
		this.results.hidden = false;
		this.resultToggle.textContent = `検索結果 ${matches.length}件`;
		this.resultList.hidden = false;
		this.resultToggle.setAttribute("aria-expanded", "true");
		this.results.classList.remove("is-collapsed");
		if (matches.length === 0) {
			const empty = document.createElement("div");
			empty.className = "graph-spotlight-result-item is-empty";
			empty.textContent = "一致するノードはありません";
			this.resultList.append(empty);
		}
		for (const { node, name } of matches) {
			const item = document.createElement("button");
			item.className = "graph-spotlight-result-item";
			item.type = "button";
			item.setAttribute("role", "listitem");
			item.textContent = name;
			item.title = name;
			item.addEventListener("click", () => this.focusNode(node));
			this.resultList.append(item);
		}
	}

	private focusNode(node: GraphNode): void {
		if (this.stopped || !this.wrapper.isConnected) return;
		const renderer = this.renderer;
		if (!renderer || !renderer.nodes.includes(node)) return;

		const { x, y } = node;
		const { scale, width, height } = renderer;
		if (![x, y, scale, width, height].every(Number.isFinite) || scale <= 0 || width <= 0 || height <= 0) return;
		if (typeof renderer.setScale !== "function" || typeof renderer.setPan !== "function") return;

		const focusMode = this.getFocusMode();
		const targetScale = focusMode === "center-and-zoom" ? 10 : scale;
		const targetPanX = width / 2 - x * targetScale;
		const targetPanY = height / 2 - y * targetScale;
		this.cancelFocusAnimation();
		try {
			if (focusMode === "center-and-zoom") {
				const startPanX = renderer.hanger.x;
				const startPanY = renderer.hanger.y;
				if (![startPanX, startPanY].every(Number.isFinite)) return;
				this.animateFocus(node, renderer, scale, targetScale, startPanX, startPanY, targetPanX, targetPanY);
				return;
			}
			renderer.setScale(targetScale);
			renderer.setPan(targetPanX, targetPanY);
			renderer.changed();
		} catch {
			// Obsidian の内部グラフ API が変わった場合は、安全に何もしません。
		}
	}

	private animateFocus(
		node: GraphNode,
		renderer: GraphRenderer,
		startScale: number,
		targetScale: number,
		startPanX: number,
		startPanY: number,
		targetPanX: number,
		targetPanY: number,
	): void {
		const duration = 350;
		const startTime = performance.now();
		const animate = (time: number): void => {
			if (this.stopped || !this.wrapper.isConnected || this.renderer !== renderer || !renderer.nodes.includes(node)) {
				this.focusAnimationFrame = null;
				return;
			}

			const progress = Math.min(1, (time - startTime) / duration);
			const easedProgress = 1 - Math.pow(1 - progress, 3);
			const scale = startScale + (targetScale - startScale) * easedProgress;
			const panX = startPanX + (targetPanX - startPanX) * easedProgress;
			const panY = startPanY + (targetPanY - startPanY) * easedProgress;
			try {
				renderer.setScale(scale);
				renderer.setPan(panX, panY);
				renderer.changed();
			} catch {
				this.focusAnimationFrame = null;
				return;
			}

			this.focusAnimationFrame = progress < 1 ? requestAnimationFrame(animate) : null;
		};
		this.focusAnimationFrame = requestAnimationFrame(animate);
	}

	private cancelFocusAnimation(): void {
		if (this.focusAnimationFrame !== null) cancelAnimationFrame(this.focusAnimationFrame);
		this.focusAnimationFrame = null;
	}

	private clearPatches(): void {
		for (const [node, patch] of this.patches) {
			if (node.render === patch.patched) delete (node as GraphNode & { render: GraphNode["render"] }).render;
			if (patch.glow) {
				patch.glow.visible = false;
				patch.glow.destroy();
			}
		}
		this.patches.clear();
	}

	private apply(): void {
		if (this.stopped) return;
		this.cancelFocusAnimation();
		const renderer = this.renderer;
		if (!renderer) return;
		this.clearPatches();
		const query = this.input.value.normalize("NFC").trim().toLocaleLowerCase();
		this.updateResults(renderer.nodes, query);
		if (!query) {
			renderer.changed();
			return;
		}
		const Graphics = (globalThis as typeof globalThis & { PIXI?: { Graphics: new () => GlowGraphic } }).PIXI?.Graphics;
		const normalize = (value: string): string => value.normalize("NFC").toLocaleLowerCase();
		for (const node of renderer.nodes) {
			const original = node.render;
			const isMatch = normalize(node.getDisplayText() || node.id).includes(query);
			let glow: GlowGraphic | undefined;
			let glowTint = node.circle.tint;
			if (isMatch && Graphics) {
				glow = new Graphics();
				glow.zIndex = node.circle.zIndex - 1;
				const radius = node.getSize() * renderer.nodeScale * 2;
				glow.beginFill(glowTint, 0.18).drawCircle(0, 0, radius + 18).endFill();
				glow.beginFill(glowTint, 0.32).drawCircle(0, 0, radius + 11).endFill();
				glow.beginFill(glowTint, 0.48).drawCircle(0, 0, radius + 5).endFill();
				const nodeIndex = renderer.hanger.children.findIndex((child) => child === node.circle);
				renderer.hanger.addChildAt(glow, Math.max(0, nodeIndex));
			}
			const patched = function (this: GraphNode): void {
				original.call(this);
				if (!this.circle || this.circle.destroyed || !this.circle.visible) return;
				if (isMatch) {
					this.circle.alpha = 1;
					this.circle.scale.x *= 2;
					this.circle.scale.y *= 2;
					if (glow) {
						if (glowTint !== this.circle.tint) {
							glowTint = this.circle.tint;
							const radius = this.getSize() * renderer.nodeScale * 2;
							glow.clear();
							glow.beginFill(glowTint, 0.18).drawCircle(0, 0, radius + 18).endFill();
							glow.beginFill(glowTint, 0.32).drawCircle(0, 0, radius + 11).endFill();
							glow.beginFill(glowTint, 0.48).drawCircle(0, 0, radius + 5).endFill();
						}
						glow.position.set(this.x, this.y);
						glow.visible = true;
					}
				} else {
					this.circle.alpha *= 0.14;
				}
			};
			(node as GraphNode & { render: GraphNode["render"] }).render = patched;
			this.patches.set(node, { original, patched, glow });
		}
		renderer.changed();
	}

	stop(): void {
		if (this.stopped) return;
		this.stopped = true;
		this.cancelFocusAnimation();
		this.input.removeEventListener("input", this.onInput);
		this.resultToggle.removeEventListener("click", this.onToggleResults);
		this.clearPatches();
		this.renderer?.changed();
		this.wrapper.remove();
	}
}

export default class GraphSpotlightPlugin extends Plugin {
	private sessions = new Map<WorkspaceLeaf, GraphSearchSession>();
	settings: GraphSpotlightSettings = DEFAULT_SETTINGS;

	async onload(): Promise<void> {
		const data = (await this.loadData()) as Partial<GraphSpotlightSettings> | null;
		this.settings = { ...DEFAULT_SETTINGS, ...(data ?? {}) };
		if (this.settings.focusMode !== "center" && this.settings.focusMode !== "center-and-zoom") {
			this.settings.focusMode = DEFAULT_SETTINGS.focusMode;
		}
		this.addSettingTab(new GraphSpotlightSettingTab(this.app, this));
		this.app.workspace.onLayoutReady(() => this.refresh());
		this.registerEvent(this.app.workspace.on("layout-change", () => this.refresh()));
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	private refresh(): void {
		const graphLeaves = new Set(this.app.workspace.getLeavesOfType("graph"));
		for (const [leaf, session] of this.sessions) {
			if (!graphLeaves.has(leaf) || !leaf.view.containerEl.isConnected) {
				session.stop();
				this.sessions.delete(leaf);
			}
		}
		for (const leaf of graphLeaves) {
			if (!this.sessions.has(leaf)) {
				this.sessions.set(leaf, new GraphSearchSession(leaf, () => this.settings.focusMode));
			}
		}
	}

	onunload(): void {
		for (const session of this.sessions.values()) session.stop();
		this.sessions.clear();
	}
}

class GraphSpotlightSettingTab extends PluginSettingTab {
	constructor(app: App, private readonly plugin: GraphSpotlightPlugin) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		containerEl.createEl("h2", { text: "Graph Spotlight" });
		new Setting(containerEl)
			.setName("検索結果をクリックしたとき")
			.setDesc("選択したノードを中央に表示する方法を選びます。拡大時は倍率10まで移動しながら拡大します。")
			.addDropdown((dropdown) =>
				dropdown
					.addOption("center", "中央へ移動")
					.addOption("center-and-zoom", "中央へ移動して拡大")
					.setValue(this.plugin.settings.focusMode)
					.onChange(async (value) => {
						this.plugin.settings.focusMode = value as FocusMode;
						await this.plugin.saveSettings();
					}),
			);
	}
}
