# アーキテクチャ

## 方針

- **Mermaid コードが正本**。GUI は Mermaid コードから毎回モデルを作り、保存時に Mermaid コードへ書き戻す。独自ファイルは持たない。
- **非破壊**。解釈できた部分だけを構造として扱い、それ以外（コメント・style・classDef 等）は行テキストのまま保持する。安全に編集できないブロックは GUI 編集を無効にする。
- **既存ライブラリの活用**。描画・構文検証は Obsidian 同梱の Mermaid、GUI は React Flow、自動配置は dagre を使う。

## 構成

```
src/
  main.ts                       プラグイン本体（mermaid コードブロックプロセッサの登録）
  flowchart/                    Obsidian に依存しない純粋ロジック（自動テスト対象）
    types.ts                    データモデル（FlowModel）
    parser.ts                   Mermaid → モデル + 元ソース構造（SourceDoc）
    serializer.ts               モデル + SourceDoc → Mermaid（未変更行は原文維持）
    ops.ts                      編集操作（純粋関数）と構造比較
    style.ts                    style 文字列（fill:…,stroke:…）の解析・生成
    categories.ts               分類（なぜなぜ・FTA 等）と既定 classDef
  editor/                       GUI（React / React Flow。Obsidian に依存しない）
    FlowEditor.tsx              エディタ本体（履歴・キー操作・ツールバー）
    NodeView.tsx / EdgeView.tsx ノード・接続線の描画と文字編集
    PropertiesPanel.tsx         選択中のノード・接続線・グループの設定
    display.ts                  style/classDef から表示色の算出、折りたたみ、階層番号、リンク解析
    layout.ts                   dagre による自動配置、サイズ概算、subgraph 枠、スイムレーン
  obsidian/
    MermaidBlockView.ts         ブロック単位の表示モード管理・保存処理
    blockWriter.ts              Markdown 中の対象ブロックだけを置換（競合検知）
  settings.ts                   設定と設定画面
  templates.ts                  内蔵テンプレート
  styles.css                    Obsidian の CSS 変数を使ったスタイル
```

`flowchart/` と `editor/` は `obsidian` を import しないため、Node（vitest）やブラウザ（`npm run harness`）で単体動作確認できる。

## データの流れ

```
mermaid コード ──parseFlowchart──▶ { model, source }
                                        │
                        GUI 編集（ops.ts の純粋関数、履歴に積む）
                                        ▼
                                    新しい model
                                        │
            serializeFlowchart(source, 元model, 新model)
                                        ▼
  検証: 再解析して structureSignature 一致 → mermaid.parse 成功
                                        ▼
  blockWriter: 編集開始時のコードと現在のブロック内容が一致する場合のみ置換
```

## 非破壊な書き戻しの仕組み

パーサーはソースを行の列（`SourceLine[]`）として保持する。

- `raw` 行：コメント、空行、`classDef`、`accTitle` など GUI で扱わない行。**常に原文のまま**出力する。
- `stmts` 行：ノード定義・接続線。各ノード参照（`Occ`）と接続線キーを保持する。
- `header` 行：方向が変わったときだけ書き換える。
- `sgStart` / `sgEnd` / `sgDirection` 行：グループ名・方向が変わったときだけ書き換える。
- `style` / `class` / `click` / `linkStyle` 行：対象が削除された・値が変わった場合だけ書き換える（`linkStyle` は番号を最終的な接続線の順に付け替える）。
- `meta` 行（`%% flow-diagram:`）：メタ情報が変わらなければ原文のまま、変われば取り除いて末尾に再生成する。

保存時は各 `stmts` 行について「元モデルで生成した正規形」と「現モデルで生成した正規形」を比較し、**同じなら原文、違えば正規形**を出力する。これにより、触っていない行は空白・書式・ラベル表記まで一切変わらない。

- 削除された接続線を含む連結行（`A --> B --> C`）は、残る区間ごとに分割する。
- 接続先が変わった接続線、新しい接続線・ノードは、トップレベルの最後の文の直後に追加する。
- ラベルを変更したノードに定義（`A["..."]`）を伴う出現がない場合は、最初の出現を定義付きにする。
- 新しいノードは所属グループの `end` の直前に追加する。新しい `style` / `class` / `linkStyle` 行と、使われているが未定義の分類用 `classDef` は末尾（メタ情報の前）に追加する。

### 組み直しモード
グループ構造（追加・削除・親・並び順・方向）や既存ノードの所属が変わった場合、行単位の差分では Mermaid の所属規則（`end` が最初に来る subgraph がノードを取る）を保証できない。このときは `serializeRestructured` で、ヘッダーより前の行 → ヘッダー → トップレベルのノード定義 → グループ（入れ子・メンバー定義）→ すべての接続線 → 残りの行（コメント・style 等を元の順で）→ 追加の宣言 → メタ情報 の順に出力する。所属が Mermaid 本体の解析結果と一致することを `tests/phase2.test.ts` で確認している。

## 表示モード

