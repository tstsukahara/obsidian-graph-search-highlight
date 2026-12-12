import { Plugin, WorkspaceLeaf } from "obsidian";

type GraphNode = {
	id: string;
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
	private readonly wrapper = document.createElement("div");
	private readonly input = document.createElement("input");
	private patches = new Map<GraphNode, RenderPatch>();
	private stopped = false;

	constructor(private readonly leaf: WorkspaceLeaf) {
		this.wrapper.className = "graph-spotlight";
		this.input.type = "search";
		this.input.placeholder = "ノートを検索";
		this.input.setAttribute("aria-label", "グラフ内のノートを検索");
		this.wrapper.append(this.input);
		this.leaf.view.containerEl.append(this.wrapper);
		this.input.addEventListener("input", this.onInput);
	}

	private get view(): GraphLeafView {
		return this.leaf.view as unknown as GraphLeafView;
	}

	private get renderer(): GraphRenderer | null {
		return this.view.renderer ?? null;
	}

	private onInput = (): void => this.apply();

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

	private accentTint(): number {
		const color = getComputedStyle(document.body).getPropertyValue("--interactive-accent").trim();
		const canvas = document.createElement("canvas");
		const context = canvas.getContext("2d");
		if (!context) return 0x7f6df2;
		context.fillStyle = color || "#7f6df2";
		const resolved = context.fillStyle;
		const match = resolved.match(/^#([0-9a-f]{6})$/i);
		if (match) return Number.parseInt(match[1], 16);
		const rgb = resolved.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/i);
		return rgb ? (Number(rgb[1]) << 16) | (Number(rgb[2]) << 8) | Number(rgb[3]) : 0x7f6df2;
	}

	private apply(): void {
		if (this.stopped) return;
		const renderer = this.renderer;
		if (!renderer) return;
		this.clearPatches();
		const query = this.input.value.normalize("NFC").trim().toLocaleLowerCase();
		if (!query) {
			renderer.changed();
			return;
		}
		const accent = this.accentTint();
		const Graphics = (globalThis as typeof globalThis & { PIXI?: { Graphics: new () => GlowGraphic } }).PIXI?.Graphics;
		for (const node of renderer.nodes) {
			const original = node.render;
			const isMatch = node.id.endsWith(".md") && node.id.split("/").pop()!.slice(0, -3).normalize("NFC").toLocaleLowerCase().includes(query);
			let glow: GlowGraphic | undefined;
			if (isMatch && Graphics) {
				glow = new Graphics();
				glow.zIndex = node.circle.zIndex - 1;
				const radius = node.getSize() * renderer.nodeScale * 0.5;
				glow.beginFill(accent, 0.18).drawCircle(0, 0, radius + 13).endFill();
				glow.beginFill(accent, 0.32).drawCircle(0, 0, radius + 7).endFill();
				glow.beginFill(accent, 0.48).drawCircle(0, 0, radius + 3).endFill();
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
		this.clearPatches();
		this.renderer?.changed();
		this.wrapper.remove();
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
