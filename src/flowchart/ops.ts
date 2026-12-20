import { CATEGORY_BY_CLASS, CATEGORY_GROUPS } from "./categories";
import { normalizeProps, setProp } from "./style";
import {
	Direction,
	EdgeRouting,
	FlowEdge,
	FlowModel,
	FlowNode,
	FlowSubgraph,
	Head,
	LaneMode,
	ThemeId,
	LineType,
	NodeView,
	Point,
	Shape,
} from "./types";

/**
 * モデルに対する編集操作（すべて純粋関数・新しいモデルを返す）。
 * GUI 側はこれらを呼び出し、結果を履歴（元に戻す・やり直す）に積む。
 */

export function cloneModel(m: FlowModel): FlowModel {
	return {
		direction: m.direction,
		nodes: m.nodes.map((n) => ({ ...n, classes: [...n.classes] })),
		edges: m.edges.map((e) => ({ ...e })),
		subgraphs: m.subgraphs.map((s) => ({ ...s })),
		nodeParent: { ...m.nodeParent },
		layout: m.layout,
		positions: Object.fromEntries(Object.entries(m.positions).map(([k, v]) => [k, { ...v }])),
		styles: { ...m.styles },
		classDefs: { ...m.classDefs },
		view: {
			...m.view,
			nodeView: Object.fromEntries(Object.entries(m.view.nodeView).map(([k, v]) => [k, { ...v }])),
			collapsed: [...m.view.collapsed],
			laneSize: { ...m.view.laneSize },
		},
	};
}

const RESERVED = new Set(["end", "graph", "flowchart", "subgraph", "style", "class", "classDef", "click", "linkStyle", "direction"]);

function freshId(m: FlowModel, prefix: string, extra: Set<string> = new Set()): string {
	const used = new Set<string>([...m.nodes.map((n) => n.id), ...m.subgraphs.map((s) => s.id), ...extra]);
	for (let i = 1; ; i++) {
		const id = `${prefix}${i}`;
		if (!used.has(id) && !RESERVED.has(id)) return id;
	}
}

export function newNodeId(m: FlowModel): string {
	return freshId(m, "N");
}

function newEdgeKey(m: FlowModel): string {
	const used = new Set(m.edges.map((e) => e.key));
	for (let i = m.edges.length + 1; ; i++) {
		const k = `g${i}`;
		if (!used.has(k)) return k;
	}
}

export function addNode(m: FlowModel, label: string, pos?: Point, parent: string | null = null): { model: FlowModel; id: string } {
	const r = cloneModel(m);
	const id = newNodeId(r);
	r.nodes.push({ id, label, shape: "rect", markdown: false, classes: [] });
	r.nodeParent[id] = parent && r.subgraphs.some((s) => s.id === parent) ? parent : null;
	if (pos) r.positions[id] = { ...pos };
	return { model: r, id };
}

export function addEdge(m: FlowModel, from: string, to: string, label = ""): FlowModel {
	if (!m.nodes.some((n) => n.id === from) || !m.nodes.some((n) => n.id === to)) return m;
	const r = cloneModel(m);
	const e: FlowEdge = { key: newEdgeKey(r), from, to, label, line: "solid", start: "none", end: "arrow", length: 1, style: "" };
	r.edges.push(e);
	return r;
}

export type AddSide = "next" | "prev" | "branch";

/**
 * 選択ノードの周囲の「＋」ボタンによる追加。新ノードは基準ノードと同じグループに入る。
 * - next: 選択ノード → 新ノード
 * - prev: 新ノード → 選択ノード
 * - branch: 選択ノードの親 → 新ノード（親がなければ選択ノード → 新ノード）
 */
export function addConnectedNode(
	m: FlowModel,
	baseId: string,
	side: AddSide,
	label: string,
	pos?: Point,
): { model: FlowModel; id: string } {
	const added = addNode(m, label, pos, m.nodeParent[baseId] ?? null);
	let r = added.model;
	const id = added.id;
	if (side === "next") r = addEdge(r, baseId, id);
	else if (side === "prev") r = addEdge(r, id, baseId);
	else {
		const parent = m.edges.find((e) => e.to === baseId && e.from !== baseId);
		r = parent ? addEdge(r, parent.from, id) : addEdge(r, baseId, id);
	}
	return { model: r, id };
}

