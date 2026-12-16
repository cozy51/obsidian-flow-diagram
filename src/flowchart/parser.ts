import {
	Direction,
	FlowEdge,
	FlowModel,
	FlowNode,
	FlowSubgraph,
	Head,
	LineType,
	Point,
	Shape,
} from "./types";

/**
 * Mermaid flowchart の「行単位・情報非破壊」パーサー。
 *
 * - 解釈できた文（ノード定義・接続線）は構造として保持する
 * - コメント・style・classDef 等は行テキストのまま保持する（raw 行）
 * - 解釈できない構造的な行があれば editable=false とし、GUI 編集を禁止する
 *   （未対応構文を勝手に削除しないため）
 */

export const META_PREFIX = "flow-diagram:";
export const META_VERSION = 1;

/** ノード参照（文中に出現した 1 回分） */
export interface Occ {
	id: string;
	/** 括弧付きでラベル・形状を定義しているか */
	def: { quoted: boolean } | null;
	/** ":::className" の className */
	cls: string | null;
}

export interface NodeStmt {
	type: "node";
	occ: Occ;
}

export interface ChainStmt {
	type: "chain";
	occs: Occ[];
	/** occs[i] → occs[i+1] の接続線キー */
	links: string[];
}

export type Stmt = NodeStmt | ChainStmt;

export type SourceLine =
	| { kind: "raw"; text: string }
	| { kind: "header"; text: string; keyword: string }
	| { kind: "stmts"; text: string; indent: string; stmts: Stmt[] };

export interface SourceDoc {
	eol: string;
	lines: SourceLine[];
	keyword: string;
	/** 新規文の字下げ */
	indent: string;
	/** この行インデックスの直後に新規文を挿入する */
	insertAfter: number;
	/** 解釈できなかった flow-diagram メタ行（そのまま保持する） */
	metaExtra: string[];
	/** linkStyle を含むか（接続線の順序変更に注意が必要） */
	hasLinkStyle: boolean;
}

export type ParseResult =
	| { kind: "not-flowchart" }
	| {
			kind: "flowchart";
			model: FlowModel;
			source: SourceDoc;
			editable: boolean;
			issues: string[];
	  };

const RAW_KEYWORDS = /^(style|classDef|class|linkStyle|click|direction|accTitle|accDescr|title)\b/;
const HEADER_RE = /^(flowchart|graph)(?:\s+(TB|TD|BT|LR|RL))?\s*;?\s*$/i;
const HEADER_START_RE = /^(flowchart|graph)\b/i;
const ID_RE = /[\p{L}\p{N}_]+(?:[-.][\p{L}\p{N}_]+)*/uy;
const CLS_RE = /:::([\p{L}\p{N}_-]+)/uy;

interface ShapeOpen {
	open: string;
	closes: [string, Shape][];
}

/** 長い開き括弧から順に判定する */
const SHAPE_OPENS: ShapeOpen[] = [
	{ open: "(((", closes: [[")))", "doublecircle"]] },
	{ open: "((", closes: [["))", "circle"]] },
	{ open: "([", closes: [["])", "stadium"]] },
	{ open: "[[", closes: [["]]", "subroutine"]] },
	{ open: "[(", closes: [[")]", "cylinder"]] },
	{ open: "{{", closes: [["}}", "hexagon"]] },
	{
		open: "[/",
		closes: [
			["/]", "parallelogram"],
			["\\]", "trapezoid"],
		],
	},
	{
		open: "[\\",
		closes: [
			["\\]", "parallelogram-alt"],
			["/]", "trapezoid-alt"],
		],
	},
	{ open: "(", closes: [[")", "round"]] },
	{ open: "[", closes: [["]", "rect"]] },
	{ open: "{", closes: [["}", "rhombus"]] },
	{ open: ">", closes: [["]", "asymmetric"]] },
];

