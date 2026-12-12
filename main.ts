import { App, getLanguage, Plugin, PluginSettingTab, setIcon, Setting, WorkspaceLeaf } from "obsidian";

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
	clearSearch: string;
	resultCount: (count: number) => string;
	emptyResults: string;
	focusModeName: string;
	focusModeDescription: string;
	center: string;
	centerAndZoom: string;
	focusSearchCommand: string;
};

const STRINGS: Record<"en" | "ja", PluginStrings> = {
	en: {
		searchPlaceholder: "Search nodes",
		searchAriaLabel: "Search graph nodes",
		clearSearch: "Clear search",
		resultCount: (count) => `${count} ${count === 1 ? "result" : "results"}`,
		emptyResults: "No matching nodes",
		focusModeName: "When clicking a search result",
		focusModeDescription: "Choose how to center the selected node.",
		center: "Center",
		centerAndZoom: "Center and zoom in",
		focusSearchCommand: "Focus graph search",
	},
	ja: {
		searchPlaceholder: "ノードを検索",
		searchAriaLabel: "グラフ内のノードを検索",
		clearSearch: "検索をクリア",
		resultCount: (count) => `検索結果 ${count}件`,
		emptyResults: "一致するノードはありません",
		focusModeName: "検索結果をクリックしたとき",
		focusModeDescription: "選択したノードを中央に表示する方法を選びます。",
		center: "中央へ移動",
		centerAndZoom: "中央へ移動して拡大",
		focusSearchCommand: "グラフ検索欄にフォーカス",
	},
};

function getStrings(): PluginStrings {
	const language = (typeof getLanguage === "function" ? getLanguage() : navigator.language).toLowerCase();
	return language.startsWith("ja") ? STRINGS.ja : STRINGS.en;
}

function normalizeSearchText(value: string): string {
	return value.normalize("NFC").toLocaleLowerCase();
}

type GraphCircle = {
	tint: number;
	alpha: number;
	scale: { x: number; y: number };
	visible: boolean;
	destroyed?: boolean;
	zIndex: number;
};

type GraphNode = {
	id: string;
	getDisplayText: () => string;
	x: number;
	y: number;
	getSize: () => number;
	text: { visible: boolean; alpha: number; x: number; y: number; scale: { x: number; y: number } };
	circle?: GraphCircle | null;
	render: () => void;
};

type GlowGraphic = {
	parent: GraphContainer | null;
	eventMode: "none";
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
};

type GraphRenderer = {
	nodes: GraphNode[];
	changed: () => void;
	setData: (data: unknown) => void;
	hanger: GraphContainer | null;
	nodeScale: number;
	scale: number;
	width: number;
	height: number;
	setPan: (x: number, y: number) => void;
	zoomTo?: (scale: number, center?: { x: number; y: number }) => void;
};

type GraphLeafView = {
	renderer?: GraphRenderer;
};

type SearchResult = {
	node: GraphNode;
	name: string;
};

type NodeGlow = {
	graphic: GlowGraphic;
	tint?: number;
	radius?: number;
	width?: number;
};

type RenderPatch = {
	isMatch: boolean;
	restore: () => void;
	glow?: NodeGlow;
};

class GraphSearchSession {
	private readonly wrapper = document.createElement("div");
	private readonly inputWrapper = document.createElement("div");
	private readonly searchIcon = document.createElement("span");
	private readonly input = document.createElement("input");
	private readonly clearButton = document.createElement("button");
	private readonly results = document.createElement("div");
	private readonly resultToggle = document.createElement("button");
	private readonly resultList = document.createElement("div");
	readonly view: WorkspaceLeaf["view"];
	private readonly renderer: GraphRenderer | null;
	private readonly restoreSetData?: () => void;
	private readonly patches = new Map<GraphNode, RenderPatch>();
	private query = "";
	private matches: SearchResult[] = [];
	private focusedNode: GraphNode | null = null;
	private pendingPulse: GraphNode | null = null;
	private pulseFrame: number | null = null;
	private pulsingGlow: GlowGraphic | null = null;
	private stopped = false;