/** 接続線の途中にノードを挿入する */
export function insertNodeOnEdge(m: FlowModel, edgeKey: string, label: string, pos?: Point): { model: FlowModel; id: string } {
	const e = m.edges.find((x) => x.key === edgeKey);
	if (!e) return { model: m, id: "" };
	const added = addNode(m, label, pos, m.nodeParent[e.from] ?? null);
	let r = added.model;
	const target = r.edges.find((x) => x.key === edgeKey) as FlowEdge;
	const oldTo = target.to;
	target.to = added.id;
	r = addEdge(r, added.id, oldTo);
	return { model: r, id: added.id };
}

export function deleteElements(m: FlowModel, nodeIds: string[], edgeKeys: string[]): FlowModel {
	if (nodeIds.length === 0 && edgeKeys.length === 0) return m;
	const ns = new Set(nodeIds);
	const es = new Set(edgeKeys);
	const r = cloneModel(m);
	r.nodes = r.nodes.filter((n) => !ns.has(n.id));
	r.edges = r.edges.filter((e) => !es.has(e.key) && !ns.has(e.from) && !ns.has(e.to));
	for (const id of ns) {
		delete r.positions[id];
		delete r.nodeParent[id];
		delete r.styles[id];
		delete r.view.nodeView[id];
	}
	r.view.collapsed = r.view.collapsed.filter((id) => !ns.has(id));
	return r;
}

function mapNodes(m: FlowModel, ids: string[], fn: (n: FlowNode) => void): FlowModel {
	const set = new Set(ids);
	if (!m.nodes.some((n) => set.has(n.id))) return m;
	const r = cloneModel(m);
	for (const n of r.nodes) if (set.has(n.id)) fn(n);
	return r;
}

function mapEdges(m: FlowModel, keys: string[], fn: (e: FlowEdge) => void): FlowModel {
	const set = new Set(keys);
	if (!m.edges.some((e) => set.has(e.key))) return m;
	const r = cloneModel(m);
	for (const e of r.edges) if (set.has(e.key)) fn(e);
	return r;
}

export function setNodeLabel(m: FlowModel, id: string, label: string): FlowModel {
	const n = m.nodes.find((x) => x.id === id);
	if (!n || n.label === label) return m;
	return mapNodes(m, [id], (x) => (x.label = label));
}

export function setNodeShape(m: FlowModel, ids: string[], shape: Shape): FlowModel {
	return mapNodes(m, ids, (n) => (n.shape = shape));
}

/** style 文のプロパティを設定（value が空なら削除）。ノード・グループ共通 */
export function setStyleProp(m: FlowModel, ids: string[], key: string, value: string | undefined): FlowModel {
	const r = cloneModel(m);
	for (const id of ids) {
		const next = normalizeProps(setProp(r.styles[id] ?? "", key, value));
		if (next) r.styles[id] = next;
		else delete r.styles[id];
	}
	return r;
}

export function setEdgeLabel(m: FlowModel, key: string, label: string): FlowModel {
	const e = m.edges.find((x) => x.key === key);
	if (!e || e.label === label) return m;
	return mapEdges(m, [key], (x) => (x.label = label));
}

export interface EdgePatch {
	line?: LineType;
	start?: Head;
	end?: Head;
	length?: number;
}

export function setEdgeProps(m: FlowModel, keys: string[], patch: EdgePatch): FlowModel {
	return mapEdges(m, keys, (e) => Object.assign(e, patch));
}

/** linkStyle のプロパティ（線の色など） */
export function setEdgeStyleProp(m: FlowModel, keys: string[], key: string, value: string | undefined): FlowModel {
	return mapEdges(m, keys, (e) => (e.style = normalizeProps(setProp(e.style, key, value))));
}

/** 接続先・接続元の変更 */
export function reconnectEdge(m: FlowModel, key: string, from: string, to: string): FlowModel {
	return mapEdges(m, [key], (e) => {
		e.from = from;
		e.to = to;
	});
}

