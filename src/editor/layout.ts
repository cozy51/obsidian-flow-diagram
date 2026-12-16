import dagre from "@dagrejs/dagre";
import { FlowModel, FlowNode, Point } from "../flowchart/types";

export interface Size {
	w: number;
	h: number;
}

/** 文字幅の概算（全角は約 2 倍） */
function textWidth(line: string): number {
	let w = 0;
	for (const ch of line) {
		const c = ch.codePointAt(0) ?? 0;
		w += c >= 0x2e80 ? 14 : c >= 0x20 && c < 0x7f ? 7.6 : 9;
	}
	return w;
}

export function nodeSize(n: Pick<FlowNode, "label" | "shape">): Size {
	const lines = (n.label || " ").split("\n");
	const tw = Math.max(...lines.map(textWidth));
	let w = Math.max(64, Math.ceil(tw + 32));
	let h = Math.max(40, lines.length * 20 + 20);
	switch (n.shape) {
		case "circle":
		case "doublecircle": {
			const d = Math.max(w, h) + (n.shape === "doublecircle" ? 12 : 0);
			w = d;
			h = d;
			break;
		}
		case "rhombus":
			w = Math.ceil(w * 1.4 + 10);
			h = Math.ceil(h * 1.5);
			break;
		case "hexagon":
		case "parallelogram":
		case "parallelogram-alt":
		case "trapezoid":
		case "trapezoid-alt":
		case "asymmetric":
			w += 30;
			break;
		case "cylinder":
			h += 16;
			break;
	}
	return { w, h };
}

/**
 * dagre による自動配置。戻り値はノード左上の座標。
 * subgraph は compound graph として扱う。
 */
export function autoLayout(model: FlowModel): Record<string, Point> {
	const g = new dagre.graphlib.Graph({ compound: true, multigraph: true });
	g.setGraph({ rankdir: model.direction, nodesep: 40, ranksep: 60, marginx: 20, marginy: 20 });
	g.setDefaultEdgeLabel(() => ({}));
	const sgIds = new Set(model.subgraphs.map((s) => s.id));
	for (const s of model.subgraphs) g.setNode(`sg:${s.id}`, { label: s.title, paddingTop: 30 });
	for (const s of model.subgraphs) if (s.parent && sgIds.has(s.parent)) g.setParent(`sg:${s.id}`, `sg:${s.parent}`);
	for (const n of model.nodes) {
		const s = nodeSize(n);
		g.setNode(n.id, { width: s.w, height: s.h });
		const p = model.nodeParent[n.id];
		if (p && sgIds.has(p)) g.setParent(n.id, `sg:${p}`);
	}
	for (const e of model.edges) {
		g.setEdge(e.from, e.to, { label: e.label, width: e.label ? textWidth(e.label) + 8 : 0, height: e.label ? 18 : 0 }, e.key);
	}
	try {
		dagre.layout(g);
	} catch {
		// subgraph をまたぐ接続などで compound レイアウトが失敗した場合は subgraph を無視して再試行する
		return autoLayout({ ...model, subgraphs: [], nodeParent: {} });
	}
	const out: Record<string, Point> = {};
	for (const n of model.nodes) {
		const v = g.node(n.id);
		const s = nodeSize(n);
		out[n.id] = { x: Math.round(v.x - s.w / 2), y: Math.round(v.y - s.h / 2) };
	}
	return out;
}

export interface Box {
	x: number;
	y: number;
	w: number;
	h: number;
}

/** subgraph の表示枠をメンバーノードの範囲から計算する */
export function subgraphBoxes(model: FlowModel, pos: Record<string, Point>): Record<string, Box> {
	const boxes: Record<string, Box> = {};
	const children = new Map<string, string[]>();
	for (const s of model.subgraphs) if (s.parent) children.set(s.parent, [...(children.get(s.parent) ?? []), s.id]);
	const visit = (id: string, guard: Set<string>): Box | null => {
		if (boxes[id]) return boxes[id];
		if (guard.has(id)) return null;
		guard.add(id);
		const rects: Box[] = [];
		for (const n of model.nodes) {
			if (model.nodeParent[n.id] !== id || !pos[n.id]) continue;
			const s = nodeSize(n);
			rects.push({ x: pos[n.id].x, y: pos[n.id].y, w: s.w, h: s.h });
		}
		for (const c of children.get(id) ?? []) {
			const b = visit(c, guard);
			if (b) rects.push(b);
		}
		if (rects.length === 0) return null;
		const minX = Math.min(...rects.map((r) => r.x)) - 16;
		const minY = Math.min(...rects.map((r) => r.y)) - 32;
		const maxX = Math.max(...rects.map((r) => r.x + r.w)) + 16;
		const maxY = Math.max(...rects.map((r) => r.y + r.h)) + 16;
		const b = { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
		boxes[id] = b;
		return b;
	};
	for (const s of model.subgraphs) visit(s.id, new Set());
	return boxes;
}
