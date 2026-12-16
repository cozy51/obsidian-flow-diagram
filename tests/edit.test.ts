// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import mermaid from "mermaid";
import {
	addConnectedNode,
	addEdge,
	addNode,
	deleteElements,
	insertNodeOnEdge,
	reconnectEdge,
	setAutoLayout,
	setDirection,
	setEdgeLabel,
	setManualPositions,
	setNodeLabel,
	structureSignature,
} from "../src/flowchart/ops";
import { edit, parseOk } from "./helpers";
import { FlowModel } from "../src/flowchart/types";

const BASE = `flowchart LR
    A["現象・仮説"] --> B["原因1"]
    A --> C["原因2"]
    B --> D["根本原因"]`;

async function assertValidMermaid(code: string) {
	await expect(mermaid.parse(code)).resolves.toBeTruthy();
}

/** 編集後のコードを再解析した構造が、編集後モデルと一致することを確認する */
function check(code: string, fn: (m: FlowModel) => FlowModel) {
	const r = parseOk(code);
	const next = fn(r.model);
	const out = edit(code, fn);
	expect(structureSignature(parseOk(out).model)).toBe(structureSignature(next));
	return out;
}

describe("GUI 編集操作の書き戻し", () => {
	it("ノード追加（次）", async () => {
		const out = check(BASE, (m) => addConnectedNode(m, "D", "next", "対策").model);
		expect(out).toBe(BASE + `\n    D --> N1["対策"]`);
		await assertValidMermaid(out);
	});

	it("ノード追加（前・分岐）", async () => {
		const out = check(BASE, (m) => {
			let r = addConnectedNode(m, "A", "prev", "前").model;
			r = addConnectedNode(r, "B", "branch", "分岐").model;
			return r;
		});
		expect(out).toContain(`N1["前"] --> A`);
		expect(out).toContain(`A --> N2["分岐"]`);
		await assertValidMermaid(out);
	});

	it("孤立ノードの追加", async () => {
		const out = check(BASE, (m) => addNode(m, "単独").model);
		expect(out.endsWith(`    N1["単独"]`)).toBe(true);
		await assertValidMermaid(out);
	});

	it("ノード削除で接続線も削除され、他の行は変わらない", async () => {
		const out = check(BASE, (m) => deleteElements(m, ["B"], []));
		expect(out).toBe(`flowchart LR
    A["現象・仮説"]
    A --> C["原因2"]
    D["根本原因"]`);
		await assertValidMermaid(out);
	});

	it("チェーン途中の接続線削除で行が分割される", async () => {
		const code = "flowchart LR\n    A --> B --> C --> D";
		const out = check(code, (m) => deleteElements(m, [], [m.edges[1].key]));
		expect(out).toBe("flowchart LR\n    A --> B\n    C --> D");
		await assertValidMermaid(out);
	});

	it("日本語ラベルの編集（改行・引用符を含む）", async () => {
		const out = check(BASE, (m) => setNodeLabel(m, "C", '原因2\n"詳細"'));
		expect(out).toContain(`A --> C["原因2<br>#quot;詳細#quot;"]`);
		expect(out.split("\n")[1]).toBe(`    A["現象・仮説"] --> B["原因1"]`);
		await assertValidMermaid(out);
	});

	it("定義のないノードのラベル変更は最初の出現で定義する", async () => {
		const code = "flowchart LR\n    A --> B\n    B --> C";
		const out = check(code, (m) => setNodeLabel(m, "B", "ビー"));
		expect(out).toBe(`flowchart LR\n    A --> B["ビー"]\n    B --> C`);
		await assertValidMermaid(out);
	});

	it("接続線ラベルの変更", async () => {
		const out = check(BASE, (m) => setEdgeLabel(m, m.edges[1].key, "可能性 低"));
		expect(out).toContain(`A -->|"可能性 低"| C["原因2"]`);
		await assertValidMermaid(out);
	});

	it("接続先の変更", async () => {
		const out = check(BASE, (m) => reconnectEdge(m, m.edges[2].key, "B", "C"));
		expect(out).toContain("B --> C");
		await assertValidMermaid(out);
	});

	it("接続線の途中にノード挿入", async () => {
		const out = check(BASE, (m) => insertNodeOnEdge(m, m.edges[0].key, "中間").model);
		await assertValidMermaid(out);
		const r = parseOk(out);
		expect(r.model.edges.some((e) => e.from === "A" && e.to === "N1")).toBe(true);
		expect(r.model.edges.some((e) => e.from === "N1" && e.to === "B")).toBe(true);
	});

	it("複数分岐の編集", async () => {
		const out = check(BASE, (m) => {
			let r = m;
			for (let i = 0; i < 3; i++) r = addConnectedNode(r, "A", "next", `原因${i + 3}`).model;
			r = addEdge(r, "N1", "D");
			return r;
		});
		await assertValidMermaid(out);
		expect(parseOk(out).model.edges.filter((e) => e.from === "A")).toHaveLength(5);
	});

	it("方向の切り替え", async () => {
		const out = check(BASE, (m) => setDirection(m, "TB"));
		expect(out.split("\n")[0]).toBe("flowchart TB");
		await assertValidMermaid(out);
	});

	it("手動配置の保存と復元、自動整列で破棄", async () => {
		const out = check(BASE, (m) => setManualPositions(m, { A: { x: 100, y: 200 }, B: { x: 350.4, y: 100 }, C: { x: 350, y: 300 }, D: { x: 600, y: 100 } }));
		expect(out).toBe(
			BASE +
				`\n\n    %% flow-diagram: version=1 layout=manual` +
				`\n    %% flow-diagram: pos A 100 200` +
				`\n    %% flow-diagram: pos B 350 100` +
				`\n    %% flow-diagram: pos C 350 300` +
				`\n    %% flow-diagram: pos D 600 100`,
		);
		await assertValidMermaid(out);
		const r = parseOk(out);
		expect(r.model.layout).toBe("manual");
		expect(r.model.positions.B).toEqual({ x: 350, y: 100 });
		// 再保存しても空行が増えない
		expect(edit(out, (m) => m)).toBe(out);
		expect(edit(out, (m) => setManualPositions(m, m.positions))).toBe(out);
		// 自動整列でメタ情報を除去
		const auto = edit(out, (m) => setAutoLayout(m));
		expect(auto).toBe(BASE + "\n");
	});

	it("未知の flow-diagram メタ行は保持する", () => {
		const code = BASE + "\n    %% flow-diagram: future=1";
		expect(edit(code, (m) => setNodeLabel(m, "A", "x"))).toContain("%% flow-diagram: future=1");
	});

	it("コメント・style・classDef・subgraph・click を保持して編集できる", async () => {
		const code = `flowchart LR
    %% コメント
    A["開始"]:::start --> B{"判定"}
    B -->|Yes| C["処理"]
    subgraph S1 ["グループ"]
        C --> E
    end
    classDef start fill:#f9f,stroke:#333
    style B fill:#bbf
    click C "https://example.com"`;
		const out = check(code, (m) => {
			let r = setNodeLabel(m, "A", "スタート");
			r = addConnectedNode(r, "E", "next", "完了").model;
			return r;
		});
		expect(out).toBe(`flowchart LR
    %% コメント
    A["スタート"]:::start --> B{"判定"}
    B -->|Yes| C["処理"]
    subgraph S1 ["グループ"]
        C --> E
        N1["完了"]
    end
    E --> N1
    classDef start fill:#f9f,stroke:#333
    style B fill:#bbf
    click C "https://example.com"`);
		await assertValidMermaid(out);
	});

	it("全ノード削除しても有効な Mermaid になる", async () => {
		const out = check(BASE, (m) => deleteElements(m, m.nodes.map((n) => n.id), []));
		expect(out).toBe("flowchart LR");
		await assertValidMermaid(out);
	});
});

describe("サンプルが Mermaid として有効", () => {
	it("BASE", async () => {
		await assertValidMermaid(BASE);
	});
});

describe("Mermaid 検証自体が機能している", () => {
	it("不正なコードは拒否される", async () => {
		await expect(mermaid.parse("flowchart LR\n  A -->")).rejects.toBeTruthy();
	});
});
