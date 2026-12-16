import { describe, expect, it } from "vitest";
import { parseFlowchart } from "../src/flowchart/parser";
import { serializeFlowchart } from "../src/flowchart/serializer";
import { structureSignature } from "../src/flowchart/ops";
import { parseOk } from "./helpers";

const SAMPLES: Record<string, string> = {
	basic: `flowchart LR
    A["現象・仮説"] --> B["原因1"]
    A --> C["原因2"]
    B --> D["根本原因"]`,
	shapes: `graph TD
  A[四角] --> B(角丸)
  B --> C([スタジアム])
  C --> D[[サブルーチン]]
  D --> E[(DB)]
  E --> F((円))
  F --> G>旗]
  G --> H{判断}
  H --> I{{六角形}}
  I --> J[/平行四辺形/]
  J --> K[\\逆平行四辺形\\]
  K --> L[/台形\\]
  L --> M[\\逆台形/]
  M --> N(((二重円)))`,
	links: `flowchart TB
    A --- B
    A -.-> C
    A ==> D
    A -- テキスト --> E
    A -->|ラベル| F
    A --o G
    A --x H
    A <--> I
    A ---> J
    A -. 点線ラベル .-> K
    A == 太線ラベル ==> L
    A ~~~ M`,
	chain: `flowchart LR
    A --> B --> C --> D
    A-->E;
    E-->F; F-->G`,
	preserve: `%%{init: {"theme": "forest"}}%%
flowchart LR
    %% コメントは保持される
    A["開始"]:::start --> B{"判定"}
    B -->|Yes| C["処理"]
    B -->|No| D["終了"]
    subgraph S1 ["グループ"]
        C --> E
    end
    classDef start fill:#f9f,stroke:#333
    style D fill:#bbf
    click C "https://example.com"
    linkStyle 0 stroke:#f00`,
	newline: `flowchart LR
    A["1行目<br>2行目"] --> B["引用#quot;符#quot;"]`,
	frontmatter: `---
title: テスト
---
flowchart LR
    A --> B`,
};

describe("ラウンドトリップ（無編集で書き戻すと一字一句同じ）", () => {
	for (const [name, code] of Object.entries(SAMPLES)) {
		it(name, () => {
			const r = parseOk(code);
			expect(r.issues).toEqual([]);
			expect(r.editable).toBe(true);
			expect(serializeFlowchart(r.source, r.model, r.model)).toBe(code);
		});
	}
	it("CRLF を維持する", () => {
		const code = "flowchart LR\r\n    A --> B\r\n    %% c\r\n";
		const r = parseOk(code);
		expect(serializeFlowchart(r.source, r.model, r.model)).toBe(code);
	});
});

describe("解析結果", () => {
	it("形状を判定する", () => {
		const r = parseOk(SAMPLES.shapes);
		const shapes = Object.fromEntries(r.model.nodes.map((n) => [n.id, n.shape]));
		expect(shapes).toEqual({
			A: "rect", B: "round", C: "stadium", D: "subroutine", E: "cylinder", F: "circle", G: "asymmetric",
			H: "rhombus", I: "hexagon", J: "parallelogram", K: "parallelogram-alt", L: "trapezoid", M: "trapezoid-alt",
			N: "doublecircle",
		});
	});
	it("接続線の種類とラベルを判定する", () => {
		const r = parseOk(SAMPLES.links);
		const es = r.model.edges.map((e) => [e.to, e.line, e.start, e.end, e.length, e.label]);
		expect(es).toEqual([
			["B", "solid", "none", "none", 1, ""],
			["C", "dotted", "none", "arrow", 1, ""],
			["D", "thick", "none", "arrow", 1, ""],
			["E", "solid", "none", "arrow", 1, "テキスト"],
			["F", "solid", "none", "arrow", 1, "ラベル"],
			["G", "solid", "none", "circle", 1, ""],
			["H", "solid", "none", "cross", 1, ""],
			["I", "solid", "arrow", "arrow", 1, ""],
			["J", "solid", "none", "arrow", 2, ""],
			["K", "dotted", "none", "arrow", 1, "点線ラベル"],
			["L", "thick", "none", "arrow", 1, "太線ラベル"],
			["M", "invisible", "none", "none", 1, ""],
		]);
	});
	it("改行と引用符をデコードする", () => {
		const r = parseOk(SAMPLES.newline);
		expect(r.model.nodes[0].label).toBe("1行目\n2行目");
		expect(r.model.nodes[1].label).toBe('引用"符"');
	});
	it("subgraph の所属を判定する", () => {
		const r = parseOk(SAMPLES.preserve);
		expect(r.model.subgraphs).toEqual([{ id: "S1", title: "グループ", parent: null, direction: null }]);
		expect(r.model.nodeParent.E).toBe("S1");
		expect(r.model.nodeParent.C).toBe("S1");
		expect(r.model.nodeParent.A).toBeNull();
		expect(r.model.edges[0].style).toBe("stroke:#f00");
	});
	it("flowchart 以外は対象外", () => {
		expect(parseFlowchart("sequenceDiagram\n  A->>B: hi").kind).toBe("not-flowchart");
		expect(parseFlowchart("").kind).toBe("not-flowchart");
	});
});

describe("未対応構文は GUI 編集を禁止する", () => {
	const cases = [
		"flowchart LR\n  A & B --> C",
		"flowchart LR\n  A@{ shape: rect } --> B",
		"flowchart LR\n  A e1@--> B",
		"flowchart LR\n  A --> B %% 行末コメント",
		"flowchart LR\n  subgraph X\n  A --> B",
		"flowchart-elk LR\n  A --> B",
		"flowchart LR\n  %% flow-diagram: version=99\n  A --> B",
	];
	for (const c of cases) {
		it(c.replace(/\n/g, " / "), () => {
			const r = parseFlowchart(c);
			if (r.kind === "flowchart") expect(r.editable).toBe(false);
		});
	}
});

describe("書き戻し後に再解析すると同じ構造になる", () => {
	for (const [name, code] of Object.entries(SAMPLES)) {
		it(name, () => {
			const r = parseOk(code);
			const out = serializeFlowchart(r.source, r.model, r.model);
			expect(structureSignature(parseOk(out).model)).toBe(structureSignature(r.model));
		});
	}
});
