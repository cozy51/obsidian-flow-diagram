/**
 * 業務用途（なぜなぜ分析・FTA など）向けのノード種別。
 * 種別は Mermaid の class として保存するため、標準の Mermaid でも色分けが表示される。
 * プラグインが付与するクラス名は "fd" で始まる。
 */

import { Shape } from "./types";

export interface Category {
	cls: string;
	label: string;
	/** 既定の classDef */
	def: string;
	/** 付与時に変更する形状（省略時は変更しない） */
	shape?: Shape;
	/** 付与時、ラベルが既定値のままなら置き換える文字 */
	defaultLabel?: string;
}

export interface CategoryGroup {
	key: string;
	label: string;
	/** 同じグループ内のクラスは排他（1 つだけ付与） */
	items: Category[];
}

export const CATEGORY_GROUPS: CategoryGroup[] = [
	{
		key: "why",
		label: "なぜなぜ分析",
		items: [
			{ cls: "fdPhenomenon", label: "現象", def: "fill:#fde2e2,stroke:#d9534f,color:#222" },
			{ cls: "fdHypothesis", label: "仮説（なぜ）", def: "fill:#fff4d6,stroke:#e0a800,color:#222" },
			{ cls: "fdRootCause", label: "根本原因", def: "fill:#f8d0e6,stroke:#b0306f,color:#222,stroke-width:2px" },
			{ cls: "fdCountermeasure", label: "対策", def: "fill:#dff3e3,stroke:#3c9a52,color:#222" },
		],
	},
	{
		key: "origin",
		label: "発生系・流出系",
		items: [
			{ cls: "fdOccurrence", label: "発生系", def: "stroke:#d9534f,stroke-width:2px" },
			{ cls: "fdOutflow", label: "流出系", def: "stroke:#2b6cb0,stroke-width:2px,stroke-dasharray:6 3" },
		],
	},
	{
		key: "verify",
		label: "検証状況",
		items: [
			{ cls: "fdVerified", label: "検証済み（真因）", def: "color:#1e6b33,font-weight:bold" },
			{ cls: "fdUnverified", label: "未検証", def: "color:#8a6d00" },
			{ cls: "fdRejected", label: "否定（真因でない）", def: "color:#888,stroke-dasharray:3 3" },
		],
	},
	{
		key: "fta",
		label: "FTA",
		items: [
			{ cls: "fdTopEvent", label: "頂上事象", def: "fill:#fde2e2,stroke:#d9534f,stroke-width:2px", shape: "rect" },
			{ cls: "fdIntermediate", label: "中間事象", def: "fill:#fff4d6,stroke:#e0a800", shape: "rect" },
			{ cls: "fdBasicEvent", label: "基本事象", def: "fill:#e3eefc,stroke:#2b6cb0", shape: "circle" },
			{ cls: "fdUndeveloped", label: "未展開事象", def: "fill:#eeeeee,stroke:#777", shape: "rhombus" },
			{ cls: "fdAndGate", label: "ANDゲート", def: "fill:#ffffff,stroke:#444,stroke-width:2px", shape: "stadium", defaultLabel: "AND" },
			{ cls: "fdOrGate", label: "ORゲート", def: "fill:#ffffff,stroke:#444,stroke-width:2px", shape: "stadium", defaultLabel: "OR" },
		],
	},
];

export const CATEGORY_BY_CLASS: Record<string, Category> = Object.fromEntries(
	CATEGORY_GROUPS.flatMap((g) => g.items.map((c) => [c.cls, c])),
);

export function groupOfClass(cls: string): CategoryGroup | undefined {
	return CATEGORY_GROUPS.find((g) => g.items.some((c) => c.cls === cls));
}
