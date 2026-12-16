import { META_PREFIX, META_VERSION, Occ, SourceDoc, Stmt } from "./parser";
import { FlowEdge, FlowModel, FlowNode, Head, SHAPE_DELIMS } from "./types";

/**
 * モデルを Mermaid コードへ書き戻す。
 *
 * 方針: 元の行を「変化がなければ一字一句そのまま」出力する。
 * 各行について「元モデルでの正規形」と「現モデルでの正規形」を比較し、
 * 一致すれば元テキストを、異なれば正規形を出力する。
 * コメント・style・classDef 等の raw 行は常にそのまま出力する。
 * 新しく追加されたノード・接続線はトップレベルの最後の文の後ろに追加する。
 */

const SAFE_UNQUOTED = /^[\p{L}\p{N} _\-.,!?、。・ー]*$/u;

export function encodeLabel(label: string): string {
	return label.replace(/"/g, "#quot;").replace(/\r?\n/g, "<br>");
}

function emitNodeDef(node: FlowNode, quotedHint: boolean): string {
	const [open, close] = SHAPE_DELIMS[node.shape];
	if (node.markdown) return `${node.id}${open}"\`${encodeLabel(node.label)}\`"${close}`;
	const quoted = quotedHint || !SAFE_UNQUOTED.test(node.label) || node.label.trim() !== node.label || node.label === "";
	const text = encodeLabel(node.label);
	return quoted ? `${node.id}${open}"${text}"${close}` : `${node.id}${open}${text}${close}`;
}

function emitHead(h: Head, isStart: boolean): string {
	switch (h) {
		case "arrow":
			return isStart ? "<" : ">";
		case "circle":
			return "o";
		case "cross":
			return "x";
		default:
			return "";
	}
}

export function emitLink(e: Pick<FlowEdge, "line" | "start" | "end" | "length" | "label">): string {
	const len = Math.max(1, e.length);
	const s = emitHead(e.start, true);
	const t = emitHead(e.end, false);
	let core: string;
	switch (e.line) {
		case "invisible":
			core = "~".repeat(len + 2);
			return e.label ? `${core}|${encodeLabel(e.label)}|` : core;
		case "dotted":
			core = `${s}-${".".repeat(len)}-${t}`;
			break;
		case "thick":
			core = s + (t ? "=".repeat(len + 1) + t : "=".repeat(len + 2));
			break;
		default:
			core = s + (t ? "-".repeat(len + 1) + t : "-".repeat(len + 2));
	}
	return e.label ? `${core}|"${encodeLabel(e.label)}"|` : core;
}

interface EmitState {
	nodes: Map<string, FlowNode>;
	edges: Map<string, FlowEdge>;
	emittedEdges: Set<string>;
	/** 定義（ラベル・形状）が出力済みのノード */
	defined: Set<string>;
	/** 何らかの形で出力済みのノード */
	referenced: Set<string>;
	/** 接続線に含まれる・定義を伴うなど、確実に出力されるノード */
	guaranteed: Set<string>;
	/** 定義を持つ出現がないのにラベル等が変わったノード（最初の出現で定義を出力する） */
	forceDef: Set<string>;
}

function emitOcc(o: Occ, st: EmitState): string {
	const node = st.nodes.get(o.id) as FlowNode;
	st.referenced.add(o.id);
	let text: string;
	if (o.def || (st.forceDef.has(o.id) && !st.defined.has(o.id))) {
		text = emitNodeDef(node, o.def ? o.def.quoted : true);
		st.defined.add(o.id);
	} else text = o.id;
	return o.cls ? `${text}:::${o.cls}` : text;
}

type Segment = { occs: Occ[]; edges: FlowEdge[] };

/** 文を、現モデルでも成立する連続区間に分割する */
function segmentsOf(stmt: Stmt, st: EmitState): Segment[] {
	const occs = stmt.type === "node" ? [stmt.occ] : stmt.occs;
	const links = stmt.type === "node" ? [] : stmt.links;
	const segs: Segment[] = [];
	let cur: Segment = { occs: [occs[0]], edges: [] };
	for (let i = 0; i < links.length; i++) {
		const e = st.edges.get(links[i]);
		const ok =
			e &&
			!st.emittedEdges.has(e.key) &&
			e.from === occs[i].id &&
			e.to === occs[i + 1].id &&
			st.nodes.has(e.from) &&
			st.nodes.has(e.to);
		if (ok && e) {
			st.emittedEdges.add(e.key);
			cur.edges.push(e);
			cur.occs.push(occs[i + 1]);
		} else {
			segs.push(cur);
			cur = { occs: [occs[i + 1]], edges: [] };
		}
	}
	segs.push(cur);
	return segs.filter((s) => s.occs.every((o) => st.nodes.has(o.id)) || s.edges.length > 0);
}

function renderSegments(segs: Segment[], st: EmitState): string[] {
	const out: string[] = [];
	for (const seg of segs) {
		if (seg.edges.length === 0) {
			const o = seg.occs[0];
			if (!st.nodes.has(o.id)) continue;
			// 単独参照は「定義を伴う」か「他で出力されない」場合のみ残す
			if (!o.def && (st.guaranteed.has(o.id) || st.referenced.has(o.id))) continue;
			out.push(emitOcc(o, st));
			continue;
		}
		let text = emitOcc(seg.occs[0], st);
		for (let i = 0; i < seg.edges.length; i++) {
			text += ` ${emitLink(seg.edges[i])} ${emitOcc(seg.occs[i + 1], st)}`;
		}
		out.push(text);
	}
	return out;
}

function newState(model: FlowModel, forceDef: Set<string>): EmitState {
	return {
		forceDef,
		nodes: new Map(model.nodes.map((n) => [n.id, n])),
		edges: new Map(model.edges.map((e) => [e.key, e])),
		emittedEdges: new Set(),
		defined: new Set(),
		referenced: new Set(),
		guaranteed: new Set(),
	};
}

/** 全行の区間を計算し、各行の正規形を返す */
function canonicalLines(
	source: SourceDoc,
	model: FlowModel,
	forceDef: Set<string>,
): { lines: (string[] | null)[]; st: EmitState } {
	const st = newState(model, forceDef);
	const segsByLine: (Segment[][] | null)[] = source.lines.map((l) => {
		if (l.kind !== "stmts") return null;
		return l.stmts.map((s) => segmentsOf(s, st));
	});
	for (const segsList of segsByLine) {
		if (!segsList) continue;
		for (const segs of segsList)
			for (const seg of segs) {
				if (seg.edges.length > 0 || seg.occs[0].def) for (const o of seg.occs) st.guaranteed.add(o.id);
			}
	}
	const lines = segsByLine.map((segsList) => {
		if (!segsList) return null;
		const out: string[] = [];
		for (const segs of segsList) out.push(...renderSegments(segs, st));
		return out;
	});
	return { lines, st };
}

function sameLines(a: string[] | null, b: string[] | null): boolean {
	if (!a || !b) return a === b;
	return a.length === b.length && a.every((x, i) => x === b[i]);
}

export function headerText(source: SourceDoc, model: FlowModel): string {
	return `${source.keyword} ${model.direction}`;
}

export function serializeFlowchart(source: SourceDoc, original: FlowModel, model: FlowModel): string {
	const defIds = new Set<string>();
	for (const l of source.lines) {
		if (l.kind !== "stmts") continue;
		for (const stmt of l.stmts) for (const o of stmt.type === "node" ? [stmt.occ] : stmt.occs) if (o.def) defIds.add(o.id);
	}
	const origNodes = new Map(original.nodes.map((n) => [n.id, n]));
	const forceDef = new Set<string>();
	for (const n of model.nodes) {
		const o = origNodes.get(n.id);
		if (o && !defIds.has(n.id) && (o.label !== n.label || o.shape !== n.shape || o.markdown !== n.markdown)) {
			forceDef.add(n.id);
		}
	}
	const orig = canonicalLines(source, original, new Set());
	const cur = canonicalLines(source, model, forceDef);
	const st = cur.st;
	const out: string[] = [];
	const extra: string[] = [];

	// 新規の接続線・ノード
	const ind = source.indent;
	for (const e of model.edges) {
		if (st.emittedEdges.has(e.key)) continue;
		if (!st.nodes.has(e.from) || !st.nodes.has(e.to)) continue;
		const part = (id: string) => {
			const n = st.nodes.get(id) as FlowNode;
			const needDef = !st.defined.has(id) && (!orig.st.nodes.has(id) || st.forceDef.has(id));
			st.referenced.add(id);
			if (needDef) {
				st.defined.add(id);
				return emitNodeDef(n, true);
			}
			return id;
		};
		const a = part(e.from);
		const b = part(e.to);
		extra.push(`${ind}${a} ${emitLink(e)} ${b}`);
		st.emittedEdges.add(e.key);
	}
	for (const n of model.nodes) {
		if (st.referenced.has(n.id)) continue;
		st.referenced.add(n.id);
		extra.push(`${ind}${emitNodeDef(n, true)}`);
	}

	source.lines.forEach((l, idx) => {
		if (l.kind === "raw") out.push(l.text);
		else if (l.kind === "header") {
			const lead = /^\s*/.exec(l.text)?.[0] ?? "";
			out.push(original.direction === model.direction ? l.text : `${lead}${headerText(source, model)}`);
		} else {
			const o = orig.lines[idx];
			const c = cur.lines[idx];
			if (sameLines(o, c)) out.push(l.text);
			else for (const t of c ?? []) out.push(`${l.indent}${t}`);
		}
		if (idx === source.insertAfter) out.push(...extra);
	});
	if (source.insertAfter >= source.lines.length) out.push(...extra);

	// メタ情報
	const meta: string[] = [];
	if (model.layout === "manual") {
		meta.push(`${ind}%% ${META_PREFIX} version=${META_VERSION} layout=manual`);
		for (const n of model.nodes) {
			const p = model.positions[n.id];
			if (p) meta.push(`${ind}%% ${META_PREFIX} pos ${n.id} ${Math.round(p.x)} ${Math.round(p.y)}`);
		}
	}
	for (const m of source.metaExtra) meta.push(`${ind}${m}`);
	if (meta.length > 0) {
		if (out.length > 0 && out[out.length - 1].trim() !== "") out.push("");
		out.push(...meta);
	}
	return out.join(source.eol);
}
