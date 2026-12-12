import { App, getLanguage, Plugin, PluginSettingTab, Setting, WorkspaceLeaf } from "obsidian";

type FocusMode = "center" | "center-and-zoom";

interface GraphSpotlightSettings {
	focusMode: FocusMode;
}

const DEFAULT_SETTINGS: GraphSpotlightSettings = {
	focusMode: "center",
};

type PluginStrings = {
	searchPlaceholder: string;
	searchAriaLabel: string;
	resultCount: (count: number) => string;
	emptyResults: string;
	focusModeName: string;
	focusModeDescription: string;
	center: string;
	centerAndZoom: string;
};

const STRINGS: Record<"en" | "ja", PluginStrings> = {
	en: {
		searchPlaceholder: "Search nodes",
		searchAriaLabel: "Search graph nodes",
		resultCount: (count) => `${count} ${count === 1 ? "result" : "results"}`,
		emptyResults: "No matching nodes",
		focusModeName: "When clicking a search result",
		focusModeDescription: "Choose how to center the selected node.",
		center: "Center",
		centerAndZoom: "Center and zoom in",
	},
	ja: {
		searchPlaceholder: "ノードを検索",
		searchAriaLabel: "グラフ内のノードを検索",
		resultCount: (count) => `検索結果 ${count}件`,
		emptyResults: "一致するノードはありません",
		focusModeName: "検索結果をクリックしたとき",
		focusModeDescription: "選択したノードを中央に表示する方法を選びます。",
		center: "中央へ移動",
		centerAndZoom: "中央へ移動して拡大",
	},
};

function getStrings(): PluginStrings {
	const language = (typeof getLanguage === "function" ? getLanguage() : navigator.language).toLowerCase();
	return language.startsWith("ja") ? STRINGS.ja : STRINGS.en;
}

type GraphNode = {
	id: string;
	getDisplayText: () => string;
	x: number;
	y: number;
	getSize: () => number;
	text: { visible: boolean; alpha: number; x: number; y: number; scale: { x: number; y: number } };
	circle: { tint: number; alpha: number; scale: { x: number; y: number }; visible: boolean; destroyed?: boolean; zIndex: number };
	render: () => void;
};

type GlowGraphic = {
	position: { set: (x: number, y: number) => void };
	scale: { set: (x: number, y: number) => void };
	alpha: number;
	visible: boolean;
	destroyed?: boolean;
	zIndex: number;
	beginFill: (color: number, alpha: number) => GlowGraphic;
	drawCircle: (x: number, y: number, radius: number) => GlowGraphic;
	endFill: () => GlowGraphic;
	clear: () => GlowGraphic;
	destroy: () => void;
};

type GraphContainer = {
	children: Array<{ zIndex: number }>;
	addChildAt: (child: GlowGraphic, index: number) => void;
	removeChild: (child: GlowGraphic) => void;
};

