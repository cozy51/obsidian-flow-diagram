import { createElement } from "react";
import { createRoot, Root } from "react-dom/client";
import {
	loadMermaid,
	MarkdownRenderChild,
	MarkdownView,
	Menu,
	normalizePath,
	Notice,
	setIcon,
	setTooltip,
	TFile,
} from "obsidian";
import { needsCustomView } from "../editor/display";
import { FlowEditor } from "../editor/FlowEditor";
import { structureSignature } from "../flowchart/ops";
import { parseFlowchart, ParseResult } from "../flowchart/parser";
import { serializeFlowchart } from "../flowchart/serializer";
import { FlowModel } from "../flowchart/types";
import { countIdenticalBlocks, replaceMermaidBlock } from "./blockWriter";
import type FlowDiagramPlugin from "../main";
import { originalPele } from "./pele";

/** ブロックの置かれた場所（コードブロックプロセッサ経由か Pele 経由か）を抽象化する */
export interface BlockHost {
	/** ブロックのあるノートのパス（リンク・画像の解決にも使う）。特定できない場合は null */
	sourcePath(): string | null;
	/** GUI 編集できない理由（埋め込み表示など）。編集できるなら null。未指定なら常に編集可 */
	editBlocker?(): string | null;
	/** ブロックの行範囲（開始フェンス・終了フェンス、0 始まり）。分からなければ null */
	sectionInfo(el: HTMLElement): { lineStart: number; lineEnd: number } | null;
	/** 標準表示を描画する。戻り値は後片付け。未指定なら Obsidian 同梱の Mermaid で描画する */
	renderStandard?(target: HTMLElement, source: string): () => void;
	/**
	 * 保存でブロックのコードが変わったことを伝える。描画エンジン側が保持するコードを更新し、
	 * 次の編集で古いコードと比較して「変更されています」と誤判定しないようにする
	 */
	sourceChanged?(code: string): void;
}

type Mode = "standard" | "custom" | "gui";

let renderSeq = 0;

interface MermaidApi {
	render(id: string, code: string): Promise<{ svg: string; bindFunctions?: (el: Element) => void }>;
	parse?(code: string, opts?: unknown): Promise<unknown>;
}

/**
 * mermaid コードブロック 1 つ分の表示・編集を管理する。
 * 標準表示 / カスタム表示 / GUI 編集 を切り替える。
 */
export class MermaidBlockView extends MarkdownRenderChild {
	private parsed: ParseResult;
	private mode: Mode;
	private root: Root | null = null;
	private bodyEl!: HTMLElement;
	private toolbarEl!: HTMLElement;
	private fitSignal = 0;
	private fullscreen = false;
	private standardCleanup: (() => void) | null = null;
	/** GUI 編集開始時に、このブロックと同じ内容のブロックがノート内にいくつあったか（不明なら null） */
	private identicalCount: number | null = null;

	constructor(
		private plugin: FlowDiagramPlugin,
		containerEl: HTMLElement,
		private source: string,
		private host: BlockHost,
	) {
		super(containerEl);
		this.parsed = parseFlowchart(source);
		this.mode = this.defaultMode();
	}

	/** 既定の表示モード。「自動」では手動配置・表示設定・ゲート記号のある図をカスタム表示にする */
	private defaultMode(): Mode {
		const flow = this.parsed.kind === "flowchart" ? this.parsed : null;
		if (!flow) return "standard";
		const setting = this.plugin.settings.defaultView;
		if (setting !== "auto") return setting;
		// 既定のテーマを「標準」以外にした場合も、テーマが反映されるカスタム表示にする
		return needsCustomView(flow.model) || this.plugin.settings.defaultTheme !== "default" ? "custom" : "standard";
	}