	constructor(
		leaf: WorkspaceLeaf,
		private readonly getFocusMode: () => FocusMode,
	) {
		this.view = leaf.view;
		this.renderer = (this.view as unknown as GraphLeafView).renderer ?? null;
		if (this.renderer) this.restoreSetData = this.watchGraphData(this.renderer);

		const strings = getStrings();
		this.wrapper.className = "graph-search-highlight";
		this.inputWrapper.className = "graph-search-highlight-input-wrapper";
		this.searchIcon.className = "graph-search-highlight-search-icon";
		this.searchIcon.setAttribute("aria-hidden", "true");
		setIcon(this.searchIcon, "search");
		this.input.type = "search";
		this.input.placeholder = strings.searchPlaceholder;
		this.input.setAttribute("aria-label", strings.searchAriaLabel);
		this.clearButton.className = "graph-search-highlight-clear";
		this.clearButton.type = "button";
		this.clearButton.setAttribute("aria-label", strings.clearSearch);
		this.clearButton.textContent = "×";
		this.clearButton.hidden = true;
		this.inputWrapper.append(this.searchIcon, this.input, this.clearButton);
		this.results.className = "graph-search-highlight-results";
		this.results.hidden = true;
		this.resultToggle.className = "graph-search-highlight-result-toggle";
		this.resultToggle.type = "button";
		this.resultToggle.setAttribute("aria-expanded", "true");
		this.resultList.className = "graph-search-highlight-result-list";
		this.resultList.setAttribute("role", "list");
		this.results.append(this.resultToggle, this.resultList);
		this.wrapper.append(this.inputWrapper, this.results);
		this.view.containerEl.append(this.wrapper);
		this.input.addEventListener("input", this.onInput);
		this.input.addEventListener("keydown", this.onInputKeydown);
		this.clearButton.addEventListener("click", this.onClearSearch);
		this.resultToggle.addEventListener("click", this.onToggleResults);
		this.resultList.addEventListener("keydown", this.onResultKeydown);
	}

	private watchGraphData(renderer: GraphRenderer): (() => void) | undefined {
		const original = renderer.setData;
		if (typeof original !== "function") return;

		const descriptor = Object.getOwnPropertyDescriptor(renderer, "setData");
		const session = this;
		const patched = function (this: GraphRenderer, data: unknown): void {
			original.call(this, data);
			if (session.query) session.apply();
		};
		renderer.setData = patched;
		return () => {
			if (renderer.setData !== patched) return;
			if (descriptor) Object.defineProperty(renderer, "setData", descriptor);
			else delete renderer.setData;
		};
	}

	private onInput = (): void => {
		this.clearButton.hidden = !this.input.value;
		this.focusedNode = this.pendingPulse = null;
		this.resetPulse();
		this.query = normalizeSearchText(this.input.value.trim());
		this.apply(true);
	};

	private onClearSearch = (): void => {
		this.input.value = "";
		this.onInput();
		this.input.focus();
	};

	private onInputKeydown = (event: KeyboardEvent): void => {
		if (event.key !== "ArrowDown" || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
		const firstResult = this.getResultButtons()[0];
		if (!firstResult) return;

		event.preventDefault();
		if (this.resultList.hidden) this.onToggleResults();
		firstResult.focus();
	};

	focusSearch(): void {
		if (!this.stopped && this.wrapper.isConnected) this.input.focus();
	}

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
		return Array.from(this.resultList.querySelectorAll<HTMLButtonElement>(".graph-search-highlight-result-item:not(.is-empty)"));
	}

	private onToggleResults = (): void => {
		this.setResultsCollapsed(!this.resultList.hidden);
	};

	private setResultsCollapsed(collapsed: boolean): void {
		this.resultList.hidden = collapsed;
		this.resultToggle.setAttribute("aria-expanded", String(!collapsed));
		this.results.classList.toggle("is-collapsed", collapsed);
	}