| モード | 実装 |
|---|---|
| 標準表示 | `loadMermaid()` で Obsidian 同梱の Mermaid を取得して描画 |
| カスタム表示 | React Flow を読み取り専用で表示（手動配置・レーン・番号・折りたたみ等を反映）。設定が「自動」の場合、手動配置や表示設定、FTA のゲート記号のある図は既定でこちら（判定は `needsCustomView`） |
| GUI 編集 | React Flow を編集可能で表示。ブロック右上のボタンで切替 |
| コード編集 | Obsidian のエディタでブロック内にカーソルを移動 |

## Obsidian 1.15 以降（Pele）への対応

Obsidian 1.15 以降は ```mermaid ブロックを独自エンジン Pele（npm パッケージ `pele`、MIT。`window.pele`）で描画し、閲覧モード・Live Preview とも `pele.mount(el, source, opts)` を呼ぶ。この経路では `registerMarkdownCodeBlockProcessor("mermaid")` が呼ばれない。

- `src/obsidian/pele.ts`：`window.pele` を `Object.create` で包み、`mount` だけを差し替える（Pele のエクスポートは getter のみで直接書き換えられないため）。Pele は遅れて読み込まれるので見つかるまで待つ。プラグイン無効化時は元に戻す。
- `src/obsidian/peleHost.ts`：flowchart のときだけ `MermaidBlockView` を作り、`pele.mount` と同じ形のコントローラー（`update` / `refresh` / `destroy`）を返す。flowchart 以外は元の Pele に任せる。
  - ノートのパスは、要素を含む `MarkdownView` から求める。他のノートの埋め込み表示の中では GUI 編集を無効にする。
  - 行番号は、Live Preview ではエディタ（CodeMirror）の `posAtDOM` から求める。閲覧モードでは分からないため、内容の一致で保存先を探す（同じ内容のブロックが複数あれば保存を中止）。
  - 標準表示は元の `pele.mount` で描画する。
- 保存前の構文検証は `pele.parse`、SVG/PNG 書き出しは `pele.render` を使う（Pele の SVG は色が CSS 変数なので、書き出し時に現在の値を埋め込む）。Pele がない古い Obsidian では従来どおり `loadMermaid()` を使う。
- `window.pele` は内部 API のため、将来変わるとフックが効かなくなり標準の描画に戻る（データは失われない）。

## 書き込み

- ファイルを開いている `MarkdownView` があればエディタ API（`replaceRange`）で書き換える（未保存入力との競合回避、Ctrl+Z 可能）。なければ `vault.process` で原子的に書き換える。
- `getSectionInfo` の行番号を手がかりに対象ブロックを探す。その位置の内容が編集開始時と一致しない場合、別の位置のブロックを対象にしてよいのは「編集開始時に同じ内容のブロックがノート内に 1 つしかなく、現在も 1 つだけ一致する」ときだけ（行がずれただけと判断できる）。同じ内容のブロックが複数あった場合は、編集中のブロックが外部で変更されると残りの同一ブロックを誤って上書きする恐れがあるため、保存を中止する。

## 事前調査（2026-12）

### Obsidian API
- `registerMarkdownCodeBlockProcessor("mermaid", ...)` で mermaid ブロックの描画を引き継ぐ。Live Preview と閲覧モードの両方で動作する。
- `loadMermaid()` で Obsidian 同梱の Mermaid を利用できるため、Mermaid をバンドルしない（サイズ削減・テーマ設定の共有）。
- `ctx.getSectionInfo(el)` でブロックの行範囲を取得できる。

### 類似プラグイン
コミュニティプラグイン一覧に、Mermaid flowchart を GUI 編集するプラグインが複数存在する（Mermaid Flow、Owen Mermaid、Mermaid Relay、MermaidMaker、Merlay、Mermaid GUI Editor、Draw a Mermaid など）。本プラグインの要件の核である「未変更行を一字一句維持する非破壊な書き戻し」「未対応構文の保護」を満たすには行単位でソースを保持するパーサーが必要で、既存プラグインのコードをそのまま流用する利点が小さいため、コードは流用していない。今後、個別機能（形状描画など）を参考・流用する場合は各プラグインのライセンスを確認する。

### ライブラリ
| 候補 | 判断 | 理由 |
|---|---|---|
| Mermaid.js | 採用（Obsidian 同梱分を利用） | 標準描画・構文検証。バンドル不要 |
| Mermaid の内部パーサー | 不採用 | flowchart は Jison パーサーでコメント・原文位置を保持せず、非破壊な書き戻しに使えない。`@mermaid-js/parser`（Langium）は flowchart 未対応 |
| React Flow (@xyflow/react 12) | 採用 | MIT。ノード・接続線の GUI 編集、ズーム、選択、接続、再接続が揃っている |
| dagre (@dagrejs/dagre) | 採用 | MIT、軽量。Mermaid の既定レイアウトも dagre 系で配置が近い |
| ELK.js | 不採用（現時点） | EPL-2.0、サイズが大きい（約 1.4MB）。必要になれば Phase 3 で再検討 |

本番ビルドの `main.js` は約 470KB（React・React Flow・dagre を含む）。