/** 接続線の向きを反転 */
export function reverseEdges(m: FlowModel, keys: string[]): FlowModel {
	return mapEdges(m, keys, (e) => {
		[e.from, e.to] = [e.to, e.from];
		[e.start, e.end] = [e.end, e.start];
	});
}

export function setDirection(m: FlowModel, d: Direction): FlowModel {
	if (m.direction === d) return m;
	const r = cloneModel(m);
	r.direction = d;
	return r;
}

/** 手動配置に切り替え、全ノードの座標を保存する */
export function setManualPositions(m: FlowModel, positions: Record<string, Point>): FlowModel {
	const r = cloneModel(m);
	r.layout = "manual";
	r.positions = {};
	for (const n of r.nodes) if (positions[n.id]) r.positions[n.id] = { x: Math.round(positions[n.id].x), y: Math.round(positions[n.id].y) };
	return r;
}

/** 自動整列（手動座標を破棄） */
export function setAutoLayout(m: FlowModel): FlowModel {
	const r = cloneModel(m);
	r.layout = "auto";
	r.positions = {};
	return r;
}

// ===== グループ（subgraph） =====

function descendantsOf(m: FlowModel, id: string): Set<string> {
	const out = new Set<string>([id]);
	let grew = true;
	while (grew) {
		grew = false;
		for (const s of m.subgraphs) {
			if (s.parent && out.has(s.parent) && !out.has(s.id)) {
				out.add(s.id);
				grew = true;
			}
		}
	}
	return out;
}

/** 選択ノードをまとめて新しいグループを作る */
export function addGroup(m: FlowModel, title: string, nodeIds: string[]): { model: FlowModel; id: string } {
	const r = cloneModel(m);
	const id = freshId(r, "G");
	const parents = new Set(nodeIds.map((n) => r.nodeParent[n] ?? null));
	const parent = parents.size === 1 ? [...parents][0] : null;
	r.subgraphs.push({ id, title, parent, direction: null });
	for (const n of nodeIds) if (r.nodes.some((x) => x.id === n)) r.nodeParent[n] = id;
	return { model: r, id };
}

/** グループを削除（中のノード・グループは親へ移す） */
export function deleteGroup(m: FlowModel, id: string): FlowModel {
	const sg = m.subgraphs.find((s) => s.id === id);
	if (!sg) return m;
	const r = cloneModel(m);
	r.subgraphs = r.subgraphs.filter((s) => s.id !== id);
	for (const s of r.subgraphs) if (s.parent === id) s.parent = sg.parent;
	for (const n of r.nodes) if (r.nodeParent[n.id] === id) r.nodeParent[n.id] = sg.parent;
	delete r.styles[id];
	delete r.view.laneSize[id];
	return r;
}

export function renameGroup(m: FlowModel, id: string, title: string): FlowModel {
	const sg = m.subgraphs.find((s) => s.id === id);
	if (!sg || sg.title === title || !title) return m;
	const r = cloneModel(m);
	(r.subgraphs.find((s) => s.id === id) as FlowSubgraph).title = title;
	return r;
}

/** ノードを別のグループへ移動（null はグループ外） */
export function moveNodesToGroup(m: FlowModel, ids: string[], group: string | null): FlowModel {
	if (group && !m.subgraphs.some((s) => s.id === group)) return m;
	if (ids.every((id) => (m.nodeParent[id] ?? null) === group)) return m;
	const r = cloneModel(m);
	for (const id of ids) if (r.nodes.some((n) => n.id === id)) r.nodeParent[id] = group;
	return r;
}

/** グループを別のグループの中へ移動（null はトップレベル） */
export function moveGroupToGroup(m: FlowModel, id: string, parent: string | null): FlowModel {
	if (parent && descendantsOf(m, id).has(parent)) return m;
	const r = cloneModel(m);
	const sg = r.subgraphs.find((s) => s.id === id);
	if (!sg || sg.parent === parent) return m;
	sg.parent = parent;
	return r;
}

