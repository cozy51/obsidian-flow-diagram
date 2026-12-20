/**
 * Markdown 全文の中から対象の mermaid ブロックを特定して中身だけを置き換える。
 * - 対象ブロック以外の文字列は一切変更しない
 * - 編集開始時のコードと現在のブロック内容が一致しない場合は書き込まない（外部編集の検知）
 */

export interface MermaidBlock {
	/** 開始フェンスの行番号（0 始まり） */
	start: number;
	/** 終了フェンスの行番号 */
	end: number;
	/** 引用・コールアウトの接頭辞（例: "> "） */
	prefix: string;
	content: string;
}

export type ReplaceResult =
	| { ok: true; text: string; block: MermaidBlock }
	| { ok: false; reason: "conflict" | "ambiguous" | "not-found" };

const OPEN_RE = /^(\s*(?:>\s?)*)(`{3,}|~{3,})\s*mermaid\s*$/;

function stripPrefix(line: string, prefix: string): string {
	if (line.startsWith(prefix)) return line.slice(prefix.length);
	const p = prefix.trimEnd();
	if (p && line.trimEnd() === p) return "";
	return line;
}

export function findMermaidBlocks(text: string): MermaidBlock[] {
	const lines = text.split(/\r?\n/);
	const blocks: MermaidBlock[] = [];
	for (let i = 0; i < lines.length; i++) {
		const m = OPEN_RE.exec(lines[i]);
		if (!m) continue;
		const prefix = m[1];
		const fence = m[2];
		for (let j = i + 1; j < lines.length; j++) {
			const body = stripPrefix(lines[j], prefix).trim();
			if (body.startsWith(fence[0].repeat(fence.length)) && /^(`+|~+)$/.test(body) && body[0] === fence[0]) {
				const content = lines
					.slice(i + 1, j)
					.map((l) => stripPrefix(l, prefix))
					.join("\n");
				blocks.push({ start: i, end: j, prefix, content });
				i = j;
				break;
			}
		}
	}
	return blocks;
}

/**
 * 比較用に正規化する。改行コード・行末の空白・前後の空行・共通の字下げの違いは同じとみなす
 * （Obsidian の描画エンジンから渡されるコードと、ノート上の書式が微妙に異なる場合があるため）。
 */
export function normalizeCode(code: string): string {
	const lines = code
		.replace(/\r\n?/g, "\n")
		.split("\n")
		.map((l) => l.replace(/\s+$/, ""));
	while (lines.length && lines[0] === "") lines.shift();
	while (lines.length && lines[lines.length - 1] === "") lines.pop();
	const indents = lines.filter((l) => l !== "").map((l) => /^[ \t]*/.exec(l)![0].length);
	const cut = indents.length ? Math.min(...indents) : 0;
	return lines.map((l) => l.slice(cut)).join("\n");
}

const normalize = normalizeCode;

/** 内容が originalCode と同じ mermaid ブロックの数 */
export function countIdenticalBlocks(text: string, originalCode: string, sameContent?: (content: string) => boolean): number {
	const want = normalize(originalCode);
	return findMermaidBlocks(text).filter((b) => normalize(b.content) === want || (sameContent?.(b.content) ?? false)).length;
}

/**
 * @param sameContent 書式だけが異なる場合に、内容が編集開始時と同じかを判定する（省略時は正規化した文字列の一致のみ）
 * @param originalCount 編集開始時に、同じ内容のブロックがいくつあったか（不明なら null）。
 *   行番号の位置で一致しない場合に別の位置のブロックを対象にしてよいのは、これが 1 のときだけ。
 *   同一内容のブロックが複数あった場合、編集中のブロックが外部で変更されると
 *   残りの同一ブロックを誤って上書きする恐れがあるため。
 */
export function replaceMermaidBlock(
	text: string,
	hintLineStart: number | null,
	originalCode: string,
	newCode: string,
	originalCount: number | null = 1,
	sameContent?: (content: string) => boolean,
): ReplaceResult {
	const blocks = findMermaidBlocks(text);
	const want = normalize(originalCode);
	const same = (b: MermaidBlock) => normalize(b.content) === want || (sameContent?.(b.content) ?? false);
	let target: MermaidBlock | undefined;
	const hinted = blocks.find((b) => b.start === hintLineStart);
	if (hinted && same(hinted)) target = hinted;
	else {
		const matches = blocks.filter(same);
		if (matches.length === 1 && originalCount === 1) target = matches[0];
		else if (blocks.length === 0) return { ok: false, reason: "not-found" };
		// 行番号の位置のブロックが別内容に変わっている＝外部編集の可能性が高い
		else if (hinted || matches.length === 0) return { ok: false, reason: "conflict" };
		else return { ok: false, reason: "ambiguous" };
	}
	const eol = text.includes("\r\n") ? "\r\n" : "\n";
	const lines = text.split(/\r?\n/);
	const p = target.prefix;
	const newLines = newCode
		.replace(/\r\n/g, "\n")
		.split("\n")
		.map((l) => (l === "" ? p.trimEnd() : p + l));
	lines.splice(target.start + 1, target.end - target.start - 1, ...newLines);
	return { ok: true, text: lines.join(eol), block: target };
}
