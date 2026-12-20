// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import mermaid from "mermaid";
import { BUILTIN_TEMPLATES, firstMermaidBlock } from "../src/templates";
import { hiddenNodes, hierarchyNumbers, needsCustomView, nodeProps, parseLabel, displayText } from "../src/editor/display";
import { autoLayout, avoidLaneCuts, laneCuts, laneDropTarget, laneLayout, laneOf, nodeSize, snapToLane } from "../src/editor/layout";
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
			const { positions, bands } = laneLayout(m, autoLayout(m, new Set(), false), ids);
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
	it("手動配置でもレーンは隙間なく並び、保存・再表示を繰り返しても位置がずれない", () => {
		const m0 = parseOk(LANES).model;
		const ids = m0.nodes.map((n) => n.id);
		// ノードを離れた位置に手動配置した状態
		const auto = autoLayout(m0, new Set(), false);
		const spread = Object.fromEntries(ids.map((id, i) => [id, { x: auto[id].x + i * 97, y: auto[id].y }]));
		const m = ops.setManualPositions(m0, spread);
		const r1 = laneLayout(m, m.positions, ids);
		for (let i = 1; i < r1.bands.length; i++) expect(r1.bands[i].x).toBe(r1.bands[i - 1].x + r1.bands[i - 1].w);
		const r2 = laneLayout(ops.setManualPositions(m, r1.positions), r1.positions, ids);
		expect(r2.positions).toEqual(r1.positions);
		expect(r2.bands).toEqual(r1.bands);
	});
	it("別のレーンへ移したノードは移動先レーンの中央に置き、重なるノードがあれば隣に並べる", () => {
		const m = parseOk(LANES).model;
		const ids = m.nodes.map((n) => n.id);
		const { positions, bands } = laneLayout(m, autoLayout(m, new Set(), false), ids);
		const L2 = bands.find((b) => b.id === "L2")!;
		const b = nodeSize(m.nodes.find((n) => n.id === "B")!);
		const p = snapToLane(m, positions, bands, ["B"], "L2").B;
		expect(p.x + b.w / 2).toBeCloseTo(L2.x + L2.w / 2, 0);
		expect(p.y).toBe(positions.B.y);
		// C と同じ高さに置くと重なるため、C の隣へずらす
		const atC = { ...positions, B: { x: positions.B.x, y: positions.C.y } };
		const q = snapToLane(m, atC, bands, ["B"], "L2").B;
		const c = nodeSize(m.nodes.find((n) => n.id === "C")!);
		expect(q.x).toBeGreaterThanOrEqual(positions.C.x + c.w);
		// 移した後もレーンの帯は隙間なく並ぶ
		const moved = ops.moveNodesToGroup(m, ["B"], "L2");
		const r = laneLayout(moved, { ...positions, B: q }, ids);
		for (let i = 1; i < r.bands.length; i++) expect(r.bands[i].x).toBe(r.bands[i - 1].x + r.bands[i - 1].w);
		expect(r.positions.B.x).toBeGreaterThanOrEqual(r.bands[1].x);
		expect(r.positions.B.x + b.w).toBeLessThanOrEqual(r.bands[1].x + r.bands[1].w);
	});
	it("レーンをドラッグした位置から移動先を決め、並べ替えて保存できる", async () => {
		const m = parseOk(LANES).model;
		const ids = m.nodes.map((n) => n.id);
		const { bands } = laneLayout(m, autoLayout(m, new Set(), false), ids);
		const [b1, , b3] = bands;
		// 営業レーンを製造レーンの中央より右へ → 末尾
		const t = laneDropTarget(m, bands, "L1", b3.x + b3.w * 0.8);
		expect(t).toEqual({ index: 2, at: b3.x + b3.w });
		// 元の位置付近 → 先頭のまま（並びは変わらない）
		expect(laneDropTarget(m, bands, "L1", b1.x + b1.w / 2).index).toBe(0);
		expect(ops.moveGroupTo(m, "L1", 0)).toBe(m);
		// 製造レーンを先頭へ
		expect(laneDropTarget(m, bands, "L3", b1.x + 5).index).toBe(0);
		const out = edit(LANES, (x) => ops.moveGroupTo(x, "L1", t.index));
		expect(out.indexOf('subgraph L2')).toBeLessThan(out.indexOf('subgraph L3'));
		expect(out.indexOf('subgraph L3')).toBeLessThan(out.indexOf('subgraph L1'));
		const re = parseOk(out).model;
		expect(laneLayout(re, autoLayout(re, new Set(), false), ids).bands.map((b) => b.title)).toEqual(["設計", "製造", "営業"]);
		expect(laneOf(re, "A")).toBe("L1");
		await expect(mermaid.parse(out)).resolves.toBeTruthy();
	});
	it("直角の接続線の折れ位置が区切り線に重なる場合は、移動先のレーン側へずらす", () => {
		const m = parseOk(LANES).model;
		const ids = m.nodes.map((n) => n.id);
		const { positions, bands } = laneLayout(m, autoLayout(m, new Set(), false), ids);
		const cuts = laneCuts(m, bands);
		expect(cuts).toEqual([bands[0].x, bands[1].x, bands[2].x, bands[2].x + bands[2].w]);
		// B（営業の中央）→ C（設計の中央）の中間点はちょうど区切り線になる
		const cx = (b: string) => positions[b].x + nodeSize(m.nodes.find((n) => n.id === b)!).w / 2;
		const mid = (cx("B") + cx("C")) / 2;
		expect(Math.abs(mid - bands[1].x)).toBeLessThan(14);
		const v = avoidLaneCuts(mid, cuts, cx("C"));
		expect(v).toBeGreaterThan(bands[1].x + 14);
		expect(v).toBeLessThan(cx("C"));
		// 左向きなら左のレーン側へ
		expect(avoidLaneCuts(bands[1].x, cuts, cx("B"))).toBeLessThan(bands[1].x - 14);
		// 区切り線から離れていれば変えない
		expect(avoidLaneCuts(cx("C"), cuts, cx("C"))).toBe(cx("C"));
	});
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