	onload() {
		this.containerEl.addClass("fd-block");
		this.containerEl.style.setProperty("--fd-editor-height", `${this.plugin.settings.editorHeight}px`);
		this.toolbarEl = this.containerEl.createDiv({ cls: "fd-block-toolbar" });
		// Live Preview では mousedown がエディタに渡るとカーソルがブロック内へ移ってコード表示に切り替わり、
		// ボタンの click が届かない。ボタン操作はノート側へ伝えない。
		for (const ev of ["mousedown", "pointerdown", "mouseup", "pointerup", "dblclick"]) {
			this.toolbarEl.addEventListener(ev, (e) => e.stopPropagation());
		}
		this.bodyEl = this.containerEl.createDiv({ cls: "fd-block-body" });
		// 図をダブルクリックすると GUI 編集を開始する
		this.bodyEl.addEventListener("dblclick", (e) => {
			if (this.mode === "gui" || this.guiBlocker()) return;
			e.preventDefault();
			e.stopPropagation();
			this.enterGui();
		});
		this.plugin.views.add(this);
		this.render();
	}

	/** このブロックの開始フェンスの行番号（取得できなければ null） */
	lineStart(): number | null {
		return this.host.sectionInfo(this.containerEl)?.lineStart ?? null;
	}

	get sourcePath(): string {
		return this.host.sourcePath() ?? "";
	}

	/** GUI 編集できない理由（できるなら null） */
	private guiBlocker(): string | null {
		const flow = this.flow;
		if (!flow) return "GUI編集（flowchart のみ対応）";
		if (!flow.editable) return `GUI編集できません: ${flow.issues.join(" / ")}`;
		const hostBlocker = this.host.editBlocker?.();
		if (hostBlocker) return `GUI編集できません: ${hostBlocker}`;
		if (!this.host.sourcePath()) return "GUI編集できません: 図のあるノートを特定できません";
		return null;
	}

	/** 外部（コマンド）から GUI 編集を開始する。開始できなければ理由を返す */
	startGui(): string | null {
		const blocker = this.guiBlocker();
		if (blocker) return blocker;
		if (this.mode !== "gui") this.enterGui();
		this.containerEl.scrollIntoView({ block: "nearest" });
		return null;
	}

	onunload() {
		this.plugin.views.delete(this);
		this.clearStandard();
		this.unmountReact();
		if (this.fullscreen) document.body.removeClass("fd-has-fullscreen");
	}

	private get flow() {
		return this.parsed.kind === "flowchart" ? this.parsed : null;
	}

	private unmountReact() {
		this.root?.unmount();
		this.root = null;
	}

	private render() {
		this.renderToolbar();
		this.containerEl.toggleClass("fd-mode-gui", this.mode === "gui");
		this.containerEl.toggleClass("fd-mode-custom", this.mode === "custom");
		if (this.mode === "standard") {
			this.unmountReact();
			this.clearStandard();
			this.bodyEl.empty();
			void this.renderStandard();
		} else {
			this.clearStandard();
			this.renderFlow();
		}
	}