	private updateResults(matches: SearchResult[], reopen: boolean): void {
		if (!this.query) {
			this.matches = [];
			this.resultList.replaceChildren();
			this.results.hidden = true;
			return;
		}
		if (reopen) this.setResultsCollapsed(false);

		if (!this.results.hidden && matches.length === this.matches.length &&
			matches.every(({ node, name }, index) => node === this.matches[index].node && name === this.matches[index].name)) return;

		const focusedIndex = this.getResultButtons().indexOf(
			this.resultList.ownerDocument.activeElement as HTMLButtonElement,
		);
		const focusedResult = this.matches[focusedIndex]?.node;
		this.matches = matches;
		this.results.hidden = false;
		const strings = getStrings();
		this.resultToggle.textContent = strings.resultCount(matches.length);
		this.resultList.replaceChildren();

		if (matches.length === 0) {
			const empty = document.createElement("div");
			empty.className = "graph-search-highlight-result-item is-empty";
			empty.textContent = strings.emptyResults;
			this.resultList.append(empty);
		}
		let focusTarget: HTMLElement = this.input;
		for (const { node, name } of matches) {
			const item = document.createElement("button");
			item.className = "graph-search-highlight-result-item";
			item.type = "button";
			item.setAttribute("role", "listitem");
			item.textContent = name;
			item.title = name;
			item.addEventListener("click", () => this.focusNode(node));
			this.resultList.append(item);
			if (node === focusedResult) focusTarget = item;
		}
		if (focusedResult) focusTarget.focus();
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
		this.resetPulse();
		this.focusedNode = this.pendingPulse = node;
		try {
			renderer.setPan(centerX - x * scale, centerY - y * scale);
			if (focusMode === "center-and-zoom" && typeof renderer.zoomTo === "function") {
				renderer.zoomTo(targetScale, { x: centerX, y: centerY });
			}
			renderer.changed();
		} catch {
			// Obsidian の内部グラフ API が変わった場合は、安全に何もしません。
		}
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

	private pulseGlow(glow: GlowGraphic, renderer: GraphRenderer): void {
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

	private removeGlow(patch: RenderPatch): void {
		const graphic = patch.glow?.graphic;
		if (!graphic) return;

		if (this.pulsingGlow === graphic) this.resetPulse();
		if (!graphic.destroyed) graphic.destroy();
		patch.glow = undefined;
	}

	private removePatch(node: GraphNode, patch: RenderPatch): void {
		if (this.focusedNode === node) this.focusedNode = null;
		if (this.pendingPulse === node) this.pendingPulse = null;
		patch.restore();
		this.removeGlow(patch);
		this.patches.delete(node);
	}

	private patchNode(node: GraphNode, renderer: GraphRenderer, isMatch: boolean): void {
		const original = node.render;
		const descriptor = Object.getOwnPropertyDescriptor(node, "render");
		const session = this;
		let active = true;
		const patched = function (this: GraphNode): void {
			original.call(this);
			if (active) session.renderNode(this, renderer, patch);
		};
		const patch: RenderPatch = {
			isMatch,
			restore: () => {
				active = false;
				if (node.render !== patched) return;
				if (descriptor) Object.defineProperty(node, "render", descriptor);
				else delete node.render;
			},
		};
		node.render = patched;
		this.patches.set(node, patch);
	}

	private renderNode(node: GraphNode, renderer: GraphRenderer, patch: RenderPatch): void {
		if (this.focusedNode === node && node.text) {
			node.text.visible = true;
			node.text.alpha = 1;
			node.text.x = node.x;
			node.text.y = node.y + (node.getSize() + 5) * renderer.nodeScale;
			node.text.scale.x = node.text.scale.y = renderer.nodeScale;
		}

		const { circle } = node;
		const { hanger } = renderer;
		if (!circle || circle.destroyed || !circle.visible || !hanger) {
			const graphic = patch.glow?.graphic;
			if (graphic && !graphic.destroyed) graphic.visible = false;
			return;
		}
		if (!patch.isMatch) {
			circle.alpha *= 0.14;
			return;
		}

		circle.alpha = 1;
		circle.scale.x *= 2;
		circle.scale.y *= 2;
		const glow = this.renderGlow(node, circle, hanger, renderer, patch);
		if (glow && this.pendingPulse === node) {
			this.pendingPulse = null;
			this.pulseGlow(glow, renderer);
		}
	}

	private renderGlow(
		node: GraphNode, circle: GraphCircle, hanger: GraphContainer, renderer: GraphRenderer, patch: RenderPatch,
	): GlowGraphic | undefined {
		let glow = patch.glow;
		if (!glow || glow.graphic.destroyed || glow.graphic.parent !== hanger) {
			this.removeGlow(patch);
			const Graphics = (globalThis as typeof globalThis & { PIXI?: { Graphics: new () => GlowGraphic } }).PIXI?.Graphics;
			if (!Graphics) return;

			const graphic = new Graphics();
			graphic.eventMode = "none";
			graphic.zIndex = circle.zIndex - 1;
			const nodeIndex = hanger.children.findIndex((child) => child === circle);
			hanger.addChildAt(graphic, Math.max(0, nodeIndex));
			glow = { graphic };
			patch.glow = glow;
		}

		const { graphic } = glow;
		const { tint } = circle;
		const radius = node.getSize() * renderer.nodeScale * 2;
		// The graph transform also scales the halo. Keep at least 5 CSS pixels beyond the node.
		const minWidth = 5 * (window.devicePixelRatio || 1) / renderer.scale;
		const width = Math.max(radius * 0.75, minWidth);
		if (glow.tint !== tint || glow.radius !== radius || glow.width !== width) {
			glow.tint = tint;
			glow.radius = radius;
			glow.width = width;
			graphic.clear();
			graphic.beginFill(tint, 0.18).drawCircle(0, 0, radius + width).endFill();
			graphic.beginFill(tint, 0.32).drawCircle(0, 0, radius + width * (11 / 18)).endFill();
			graphic.beginFill(tint, 0.48).drawCircle(0, 0, radius + width * (5 / 18)).endFill();
		}
		graphic.position.set(node.x, node.y);
		graphic.visible = true;
		return graphic;
	}

	private apply(reopen = false): void {
		const { renderer, query } = this;
		if (this.stopped || !renderer) return;

		const activeNodes = new Set<GraphNode>(query ? renderer.nodes : []);
		for (const [node, patch] of this.patches) {
			if (!activeNodes.has(node)) this.removePatch(node, patch);
		}

		const matches: SearchResult[] = [];
		for (const node of activeNodes) {
			const name = node.getDisplayText() || node.id;
			const isMatch = normalizeSearchText(name).includes(query);
			if (isMatch) matches.push({ node, name });

			const patch = this.patches.get(node);
			if (!patch) {
				this.patchNode(node, renderer, isMatch);
			} else if (patch.isMatch !== isMatch) {
				patch.isMatch = isMatch;
				if (!isMatch) this.removeGlow(patch);
			}
		}

		this.updateResults(matches, reopen);
		renderer.changed();
	}

	stop(): void {
		if (this.stopped) return;
		this.stopped = true;
		this.input.removeEventListener("input", this.onInput);
		this.input.removeEventListener("keydown", this.onInputKeydown);
		this.clearButton.removeEventListener("click", this.onClearSearch);
		this.resultToggle.removeEventListener("click", this.onToggleResults);
		this.resultList.removeEventListener("keydown", this.onResultKeydown);
		this.restoreSetData?.();
		for (const [node, patch] of this.patches) this.removePatch(node, patch);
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
		this.addCommand({
			id: "focus-graph-search",
			name: getStrings().focusSearchCommand,
			checkCallback: (checking) => {
				const activeLeaf = this.app.workspace.activeLeaf;
				const session = activeLeaf ? this.sessions.get(activeLeaf) : undefined;
				if (!session) return false;

				if (!checking) session.focusSearch();
				return true;
			},
		});
		this.app.workspace.onLayoutReady(() => this.refresh());
		this.registerEvent(this.app.workspace.on("layout-change", () => this.refresh()));
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	private refresh(): void {
		const graphLeaves = new Set(this.app.workspace.getLeavesOfType("graph"));
		for (const [leaf, session] of this.sessions) {
			if (!graphLeaves.has(leaf) || leaf.view !== session.view || !leaf.view.containerEl.isConnected) {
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
