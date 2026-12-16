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

function normalize(code: string): string {
	return code.replace(/\r\n/g, "\n").replace(/\s+$/, "");
}

/** 内容が originalCode と同じ mermaid ブロックの数 */
export function countIdenticalBlocks(text: string, originalCode: string): number {
	const want = normalize(originalCode);
	return findMermaidBlocks(text).filter((b) => normalize(b.content) === want).length;
}

/**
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
): ReplaceResult {
	const blocks = findMermaidBlocks(text);
	const want = normalize(originalCode);
	let target: MermaidBlock | undefined;
	const hinted = blocks.find((b) => b.start === hintLineStart);
	if (hinted && normalize(hinted.content) === want) target = hinted;
	else {
		const matches = blocks.filter((b) => normalize(b.content) === want);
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