/** 同じ親を持つグループの中で順序を移動（delta=-1 で前へ） */
export function reorderGroup(m: FlowModel, id: string, delta: number): FlowModel {
	const sg = m.subgraphs.find((s) => s.id === id);
	if (!sg) return m;
	const siblings = m.subgraphs.filter((s) => s.parent === sg.parent);
	const i = siblings.findIndex((s) => s.id === id);
	const j = i + delta;
	if (j < 0 || j >= siblings.length) return m;
	const r = cloneModel(m);
	const a = r.subgraphs.findIndex((s) => s.id === id);
	const b = r.subgraphs.findIndex((s) => s.id === siblings[j].id);
	[r.subgraphs[a], r.subgraphs[b]] = [r.subgraphs[b], r.subgraphs[a]];
	return r;
}

/** 同じ親を持つグループの中で、index 番目（自身を除いた並びでの位置）へ移動する */
export function moveGroupTo(m: FlowModel, id: string, index: number): FlowModel {
	const sg = m.subgraphs.find((s) => s.id === id);
	if (!sg) return m;
	const slots: number[] = [];
	m.subgraphs.forEach((s, i) => s.parent === sg.parent && slots.push(i));
	const order = slots.map((i) => m.subgraphs[i].id).filter((x) => x !== id);
	order.splice(Math.max(0, Math.min(index, order.length)), 0, id);
	if (order.every((x, k) => m.subgraphs[slots[k]].id === x)) return m;
	const r = cloneModel(m);
	const byId = new Map(r.subgraphs.map((s) => [s.id, s]));
	const next = [...r.subgraphs];
	slots.forEach((slot, k) => (next[slot] = byId.get(order[k]) as typeof next[number]));
	r.subgraphs = next;
	return r;
}

// ===== 複製・コピー・貼り付け =====

export interface Clipboard {
	nodes: FlowNode[];
	edges: FlowEdge[];
	styles: Record<string, string>;
	positions: Record<string, Point>;
	nodeView: Record<string, NodeView>;
}

export function copyElements(m: FlowModel, nodeIds: string[], positions: Record<string, Point>): Clipboard {
	const set = new Set(nodeIds);
	return {
		nodes: m.nodes.filter((n) => set.has(n.id)).map((n) => ({ ...n, classes: [...n.classes] })),
		edges: m.edges.filter((e) => set.has(e.from) && set.has(e.to)).map((e) => ({ ...e })),
		styles: Object.fromEntries(Object.entries(m.styles).filter(([k]) => set.has(k))),
		positions: Object.fromEntries(nodeIds.filter((id) => positions[id]).map((id) => [id, { ...positions[id] }])),
		nodeView: Object.fromEntries(Object.entries(m.view.nodeView).filter(([k]) => set.has(k))),
	};
}

/** 貼り付け。新しい ID を割り当て、選択用に新 ID の一覧を返す */
export function pasteElements(m: FlowModel, clip: Clipboard, offset: Point, group: string | null = null): { model: FlowModel; ids: string[] } {
	if (clip.nodes.length === 0) return { model: m, ids: [] };
	let r = cloneModel(m);
	const map = new Map<string, string>();
	const taken = new Set<string>();
	for (const n of clip.nodes) {
		const id = freshId(r, "N", taken);
		taken.add(id);
		map.set(n.id, id);
		r.nodes.push({ ...n, id, classes: [...n.classes] });
		r.nodeParent[id] = group && r.subgraphs.some((s) => s.id === group) ? group : null;
		if (clip.styles[n.id]) r.styles[id] = clip.styles[n.id];
		if (clip.nodeView[n.id]) r.view.nodeView[id] = { ...clip.nodeView[n.id] };
		const p = clip.positions[n.id];
		if (p && r.layout === "manual") r.positions[id] = { x: Math.round(p.x + offset.x), y: Math.round(p.y + offset.y) };
	}
	for (const e of clip.edges) {
		r = addEdge(r, map.get(e.from) as string, map.get(e.to) as string, e.label);
		const added = r.edges[r.edges.length - 1];
		Object.assign(added, { line: e.line, start: e.start, end: e.end, length: e.length, style: e.style });
	}
	return { model: r, ids: [...map.values()] };
}

// ===== 種別（なぜなぜ分析・FTA など） =====