describe("テーマ", () => {
	const CODE = "flowchart LR\n    A[開始] --> B[終了]";
	it("図ごとのテーマを保存・復元し、Mermaid として有効", async () => {
		const out = edit(CODE, (m) => ops.setTheme(m, "blue"));
		expect(out).toBe(CODE + "\n\n    %% flow-diagram: version=1 theme=blue");
		expect(parseOk(out).model.view.theme).toBe("blue");
		await expect(mermaid.parse(out)).resolves.toBeTruthy();
		// 既定に戻すとメタ情報の行もなくなる
		expect(edit(out, (m) => ops.setTheme(m, null)).trimEnd()).toBe(CODE);
	});
	it("無編集なら同一、テーマを変えても図の行は維持する", () => {
		const code = "flowchart LR\n    A[開始] --> B[終了]\n    %% flow-diagram: version=1 edge=step theme=pop";
		expect(edit(code, (m) => m)).toBe(code);
		const out = edit(code, (m) => ops.setTheme(m, "green"));
		expect(out.startsWith("flowchart LR\n    A[開始] --> B[終了]\n")).toBe(true);
		expect(out).toContain("%% flow-diagram: version=1 edge=step theme=green");
		expect(out).not.toContain("theme=pop");
	});
	it("知らないテーマ名は無視し、行は消さずに残す", () => {
		const code = "flowchart LR\n    A --> B\n    %% flow-diagram: version=1 theme=unknown";
		const r = parseOk(code);
		expect(r.model.view.theme).toBeNull();
		expect(edit(code, (m) => m)).toBe(code);
	});
	it("テーマを指定した図はカスタム表示にする", () => {
		expect(needsCustomView(parseOk(CODE).model)).toBe(false);
		expect(needsCustomView(ops.setTheme(parseOk(CODE).model, "mono"))).toBe(true);
	});
});
