import { describe, expect, it } from "vitest";
import { countIdenticalBlocks, findMermaidBlocks, normalizeCode, replaceMermaidBlock } from "../src/obsidian/blockWriter";
import { structureSignature } from "../src/flowchart/ops";
import { parseFlowchart } from "../src/flowchart/parser";

const NOTE = `# ノート

\`\`\`mermaid
flowchart LR
    A --> B
\`\`\`

本文

\`\`\`mermaid
flowchart LR
    X --> Y
\`\`\`

> [!note]
> \`\`\`mermaid
> flowchart TB
>     P --> Q
>
>     Q --> R
> \`\`\`

末尾`;

describe("mermaid ブロックの置換", () => {
	it("ブロックを検出する（コールアウト内も含む）", () => {
		const bs = findMermaidBlocks(NOTE);
		expect(bs.map((b) => [b.start, b.end, b.prefix])).toEqual([
			[2, 5, ""],
			[9, 12, ""],
			[15, 20, "> "],
		]);
		expect(bs[2].content).toBe("flowchart TB\n    P --> Q\n\n    Q --> R");
	});

	it("複数ブロックのうち対象だけを変更する", () => {
		const r = replaceMermaidBlock(NOTE, 9, "flowchart LR\n    X --> Y", "flowchart LR\n    X --> Y --> Z");
		expect(r.ok).toBe(true);
		if (!r.ok) return;
		expect(r.text).toBe(NOTE.replace("    X --> Y\n", "    X --> Y --> Z\n"));
	});

	it("行番号がずれていても内容が一意なら置換する", () => {
		const shifted = "追加行\n" + NOTE;
		const r = replaceMermaidBlock(shifted, 10, "flowchart LR\n    X --> Y", "flowchart LR\n    X --> Z");
		expect(r.ok && r.text).toBe(shifted.replace("X --> Y", "X --> Z"));
	});

	it("コールアウト内では接頭辞を維持する", () => {
		const r = replaceMermaidBlock(NOTE, 15, "flowchart TB\n    P --> Q\n\n    Q --> R", "flowchart TB\n    P --> Q\n\n    Q --> S");
		expect(r.ok && r.text).toBe(NOTE.replace(">     Q --> R", ">     Q --> S"));
	});

	it("外部で変更されていたら書き込まない", () => {
		const changed = NOTE.replace("A --> B", "A --> C");
		const r = replaceMermaidBlock(changed, 2, "flowchart LR\n    A --> B", "flowchart LR\n    A --> D");
		expect(r).toEqual({ ok: false, reason: "conflict" });
	});

	it("同一内容のブロックが複数あり特定できない場合は書き込まない", () => {
		const dup = NOTE + "\n```mermaid\nflowchart LR\n    A --> B\n```";
		const r = replaceMermaidBlock(dup, 99, "flowchart LR\n    A --> B", "x");
		expect(r).toEqual({ ok: false, reason: "ambiguous" });
		const r2 = replaceMermaidBlock(dup, 2, "flowchart LR\n    A --> B", "flowchart LR\n    A --> C");
		expect(r2.ok).toBe(true);
	});

	it("CRLF を維持する", () => {
		const crlf = NOTE.replace(/\n/g, "\r\n");
		const r = replaceMermaidBlock(crlf, 2, "flowchart LR\n    A --> B", "flowchart LR\n    A --> C");
		expect(r.ok && r.text).toBe(crlf.replace("A --> B", "A --> C"));
	});
});

describe("同一内容のブロックがある場合の外部編集", () => {
	const two = "```mermaid\nflowchart LR\n    A --> B\n```\n\n```mermaid\nflowchart LR\n    A --> B\n```";
	it("編集中のブロックが外部で変更されたら、もう一方の同一ブロックを上書きしない", () => {
		const changed = two.replace("A --> B", "A --> X"); // 1つ目だけ外部で変更
		const r = replaceMermaidBlock(changed, 0, "flowchart LR\n    A --> B", "flowchart LR\n    A --> C", 2);
		expect(r).toEqual({ ok: false, reason: "conflict" });
	});
	it("編集開始時に同一ブロックが1つだけなら、行がずれても置換できる", () => {
		const one = "追加行\n```mermaid\nflowchart LR\n    A --> B\n```";
		const r = replaceMermaidBlock(one, 0, "flowchart LR\n    A --> B", "flowchart LR\n    A --> C", 1);
		expect(r.ok && r.text).toBe(one.replace("A --> B", "A --> C"));
	});
	it("編集開始時の同一ブロック数が不明なら、行番号が一致しない限り置換しない", () => {
		const one = "追加行\n```mermaid\nflowchart LR\n    A --> B\n```";
		const r = replaceMermaidBlock(one, 0, "flowchart LR\n    A --> B", "flowchart LR\n    A --> C", null);
		expect(r.ok).toBe(false);
	});
});

describe("書式だけが異なるブロック（保存できない問題の対策）", () => {
	const note = "# ノート\n\n```mermaid\n\nflowchart TB\n    A --> B   \n\n```\n";
	it("前後の空行・行末の空白・字下げの違いは同じ内容とみなす", () => {
		expect(normalizeCode("\n  flowchart TB\n      A --> B  \r\n\n")).toBe("flowchart TB\n    A --> B");
		const r = replaceMermaidBlock(note, 2, "flowchart TB\n    A --> B", "flowchart TB\n    A --> C");
		expect(r.ok && r.text).toBe("# ノート\n\n```mermaid\nflowchart TB\n    A --> C\n```\n");
	});
	it("解析結果が同じなら書式が違っても同じ内容とみなす", () => {
		const orig = "flowchart TB\n    A --> B\n    B --> C";
		const parsed = parseFlowchart(orig);
		if (parsed.kind !== "flowchart") throw new Error("parse failed");
		const sig = structureSignature(parsed.model);
		const same = (c: string) => {
			const r = parseFlowchart(c);
			return r.kind === "flowchart" && structureSignature(r.model) === sig;
		};
		const text = "```mermaid\nflowchart TB\n  A-->B\n  B-->C\n```";
		expect(countIdenticalBlocks(text, orig)).toBe(0);
		expect(countIdenticalBlocks(text, orig, same)).toBe(1);
		const r = replaceMermaidBlock(text, 0, orig, "flowchart TB\n    A --> B\n    B --> D", 1, same);
		expect(r.ok).toBe(true);
		// 内容が本当に変わっている場合は従来どおり中止する
		const changed = "```mermaid\nflowchart TB\n  A-->B\n  B-->X\n```";
		expect(replaceMermaidBlock(changed, 0, orig, "flowchart TB\n    A --> B\n    B --> D", 1, same)).toEqual({ ok: false, reason: "conflict" });
	});
});