	private button(icon: string, tip: string, onClick: () => void, opts: { disabled?: boolean; active?: boolean } = {}) {
		const b = this.toolbarEl.createEl("button", { cls: "fd-block-btn clickable-icon" });
		setIcon(b, icon);
		setTooltip(b, tip);
		b.setAttr("aria-label", tip);
		if (opts.active) b.addClass("is-active");
		if (opts.disabled) {
			b.addClass("is-disabled");
			b.setAttr("aria-disabled", "true");
		}
		b.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			if (!opts.disabled) onClick();
		});
		return b;
	}

	private renderToolbar() {
		this.toolbarEl.empty();
		if (this.mode === "gui") return; // GUI 編集中はエディタ内ツールバーを使う
		const flow = this.flow;
		const blocker = this.guiBlocker();
		this.button("pencil", blocker ?? "GUI編集（ダブルクリックでも開始）", () => this.enterGui(), { disabled: !!blocker });
		this.button("code-2", "コード編集", () => void this.openCodeEditor());
		this.button(
			"eye",
			this.mode === "custom" ? "表示切り替え（現在: カスタム表示）" : "表示切り替え（現在: 標準表示）",
			() => {
				this.mode = this.mode === "custom" ? "standard" : "custom";
				this.render();
			},
			{ disabled: !flow, active: this.mode === "custom" },
		);
		this.button(
			"scan",
			"全体表示",
			() => {
				this.fitSignal++;
				this.renderFlow();
			},
			{ disabled: this.mode !== "custom" },
		);
		this.button("maximize-2", "全画面表示", () => this.toggleFullscreen());
		const exp = this.button("download", "画像として保存（SVG・PNG）", () => {
			const menu = new Menu();
			menu.addItem((i) => i.setTitle("SVG として保存").setIcon("file-code").onClick(() => void this.exportImage("svg")));
			menu.addItem((i) => i.setTitle("PNG として保存").setIcon("image").onClick(() => void this.exportImage("png")));
			const r = exp.getBoundingClientRect();
			menu.showAtPosition({ x: r.left, y: r.bottom });
		});
	}

	/** 書き出し用に SVG を描画する（PNG 化できるよう HTML ラベルを使わない） */
	private async renderExportSvg(): Promise<string> {
		const pele = originalPele();
		if (pele?.render) return withPeleColors(pele.render(this.source).svg);
		const mermaid = (await loadMermaid()) as MermaidApi;
		const directive = `%%{init: {"flowchart": {"htmlLabels": false}}}%%`;
		let code = this.source;
		const lines = code.split(/\r?\n/);
		if (lines[0]?.trim() === "---") {
			const end = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
			if (end > 0) lines.splice(end + 1, 0, directive);
			code = lines.join("\n");
		} else code = `${directive}\n${code}`;
		const { svg } = await mermaid.render(`fd-export-${++renderSeq}`, code);
		return svg;
	}

	private async exportImage(kind: "svg" | "png") {
		const app = this.plugin.app;
		try {
			const svg = await this.renderExportSvg();
			const sourcePath = this.sourcePath;
			const note = app.vault.getAbstractFileByPath(sourcePath);
			const base = note instanceof TFile ? note.basename : "diagram";
			const name = `${base}-図.${kind}`;
			const fm = app.fileManager as unknown as { getAvailablePathForAttachment?: (n: string, p: string) => Promise<string> };
			const path = fm.getAvailablePathForAttachment
				? await fm.getAvailablePathForAttachment(name, sourcePath)
				: normalizePath(`${note instanceof TFile && note.parent ? note.parent.path : ""}/${name}`);
			if (kind === "svg") {
				await app.vault.create(path, svg);
			} else {
				const data = await svgToPng(svg);
				await app.vault.createBinary(path, data);
			}
			new Notice(`Flow Diagram: ${path} に保存しました`);
		} catch (e) {
			new Notice(`Flow Diagram: 画像の保存に失敗しました: ${(e as Error).message ?? e}`);
		}
	}

	private clearStandard() {
		const c = this.standardCleanup;
		this.standardCleanup = null;
		try {
			c?.();
		} catch (e) {
			console.error("[flow-diagram] cleanup failed", e);
		}
	}

	private async renderStandard() {
		const target = this.bodyEl.createDiv({ cls: "fd-standard mermaid" });
		if (this.host.renderStandard) {
			this.standardCleanup = this.host.renderStandard(target, this.source);
			return;
		}
		try {
			const mermaid = (await loadMermaid()) as MermaidApi;
			const { svg, bindFunctions } = await mermaid.render(`fd-mermaid-${++renderSeq}`, this.source);
			// Mermaid 自身がサニタイズした SVG（Obsidian 標準の描画と同じ経路）
			target.innerHTML = svg;
			bindFunctions?.(target);
		} catch (e) {
			target.empty();
			target.addClass("fd-error");
			target.createDiv({ text: `Mermaid の描画に失敗しました: ${(e as Error).message ?? e}` });
			target.createEl("pre", { text: this.source });
		}
	}

	private colorMode(): "light" | "dark" {
		return document.body.hasClass("theme-dark") ? "dark" : "light";
	}

	private renderFlow() {
		const flow = this.flow;
		if (!flow) return;
		if (!this.root) {
			this.bodyEl.empty();
			const host = this.bodyEl.createDiv({ cls: "fd-react-host" });
			// GUI 編集中のマウス操作がノート側（Live Preview のカーソル移動など）へ伝わらないようにする
			for (const ev of ["mousedown", "click", "pointerdown"]) {
				host.addEventListener(ev, (e) => {
					if (this.mode === "gui") e.stopPropagation();
				});
			}
			this.root = createRoot(host);
		}
		const readOnly = this.mode !== "gui";
		this.root.render(
			createElement(FlowEditor, {
				// モード切替時はエディタ状態（履歴など）を作り直す
				key: `${this.mode}`,
				initial: flow.model,
				readOnly,
				colorMode: this.colorMode(),
				icon: (el: HTMLElement, name: string) => setIcon(el, name),
				fitSignal: this.fitSignal,
				onSave: (m: FlowModel) => this.save(m),
				onCancel: () => this.exitGui(),
				onToggleFullscreen: () => this.toggleFullscreen(),
				onOpenLink: (target: string, external: boolean) => {
					if (external) window.open(target, "_blank");
					else void this.plugin.app.workspace.openLinkText(target, this.sourcePath, false);
				},
				resolveImage: (target: string) => {
					const app = this.plugin.app;
					const f = app.metadataCache.getFirstLinkpathDest(target, this.sourcePath);
					return f ? app.vault.getResourcePath(f) : null;
				},
				newNodeLabel: this.plugin.settings.newNodeLabel,
				defaultTheme: this.plugin.settings.defaultTheme,
			}),
		);
	}

	/** 設定の変更（既定のテーマなど）を反映する。GUI 編集中の図はそのままにする */
	refreshSettings() {
		if (this.mode === "gui") return;
		this.mode = this.defaultMode();
		this.unmountReact();
		this.render();
	}

	private enterGui() {
		if (this.guiBlocker()) return;
		this.mode = "gui";
		this.identicalCount = null;
		void this.captureIdenticalCount();
		this.render();
	}

	/** 保存先の取り違え防止のため、編集開始時点のノート内容で同一ブロック数を数えておく */
	private async captureIdenticalCount() {
		try {
			const view = this.findMarkdownView();
			let text: string | null = view ? view.editor.getValue() : null;
			if (text === null) {
				const file = this.plugin.app.vault.getAbstractFileByPath(this.sourcePath);
				if (file instanceof TFile) text = await this.plugin.app.vault.cachedRead(file);
			}
			if (text !== null) this.identicalCount = countIdenticalBlocks(text, this.source, this.sameContentFn());
		} catch (e) {
			console.error("[flow-diagram] failed to read note", e);
		}
	}

	/** 書式だけが異なり、解析結果が編集開始時のコードと同じブロックかを判定する関数 */
	private sameContentFn(): (content: string) => boolean {
		const original = this.flow ? structureSignature(this.flow.model) : null;
		return (content) => {
			if (!original) return false;
			const r = parseFlowchart(content);
			return r.kind === "flowchart" && structureSignature(r.model) === original;
		};
	}

	private findMarkdownView(): MarkdownView | undefined {
		return this.plugin.app.workspace
			.getLeavesOfType("markdown")
			.map((l) => l.view)
			.find((v): v is MarkdownView => v instanceof MarkdownView && v.file?.path === this.sourcePath);
	}

	private exitGui() {
		this.mode = this.defaultMode();
		this.unmountReact();
		this.render();
	}

	private toggleFullscreen() {
		this.fullscreen = !this.fullscreen;
		this.containerEl.toggleClass("fd-fullscreen", this.fullscreen);
		document.body.toggleClass("fd-has-fullscreen", this.fullscreen);
		this.fitSignal++;
		if (this.mode !== "standard") this.renderFlow();
	}

	/** 変換・検証・書き込み。失敗時は元のコードを維持する */
	private async save(model: FlowModel): Promise<boolean> {
		const flow = this.flow;
		if (!flow) return false;
		const code = serializeFlowchart(flow.source, flow.model, model);
		if (code === this.source) {
			this.exitGui();
			return true;
		}

		// 1) 自前パーサーで再解析し、構造が一致することを確認
		const re = parseFlowchart(code);
		if (re.kind !== "flowchart" || !re.editable || structureSignature(re.model) !== structureSignature(model)) {
			new Notice("Flow Diagram: 変換結果の検証に失敗したため保存を中止しました。元のコードは変更されていません。");
			console.error("[flow-diagram] verification failed", { code, issues: re.kind === "flowchart" ? re.issues : [] });
			return false;
		}
		// 2) Mermaid 本体で構文を検証
		try {
			await validateMermaid(code);
		} catch (e) {
			new Notice(`Flow Diagram: Mermaid の構文検証に失敗したため保存を中止しました。\n${(e as Error).message ?? e}`);
			return false;
		}
		// 3) 対象ブロックのみを書き換え
		const ok = await this.writeBack(code);
		if (ok) {
			new Notice("Flow Diagram: 保存しました");
			// 書き込み後は Obsidian がブロックを再描画する。再描画されない場合に備えて状態を更新しておく
			this.source = code;
			this.parsed = parseFlowchart(code);
			this.host.sourceChanged?.(code);
			this.exitGui();
		}
		return ok;
	}

	private async writeBack(code: string): Promise<boolean> {
		const app = this.plugin.app;
		const file = app.vault.getAbstractFileByPath(this.sourcePath);
		if (!(file instanceof TFile)) {
			new Notice("Flow Diagram: 対象のファイルが見つかりません");
			return false;
		}
		const info = this.host.sectionInfo(this.containerEl);
		const hint = info ? info.lineStart : null;
		const sameContent = this.sameContentFn();
		const fail = (reason: string, text?: string) => {
			if (reason === "conflict") console.warn("[flow-diagram] save conflict", { hint, original: this.source, note: text });
			const msg =
				reason === "conflict"
					? "図のコードが編集開始後に変更されています。上書きを防ぐため保存を中止しました。キャンセルしてから再度編集してください。"
					: reason === "ambiguous"
						? "同じ内容の図が複数あるため、保存先を特定できませんでした。"
						: "保存先の Mermaid ブロックが見つかりません。";
			new Notice(`Flow Diagram: ${msg}`);
			return false;
		};

		// ファイルを開いているエディタがあれば、エディタ経由で変更する（未保存の入力との競合を避け、Ctrl+Z も効く）
		const view = app.workspace
			.getLeavesOfType("markdown")
			.map((l) => l.view)
			.find((v): v is MarkdownView => v instanceof MarkdownView && v.file?.path === file.path);
		if (view) {
			const editor = view.editor;
			const text = editor.getValue();
			const r = replaceMermaidBlock(text, hint, this.source, code, this.identicalCount, sameContent);
			if (!r.ok) return fail(r.reason, text);
			const lines = code.replace(/\r\n/g, "\n").split("\n").map((l) => (l === "" ? r.block.prefix.trimEnd() : r.block.prefix + l));
			editor.replaceRange(lines.join("\n") + "\n", { line: r.block.start + 1, ch: 0 }, { line: r.block.end, ch: 0 });
			return true;
		}

		let failure: string | null = null;
		let failedText: string | undefined;
		await app.vault.process(file, (text) => {
			const r = replaceMermaidBlock(text, hint, this.source, code, this.identicalCount, sameContent);
			if (!r.ok) {
				failure = r.reason;
				failedText = text;
				return text;
			}
			return r.text;
		});
		if (failure) return fail(failure, failedText);
		return true;
	}

	/** コード編集: 該当ブロックの中にカーソルを置く */
	private async openCodeEditor() {
		const app = this.plugin.app;
		const info = this.host.sectionInfo(this.containerEl);
		const view = app.workspace
			.getLeavesOfType("markdown")
			.map((l) => l.view)
			.find((v): v is MarkdownView => v instanceof MarkdownView && v.file?.path === this.sourcePath);
		if (!view || !info) {
			new Notice("Flow Diagram: このブロックはここからコード編集できません。ノートを編集モードで開いてください。");
			return;
		}
		if (view.getMode() === "preview") {
			await view.setState({ ...view.getState(), mode: "source" }, { history: false });
		}
		const pos = { line: info.lineStart + 1, ch: 0 };
		view.editor.setCursor(pos);
		view.editor.scrollIntoView({ from: pos, to: { line: info.lineEnd, ch: 0 } }, true);
		view.editor.focus();
	}
}

