import { ThemeId } from "../flowchart/types";

/**
 * 配色テーマ。色はすべて Obsidian の CSS 変数（--color-blue など）から作り、
 * ライト・ダークどちらのテーマでも読みやすくする。実際の色は styles.css の `.fd-theme-*` で定義する。
 */
export const THEME_LABELS: Record<ThemeId, { label: string; description: string }> = {
	default: { label: "標準", description: "Obsidian のテーマに合わせた落ち着いた配色" },
	mono: { label: "モノクロ", description: "白地に黒の線。印刷や資料向け" },
	blue: { label: "ビジネス", description: "青を基調にした、すっきりした配色" },
	green: { label: "ナチュラル", description: "緑を基調にした、やわらかい配色" },
	warm: { label: "ウォーム", description: "オレンジ・黄色を基調にした、あたたかい配色" },
	pop: { label: "ポップ", description: "紫・ピンクを基調に、丸みと影をつけた配色" },
};