/** 種別を設定（同じグループの他の種別は外す）。cls=null で解除 */
export function setCategory(m: FlowModel, ids: string[], groupKey: string, cls: string | null): FlowModel {
	const group = CATEGORY_GROUPS.find((g) => g.key === groupKey);
	if (!group) return m;
	const groupClasses = new Set(group.items.map((c) => c.cls));
	const cat = cls ? CATEGORY_BY_CLASS[cls] : undefined;
	return mapNodes(m, ids, (n) => {
		const prev = n.classes.find((c) => groupClasses.has(c));
		n.classes = n.classes.filter((c) => !groupClasses.has(c));
		if (!cat) return;
		n.classes.push(cat.cls);
		if (cat.shape) n.shape = cat.shape;
		if (cat.defaultLabel) {
			const prevDefault = prev ? CATEGORY_BY_CLASS[prev]?.defaultLabel : undefined;
			if (n.label === n.id || n.label === "ノード" || (prevDefault && n.label === prevDefault)) n.label = cat.defaultLabel;
		}
	});
}

// ===== 表示設定 =====

export function setNodeView(m: FlowModel, ids: string[], patch: NodeView): FlowModel {
	const r = cloneModel(m);
	for (const id of ids) {
		const nv = { ...(r.view.nodeView[id] ?? {}), ...patch };
		for (const k of ["w", "h", "fs"] as const) if (!nv[k]) delete nv[k];
		if (Object.keys(nv).length) r.view.nodeView[id] = nv;
		else delete r.view.nodeView[id];
	}
	return r;
}

export function setEdgeRouting(m: FlowModel, v: EdgeRouting): FlowModel {
	const r = cloneModel(m);
	r.view.edgeRouting = v;
	return r;
}

/**
 * スイムレーンの表示を切り替える。
 * 処理の流れがレーンを横切るように、縦レーンでは上→下、横レーンでは左→右へ向きを合わせる。
 */
export function setLanes(m: FlowModel, v: LaneMode): FlowModel {
	const r = cloneModel(m);
	r.view.lanes = v;
	if (v === "vertical" && (r.direction === "LR" || r.direction === "RL")) r.direction = "TB";
	if (v === "horizontal" && (r.direction === "TB" || r.direction === "BT")) r.direction = "LR";
	return r;
}

export function setLaneSize(m: FlowModel, id: string, size: number | undefined): FlowModel {
	const r = cloneModel(m);
	if (size && size > 0) r.view.laneSize[id] = Math.round(size);
	else delete r.view.laneSize[id];
	return r;
}

export function setTheme(m: FlowModel, theme: ThemeId | null): FlowModel {
	if (m.view.theme === theme) return m;
	const r = cloneModel(m);
	r.view.theme = theme;
	return r;
}

export function setNumbering(m: FlowModel, on: boolean): FlowModel {
	const r = cloneModel(m);
	r.view.numbering = on;
	return r;
}

export function toggleCollapse(m: FlowModel, id: string): FlowModel {
	const r = cloneModel(m);
	r.view.collapsed = r.view.collapsed.includes(id) ? r.view.collapsed.filter((x) => x !== id) : [...r.view.collapsed, id];
	return r;
}

/** 構造比較用の正規化表現（座標・内部キーは除く） */
export function structureSignature(m: FlowModel): string {
	const nodes = m.nodes
		.map((n) => `${n.id}|${n.shape}|${n.markdown ? 1 : 0}|${n.label}|${[...n.classes].sort().join(" ")}|${m.nodeParent[n.id] ?? ""}`)
		.sort();
	const edges = m.edges.map((e) => `${e.from}|${e.to}|${e.line}|${e.start}|${e.end}|${e.length}|${e.label}|${normalizeProps(e.style)}`).sort();
	const subgraphs = m.subgraphs.map((s) => `${s.id}|${s.title}|${s.parent ?? ""}|${s.direction ?? ""}`);
	const styles = Object.entries(m.styles)
		.map(([k, v]) => `${k}|${normalizeProps(v)}`)
		.filter((x) => !x.endsWith("|"))
		.sort();
	return JSON.stringify({ d: m.direction, nodes, edges, subgraphs, styles, layout: m.layout, view: m.view.edgeRouting + m.view.lanes + m.view.numbering + (m.view.theme ?? "") });
}
