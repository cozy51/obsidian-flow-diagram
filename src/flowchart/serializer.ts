import { CATEGORY_BY_CLASS } from "./categories";
import { META_PREFIX, META_VERSION, Occ, SourceDoc, SourceLine, Stmt } from "./parser";
import { normalizeProps } from "./style";
import { FlowEdge, FlowModel, FlowNode, FlowSubgraph, Head, SHAPE_DELIMS } from "./types";

/**
 * モデルを Mermaid コードへ書き戻す。
 *
 * 通常モード: 元の行を「変化がなければ一字一句そのまま」出力する。
 *   各行について「元モデルでの正規形」と「現モデルでの正規形」を比較し、
 *   一致すれば元テキストを、異なれば正規形を出力する。
 *   新しいノード・接続線はトップレベルの最後の文の後ろに、
 *   新しい style・class・linkStyle 宣言は本文の末尾に追加する。
 *
 * 再構成モード: グループ（subgraph）の構成・所属・順序が変わった場合のみ。
 *   ノード定義・subgraph・接続線を整形して出力し、コメントや style 等の行は
 *   元の順序のまま後ろにまとめる（行の位置は変わるが内容は失わない）。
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

/** 定義が不要（ID のみで同じ見た目）なら ID だけを返す */
function emitNodeMinimal(node: FlowNode): string {
	if (node.label === node.id && node.shape === "rect" && !node.markdown) return node.id;
	return emitNodeDef(node, true);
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

function subgraphHeader(sg: FlowSubgraph): string {
	if (sg.title === sg.id) return `subgraph ${sg.id}`;
	return `subgraph ${sg.id}["${encodeLabel(sg.title)}"]`;
}

interface EmitState {
	nodes: Map<string, FlowNode>;
	edges: Map<string, FlowEdge>;
	/** 出力済みの接続線（挿入順 = Mermaid の接続線番号） */
	emittedEdges: Set<string>;
	/** 定義（ラベル・形状）が出力済みのノード */
	defined: Set<string>;
	/** 何らかの形で出力済みのノード */
	referenced: Set<string>;
	/** 接続線に含まれる・定義を伴うなど、確実に出力されるノード */
	guaranteed: Set<string>;
	/** 定義を持つ出現がないのにラベル等が変わったノード（最初の出現で定義を出力する） */
	forceDef: Set<string>;
	/** 出力済みのクラス適用（"id\0cls"） */
	covered: Set<string>;
}

function emitOcc(o: Occ, st: EmitState): string {
	const node = st.nodes.get(o.id) as FlowNode;
	st.referenced.add(o.id);
	let text: string;
	if (o.def || (st.forceDef.has(o.id) && !st.defined.has(o.id))) {
		text = emitNodeDef(node, o.def ? o.def.quoted : true);
		st.defined.add(o.id);
	} else text = o.id;
	if (o.cls && node.classes.includes(o.cls)) {
		st.covered.add(`${o.id}\0${o.cls}`);
		return `${text}:::${o.cls}`;
	}
	return text;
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
			// 単独参照は「定義を伴う」「クラス付き」か「他で出力されない」場合のみ残す
			if (!o.def && !o.cls && (st.guaranteed.has(o.id) || st.referenced.has(o.id))) continue;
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
		covered: new Set(),
	};
}