/**
 * Mermaid の構文検証。Obsidian 1.15 以降は描画に使われている Pele で、
 * それより前は Obsidian 同梱の Mermaid で検証する。
 */
async function validateMermaid(code: string): Promise<void> {
	const pele = originalPele();
	if (pele?.parse) {
		pele.parse(code);
		return;
	}
	const mermaid = (await loadMermaid()) as MermaidApi;
	if (mermaid.parse) await mermaid.parse(code);
}

/** Pele の SVG は色を CSS 変数で指定するため、画像として単体で開けるよう現在の値を埋め込む */
const PELE_VARS = ["bg", "fg", "muted", "line", "surface", "surface-alt", "border", "accent", "font", "radius", ...[1, 2, 3, 4, 5, 6, 7, 8].map((i) => `series-${i}`)];
function withPeleColors(svg: string): string {
	const probe = document.body.createDiv({ cls: "pele" });
	probe.style.display = "none";
	const cs = getComputedStyle(probe);
	const decls = PELE_VARS.map((v) => [v, cs.getPropertyValue(`--pele-${v}`).trim()] as const)
		.filter(([, val]) => val)
		.map(([v, val]) => `--pele-${v}:${val};`)
		.join("");
	probe.remove();
	if (!decls) return svg;
	return svg.replace(/<svg\b([^>]*)>/, (m) => `${m}<style>svg{${decls}}</style>`);
}

