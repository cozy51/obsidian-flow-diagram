import { App, Editor, MarkdownView, normalizePath, Notice, Plugin, SuggestModal, TFile, TFolder } from "obsidian";
import { findMermaidBlocks } from "./obsidian/blockWriter";
import { MermaidBlockView } from "./obsidian/MermaidBlockView";
import { hookPele } from "./obsidian/pele";
import { mountOnPele } from "./obsidian/peleHost";
import { DEFAULT_SETTINGS, FlowDiagramSettings, FlowDiagramSettingTab } from "./settings";
import { BUILTIN_TEMPLATES, firstMermaidBlock, Template } from "./templates";

export default class FlowDiagramPlugin extends Plugin {
	settings: FlowDiagramSettings = { ...DEFAULT_SETTINGS };
	/** 表示中の mermaid ブロック */
	views = new Set<MermaidBlockView>();
	/** Pele 経由で表示中の図を片付けて標準描画に戻す関数（プラグイン無効化時に呼ぶ） */
	peleReleasers = new Set<() => void>();

	async onload() {
		await this.loadSettings();
		this.addSettingTab(new FlowDiagramSettingTab(this.app, this));

		// 標準の mermaid コードブロックの描画を引き継ぐ。
		// flowchart 以外の図も標準表示は Obsidian 同梱の Mermaid で描画する。
		// Obsidian 1.14 以前: mermaid コードブロックの描画を引き継ぐ
		this.registerMarkdownCodeBlockProcessor("mermaid", (source, el, ctx) => {
			ctx.addChild(
				new MermaidBlockView(this, el, source, {
					sourcePath: () => ctx.sourcePath,
					sectionInfo: (target) => ctx.getSectionInfo(target),
				}),
			);
		});
		// Obsidian 1.15 以降: mermaid は Pele で描画されるため、pele.mount を差し替える
		this.register(hookPele((el, source, opts, original) => mountOnPele(this, el, source, opts, original), () => this.rerenderOpenNotes()));
		this.register(() => {
			for (const release of [...this.peleReleasers]) release();
		});

		this.addCommand({
			id: "edit-in-gui",
			name: "カーソル位置の図を GUI 編集",
			editorCheckCallback: (checking, editor, view) => {
				if (!view.file || !mermaidBlockAt(editor)) return false;
				if (!checking) void this.editInGui(editor, view.file.path);
				return true;
			},
		});
		this.registerEvent(
			this.app.workspace.on("editor-menu", (menu, editor, view) => {
				const file = view.file;
				if (!file || !mermaidBlockAt(editor)) return;
				menu.addItem((item) =>
					item
						.setTitle("図を GUI 編集")
						.setIcon("pencil")
						.onClick(() => void this.editInGui(editor, file.path)),
				);
			}),
		);

		this.addCommand({
			id: "insert-flowchart",
			name: "新しい図（flowchart）を挿入",
			editorCallback: (editor) => insertBlock(editor, 'flowchart LR\n    A["開始"] --> B["処理"]\n    B --> C["終了"]'),
		});

		this.addCommand({
			id: "insert-from-template",
			name: "テンプレートから図を挿入",
			editorCallback: async (editor) => {
				const templates = [...(await this.userTemplates()), ...BUILTIN_TEMPLATES];
				new TemplateModal(this.app, templates, (t) => insertBlock(editor, t.code)).open();
			},
		});

		this.addCommand({
			id: "save-as-template",
			name: "カーソル位置の図をテンプレートとして保存",
			editorCheckCallback: (checking, editor, view) => {
				const block = blockAtCursor(editor);
				if (!block) return false;
				if (!checking) void this.saveTemplate(block, view);
				return true;
			},
		});
	}

