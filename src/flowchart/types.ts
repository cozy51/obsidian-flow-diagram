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
	/** 適用されているクラス（":::cls" と class 文） */
	classes: string[];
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
	/** linkStyle で指定されたスタイル（"stroke:#f00,stroke-width:2px" 形式） */
	style: string;
}

export interface FlowSubgraph {
	id: string;
	title: string;
	parent: string | null;
	/** subgraph 内の direction 指定 */
	direction: Direction | null;
}

export interface Point {
	x: number;
	y: number;
}

export type EdgeRouting = "bezier" | "step" | "straight";
export type LaneMode = "none" | "horizontal" | "vertical";

/** カスタム表示・GUI 編集の配色テーマ（"default" は Obsidian のテーマに合わせる） */
export const THEMES = ["default", "mono", "blue", "green", "warm", "pop"] as const;
export type ThemeId = (typeof THEMES)[number];
export function isThemeId(v: string): v is ThemeId {
	return (THEMES as readonly string[]).includes(v);
}

export interface NodeView {
	w?: number;
	h?: number;
	/** 文字サイズ(px) */
	fs?: number;
}

/** カスタム表示用の設定（Mermaid コメントとして保存） */
export interface ViewSettings {
	edgeRouting: EdgeRouting;
	/** トップレベルの subgraph をスイムレーンとして表示する */
	lanes: LaneMode;
	/** 階層番号の表示 */
	numbering: boolean;
	nodeView: Record<string, NodeView>;
	/** 折りたたんだノード（このノードより先を隠す） */
	collapsed: string[];
	/** レーンの幅（レーン方向と直交する太さ） */
	laneSize: Record<string, number>;
	/** 配色テーマ。未指定（null）なら設定の既定テーマ */
	theme: ThemeId | null;
}

export interface FlowModel {
	direction: Direction;
	nodes: FlowNode[];
	edges: FlowEdge[];
	/** subgraph（配列の順序 = 出力順） */
	subgraphs: FlowSubgraph[];
	/** ノードの所属 subgraph */
	nodeParent: Record<string, string | null>;
	layout: "auto" | "manual";
	/** layout=manual のときのみ保存されるノード座標 */
	positions: Record<string, Point>;
	/** style 文（ノード・subgraph の ID → "fill:#f00,color:#fff" 形式） */
	styles: Record<string, string>;
	/** classDef（表示用。ソースにある定義） */
	classDefs: Record<string, string>;
	view: ViewSettings;
}

export function defaultView(): ViewSettings {
	return { edgeRouting: "bezier", lanes: "none", numbering: false, nodeView: {}, collapsed: [], laneSize: {}, theme: null };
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

export const SHAPE_LABELS: Record<Shape, string> = {
	rect: "四角",
	round: "角丸",
	stadium: "スタジアム",
	subroutine: "サブルーチン",
	cylinder: "円柱（DB）",
	circle: "円",
	doublecircle: "二重円",
	asymmetric: "旗",
	rhombus: "ひし形（判断）",
	hexagon: "六角形",
	parallelogram: "平行四辺形",
	"parallelogram-alt": "平行四辺形（逆）",
	trapezoid: "台形",
	"trapezoid-alt": "台形（逆）",
};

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
