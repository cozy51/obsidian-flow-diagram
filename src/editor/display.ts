import { CATEGORY_BY_CLASS } from "../flowchart/categories";
import { mergeProps, parseProps } from "../flowchart/style";
import { defaultView, FlowEdge, FlowModel, FlowNode } from "../flowchart/types";

/** ノードの見た目（classDef と style を合成） */
export interface NodeLook {
	fill?: string;
	stroke?: string;
	strokeWidth?: string;
	strokeDasharray?: string;
	color?: string;
	fontWeight?: string;
	fontSize?: string;
}

/** Mermaid と同じく classDef → style の順に適用する */
export function nodeProps(model: FlowModel, n: FlowNode): string {
	let props = "";
	for (const c of n.classes) {
		const def = model.classDefs[c] ?? CATEGORY_BY_CLASS[c]?.def;
		if (def) props = mergeProps(props, def);
	}
	if (model.styles[n.id]) props = mergeProps(props, model.styles[n.id]);
	return props;
}

export function lookOf(props: string): NodeLook {
	const look: NodeLook = {};
	for (const [k, v] of parseProps(props)) {
		const val = v.replace(/\s*!important\s*$/, "");
		if (k === "fill") look.fill = val;
		else if (k === "stroke") look.stroke = val;
		else if (k === "stroke-width") look.strokeWidth = val;
		else if (k === "stroke-dasharray") look.strokeDasharray = val;
		else if (k === "color") look.color = val;
		else if (k === "font-weight") look.fontWeight = val;
		else if (k === "font-size") look.fontSize = val;
	}
	return look;
}

export function edgeLook(e: FlowEdge): { stroke?: string; strokeWidth?: string } {
	const out: { stroke?: string; strokeWidth?: string } = {};
	for (const [k, v] of parseProps(e.style)) {
		if (k === "stroke") out.stroke = v;
		else if (k === "stroke-width") out.strokeWidth = v;
	}
	return out;
}

/** 折りたたまれたノードの先にある（隠す）ノード */
export function hiddenNodes(model: FlowModel): { hidden: Set<string>; hiddenCount: Record<string, number> } {
	const hidden = new Set<string>();
	const hiddenCount: Record<string, number> = {};
	const collapsed = new Set(model.view.collapsed);
	if (collapsed.size === 0) return { hidden, hiddenCount };
	const out = new Map<string, string[]>();
	const indeg = new Map<string, number>();
	for (const e of model.edges) {
		out.set(e.from, [...(out.get(e.from) ?? []), e.to]);
		indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
	}
	// 折りたたみノードを越えずに根から到達できるノードは表示する
	const roots = model.nodes.filter((n) => !indeg.get(n.id)).map((n) => n.id);
	const visible = new Set<string>();
	const stack = [...roots];
	while (stack.length) {
		const id = stack.pop() as string;
		if (visible.has(id)) continue;
		visible.add(id);
		if (collapsed.has(id)) continue;
		for (const t of out.get(id) ?? []) stack.push(t);
	}
	for (const c of collapsed) {
		const seen = new Set<string>();
		const st = [...(out.get(c) ?? [])];
		while (st.length) {
			const id = st.pop() as string;
			if (seen.has(id) || id === c) continue;
			seen.add(id);
			for (const t of out.get(id) ?? []) st.push(t);
		}
		let count = 0;
		for (const id of seen) {
			if (!visible.has(id)) {
				hidden.add(id);
				count++;
			}
		}
		hiddenCount[c] = count;
	}
	return { hidden, hiddenCount };
}

/** 階層番号（根から 1, 1-1, 1-2 ...）。複数の親を持つ場合は最初に到達した経路で番号付けする */
export function hierarchyNumbers(model: FlowModel): Record<string, string> {
	const out = new Map<string, string[]>();
	const indeg = new Map<string, number>();
	for (const e of model.edges) {
		if (e.from === e.to) continue;
		out.set(e.from, [...(out.get(e.from) ?? []), e.to]);
		indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
	}
	const nums: Record<string, string> = {};
	const roots = model.nodes.filter((n) => !indeg.get(n.id) && (out.get(n.id)?.length ?? 0) > 0);
	const queue: string[] = [];
	roots.forEach((r, i) => {
		nums[r.id] = `${i + 1}`;
		queue.push(r.id);
	});
	while (queue.length) {
		const id = queue.shift() as string;
		let k = 0;
		for (const t of out.get(id) ?? []) {
			if (nums[t]) continue;
			nums[t] = `${nums[id]}-${++k}`;
			queue.push(t);
		}
	}
	return nums;
}

export type LabelPart =
	| { type: "text"; text: string }
	| { type: "link"; text: string; target: string; external: boolean }
	| { type: "image"; target: string };

/** ラベル中の [[Wiki リンク]]・[Markdown](リンク)・![[画像]] を分解する */
export function parseLabel(label: string): LabelPart[] {
	const re = /!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]|\[\[([^\]|]+)(?:\|([^\]]+))?\]\]|\[([^\]]+)\]\(([^)\s]+)\)/g;
	const parts: LabelPart[] = [];
	let last = 0;
	let m: RegExpExecArray | null;
	while ((m = re.exec(label))) {
		if (m.index > last) parts.push({ type: "text", text: label.slice(last, m.index) });
		if (m[1]) parts.push({ type: "image", target: m[1].trim() });
		else if (m[2]) parts.push({ type: "link", text: (m[3] ?? m[2]).trim(), target: m[2].trim(), external: false });
		else parts.push({ type: "link", text: m[4], target: m[5], external: /^[a-z]+:/i.test(m[5]) });
		last = m.index + m[0].length;
	}
	if (last < label.length) parts.push({ type: "text", text: label.slice(last) });
	return parts;
}

/** 画像を除いた表示用テキスト（サイズ計算用） */
export function displayText(label: string): string {
	return parseLabel(label)
		.map((p) => (p.type === "text" ? p.text : p.type === "link" ? p.text : ""))
		.join("")
		.replace(/\n{2,}/g, "\n")
		.trim();
}

export function hasImage(label: string): boolean {
	return parseLabel(label).some((p) => p.type === "image");
}

/** 標準表示（Mermaid）では別の形になってしまう分類（FTA のゲート記号） */
export const CUSTOM_SHAPE_CLASSES = ["fdAndGate", "fdOrGate"];

/**
 * 標準表示（Mermaid）では見た目が再現できず、カスタム表示にすべき図か。
 * 手動配置・表示設定に加え、ゲート記号のように形が変わってしまうノードを含む図も対象。
 */
export function needsCustomView(m: FlowModel): boolean {
	const d = defaultView();
	return (
		m.layout === "manual" ||
		m.view.lanes !== d.lanes ||
		m.view.numbering ||
		m.view.edgeRouting !== d.edgeRouting ||
		m.view.collapsed.length > 0 ||
		Object.keys(m.view.nodeView).length > 0 ||
		m.view.theme !== null ||
		m.nodes.some((n) => n.classes.some((c) => CUSTOM_SHAPE_CLASSES.includes(c)))
	);
}
