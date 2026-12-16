import { Direction, FlowEdge, FlowModel, FlowNode, Point } from "./types";

/**
 * モデルに対する編集操作（すべて純粋関数・新しいモデルを返す）。
 * GUI 側はこれらを呼び出し、結果を履歴（元に戻す・やり直す）に積む。
 */

export function cloneModel(m: FlowModel): FlowModel {
	return {
		direction: m.direction,
		nodes: m.nodes.map((n) => ({ ...n })),
		edges: m.edges.map((e) => ({ ...e })),
		subgraphs: m.subgraphs.map((s) => ({ ...s })),
		nodeParent: { ...m.nodeParent },
		layout: m.layout,
		positions: Object.fromEntries(Object.entries(m.positions).map(([k, v]) => [k, { ...v }])),
	};
}

const RESERVED = new Set(["end", "graph", "flowchart", "subgraph", "style", "class", "classDef", "click", "linkStyle"]);

export function newNodeId(m: FlowModel): string {
	const used = new Set<string>([...m.nodes.map((n) => n.id), ...m.subgraphs.map((s) => s.id)]);
	for (let i = 1; ; i++) {
		const id = `N${i}`;
		if (!used.has(id) && !RESERVED.has(id)) return id;
	}
}

function newEdgeKey(m: FlowModel): string {
	const used = new Set(m.edges.map((e) => e.key));
	for (let i = m.edges.length + 1; ; i++) {
		const k = `g${i}`;
		if (!used.has(k)) return k;
	}
}

export function addNode(m: FlowModel, label: string, pos?: Point): { model: FlowModel; id: string } {
	const r = cloneModel(m);
	const id = newNodeId(r);
	r.nodes.push({ id, label, shape: "rect", markdown: false });
	r.nodeParent[id] = null;
	if (pos) r.positions[id] = { ...pos };
	return { model: r, id };
}

export function addEdge(m: FlowModel, from: string, to: string, label = ""): FlowModel {
	if (!m.nodes.some((n) => n.id === from) || !m.nodes.some((n) => n.id === to)) return m;
	const r = cloneModel(m);
	const e: FlowEdge = { key: newEdgeKey(r), from, to, label, line: "solid", start: "none", end: "arrow", length: 1 };
	r.edges.push(e);
	return r;
}

export type AddSide = "next" | "prev" | "branch";

/**
 * 選択ノードの周囲の「＋」ボタンによる追加。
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
	const added = addNode(m, label, pos);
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
	const added = addNode(m, label, pos);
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
	}
	return r;
}

export function setNodeLabel(m: FlowModel, id: string, label: string): FlowModel {
	const n = m.nodes.find((x) => x.id === id);
	if (!n || n.label === label) return m;
	const r = cloneModel(m);
	(r.nodes.find((x) => x.id === id) as FlowNode).label = label;
	return r;
}

export function setEdgeLabel(m: FlowModel, key: string, label: string): FlowModel {
	const e = m.edges.find((x) => x.key === key);
	if (!e || e.label === label) return m;
	const r = cloneModel(m);
	(r.edges.find((x) => x.key === key) as FlowEdge).label = label;
	return r;
}

/** 接続先・接続元の変更 */
export function reconnectEdge(m: FlowModel, key: string, from: string, to: string): FlowModel {
	const r = cloneModel(m);
	const e = r.edges.find((x) => x.key === key);
	if (!e) return m;
	e.from = from;
	e.to = to;
	return r;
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

/** 構造比較用の正規化表現（座標・内部キーは除く） */
export function structureSignature(m: FlowModel): string {
	const nodes = m.nodes.map((n) => `${n.id}|${n.shape}|${n.markdown ? 1 : 0}|${n.label}`).sort();
	const edges = m.edges.map((e) => `${e.from}|${e.to}|${e.line}|${e.start}|${e.end}|${e.length}|${e.label}`).sort();
	return JSON.stringify({ d: m.direction, nodes, edges, layout: m.layout });
}