export function decodeLabel(text: string): string {
	return text.replace(/<br\s*\/?>/gi, "\n").replace(/#quot;/g, '"');
}

export function normalizeDirection(d: string | undefined): Direction {
	const u = (d ?? "TB").toUpperCase();
	if (u === "TD") return "TB";
	return u as Direction;
}

class StmtError extends Error {}

interface Ctx {
	nodes: Map<string, FlowNode>;
	nodeOrder: string[];
	edges: FlowEdge[];
	edgeSeq: number;
}

function skipWs(s: string, pos: number): number {
	while (pos < s.length && (s[pos] === " " || s[pos] === "\t")) pos++;
	return pos;
}

/** ノード参照を読み取る */
function parseOcc(s: string, pos: number, ctx: Ctx): [Occ, number] {
	ID_RE.lastIndex = pos;
	const m = ID_RE.exec(s);
	if (!m) throw new StmtError("ノードIDを読み取れません");
	const id = m[0];
	if (id === "end") throw new StmtError("'end' はノードIDに使えません");
	pos += id.length;
	let def: Occ["def"] = null;
	let label: string | null = null;
	let shape: Shape | null = null;
	let markdown = false;

	for (const so of SHAPE_OPENS) {
		if (!s.startsWith(so.open, pos)) continue;
		let p = pos + so.open.length;
		let raw: string;
		let quoted = false;
		let closeFound: [string, Shape] | null = null;
		if (s[p] === '"') {
			const endQ = s.indexOf('"', p + 1);
			if (endQ < 0) throw new StmtError("引用符が閉じていません");
			raw = s.slice(p + 1, endQ);
			p = endQ + 1;
			quoted = true;
			for (const c of so.closes) {
				if (s.startsWith(c[0], p)) {
					closeFound = c;
					break;
				}
			}
			if (!closeFound) throw new StmtError("括弧が閉じていません");
			p += closeFound[0].length;
		} else {
			let best = -1;
			for (const c of so.closes) {
				const idx = s.indexOf(c[0], p);
				if (idx >= 0 && (best < 0 || idx < best)) {
					best = idx;
					closeFound = c;
				}
			}
			if (best < 0 || !closeFound) throw new StmtError("括弧が閉じていません");
			raw = s.slice(p, best);
			// 括弧の入れ子や引用符を含む未引用ラベルは安全に扱えない
			if (/["[\](){}]/.test(raw)) throw new StmtError("未対応のラベル表記です");
			p = best + closeFound[0].length;
		}
		if (quoted && raw.length >= 2 && raw.startsWith("`") && raw.endsWith("`")) {
			markdown = true;
			raw = raw.slice(1, -1);
		}
		label = decodeLabel(raw);
		shape = closeFound[1];
		def = { quoted };
		pos = p;
		break;
	}

	let cls: string | null = null;
	CLS_RE.lastIndex = pos;
	const cm = CLS_RE.exec(s);
	if (cm) {
		cls = cm[1];
		pos += cm[0].length;
	}

	let node = ctx.nodes.get(id);
	if (!node) {
		node = { id, label: id, shape: "rect", markdown: false };
		ctx.nodes.set(id, node);
		ctx.nodeOrder.push(id);
	}
	if (def && label !== null && shape) {
		node.label = label;
		node.shape = shape;
		node.markdown = markdown;
	}
	return [{ id, def, cls }, pos];
}

interface LinkInfo {
	line: LineType;
	start: Head;
	end: Head;
	length: number;
	label: string;
}

function headOf(c: string | undefined): Head {
	if (c === ">" || c === "<") return "arrow";
	if (c === "o") return "circle";
	if (c === "x") return "cross";
	return "none";
}

/** 接続線を読み取る。接続線でなければ null */
function parseLink(s: string, pos: number): [LinkInfo, number] | null {
	pos = skipWs(s, pos);
	let start: Head = "none";
	if (s[pos] === "<") {
		start = "arrow";
		pos++;
	} else if ((s[pos] === "o" || s[pos] === "x") && /^(--|==|-\.)/.test(s.slice(pos + 1, pos + 3))) {
		start = headOf(s[pos]);
		pos++;
	}

	let info: LinkInfo | null = null;
	const rest = s.slice(pos);
	let m: RegExpExecArray | null;

	if ((m = /^~{3,}/.exec(rest))) {
		info = { line: "invisible", start, end: "none", length: m[0].length - 2, label: "" };
		pos += m[0].length;
	} else if ((m = /^-(\.+)-([>ox])?/.exec(rest))) {
		info = { line: "dotted", start, end: headOf(m[2]), length: m[1].length, label: "" };
		pos += m[0].length;
	} else if ((m = /^-\.\s+(.*?)\s*(\.+)-([>ox])?/.exec(rest))) {
		// -. text .->
		info = { line: "dotted", start, end: headOf(m[3]), length: m[2].length, label: decodeLabel(m[1]) };
		pos += m[0].length;
	} else if ((m = /^(-{2,}|={2,})([>ox])?/.exec(rest))) {
		const ch = m[1][0];
		const n = m[1].length;
		const head = m[2];
		if (!head && n === 2) {
			// -- text --> / == text ==>
			const e = ch === "-" ? "-" : "=";
			const closer = new RegExp(`\\s*(${e}{3,}|${e}{2,}[>ox])`);
			const after = rest.slice(2);
			const cm = closer.exec(after);
			if (!cm || cm.index === 0) return null;
			const text = after.slice(0, cm.index).trim();
			if (!text) return null;
			const tok = cm[1];
			const last = tok[tok.length - 1];
			const hasHead = last === ">" || last === "o" || last === "x";
			const cnt = hasHead ? tok.length - 1 : tok.length;
			info = {
				line: ch === "-" ? "solid" : "thick",
				start,
				end: hasHead ? headOf(last) : "none",
				length: hasHead ? cnt - 1 : cnt - 2,
				label: decodeLabel(text),
			};
			pos += 2 + cm.index + cm[0].length;
		} else {
			info = {
				line: ch === "-" ? "solid" : "thick",
				start,
				end: headOf(head),
				length: head ? n - 1 : n - 2,
				label: "",
			};
			pos += m[0].length;
		}
	}
	if (!info) return null;
	if (info.length < 1) info.length = 1;

	// -->|label|
	const p2 = skipWs(s, pos);
	if (s[p2] === "|") {
		const endBar = s.indexOf("|", p2 + 1);
		if (endBar < 0) throw new StmtError("ラベルの '|' が閉じていません");
		let raw = s.slice(p2 + 1, endBar);
		const t = raw.trim();
		if (t.startsWith('"') && t.endsWith('"') && t.length >= 2) raw = t.slice(1, -1);
		info.label = decodeLabel(raw.trim());
		pos = endBar + 1;
	}
	return [info, pos];
}

function parseStmt(s: string, ctx: Ctx): Stmt {
	let pos = skipWs(s, 0);
	const first = parseOcc(s, pos, ctx);
	const occs: Occ[] = [first[0]];
	const links: string[] = [];
	pos = first[1];
	for (;;) {
		const p = skipWs(s, pos);
		if (p >= s.length) break;
		const lk = parseLink(s, p);
		if (!lk) throw new StmtError(`解釈できない記述: "${s.slice(p, p + 20)}"`);
		pos = skipWs(s, lk[1]);
		const next = parseOcc(s, pos, ctx);
		pos = next[1];
		const from = occs[occs.length - 1].id;
		const key = `e${++ctx.edgeSeq}`;
		ctx.edges.push({ key, from, to: next[0].id, ...lk[0] });
		links.push(key);
		occs.push(next[0]);
	}
	if (links.length === 0) return { type: "node", occ: occs[0] };
	return { type: "chain", occs, links };
}

/** ";" で文を分割する（引用符・括弧内は除く） */
function splitStatements(s: string): string[] {
	const out: string[] = [];
	let depth = 0;
	let inQ = false;
	let inBar = false;
	let cur = "";
	for (const ch of s) {
		if (inQ) {
			if (ch === '"') inQ = false;
		} else if (ch === '"') inQ = true;
		else if (ch === "|") inBar = !inBar;
		else if (!inBar && "[({".includes(ch)) depth++;
		else if (!inBar && "])}".includes(ch)) depth = Math.max(0, depth - 1);
		else if (ch === ";" && depth === 0 && !inBar) {
			out.push(cur);
			cur = "";
			continue;
		}
		cur += ch;
	}
	out.push(cur);
	return out.map((x) => x.trim()).filter((x) => x.length > 0);
}

function parseSubgraphHeader(rest: string, seq: number): { id: string; title: string } {
	const r = rest.trim();
	const m = /^([\p{L}\p{N}_-]+)\s*\[(.*)\]$/u.exec(r);
	if (m) {
		let t = m[2].trim();
		if (t.startsWith('"') && t.endsWith('"')) t = t.slice(1, -1);
		return { id: m[1], title: decodeLabel(t) };
	}
	if (r.startsWith('"') && r.endsWith('"')) {
		return { id: `__subgraph${seq}`, title: decodeLabel(r.slice(1, -1)) };
	}
	if (/^[\p{L}\p{N}_-]+$/u.test(r)) return { id: r, title: r };
	return { id: `__subgraph${seq}`, title: r };
}

function parseMeta(body: string, model: FlowModel, extra: string[], issues: string[], rawLine: string) {
	const parts = body.trim().split(/\s+/);
	if (parts[0] === "pos" && parts.length === 4) {
		const x = Number(parts[2]);
		const y = Number(parts[3]);
		if (Number.isFinite(x) && Number.isFinite(y)) {
			model.positions[parts[1]] = { x, y };
			return;
		}
	}
	let known = parts.length > 0;
	for (const kv of parts) {
		const [k, v] = kv.split("=");
		if (k === "version") {
			const n = Number(v);
			if (!Number.isFinite(n) || n > META_VERSION) {
				issues.push(`このブロックは新しいバージョン (version=${v}) の Flow Diagram で保存されています`);
			}
		} else if (k === "layout" && (v === "manual" || v === "auto")) {
			model.layout = v;
		} else {
			known = false;
		}
	}
	if (!known) extra.push(rawLine.trim());
}

export function parseFlowchart(code: string): ParseResult {
	const eol = code.includes("\r\n") ? "\r\n" : "\n";
	const texts = code.split(/\r?\n/);
	const lines: SourceLine[] = [];
	const issues: string[] = [];

	// --- ヘッダーを探す（frontmatter・ディレクティブ・コメントは前置きとして保持）
	let i = 0;
	let headerIdx = -1;
	let inFront = false;
	for (; i < texts.length; i++) {
		const t = texts[i].trim();
		if (i === 0 && t === "---") {
			inFront = true;
			continue;
		}
		if (inFront) {
			if (t === "---") inFront = false;
			continue;
		}
		if (t === "" || t.startsWith("%%")) continue;
		if (HEADER_START_RE.test(t)) headerIdx = i;
		break;
	}
	if (headerIdx < 0) return { kind: "not-flowchart" };

	const model: FlowModel = {
		direction: "TB",
		nodes: [],
		edges: [],
		subgraphs: [],
		nodeParent: {},
		layout: "auto",
		positions: {},
	};
	const ctx: Ctx = { nodes: new Map(), nodeOrder: [], edges: [], edgeSeq: 0 };
	const metaExtra: string[] = [];
	let keyword = "flowchart";
	let hasLinkStyle = false;

	for (let k = 0; k < headerIdx; k++) lines.push({ kind: "raw", text: texts[k] });

	const ht = texts[headerIdx].trim();
	const hm = HEADER_RE.exec(ht);
	if (!hm) {
		issues.push(`${headerIdx + 1}行目: 未対応のヘッダー "${ht}"`);
		lines.push({ kind: "raw", text: texts[headerIdx] });
	} else {
		keyword = hm[1];
		model.direction = normalizeDirection(hm[2]);
		lines.push({ kind: "header", text: texts[headerIdx], keyword });
	}

	const sgStack: string[] = [];
	let sgSeq = 0;
	let insertAfter = lines.length - 1;
	let indent: string | null = null;
	let inAccBlock = false;

	for (i = headerIdx + 1; i < texts.length; i++) {
		const text = texts[i];
		const t = text.trim();
		const lineNo = i + 1;

		if (inAccBlock) {
			lines.push({ kind: "raw", text });
			if (t.includes("}")) inAccBlock = false;
			continue;
		}
		if (t.startsWith("%%")) {
			const body = t.slice(2).trim();
			if (body.startsWith(META_PREFIX)) {
				parseMeta(body.slice(META_PREFIX.length), model, metaExtra, issues, text);
				continue; // メタ行は書き戻し時に再生成する
			}
			lines.push({ kind: "raw", text });
			continue;
		}
		if (t === "") {
			lines.push({ kind: "raw", text });
			continue;
		}
		if (/^subgraph\b/.test(t)) {
			const sg = parseSubgraphHeader(t.slice("subgraph".length), ++sgSeq);
			const sub: FlowSubgraph = { id: sg.id, title: sg.title, parent: sgStack[sgStack.length - 1] ?? null };
			model.subgraphs.push(sub);
			sgStack.push(sg.id);
			lines.push({ kind: "raw", text });
			continue;
		}
		if (/^end\s*;?$/.test(t)) {
			if (sgStack.length === 0) issues.push(`${lineNo}行目: 対応する subgraph のない end`);
			sgStack.pop();
			lines.push({ kind: "raw", text });
			if (sgStack.length === 0) insertAfter = lines.length - 1;
			continue;
		}
		if (RAW_KEYWORDS.test(t)) {
			if (t.startsWith("linkStyle")) hasLinkStyle = true;
			if (t.startsWith("accDescr") && t.includes("{") && !t.includes("}")) inAccBlock = true;
			lines.push({ kind: "raw", text });
			continue;
		}

		// ノード定義・接続線
		const lineIndent = /^\s*/.exec(text)?.[0] ?? "";
		try {
			const stmts = splitStatements(t).map((s) => parseStmt(s, ctx));
			const parent = sgStack[sgStack.length - 1] ?? null;
			if (parent) {
				for (const st of stmts) {
					const occs = st.type === "node" ? [st.occ] : st.occs;
					for (const o of occs) {
						// subgraph 内で最初に言及された subgraph に所属させる
						if (!model.nodeParent[o.id]) model.nodeParent[o.id] = parent;
					}
				}
			} else {
				for (const st of stmts) {
					const occs = st.type === "node" ? [st.occ] : st.occs;
					for (const o of occs) if (!(o.id in model.nodeParent)) model.nodeParent[o.id] = null;
				}
			}
			lines.push({ kind: "stmts", text, indent: lineIndent, stmts });
			if (sgStack.length === 0) {
				insertAfter = lines.length - 1;
				if (indent === null) indent = lineIndent;
			}
		} catch (e) {
			if (e instanceof StmtError) {
				issues.push(`${lineNo}行目: ${e.message}`);
				lines.push({ kind: "raw", text });
			} else throw e;
		}
	}
	if (sgStack.length > 0) issues.push("subgraph が end で閉じられていません");

	model.nodes = ctx.nodeOrder.map((id) => ctx.nodes.get(id) as FlowNode);
	model.edges = ctx.edges;
	for (const n of model.nodes) if (!(n.id in model.nodeParent)) model.nodeParent[n.id] = null;
	// 存在しないノードの座標は捨てる
	const pos: Record<string, Point> = {};
	for (const n of model.nodes) if (model.positions[n.id]) pos[n.id] = model.positions[n.id];
	model.positions = pos;

	return {
		kind: "flowchart",
		model,
		source: {
			eol,
			lines,
			keyword,
			indent: indent ?? "    ",
			insertAfter,
			metaExtra,
			hasLinkStyle,
		},
		editable: issues.length === 0,
		issues,
	};
}
