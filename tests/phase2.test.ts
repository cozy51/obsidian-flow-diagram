// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import mermaid from "mermaid";
import * as ops from "../src/flowchart/ops";
import { FlowModel } from "../src/flowchart/types";
import { edit, parseOk } from "./helpers";

async function valid(code: string) {
	await expect(mermaid.parse(code)).resolves.toBeTruthy();
}

/** 編集→書き戻し→再解析で構造が一致し、Mermaid として有効で、再保存しても変わらないこと */
async function check(code: string, fn: (m: FlowModel) => FlowModel): Promise<string> {
	const r = parseOk(code);
	const next = fn(r.model);
	const out = edit(code, fn);
	const re = parseOk(out);
	expect(re.issues).toEqual([]);
	expect(ops.structureSignature(re.model)).toBe(ops.structureSignature(next));
	expect(edit(out, (m) => m)).toBe(out);
	await valid(out);
	return out;
}

/** Mermaid 本体から見た subgraph の構成 */
async function mermaidGroups(code: string): Promise<string[]> {
	await mermaid.parse(code);
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const d = await (mermaid as any).mermaidAPI.getDiagramFromText(code);
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	return d.db.getSubGraphs().map((g: any) => `${g.id}:${[...g.nodes].sort().join(",")}`).sort();
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function mermaidVertices(code: string): Promise<string[]> {
	await mermaid.parse(code);
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const d = await (mermaid as any).mermaidAPI.getDiagramFromText(code);
	return [...d.db.getVertices().keys()].sort();
}

const BASE = `flowchart LR
    A["開始"] --> B["処理"]
    B --> C["終了"]
    style B fill:#bbf,stroke:#333
    click C "https://example.com"`;

describe("style（色・文字色・枠線）", () => {
	it("既存の style 行を書き換える", async () => {
		const out = await check(BASE, (m) => ops.setStyleProp(m, ["B"], "fill", "#ffcc00"));
		expect(out).toContain("    style B fill:#ffcc00,stroke:#333");
		expect(out.split("\n").filter((l) => l.includes("style B"))).toHaveLength(1);
	});
	it("style 行がなければ末尾に追加する", async () => {
		const out = await check(BASE, (m) => ops.setStyleProp(ops.setStyleProp(m, ["A"], "color", "#ff0000"), ["A"], "stroke", "#00f"));
		expect(out).toContain("    style A color:#ff0000,stroke:#00f");
	});
	it("全プロパティを消すと style 行を削除する", async () => {
		const out = await check(BASE, (m) => ops.setStyleProp(ops.setStyleProp(m, ["B"], "fill", undefined), ["B"], "stroke", undefined));
		expect(out).not.toContain("style B");
	});
	it("ノード削除で style・click 行も削除する（残すと Mermaid がノードを作り直すため）", async () => {
		const out = await check(BASE, (m) => ops.deleteElements(m, ["B", "C"], []));
		expect(out).toBe('flowchart LR\n    A["開始"]');
		expect(await mermaidVertices(out)).toEqual(["A"]);
	});
	it("style だけで言及された ID もノードとして扱う", () => {
		const r = parseOk("flowchart LR\n  A --> B\n  style Z fill:#f00");
		expect(r.model.nodes.map((n) => n.id)).toEqual(["A", "B", "Z"]);
	});
});

describe("形状・接続線", () => {
	it("形状を変更する", async () => {
		const out = await check(BASE, (m) => ops.setNodeShape(m, ["B"], "rhombus"));
		expect(out).toContain('A["開始"] --> B{"処理"}');
	});
	it("点線・矢印なし・双方向・太線", async () => {
		const out = await check(BASE, (m) => {
			let r = ops.setEdgeProps(m, [m.edges[0].key], { line: "dotted" });
			r = ops.setEdgeProps(r, [r.edges[1].key], { end: "none", line: "thick" });
			return r;
		});
		expect(out).toContain('A["開始"] -.-> B["処理"]');
		expect(out).toContain('B === C["終了"]');
	});
	it("接続線の色は linkStyle で保存する", async () => {
		const out = await check(BASE, (m) => ops.setEdgeStyleProp(m, [m.edges[1].key], "stroke", "#e00"));
		expect(out).toContain("    linkStyle 1 stroke:#e00");
		const r = parseOk(out);
		expect(r.model.edges[1].style).toBe("stroke:#e00");
	});
	it("接続線を削除すると linkStyle の番号を付け直す", async () => {
		const code = "flowchart LR\n  A --> B\n  B --> C\n  C --> D\n  linkStyle 1,2 stroke:#f00\n  linkStyle 0 stroke:#0f0";
		const out = await check(code, (m) => ops.deleteElements(m, [], [m.edges[0].key]));
		expect(out).toBe("flowchart LR\n  A\n  B --> C\n  C --> D\n  linkStyle 0,1 stroke:#f00");
	});
	it("linkStyle default は維持する", async () => {
		const code = "flowchart LR\n  A --> B\n  linkStyle default stroke:#999";
		const out = await check(code, (m) => ops.addConnectedNode(m, "B", "next", "C").model);
		expect(out).toContain("linkStyle default stroke:#999");
	});
	it("向きの反転", async () => {
		const out = await check(BASE, (m) => ops.reverseEdges(m, [m.edges[0].key]));
		expect(parseOk(out).model.edges.some((e) => e.from === "B" && e.to === "A")).toBe(true);
	});
});

describe("クラス・種別", () => {
	it("種別を付けると classDef と class 文を追加する", async () => {
		const out = await check(BASE, (m) => ops.setCategory(m, ["A"], "why", "fdPhenomenon"));
		expect(out).toContain("classDef fdPhenomenon ");
		expect(out).toContain("class A fdPhenomenon");
	});
	it("同じグループの種別は排他", async () => {
		const out = await check(BASE, (m) => ops.setCategory(ops.setCategory(m, ["A", "B"], "why", "fdHypothesis"), ["B"], "why", "fdRootCause"));
		const r = parseOk(out);
		expect(r.model.nodes.find((n) => n.id === "B")?.classes).toEqual(["fdRootCause"]);
		expect(r.model.nodes.find((n) => n.id === "A")?.classes).toEqual(["fdHypothesis"]);
	});
	it("ゲート種別は形状と既定ラベルを設定する", async () => {
		const out = await check(BASE, (m) => {
			const r = ops.addNode(m, "ノード");
			return ops.setCategory(r.model, [r.id], "fta", "fdAndGate");
		});
		expect(out).toContain('N1(["AND"])');
	});
	it("ノード削除で class 文・:::class から除去する", async () => {
		const code = "flowchart LR\n  A:::hot --> B\n  B --> C\n  class B,C cold\n  classDef cold fill:#00f";
		const out = await check(code, (m) => ops.deleteElements(m, ["B"], []));
		expect(out).toBe("flowchart LR\n  A:::hot\n  C\n  class C cold\n  classDef cold fill:#00f");
	});
	it("種別の解除で :::class も外す", async () => {
		const code = "flowchart LR\n  A:::fdPhenomenon --> B";
		const out = await check(code, (m) => ops.setCategory(m, ["A"], "why", null));
		expect(out).toBe("flowchart LR\n  A --> B");
	});
});

describe("グループ（subgraph）", () => {
	const G = `flowchart LR
    %% 先頭コメント
    A --> B
    subgraph S1 ["受付"]
        C --> D
    end
    subgraph S2 ["処理"]
        E
    end
    D --> E
    style S1 fill:#eef`;

	it("所属の解析は Mermaid と一致する", async () => {
		const code = "flowchart LR\n A --> B\n subgraph S\n A\n subgraph T\n A\n B\n end\n end";
		const r = parseOk(code);
		expect(r.model.nodeParent).toEqual({ A: "T", B: "T" });
		expect(await mermaidGroups(code)).toEqual(["S:T", "T:A,B"]);
	});
	it("グループ名の変更は見出し行だけを書き換える", async () => {
		const out = await check(G, (m) => ops.renameGroup(m, "S1", "受付（新）"));
		expect(out).toBe(G.replace('subgraph S1 ["受付"]', 'subgraph S1["受付（新）"]'));
	});
	it("グループ内ノードの隣に追加したノードは同じグループに入る", async () => {
		const out = await check(G, (m) => ops.addConnectedNode(m, "C", "next", "新").model);
		expect(await mermaidGroups(out)).toEqual(["S1:C,D,N1", "S2:E"]);
		expect(out).toContain("%% 先頭コメント");
	});
	it("グループの追加", async () => {
		const out = await check(G, (m) => ops.addGroup(m, "前処理", ["A", "B"]).model);
		expect(await mermaidGroups(out)).toEqual(["G1:A,B", "S1:C,D", "S2:E"]);
		expect(out).toContain("%% 先頭コメント");
		expect(out).toContain("style S1 fill:#eef");
	});
	it("グループの削除（ノードは残す）", async () => {
		const out = await check(G, (m) => ops.deleteGroup(m, "S1"));
		expect(await mermaidGroups(out)).toEqual(["S2:E"]);
		expect(out).not.toContain("style S1");
		expect(parseOk(out).model.nodes.map((n) => n.id).sort()).toEqual(["A", "B", "C", "D", "E"]);
	});
	it("ノードのグループ間移動", async () => {
		const out = await check(G, (m) => ops.moveNodesToGroup(ops.moveNodesToGroup(m, ["D"], "S2"), ["C"], null));
		expect(await mermaidGroups(out)).toEqual(["S1:", "S2:D,E"]);
	});
	it("グループの順序変更と入れ子", async () => {
		const out = await check(G, (m) => ops.moveGroupToGroup(ops.reorderGroup(m, "S2", -1), "S1", "S2"));
		expect(await mermaidGroups(out)).toEqual(["S1:C,D", "S2:E,S1"]);
		expect(out.indexOf("subgraph S2")).toBeLessThan(out.indexOf("subgraph S1"));
	});
	it("グループの背景色", async () => {
		const out = await check(G, (m) => ops.setStyleProp(m, ["S2"], "fill", "#ffe"));
		expect(out).toContain("style S2 fill:#ffe");
	});
	it("再構成後も linkStyle・class を正しく引き継ぐ", async () => {
		const code = "flowchart LR\n  A --> B\n  subgraph S\n    C --> D\n  end\n  B --> C\n  linkStyle 2 stroke:#f00\n  class D hot";
		const out = await check(code, (m) => ops.moveNodesToGroup(m, ["A"], "S"));
		const r = parseOk(out);
		expect(r.model.edges.find((e) => e.from === "B" && e.to === "C")?.style).toBe("stroke:#f00");
		expect(r.model.nodes.find((n) => n.id === "D")?.classes).toEqual(["hot"]);
	});
	it("subgraph に接続するコードは GUI 編集不可", () => {
		expect(parseOk("flowchart LR\n subgraph S\n A\n end\n B --> S").editable).toBe(false);
	});
});

describe("表示設定（メタ情報）", () => {
	it("ノードサイズ・文字サイズ・線の経路・レーン・番号・折りたたみを保存・復元する", async () => {
		const out = await check(BASE, (m) => {
			let r = ops.setNodeView(m, ["A"], { w: 200, h: 60, fs: 18 });
			r = ops.setEdgeRouting(r, "step");
			r = ops.setLanes(r, "horizontal");
			r = ops.setNumbering(r, true);
			r = ops.toggleCollapse(r, "B");
			return r;
		});
		expect(out).toContain("%% flow-diagram: version=1 edge=step lanes=horizontal numbering=on");
		expect(out).toContain("%% flow-diagram: node A w=200 h=60 fs=18");
		expect(out).toContain("%% flow-diagram: collapse B");
		const v = parseOk(out).model.view;
		expect(v).toMatchObject({ edgeRouting: "step", lanes: "horizontal", numbering: true, collapsed: ["B"], nodeView: { A: { w: 200, h: 60, fs: 18 } } });
	});
	it("レーン幅を保存する", async () => {
		const code = "flowchart LR\n  subgraph L1 [営業]\n    A\n  end";
		const out = await check(code, (m) => ops.setLaneSize(ops.setLanes(m, "vertical"), "L1", 240));
		expect(parseOk(out).model.view.laneSize).toEqual({ L1: 240 });
	});
});

describe("複製・コピー・貼り付け", () => {
	it("選択ノードと間の接続線・スタイルを複製する", async () => {
		const out = await check(BASE, (m) => {
			const clip = ops.copyElements(m, ["B", "C"], {});
			return ops.pasteElements(m, clip, { x: 20, y: 20 }).model;
		});
		const r = parseOk(out);
		expect(r.model.nodes.map((n) => `${n.id}:${n.label}`)).toEqual(["A:開始", "B:処理", "C:終了", "N1:処理", "N2:終了"]);
		expect(r.model.edges.some((e) => e.from === "N1" && e.to === "N2")).toBe(true);
		expect(r.model.styles.N1).toBe("fill:#bbf,stroke:#333");
	});
});
