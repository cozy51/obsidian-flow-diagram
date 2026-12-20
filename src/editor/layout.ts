import dagre from "@dagrejs/dagre";
import { FlowModel, FlowNode, NodeView, Point } from "../flowchart/types";
import { displayText, hasImage } from "./display";

export interface Size {
	w: number;
	h: number;
}

/** 文字幅の概算（全角は約 2 倍） */
function textWidth(line: string, fs = 13): number {
	let w = 0;
	for (const ch of line) {
		const c = ch.codePointAt(0) ?? 0;
		w += c >= 0x2e80 ? 14 : c >= 0x20 && c < 0x7f ? 7.6 : 9;
	}
	return (w * fs) / 13;
}

export const DEFAULT_FONT = 13;

export function nodeSize(n: Pick<FlowNode, "label" | "shape">, nv?: NodeView): Size {
	const fs = nv?.fs ?? DEFAULT_FONT;
	const lines = (displayText(n.label) || " ").split("\n");
	const tw = Math.max(...lines.map((l) => textWidth(l, fs)));
	const lh = Math.round(fs * 1.55);
	let w = Math.max(64, Math.ceil(tw + 32));
	let h = Math.max(40, lines.length * lh + 20);
	if (hasImage(n.label)) {
		w = Math.max(w, 150);
		h += 100;
	}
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
	if (nv?.w) w = nv.w;
	if (nv?.h) h = nv.h;
	return { w, h };
}

export function sizeOf(model: FlowModel, n: FlowNode): Size {
	return nodeSize(n, model.view.nodeView[n.id]);
}

/**
 * dagre による自動配置。戻り値はノード左上の座標。
 * subgraph は compound graph として扱う（レーン表示中は使わない）。
 */
