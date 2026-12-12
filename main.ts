import { Plugin, WorkspaceLeaf, setIcon } from "obsidian";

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
	addChildAt: (child: GlowGraphic, index: number) => void;
	removeChild: (child: GlowGraphic) => void;
};

type GraphRenderer = {
	nodes: GraphNode[];
	changed: () => void;
	hanger: GraphContainer;
	nodeScale: number;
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
	private readonly control = document.createElement("div");
	private readonly toggle = document.createElement("div");
	private readonly wrapper = document.createElement("div");
	private readonly input = document.createElement("input");
	private readonly results = document.createElement("div");
	private readonly resultToggle = document.createElement("button");
	private readonly resultList = document.createElement("div");
	private patches = new Map<GraphNode, RenderPatch>();
	private stopped = false;

	constructor(private readonly leaf: WorkspaceLeaf) {
		this.control.className = "graph-spotlight-control";
		this.toggle.className = "clickable-icon graph-controls-button graph-spotlight-toggle";
		this.toggle.setAttribute("role", "button");
		this.toggle.setAttribute("tabindex", "0");
		this.toggle.setAttribute("aria-label", "ノード検索を開く");
		this.toggle.setAttribute("aria-expanded", "false");
		setIcon(this.toggle, "search");
		this.control.append(this.toggle);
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
		this.wrapper.hidden = true;
		this.control.append(this.wrapper);
		const controls = this.leaf.view.containerEl.querySelector(".graph-controls");
		const animateButton = controls?.querySelector(".graph-controls-button.mod-animate");
		if (animateButton) animateButton.after(this.control);
		else controls?.prepend(this.control);
		this.toggle.addEventListener("click", this.onToggle);
		this.toggle.addEventListener("keydown", this.onToggleKeydown);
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

	private onToggle = (): void => {
		this.wrapper.hidden = !this.wrapper.hidden;
		this.toggle.setAttribute("aria-expanded", String(!this.wrapper.hidden));
		this.toggle.setAttribute("aria-label", this.wrapper.hidden ? "ノード検索を開く" : "ノード検索を閉じる");
		if (!this.wrapper.hidden) this.input.focus();
	};

	private onToggleKeydown = (event: KeyboardEvent): void => {
		if (event.key === "Enter" || event.key === " ") {
			event.preventDefault();
			this.onToggle();
		}
	};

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
			.map((node) => node.getDisplayText() || node.id)
			.filter((name) => normalize(name).includes(query));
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
		for (const name of matches) {
			const item = document.createElement("div");
			item.className = "graph-spotlight-result-item";
			item.setAttribute("role", "listitem");
			item.textContent = name;
			item.title = name;
			this.resultList.append(item);
		}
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
		this.toggle.removeEventListener("click", this.onToggle);
		this.toggle.removeEventListener("keydown", this.onToggleKeydown);
		this.input.removeEventListener("input", this.onInput);
		this.resultToggle.removeEventListener("click", this.onToggleResults);
		this.clearPatches();
		this.renderer?.changed();
		this.wrapper.remove();
		this.control.remove();
	}
}

export default class GraphSpotlightPlugin extends Plugin {
	private sessions = new Map<WorkspaceLeaf, GraphSearchSession>();

	onload(): void {
		this.app.workspace.onLayoutReady(() => this.refresh());
		this.registerEvent(this.app.workspace.on("layout-change", () => this.refresh()));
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
			if (!this.sessions.has(leaf)) this.sessions.set(leaf, new GraphSearchSession(leaf));
		}
	}

	onunload(): void {
		for (const session of this.sessions.values()) session.stop();
		this.sessions.clear();
	}
}