/** 全行の区間を計算し、各 stmts 行の正規形を返す */
function canonicalLines(source: SourceDoc, model: FlowModel, forceDef: Set<string>): { lines: (string[] | null)[]; st: EmitState } {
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

/** subgraph の構成（追加・削除・親子・順序・方向）やノードの所属が変わったか */
export function needsRestructure(original: FlowModel, model: FlowModel): boolean {
	const a = original.subgraphs;
	const b = model.subgraphs;
	if (a.length !== b.length) return true;
	for (let i = 0; i < a.length; i++) {
		if (a[i].id !== b[i].id || a[i].parent !== b[i].parent || a[i].direction !== b[i].direction) return true;
	}
	const existed = new Set(original.nodes.map((n) => n.id));
	for (const n of model.nodes) {
		// 新しいノードは通常モードで subgraph の末尾に定義を追加できる
		if (!existed.has(n.id)) continue;
		if ((model.nodeParent[n.id] ?? null) !== (original.nodeParent[n.id] ?? null)) return true;
	}
	return false;
}

/** 既存の宣言行（style / class / click / linkStyle / subgraph 見出し）の扱い */
interface DeclContext {
	source: SourceDoc;
	original: FlowModel;
	model: FlowModel;
	st: EmitState;
	finalIndex: Map<string, number>;
	styledIds: Set<string>;
	origEdges: Map<string, FlowEdge>;
}

function existsTarget(ctx: DeclContext, id: string): boolean {
	return ctx.st.nodes.has(id) || ctx.model.subgraphs.some((s) => s.id === id);
}

/** 宣言行を変換する。null は削除、文字列配列はその内容で出力 */
function emitDecl(l: SourceLine, ctx: DeclContext): string[] | null {
	const { original, model, st } = ctx;
	switch (l.kind) {
		case "style": {
			if (!existsTarget(ctx, l.id)) return null;
			const before = normalizeProps(original.styles[l.id] ?? "");
			const after = normalizeProps(model.styles[l.id] ?? "");
			if (before === after) return [l.text];
			if (ctx.styledIds.has(l.id) || after === "") return null;
			ctx.styledIds.add(l.id);
			return [`${l.indent}style ${l.id} ${after}`];
		}
		case "class": {
			const ids = l.ids.filter((id) => st.nodes.get(id)?.classes.includes(l.cls));
			for (const id of ids) st.covered.add(`${id}\0${l.cls}`);
			if (ids.length === 0) return null;
			if (ids.join(",") === l.ids.join(",")) return [l.text];
			return [`${l.indent}class ${ids.join(",")} ${l.cls}`];
		}
		case "click":
			return st.nodes.has(l.id) ? [l.text] : null;
		case "linkStyle": {
			if (!l.indices) return [l.text];
			const out: number[] = [];
			for (const i of l.indices) {
				const key = ctx.source.edgeOrder[i];
				const e = key ? st.edges.get(key) : undefined;
				const o = key ? ctx.origEdges.get(key) : undefined;
				const idx = key ? ctx.finalIndex.get(key) : undefined;
				if (!e || !o || idx === undefined) continue;
				if (normalizeProps(e.style) !== normalizeProps(o.style)) continue; // 新しい linkStyle 行で指定し直す
				out.push(idx);
			}
			if (out.length === 0) return null;
			if (out.join(",") === l.indices.join(",")) return [l.text];
			return [`${l.indent}linkStyle ${out.join(",")} ${l.rest}`];
		}
		default:
			return [];
	}
}

/** 本文末尾に追加する宣言（新しい style・class・classDef・linkStyle） */
function trailingDecls(ctx: DeclContext, ind: string): string[] {
	const { source, original, model, st } = ctx;
	const out: string[] = [];
	const styled = new Set(source.lines.filter((l) => l.kind === "style").map((l) => (l as { id: string }).id));
	for (const id of [...model.nodes.map((n) => n.id), ...model.subgraphs.map((s) => s.id)]) {
		const after = normalizeProps(model.styles[id] ?? "");
		if (!after || styled.has(id)) continue;
		out.push(`${ind}style ${id} ${after}`);
	}
	// クラス（出力済みでない適用を class 文で追加）
	const byClass = new Map<string, string[]>();
	for (const n of model.nodes) {
		for (const c of n.classes) {
			if (st.covered.has(`${n.id}\0${c}`)) continue;
			byClass.set(c, [...(byClass.get(c) ?? []), n.id]);
		}
	}
	const used = new Set(model.nodes.flatMap((n) => n.classes));
	for (const [cls, def] of Object.entries(CATEGORY_BY_CLASS)) {
		if (used.has(cls) && !(cls in original.classDefs)) out.push(`${ind}classDef ${cls} ${def.def}`);
	}
	for (const [cls, ids] of byClass) out.push(`${ind}class ${ids.join(",")} ${cls}`);
	// 線のスタイル
	for (const e of model.edges) {
		const o = ctx.origEdges.get(e.key);
		const after = normalizeProps(e.style);
		if (!after) continue;
		if (o && normalizeProps(o.style) === after) continue;
		const idx = ctx.finalIndex.get(e.key);
		if (idx !== undefined) out.push(`${ind}linkStyle ${idx} ${after}`);
	}
	return out;
}

function metaLines(source: SourceDoc, model: FlowModel, ind: string): string[] {
	const v = model.view;
	const head: string[] = [];
	if (model.layout === "manual") head.push("layout=manual");
	if (v.edgeRouting !== "bezier") head.push(`edge=${v.edgeRouting}`);
	if (v.lanes !== "none") head.push(`lanes=${v.lanes}`);
	if (v.numbering) head.push("numbering=on");
	if (v.theme) head.push(`theme=${v.theme}`);
	const body: string[] = [];
	const ids = new Set(model.nodes.map((n) => n.id));
	if (model.layout === "manual") {
		for (const n of model.nodes) {
			const p = model.positions[n.id];
			if (p) body.push(`pos ${n.id} ${Math.round(p.x)} ${Math.round(p.y)}`);
		}
	}
	for (const n of model.nodes) {
		const nv = v.nodeView[n.id];
		if (!nv) continue;
		const kv = (["w", "h", "fs"] as const).filter((k) => nv[k]).map((k) => `${k}=${Math.round(nv[k] as number)}`);
		if (kv.length) body.push(`node ${n.id} ${kv.join(" ")}`);
	}
	for (const id of v.collapsed) if (ids.has(id)) body.push(`collapse ${id}`);
	for (const s of model.subgraphs) if (v.laneSize[s.id]) body.push(`lane ${s.id} size=${Math.round(v.laneSize[s.id])}`);
	const out: string[] = [];
	if (head.length || body.length) out.push(`${ind}%% ${META_PREFIX} version=${META_VERSION}${head.length ? " " + head.join(" ") : ""}`);
	for (const b of body) out.push(`${ind}%% ${META_PREFIX} ${b}`);
	for (const m of source.metaExtra) out.push(`${ind}${m}`);
	return out;
}

/** メタ情報の内容が変わっていなければ元の行をそのまま使う */
function metaChanged(source: SourceDoc, original: FlowModel, model: FlowModel): boolean {
	const a = metaLines(source, original, "").join("\n");
	const b = metaLines(source, model, "").join("\n");
	return a !== b;
}

function finish(out: string[], meta: string[], eol: string): string {
	if (meta.length > 0) {
		if (out.length > 0 && out[out.length - 1].trim() !== "") out.push("");
		out.push(...meta);
	}
	return out.join(eol);
}

export function serializeFlowchart(source: SourceDoc, original: FlowModel, model: FlowModel): string {
	if (needsRestructure(original, model)) return serializeRestructured(source, original, model);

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
	const extra: string[] = [];
	const ind = source.indent;

	// グループ内の新しいノードは、そのグループの end の直前で定義する
	const sgInserts = new Map<string, string[]>();
	const sgIndent = new Map<string, string>();
	for (const l of source.lines) if (l.kind === "sgStart") sgIndent.set(l.id, l.indent);
	for (const n of model.nodes) {
		const p = model.nodeParent[n.id];
		if (!p || orig.st.nodes.has(n.id) || !sgIndent.has(p)) continue;
		st.referenced.add(n.id);
		st.defined.add(n.id);
		sgInserts.set(p, [...(sgInserts.get(p) ?? []), `${sgIndent.get(p)}    ${emitNodeDef(n, true)}`]);
	}

	// 新規の接続線・ノード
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

	const ctx: DeclContext = {
		source,
		original,
		model,
		st,
		finalIndex: new Map([...st.emittedEdges].map((k, i) => [k, i])),
		styledIds: new Set(),
		origEdges: new Map(original.edges.map((e) => [e.key, e])),
	};
	const out: string[] = [];
	const sgById = new Map(model.subgraphs.map((s) => [s.id, s]));
	const origSg = new Map(original.subgraphs.map((s) => [s.id, s]));
	const sgStack: string[] = [];
	const regenMeta = metaChanged(source, original, model);
	source.lines.forEach((l, idx) => {
		switch (l.kind) {
			case "raw":
			case "sgDirection":
				out.push(l.text);
				break;
			case "meta":
				if (!regenMeta) out.push(l.text);
				break;
			case "sgEnd": {
				const sg = sgStack.pop();
				if (sg) out.push(...(sgInserts.get(sg) ?? []));
				out.push(l.text);
				break;
			}
			case "header": {
				const lead = /^\s*/.exec(l.text)?.[0] ?? "";
				out.push(original.direction === model.direction ? l.text : `${lead}${headerText(source, model)}`);
				break;
			}
			case "sgStart": {
				sgStack.push(l.id);
				const now = sgById.get(l.id);
				const was = origSg.get(l.id);
				out.push(now && was && now.title !== was.title ? `${l.indent}${subgraphHeader(now)}` : l.text);
				break;
			}
			case "stmts": {
				const o = orig.lines[idx];
				const c = cur.lines[idx];
				if (sameLines(o, c)) out.push(l.text);
				else for (const t of c ?? []) out.push(`${l.indent}${t}`);
				break;
			}
			default: {
				const r = emitDecl(l, ctx);
				if (r) out.push(...r);
			}
		}
		if (idx === source.insertAfter) out.push(...extra);
	});
	if (source.insertAfter >= source.lines.length) out.push(...extra);
	out.push(...trailingDecls(ctx, ind));
	return finish(out, regenMeta ? metaLines(source, model, ind) : [], source.eol);
}

/** グループ構成が変わった場合の整形出力 */
function serializeRestructured(source: SourceDoc, original: FlowModel, model: FlowModel): string {
	const ind = source.indent || "    ";
	const st = newState(model, new Set());
	const out: string[] = [];
	const lines = source.lines;
	const headerIdx = lines.findIndex((l) => l.kind === "header");
	for (let i = 0; i < headerIdx; i++) out.push((lines[i] as { text: string }).text);
	out.push(headerText(source, model));

	const emitNode = (n: FlowNode, pad: string) => {
		st.referenced.add(n.id);
		st.defined.add(n.id);
		out.push(`${pad}${emitNodeMinimal(n)}`);
	};
	for (const n of model.nodes) if (!model.nodeParent[n.id]) emitNode(n, ind);
	const sgIds = new Set(model.subgraphs.map((s) => s.id));
	const emitSg = (sg: FlowSubgraph, pad: string) => {
		out.push(`${pad}${subgraphHeader(sg)}`);
		const inner = pad + "    ";
		if (sg.direction) out.push(`${inner}direction ${sg.direction}`);
		for (const n of model.nodes) if (model.nodeParent[n.id] === sg.id) emitNode(n, inner);
		for (const c of model.subgraphs) if (c.parent === sg.id) emitSg(c, inner);
		out.push(`${pad}end`);
	};
	for (const sg of model.subgraphs) if (!sg.parent || !sgIds.has(sg.parent)) emitSg(sg, ind);
	for (const e of model.edges) {
		if (!st.nodes.has(e.from) || !st.nodes.has(e.to)) continue;
		out.push(`${ind}${e.from} ${emitLink(e)} ${e.to}`);
		st.emittedEdges.add(e.key);
	}

	const ctx: DeclContext = {
		source,
		original,
		model,
		st,
		finalIndex: new Map([...st.emittedEdges].map((k, i) => [k, i])),
		styledIds: new Set(),
		origEdges: new Map(original.edges.map((e) => [e.key, e])),
	};
	// コメント・宣言などの残りの行（元の順序）
	const rest: string[] = [];
	for (let i = headerIdx + 1; i < lines.length; i++) {
		const l = lines[i];
		if (l.kind === "stmts" || l.kind === "sgStart" || l.kind === "sgEnd" || l.kind === "sgDirection" || l.kind === "header") continue;
		if (l.kind === "meta") continue;
		if (l.kind === "raw") {
			if (l.text.trim() === "") continue;
			rest.push(`${ind}${l.text.trim()}`);
			continue;
		}
		const r = emitDecl(l, ctx);
		if (r) rest.push(...r.map((t) => `${ind}${t.trim()}`));
	}
	out.push(...rest);
	out.push(...trailingDecls(ctx, ind));
	const meta = metaChanged(source, original, model)
		? metaLines(source, model, ind)
		: lines.filter((l) => l.kind === "meta").map((l) => `${ind}${(l as { text: string }).text.trim()}`);
	return finish(out, meta, source.eol);
}

