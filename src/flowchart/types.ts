/**
 * flowchart のデータモデル。
 * GUI はこのモデルだけを操作し、Mermaid コードへの書き戻しは serializer が担う。
 */

export type Direction = "TB" | "BT" | "LR" | "RL";

export type Shape =
	| "rect"
	| "round"
	| "stadium"
	| "subroutine"
	| "cylinder"
	| "circle"
	| "doublecircle"
	| "asymmetric"
	| "rhombus"
	| "hexagon"
	| "parallelogram"
	| "parallelogram-alt"
	| "trapezoid"
	| "trapezoid-alt";

export type LineType = "solid" | "thick" | "dotted" | "invisible";
export type Head = "none" | "arrow" | "circle" | "cross";

export interface FlowNode {
	id: string;
	/** 表示テキスト（改行は "\n"） */
	label: string;
	shape: Shape;
	/** Markdown 文字列 ("`...`") として書かれているか */
	markdown: boolean;
}

export interface FlowEdge {
	/** モデル内部のキー（Mermaid には出力しない） */
	key: string;
	from: string;
	to: string;
	label: string;
	line: LineType;
	start: Head;
	end: Head;
	/** 線の長さ（"-->" = 1, "--->" = 2） */
	length: number;
}

export interface FlowSubgraph {
	id: string;
	title: string;
	parent: string | null;
}

export interface Point {
	x: number;
	y: number;
}

export interface FlowModel {
	direction: Direction;
	nodes: FlowNode[];
	edges: FlowEdge[];
	/** Phase 1 では表示のみ（編集不可） */
	subgraphs: FlowSubgraph[];
	/** ノードの所属 subgraph（Phase 1 では表示のみ） */
	nodeParent: Record<string, string | null>;
	layout: "auto" | "manual";
	/** layout=manual のときのみ保存されるノード座標 */
	positions: Record<string, Point>;
}

export const SHAPES: Shape[] = [
	"rect",
	"round",
	"stadium",
	"subroutine",
	"cylinder",
	"circle",
	"doublecircle",
	"asymmetric",
	"rhombus",
	"hexagon",
	"parallelogram",
	"parallelogram-alt",
	"trapezoid",
	"trapezoid-alt",
];

/** 形状ごとの Mermaid の開き・閉じ括弧 */
export const SHAPE_DELIMS: Record<Shape, [string, string]> = {
	doublecircle: ["(((", ")))"],
	circle: ["((", "))"],
	stadium: ["([", "])"],
	subroutine: ["[[", "]]"],
	cylinder: ["[(", ")]"],
	hexagon: ["{{", "}}"],
	parallelogram: ["[/", "/]"],
	trapezoid: ["[/", "\\]"],
	"parallelogram-alt": ["[\\", "\\]"],
	"trapezoid-alt": ["[\\", "/]"],
	round: ["(", ")"],
	rect: ["[", "]"],
	rhombus: ["{", "}"],
	asymmetric: [">", "]"],
};
