import { App, Editor, MarkdownView, normalizePath, Notice, Plugin, SuggestModal, TFile, TFolder } from "obsidian";
import { findMermaidBlocks } from "./obsidian/blockWriter";
import { MermaidBlockView } from "./obsidian/MermaidBlockView";
import { DEFAULT_SETTINGS, FlowDiagramSettings, FlowDiagramSettingTab } from "./settings";
import { BUILTIN_TEMPLATES, firstMermaidBlock, Template } from "./templates";

export default class FlowDiagramPlugin extends Plugin {
	settings: FlowDiagramSettings = { ...DEFAULT_SETTINGS };

	async onload() {
		await this.loadSettings();
		this.addSettingTab(new FlowDiagramSettingTab(this.app, this));

		// 標準の mermaid コードブロックの描画を引き継ぐ。
		// flowchart 以外の図も標準表示は Obsidian 同梱の Mermaid で描画する。
		this.registerMarkdownCodeBlockProcessor("mermaid", (source, el, ctx) => {
			ctx.addChild(new MermaidBlockView(this, el, source, ctx));
		});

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

function blockAtCursor(editor: Editor): string | null {
	const line = editor.getCursor().line;
	const b = findMermaidBlocks(editor.getValue()).find((x) => x.start <= line && line <= x.end);
	return b ? b.content : null;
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