/** SVG 文字列を 2 倍解像度の PNG に変換する */
async function svgToPng(svg: string): Promise<ArrayBuffer> {
	const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
	const el = doc.documentElement;
	const vb = el.getAttribute("viewBox")?.split(/[\s,]+/).map(Number);
	const w = vb && vb.length === 4 ? vb[2] : Number.parseFloat(el.getAttribute("width") ?? "800");
	const h = vb && vb.length === 4 ? vb[3] : Number.parseFloat(el.getAttribute("height") ?? "600");
	el.setAttribute("width", String(w));
	el.setAttribute("height", String(h));
	const xml = new XMLSerializer().serializeToString(el);
	const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;
	const img = new Image();
	await new Promise<void>((resolve, reject) => {
		img.onload = () => resolve();
		img.onerror = () => reject(new Error("SVG を画像として読み込めませんでした"));
		img.src = url;
	});
	const scale = 2;
	const canvas = document.createElement("canvas");
	canvas.width = Math.ceil(w * scale);
	canvas.height = Math.ceil(h * scale);
	const g = canvas.getContext("2d");
	if (!g) throw new Error("canvas を利用できません");
	g.fillStyle = "#ffffff";
	g.fillRect(0, 0, canvas.width, canvas.height);
	g.drawImage(img, 0, 0, canvas.width, canvas.height);
	const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
	if (!blob) throw new Error("PNG の作成に失敗しました");
	return blob.arrayBuffer();
}
