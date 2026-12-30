# CLAUDE.md

Obsidian プラグイン「Flow Diagram」（ID: `flow-diagram`）。Mermaid flowchart を GUI で編集し、標準 Mermaid コードとして保存する。

## コマンド
- `npm run build` — 型チェック + 本番ビルド（`main.js`、`styles.css` を生成）。この 2 ファイルはインストール用にコミットしている。ソースを変更したら必ずビルドしてコミットする（CI で一致を確認）
- `npm test` — vitest（`tests/`）
- `npm run typecheck`
- `npm run harness` → `harness/dist/index.html` をブラウザで開くと Obsidian なしで GUI エディタを確認できる。`node scripts/smoke.cjs <出力先>` で Playwright による操作確認。

## 構成
- `src/flowchart/` 純粋ロジック（パーサー・シリアライザ・編集操作）。`obsidian` を import しないこと。
- `src/editor/` React Flow の GUI。`obsidian` を import しないこと（アイコンは props で注入）。
- `src/obsidian/` Obsidian 依存部分（ブロック表示・書き込み）。
- 詳細は `docs/architecture.md`。

## 守ること
- Mermaid コードが正本。独自情報は `%% flow-diagram:` コメントのみ（`docs/mermaid-compatibility.md`）。
- 未変更行は一字一句維持する。未対応構文は削除せず、GUI 編集を無効にする。
- 書き戻しロジックを変更したら、ラウンドトリップ（無編集で同一）と `mermaid.parse` 検証のテストを追加・確認する。
- UI 文言・ツールチップは日本語。色は Obsidian の CSS 変数を使う。
- 機能は独立させ、使わない機能で通常操作が複雑にならないようにする（`docs/roadmap.md`）。
- `fd` で始まる classDef 名（`fdRootCause` など）は本プラグインの分類用（`src/flowchart/categories.ts`）。
- 利用者は BRAT で更新する。`main` に取り込んだ version が未リリースなら自動でリリースされる。プラグインの動作を変えたら `npm version patch --no-git-tag-version` で version を上げ、`CHANGELOG.md` に節を追加する。
- 報告では「自動テストで確認」「ブラウザで確認」「Obsidian 実機で未確認」を区別する。