export function autoLayout(model: FlowModel, hidden: Set<string> = new Set(), useGroups = true): Record<string, Point> {
	const g = new dagre.graphlib.Graph({ compound: true, multigraph: true });
	// レーン表示中はレーンをまたぐ段差で図が長くなるため、段の間隔を詰める
	const ranksep = model.view.lanes !== "none" ? 40 : 60;
	g.setGraph({ rankdir: model.direction, nodesep: 40, ranksep, marginx: 20, marginy: 20 });
	g.setDefaultEdgeLabel(() => ({}));
	const nodes = model.nodes.filter((n) => !hidden.has(n.id));
	const sgIds = new Set(useGroups ? model.subgraphs.map((s) => s.id) : []);
	if (useGroups) {
		for (const s of model.subgraphs) g.setNode(`sg:${s.id}`, { label: s.title, paddingTop: 30 });
		for (const s of model.subgraphs) if (s.parent && sgIds.has(s.parent)) g.setParent(`sg:${s.id}`, `sg:${s.parent}`);
	}
	for (const n of nodes) {
		const s = sizeOf(model, n);
		g.setNode(n.id, { width: s.w, height: s.h });
		const p = model.nodeParent[n.id];
		if (p && sgIds.has(p)) g.setParent(n.id, `sg:${p}`);
	}
	for (const e of model.edges) {
		if (hidden.has(e.from) || hidden.has(e.to)) continue;
		g.setEdge(e.from, e.to, { width: e.label ? textWidth(e.label) + 8 : 0, height: e.label ? 18 : 0 }, e.key);
	}
	try {
		dagre.layout(g);
	} catch {
		// subgraph をまたぐ接続などで compound レイアウトが失敗した場合は subgraph を無視して再試行する
		if (useGroups) return autoLayout(model, hidden, false);
		throw new Error("layout failed");
	}
	const out: Record<string, Point> = {};
	for (const n of nodes) {
		const v = g.node(n.id);
		const s = sizeOf(model, n);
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
			const s = sizeOf(model, n);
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

export interface LaneBand extends Box {
	/** subgraph ID（レーン外は null） */
	id: string | null;
	title: string;
}

const LANE_PAD = 24;
const LANE_LABEL = 36;
const LANE_DEFAULT = 120;
/** 縦レーン（列）は部門名と処理が並んで見えるよう少し広めにする */
const LANE_DEFAULT_VERTICAL = 180;

/** ノードが属するトップレベルの subgraph（＝レーン） */
export function laneOf(model: FlowModel, nodeId: string): string | null {
	let p = model.nodeParent[nodeId] ?? null;
	const byId = new Map(model.subgraphs.map((s) => [s.id, s]));
	const guard = new Set<string>();
	while (p) {
		const s = byId.get(p);
		if (!s || guard.has(p)) return null;
		guard.add(p);
		if (!s.parent) return p;
		p = s.parent;
	}
	return null;
}

/**
 * スイムレーンの帯を計算する。
 * 自動配置・手動配置とも、レーンが離れたり重なったりしないよう隙間なく並べ、
 * レーンごとにノードを（レーン内の相対位置は保ったまま）ずらした座標も返す。
 */
export function laneLayout(model: FlowModel, pos: Record<string, Point>, visibleIds: string[]): { positions: Record<string, Point>; bands: LaneBand[] } {
	const horizontal = model.view.lanes !== "vertical"; // horizontal: 帯が横長（上下に並ぶ）
	const lanes = model.subgraphs.filter((s) => !s.parent);
	const groups = new Map<string | null, string[]>();
	for (const l of lanes) groups.set(l.id, []);
	for (const id of visibleIds) {
		if (!pos[id]) continue;
		const lane = laneOf(model, id);
		groups.set(lane, [...(groups.get(lane) ?? []), id]);
	}
	const nodeById = new Map(model.nodes.map((n) => [n.id, n]));
	const rect = (id: string, p: Point) => {
		const s = sizeOf(model, nodeById.get(id) as FlowNode);
		return horizontal ? { c0: p.y, c1: p.y + s.h, m0: p.x, m1: p.x + s.w } : { c0: p.x, c1: p.x + s.w, m0: p.y, m1: p.y + s.h };
	};
	const out: Record<string, Point> = { ...pos };
	const order: (string | null)[] = [...lanes.map((l) => l.id)];
	if ((groups.get(null)?.length ?? 0) > 0) order.push(null);

	let cursor = 0;
	const cross: { id: string | null; c0: number; c1: number }[] = [];
	let first = true;
	for (const id of order) {
		const members = groups.get(id) ?? [];
		const base = horizontal ? LANE_DEFAULT : LANE_DEFAULT_VERTICAL;
		const min = id ? (model.view.laneSize[id] ?? base) : base;
		if (members.length === 0) {
			if (first) cursor = 0;
			cross.push({ id, c0: cursor, c1: cursor + min });
			cursor += min;
			first = false;
			continue;
		}
		const rs = members.map((m) => rect(m, out[m]));
		const lo = Math.min(...rs.map((r) => r.c0));
		const hi = Math.max(...rs.map((r) => r.c1));
		const thick = Math.max(min, hi - lo + LANE_PAD * 2);
		// 帯の中央にそろえる。整数で計算し、手動配置で保存・再表示を繰り返しても位置がずれないようにする
		const offset = Math.round((thick - (hi - lo)) / 2);
		if (first) cursor = lo - offset;
		const delta = cursor + offset - lo;
		for (const m of members) {
			const p = out[m];
			out[m] = horizontal ? { x: p.x, y: p.y + delta } : { x: p.x + delta, y: p.y };
		}
		cross.push({ id, c0: cursor, c1: cursor + thick });
		cursor += thick;
		first = false;
	}
	const all = visibleIds.filter((id) => out[id]).map((id) => rect(id, out[id]));
	const m0 = (all.length ? Math.min(...all.map((r) => r.m0)) : 0) - LANE_PAD - LANE_LABEL;
	const m1 = (all.length ? Math.max(...all.map((r) => r.m1)) : 300) + LANE_PAD;
	const titleOf = (id: string | null) => (id ? (lanes.find((l) => l.id === id)?.title ?? id) : "（レーン外）");
	const bands: LaneBand[] = cross.map((c) =>
		horizontal
			? { id: c.id, title: titleOf(c.id), x: m0, y: c.c0, w: m1 - m0, h: c.c1 - c.c0 }
			: { id: c.id, title: titleOf(c.id), x: c.c0, y: m0, w: c.c1 - c.c0, h: m1 - m0 },
	);
	return { positions: out, bands };
}

const SNAP_GAP = 30;

/**
 * ノードを別のレーンへ移すときの座標。移動先レーンの中央に置き、
 * 同じ高さ（横レーンでは同じ横位置）に他のノードがあれば、その隣に並べる。
 * レーン外へ移す場合で帯がなければ、最後のレーンの外側に置く。
 */
export function snapToLane(
	model: FlowModel,
	pos: Record<string, Point>,
	bands: LaneBand[],
	ids: string[],
	lane: string | null,
): Record<string, Point> {
	const horizontal = model.view.lanes !== "vertical";
	const nodeById = new Map(model.nodes.map((n) => [n.id, n]));
	const band = bands.find((b) => b.id === lane);
	const last = bands[bands.length - 1];
	// 帯の中央（交差方向）
	const mid = band
		? horizontal
			? band.y + band.h / 2
			: band.x + band.w / 2
		: last
			? (horizontal ? last.y + last.h : last.x + last.w) + LANE_DEFAULT / 2
			: 0;
	const moving = new Set(ids);
	const placed: { id: string; c0: number; c1: number; m0: number; m1: number }[] = [];
	for (const n of model.nodes) {
		if (moving.has(n.id) || !pos[n.id] || laneOf(model, n.id) !== lane) continue;
		const s = sizeOf(model, n);
		const p = pos[n.id];
		placed.push(horizontal ? { id: n.id, c0: p.y, c1: p.y + s.h, m0: p.x, m1: p.x + s.w } : { id: n.id, c0: p.x, c1: p.x + s.w, m0: p.y, m1: p.y + s.h });
	}
	const out: Record<string, Point> = {};
	for (const id of ids) {
		const n = nodeById.get(id);
		const p = pos[id];
		if (!n || !p) continue;
		const s = sizeOf(model, n);
		const len = horizontal ? s.h : s.w;
		const m0 = horizontal ? p.x : p.y;
		const m1 = m0 + (horizontal ? s.w : s.h);
		let c0 = Math.round(mid - len / 2);
		// 進行方向で重なるノードと交差方向でも重なる場合は、隣へずらす
		for (let guard = 0; guard < placed.length + 1; guard++) {
			const hit = placed.find((q) => q.m0 < m1 && m0 < q.m1 && q.c0 < c0 + len && c0 < q.c1);
			if (!hit) break;
			c0 = Math.round(hit.c1 + SNAP_GAP);
		}
		placed.push({ id, c0, c1: c0 + len, m0, m1 });
		out[id] = horizontal ? { x: p.x, y: c0 } : { x: c0, y: p.y };
	}
	return out;
}

/**
 * レーンをドラッグして並べ替えるときの移動先。
 * index は移動するレーンを除いた並びでの位置、at は挿入位置を示す線の交差方向の座標。
 */
export function laneDropTarget(model: FlowModel, bands: LaneBand[], laneId: string, center: number): { index: number; at: number } {
	const horizontal = model.view.lanes !== "vertical";
	const others = bands.filter((b) => b.id && b.id !== laneId);
	const c0 = (b: LaneBand) => (horizontal ? b.y : b.x);
	const len = (b: LaneBand) => (horizontal ? b.h : b.w);
	const index = others.filter((b) => c0(b) + len(b) / 2 < center).length;
	if (others.length === 0) return { index: 0, at: center };
	const at = index < others.length ? c0(others[index]) : c0(others[others.length - 1]) + len(others[others.length - 1]);
	return { index, at };
}

/** レーンの区切り線の位置（縦レーンでは x、横レーンでは y） */
export function laneCuts(model: FlowModel, bands: LaneBand[]): number[] {
	const horizontal = model.view.lanes !== "vertical";
	const cuts = bands.map((b) => (horizontal ? b.y : b.x));
	const last = bands[bands.length - 1];
	if (last) cuts.push(horizontal ? last.y + last.h : last.x + last.w);
	return cuts;
}

const CUT_NEAR = 14;
const CUT_SHIFT = 22;

/**
 * 直角の接続線の折れ位置が区切り線に重なる場合、移動先（toward）側のレーンへずらす。
 * レーンの中央にあるノード同士を結ぶと、折れ位置（中間点）がちょうど区切り線になるため。
 */
export function avoidLaneCuts(center: number, cuts: number[], toward: number): number {
	const near = cuts.find((c) => Math.abs(c - center) < CUT_NEAR);
	if (near === undefined) return center;
	return near + (toward >= near ? CUT_SHIFT : -CUT_SHIFT);
}
