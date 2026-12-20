// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import mermaid from "mermaid";
import { BUILTIN_TEMPLATES, firstMermaidBlock } from "../src/templates";
import { hiddenNodes, hierarchyNumbers, needsCustomView, nodeProps, parseLabel, displayText } from "../src/editor/display";
import { autoLayout, laneLayout, laneOf, nodeSize } from "../src/editor/layout";
import * as ops from "../src/flowchart/ops";
import { serializeFlowchart } from "../src/flowchart/serializer";
import { edit, parseOk } from "./helpers";

describe("組み込みテンプレート", () => {
	for (const t of BUILTIN_TEMPLATES) {
		it(t.name, async () => {
			const r = parseOk(t.code);
			expect(r.issues).toEqual([]);
			expect(r.editable).toBe(true);
			expect(serializeFlowchart(r.source, r.model, r.model)).toBe(t.code);
			await expect(mermaid.parse(t.code)).resolves.toBeTruthy();
		});
	}
	it("なぜなぜ分析テンプレートは種別と階層番号を持つ", () => {
		const r = parseOk(BUILTIN_TEMPLATES.find((t) => t.name === "なぜなぜ分析")!.code);
		expect(r.model.nodes.find((n) => n.id === "R1")?.classes).toEqual(["fdRootCause"]);
		expect(r.model.view.numbering).toBe(true);
	});
	it("ノートから最初の mermaid ブロックを取り出す", () => {
		expect(firstMermaidBlock("# t\n\n```mermaid\nflowchart LR\n  A --> B\n```\n\n```mermaid\nx\n```")).toBe("flowchart LR\n  A --> B");
		expect(firstMermaidBlock("なし")).toBeNull();
	});
});

const TREE = `flowchart LR
    P --> A
    P --> B
    A --> A1
    A --> A2
    B --> A2`;

describe("折りたたみ・階層番号", () => {
	it("折りたたんだノードの先を隠す（他の経路で到達できるノードは表示）", () => {
		const m = ops.toggleCollapse(parseOk(TREE).model, "A");
		const { hidden, hiddenCount } = hiddenNodes(m);
		expect([...hidden]).toEqual(["A1"]);
		expect(hiddenCount).toEqual({ A: 1 });
	});
	it("階層番号", () => {
		expect(hierarchyNumbers(parseOk(TREE).model)).toEqual({ P: "1", A: "1-1", B: "1-2", A1: "1-1-1", A2: "1-1-2" });
	});
});

describe("ラベルのリンク・画像", () => {
	it("Wiki リンク・Markdown リンク・画像を分解する", () => {
		expect(parseLabel("詳細は [[手順書|手順]] と [公式](https://example.com) ![[図.png]]")).toEqual([
			{ type: "text", text: "詳細は " },
			{ type: "link", text: "手順", target: "手順書", external: false },
			{ type: "text", text: " と " },
			{ type: "link", text: "公式", target: "https://example.com", external: true },
			{ type: "text", text: " " },
			{ type: "image", target: "図.png" },
		]);
		expect(displayText("[[A]]\n![[x.png]]")).toBe("A");
	});
	it("画像付きノードは大きくなる", () => {
		expect(nodeSize({ label: "![[x.png]]", shape: "rect" }).h).toBeGreaterThan(100);
	});
});

describe("スタイル合成", () => {
	it("classDef → style の順に適用する", () => {
		const m = parseOk("flowchart LR\n A:::hot\n classDef hot fill:#f00,color:#fff\n style A fill:#0f0").model;
		expect(nodeProps(m, m.nodes[0])).toBe("fill:#0f0,color:#fff");
	});
	it("プラグインの種別は classDef がなくても既定色で表示する", () => {
		const m = ops.setCategory(parseOk("flowchart LR\n A").model, ["A"], "why", "fdRootCause");
		expect(nodeProps(m, m.nodes[0])).toContain("fill:#f8d0e6");
	});
});

describe("スイムレーン", () => {
	const LANES = BUILTIN_TEMPLATES.find((t) => t.name === "スイムレーン")!.code;
	it("ノードのレーンを判定する", () => {
		const m = parseOk(LANES).model;
		expect(laneOf(m, "A")).toBe("L1");
		expect(laneOf(m, "E")).toBe("L3");
	});
	it("テンプレートは縦レーン（上→下）が基本", () => {
		const m = parseOk(LANES).model;
		expect(m.view.lanes).toBe("vertical");
		expect(m.direction).toBe("TB");
	});
	for (const mode of ["vertical", "horizontal"] as const) {
		it(`自動配置ではレーンごとに帯が重ならない（${mode === "vertical" ? "縦" : "横"}レーン）`, () => {
			const m = ops.setLanes(parseOk(LANES).model, mode);
			const ids = m.nodes.map((n) => n.id);
			const { positions, bands } = laneLayout(m, autoLayout(m, new Set(), false), ids, true);
			const [p0, len] = mode === "vertical" ? (["x", "w"] as const) : (["y", "h"] as const);
			expect(bands.map((b) => b.id)).toEqual(["L1", "L2", "L3"]);
			for (let i = 1; i < bands.length; i++) expect(bands[i][p0]).toBeGreaterThanOrEqual(bands[i - 1][p0] + bands[i - 1][len] - 0.5);
			for (const n of m.nodes) {
				const b = bands.find((x) => x.id === laneOf(m, n.id))!;
				const s = nodeSize(n);
				expect(positions[n.id][p0]).toBeGreaterThanOrEqual(b[p0]);
				expect(positions[n.id][p0] + s[len]).toBeLessThanOrEqual(b[p0] + b[len]);
			}
		});
	}
	it("レーンの向きに合わせて処理の向きを切り替える", () => {
		const m = parseOk(LANES).model;
		expect(ops.setLanes(m, "horizontal").direction).toBe("LR");
		expect(ops.setLanes(ops.setLanes(m, "horizontal"), "vertical").direction).toBe("TB");
		expect(ops.setLanes(ops.setDirection(m, "BT"), "vertical").direction).toBe("BT");
		expect(ops.setLanes(m, "none").direction).toBe("TB");
	});
	it("レーン間のノード移動（ドロップ相当）を保存できる", async () => {
		const out = edit(LANES, (m) => ops.moveNodesToGroup(m, ["B"], "L2"));
		expect(laneOf(parseOk(out).model, "B")).toBe("L2");
		expect(out).toContain("lanes=vertical");
		await expect(mermaid.parse(out)).resolves.toBeTruthy();
	});
	it("空のレーンも Mermaid として有効", async () => {
		const out = edit(LANES, (m) => ops.addGroup(m, "新しいレーン", []).model);
		expect(out).toContain('subgraph G1["新しいレーン"]');
		await expect(mermaid.parse(out)).resolves.toBeTruthy();
	});
});

describe("既定の表示モード（自動）", () => {
	it("FTA のゲートを含む図はカスタム表示にする（標準表示では形が変わるため）", () => {
		const fta = BUILTIN_TEMPLATES.find((t) => t.name.includes("FTA"))!.code;
		expect(needsCustomView(parseOk(fta).model)).toBe(true);
		expect(needsCustomView(parseOk("flowchart TB\n  A[頂上] --> G([OR])\n  class G fdOrGate").model)).toBe(true);
	});
	it("表示設定もゲートもない図は標準表示のまま", () => {
		expect(needsCustomView(parseOk("flowchart TB\n  A --> B\n  class B fdRootCause").model)).toBe(false);
	});
});
