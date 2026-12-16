/** 組み込みテンプレート（すべて標準の Mermaid として表示できる） */

export interface Template {
	name: string;
	description: string;
	code: string;
}

export const BUILTIN_TEMPLATES: Template[] = [
	{
		name: "業務フロー",
		description: "開始・処理・判断・終了の基本形",
		code: `flowchart LR
    S(["開始"]) --> A["受付"]
    A --> B{"内容に問題はないか"}
    B -->|はい| C["処理"]
    B -->|いいえ| D["差し戻し"]
    D --> A
    C --> E(["終了"])`,
	},
	{
		name: "なぜなぜ分析",
		description: "現象 → なぜ（仮説） → 根本原因 → 対策。階層番号を表示",
		code: `flowchart LR
    P["現象"] --> W1["なぜ1"]
    P --> W2["なぜ1（別の仮説）"]
    W1 --> W11["なぜ2"]
    W11 --> R1["根本原因"]
    R1 --> C1["対策"]
    class P fdPhenomenon
    class W1,W2,W11 fdHypothesis
    class R1 fdRootCause
    class C1 fdCountermeasure
    classDef fdPhenomenon fill:#fde2e2,stroke:#d9534f,color:#222
    classDef fdHypothesis fill:#fff4d6,stroke:#e0a800,color:#222
    classDef fdRootCause fill:#f8d0e6,stroke:#b0306f,color:#222,stroke-width:2px
    classDef fdCountermeasure fill:#dff3e3,stroke:#3c9a52,color:#222

    %% flow-diagram: version=1 numbering=on`,
	},
	{
		name: "FTA（故障の木解析）",
		description: "頂上事象を AND/OR ゲートで基本事象まで分解",
		code: `flowchart TB
    T["頂上事象"] --> G1(["OR"])
    G1 --> M1["中間事象"]
    G1 --> B3(("基本事象3"))
    M1 --> G2(["AND"])
    G2 --> B1(("基本事象1"))
    G2 --> U1{"未展開事象"}
    class T fdTopEvent
    class M1 fdIntermediate
    class B1,B3 fdBasicEvent
    class U1 fdUndeveloped
    class G1 fdOrGate
    class G2 fdAndGate
    classDef fdTopEvent fill:#fde2e2,stroke:#d9534f,stroke-width:2px
    classDef fdIntermediate fill:#fff4d6,stroke:#e0a800
    classDef fdBasicEvent fill:#e3eefc,stroke:#2b6cb0
    classDef fdUndeveloped fill:#eeeeee,stroke:#777
    classDef fdOrGate fill:#ffffff,stroke:#444,stroke-width:2px
    classDef fdAndGate fill:#ffffff,stroke:#444,stroke-width:2px`,
	},
	{
		name: "スイムレーン",
		description: "部門ごとのレーンに分けた業務フロー",
		code: `flowchart LR
    subgraph L1["営業"]
        A(["受注"]) --> B["見積作成"]
    end
    subgraph L2["設計"]
        C["仕様確認"] --> D["設計"]
    end
    subgraph L3["製造"]
        E["製作"] --> F(["出荷"])
    end
    B --> C
    D --> E

    %% flow-diagram: version=1 lanes=horizontal edge=step`,
	},
	{
		name: "ロジックツリー",
		description: "課題を要素に分解",
		code: `flowchart LR
    Q["課題"] --> A["要素A"]
    Q --> B["要素B"]
    A --> A1["要素A-1"]
    A --> A2["要素A-2"]
    B --> B1["要素B-1"]
    B --> B2["要素B-2"]`,
	},
	{
		name: "組織図",
		description: "上下方向の階層",
		code: `flowchart TB
    CEO["社長"] --> D1["営業部"]
    CEO --> D2["技術部"]
    CEO --> D3["管理部"]
    D2 --> T1["設計課"]
    D2 --> T2["製造課"]

    %% flow-diagram: version=1 edge=step`,
	},
	{
		name: "システム構成図",
		description: "利用者・サーバー・データベースの構成",
		code: `flowchart LR
    U(("利用者")) --> W["Web サーバー"]
    subgraph SV["社内ネットワーク"]
        W --> AP["アプリケーション"]
        AP --> DB[("データベース")]
    end
    AP -.-> EX["外部 API"]`,
	},
	{
		name: "意思決定ツリー",
		description: "判断の分岐と結論",
		code: `flowchart TB
    Q1{"条件1を満たすか"} -->|はい| Q2{"条件2を満たすか"}
    Q1 -->|いいえ| R3["案C"]
    Q2 -->|はい| R1["案A"]
    Q2 -->|いいえ| R2["案B"]`,
	},
];

/** ノート本文から最初の mermaid ブロックの中身を取り出す */
export function firstMermaidBlock(markdown: string): string | null {
	const m = /^(`{3,}|~{3,})\s*mermaid\s*\r?\n([\s\S]*?)\r?\n\1\s*$/m.exec(markdown);
	return m ? m[2] : null;
}