	/**
	 * カーソル位置の mermaid ブロックを GUI 編集で開く。
	 * Live Preview ではカーソルがブロック内にあるとコードが表示され図が描画されないため、
	 * カーソルをブロックの後ろへ移してから描画を待つ。
	 */
	async editInGui(editor: Editor, path: string) {
		const block = mermaidBlockAt(editor);
		if (!block) return;
		const after = Math.min(block.end + 1, editor.lineCount() - 1);
		if (after > block.end) editor.setCursor({ line: after, ch: 0 });
		else {
			// ブロックがノートの最後にある場合は、後ろに空行を足してそこへ移す
			editor.replaceRange("\n", { line: block.end, ch: editor.getLine(block.end).length });
			editor.setCursor({ line: block.end + 1, ch: 0 });
		}
		for (let i = 0; i < 40; i++) {
			const v = [...this.views].find((x) => x.sourcePath === path && x.lineStart() === block.start);
			if (v) {
				const err = v.startGui();
				if (err) new Notice(`Flow Diagram: ${err}`);
				return;
			}
			await new Promise((r) => window.setTimeout(r, 50));
		}
		new Notice("Flow Diagram: 図が表示されていないため GUI 編集を開始できませんでした。図の右上の ✏ ボタンを使ってください。");
	}

	/** 設定の変更を表示中の図に反映する */
	refreshViews() {
		for (const v of this.views) v.refreshSettings();
	}

	/** フックを有効にする前に描画済みの図を描き直す */
	rerenderOpenNotes() {
		for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
			const view = leaf.view;
			if (!(view instanceof MarkdownView)) continue;
			view.previewMode?.rerender(true);
		}
		// Live Preview の図はエディタ拡張の再構成で描き直される
		this.app.workspace.updateOptions();
	}

	async loadSettings() {
		this.settings = { ...DEFAULT_SETTINGS, ...((await this.loadData()) as Partial<FlowDiagramSettings> | null) };
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}

	/** テンプレートフォルダ内のノートの最初の mermaid ブロック */
	async userTemplates(): Promise<Template[]> {
		const folder = this.app.vault.getAbstractFileByPath(normalizePath(this.settings.templateFolder || "/"));
		if (!(folder instanceof TFolder) || !this.settings.templateFolder) return [];
		const out: Template[] = [];
		for (const f of folder.children) {
			if (!(f instanceof TFile) || f.extension !== "md") continue;
			const code = firstMermaidBlock(await this.app.vault.cachedRead(f));
			if (code) out.push({ name: f.basename, description: `ユーザーテンプレート（${f.path}）`, code });
		}
		return out.sort((a, b) => a.name.localeCompare(b.name, "ja"));
	}

	async saveTemplate(code: string, view: MarkdownView | { file: TFile | null }) {
		const folderPath = normalizePath(this.settings.templateFolder || "Flow Diagram Templates");
		if (!this.app.vault.getAbstractFileByPath(folderPath)) await this.app.vault.createFolder(folderPath);
		const base = view.file ? `${view.file.basename} の図` : "テンプレート";
		let path = normalizePath(`${folderPath}/${base}.md`);
		for (let i = 2; this.app.vault.getAbstractFileByPath(path); i++) path = normalizePath(`${folderPath}/${base} ${i}.md`);
		await this.app.vault.create(path, "```mermaid\n" + code + "\n```\n");
		new Notice(`Flow Diagram: テンプレートを ${path} に保存しました`);
	}
}

function insertBlock(editor: Editor, code: string) {
	const cur = editor.getCursor();
	const lineText = editor.getLine(cur.line);
	const prefix = lineText.trim() === "" ? "" : "\n";
	editor.replaceSelection(`${prefix}\`\`\`mermaid\n${code}\n\`\`\`\n`);
}

function mermaidBlockAt(editor: Editor) {
	const line = editor.getCursor().line;
	return findMermaidBlocks(editor.getValue()).find((x) => x.start <= line && line <= x.end) ?? null;
}

function blockAtCursor(editor: Editor): string | null {
	return mermaidBlockAt(editor)?.content ?? null;
}

class TemplateModal extends SuggestModal<Template> {
	constructor(
		app: App,
		private templates: Template[],
		private onChoose: (t: Template) => void,
	) {
		super(app);
		this.setPlaceholder("テンプレートを選択");
	}
	getSuggestions(query: string): Template[] {
		const q = query.toLowerCase();
		return this.templates.filter((t) => t.name.toLowerCase().includes(q) || t.description.toLowerCase().includes(q));
	}
	renderSuggestion(t: Template, el: HTMLElement) {
		el.createDiv({ text: t.name });
		el.createEl("small", { text: t.description, cls: "fd-suggest-desc" });
	}
	onChooseSuggestion(t: Template) {
		this.onChoose(t);
	}
}