type GraphRenderer = {
	nodes: GraphNode[];
	changed: () => void;
	getHighlightNode: () => GraphNode | null;
	hanger: GraphContainer;
	nodeScale: number;
	scale: number;
	width: number;
	height: number;
	setPan: (x: number, y: number) => void;
	zoomTo?: (scale: number, center?: { x: number; y: number }) => void;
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
	private focusedNode: GraphNode | null = null;
	private pulseFrame: number | null = null;
	private pulsingGlow: GlowGraphic | null = null;
	private stopped = false;

	constructor(
		private readonly leaf: WorkspaceLeaf,
		private readonly getFocusMode: () => FocusMode,
	) {
		const strings = getStrings();
		this.wrapper.className = "graph-spotlight";
		this.input.type = "search";
		this.input.placeholder = strings.searchPlaceholder;
		this.input.setAttribute("aria-label", strings.searchAriaLabel);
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
		this.input.addEventListener("keydown", this.onInputKeydown);
		this.resultToggle.addEventListener("click", this.onToggleResults);
		this.resultList.addEventListener("keydown", this.onResultKeydown);
	}

	private get view(): GraphLeafView {
		return this.leaf.view as unknown as GraphLeafView;
	}

	private get renderer(): GraphRenderer | null {
		return this.view.renderer ?? null;
	}

	private onInput = (): void => {
		this.focusedNode = null;
		this.apply();
	};

	private onInputKeydown = (event: KeyboardEvent): void => {
		if (event.key !== "ArrowDown" || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
		const firstResult = this.getResultButtons()[0];
		if (!firstResult) return;

		event.preventDefault();
		if (this.resultList.hidden) this.onToggleResults();
		firstResult.focus();
	};

	private onResultKeydown = (event: KeyboardEvent): void => {
		if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
		if (event.key === "Escape") {
			event.preventDefault();
			event.stopPropagation();
			this.input.focus();
			return;
		}
		if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
		const results = this.getResultButtons();
		const index = results.indexOf(event.target as HTMLButtonElement);
		if (index < 0 || results.length === 0) return;

		event.preventDefault();
		if (event.key === "ArrowUp" && index === 0) {
			this.input.focus();
			return;
		}
		const nextIndex = event.key === "ArrowDown"
			? (index + 1) % results.length
			: (index - 1 + results.length) % results.length;
		results[nextIndex].focus();
	};

	private getResultButtons(): HTMLButtonElement[] {
		return Array.from(this.resultList.querySelectorAll<HTMLButtonElement>(".graph-spotlight-result-item:not(.is-empty)"));
	}

	private onToggleResults = (): void => {
		this.resultList.hidden = !this.resultList.hidden;
		this.resultToggle.setAttribute("aria-expanded", String(!this.resultList.hidden));
		this.results.classList.toggle("is-collapsed", this.resultList.hidden);
	};

	private updateResults(nodes: GraphNode[], query: string, strings: PluginStrings): void {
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
		this.resultToggle.textContent = strings.resultCount(matches.length);
		this.resultList.hidden = false;
		this.resultToggle.setAttribute("aria-expanded", "true");
		this.results.classList.remove("is-collapsed");
		if (matches.length === 0) {
			const empty = document.createElement("div");
			empty.className = "graph-spotlight-result-item is-empty";
			empty.textContent = strings.emptyResults;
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
		if (typeof renderer.setPan !== "function") return;

		const focusMode = this.getFocusMode();
		const targetScale = focusMode === "center-and-zoom" ? Math.max(scale, 1) : scale;
		const pixelRatio = window.devicePixelRatio || 1;
		const centerX = (width / 2) * pixelRatio;
		const centerY = (height / 2) * pixelRatio;
		this.focusedNode = node;
		try {
			renderer.setPan(centerX - x * scale, centerY - y * scale);
			if (focusMode === "center-and-zoom" && typeof renderer.zoomTo === "function") {
				renderer.zoomTo(targetScale, { x: centerX, y: centerY });
			}
			renderer.changed();
		} catch {
			// Obsidian の内部グラフ API が変わった場合は、安全に何もしません。
		}
		this.pulseGlow(node, renderer);
	}

	private resetPulse(): void {
		if (this.pulseFrame !== null) {
			window.cancelAnimationFrame(this.pulseFrame);
			this.pulseFrame = null;
		}
		if (this.pulsingGlow && !this.pulsingGlow.destroyed) {
			this.pulsingGlow.scale.set(1, 1);
			this.pulsingGlow.alpha = 1;
		}
		this.pulsingGlow = null;
	}

	private pulseGlow(node: GraphNode, renderer: GraphRenderer): void {
		this.resetPulse();
		const glow = this.patches.get(node)?.glow;
		if (!glow || glow.destroyed) return;

		this.pulsingGlow = glow;
		let startedAt: number | null = null;
		const duration = 800;
		const animate = (timestamp: number): void => {
			if (this.stopped || this.pulsingGlow !== glow || glow.destroyed || !glow.visible) {
				this.resetPulse();
				return;
			}
			try {
				startedAt ??= timestamp;
				const progress = Math.min((timestamp - startedAt) / duration, 1);
				const pulse = Math.sin(progress * Math.PI);
				const scale = 1 + 0.45 * pulse;
				glow.scale.set(scale, scale);
				glow.alpha = 1 - 0.4 * pulse;
				renderer.changed();

				if (progress < 1) {
					this.pulseFrame = window.requestAnimationFrame(animate);
				} else {
					this.resetPulse();
					renderer.changed();
				}
			} catch {
				this.resetPulse();
			}
		};
		this.pulseFrame = window.requestAnimationFrame(animate);
	}

	private clearPatches(): void {
		this.resetPulse();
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
		const renderer = this.renderer;
		if (!renderer) return;
		this.clearPatches();
		const strings = getStrings();
		this.input.placeholder = strings.searchPlaceholder;
		this.input.setAttribute("aria-label", strings.searchAriaLabel);
		const query = this.input.value.normalize("NFC").trim().toLocaleLowerCase();
		this.updateResults(renderer.nodes, query, strings);
		if (!query) {
			renderer.changed();
			return;
		}
		const Graphics = (globalThis as typeof globalThis & { PIXI?: { Graphics: new () => GlowGraphic } }).PIXI?.Graphics;
		const normalize = (value: string): string => value.normalize("NFC").toLocaleLowerCase();
		const session = this;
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
				const forceLabel = session.focusedNode === this;
				original.call(this);
				if (forceLabel && this.text) {
					this.text.visible = true;
					this.text.alpha = 1;
					this.text.x = this.x;
					this.text.y = this.y + (this.getSize() + 5) * renderer.nodeScale;
					this.text.scale.x = renderer.nodeScale;
					this.text.scale.y = renderer.nodeScale;
				}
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
		this.input.removeEventListener("input", this.onInput);
		this.input.removeEventListener("keydown", this.onInputKeydown);
		this.resultToggle.removeEventListener("click", this.onToggleResults);
		this.resultList.removeEventListener("keydown", this.onResultKeydown);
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
		const strings = getStrings();
		containerEl.empty();
		containerEl.createEl("h2", { text: "Graph Spotlight" });
		new Setting(containerEl)
			.setName(strings.focusModeName)
			.setDesc(strings.focusModeDescription)
			.addDropdown((dropdown) =>
				dropdown
					.addOption("center", strings.center)
					.addOption("center-and-zoom", strings.centerAndZoom)
					.setValue(this.plugin.settings.focusMode)
					.onChange(async (value) => {
						this.plugin.settings.focusMode = value as FocusMode;
						await this.plugin.saveSettings();
					}),
			);
	}
}
