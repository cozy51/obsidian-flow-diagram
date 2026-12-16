import { createElement } from "react";
import { createRoot, Root } from "react-dom/client";
import {
	loadMermaid,
	MarkdownPostProcessorContext,
	MarkdownRenderChild,
	MarkdownView,
	Notice,
	setIcon,
	setTooltip,
	TFile,
} from "obsidian";
import { FlowEditor } from "../editor/FlowEditor";
import { structureSignature } from "../flowchart/ops";
import { parseFlowchart, ParseResult } from "../flowchart/parser";
import { serializeFlowchart } from "../flowchart/serializer";
import { FlowModel } from "../flowchart/types";
import { countIdenticalBlocks, replaceMermaidBlock } from "./blockWriter";
import type FlowDiagramPlugin from "../main";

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
	/** GUI 編集開始時に、このブロックと同じ内容のブロックがノート内にいくつあったか（不明なら null） */
	private identicalCount: number | null = null;

	constructor(
		private plugin: FlowDiagramPlugin,
		containerEl: HTMLElement,
		private source: string,
		private ctx: MarkdownPostProcessorContext,
	) {
		super(containerEl);
		this.parsed = parseFlowchart(source);
		// 手動配置が保存されている図はカスタム表示を既定にする（配置を確認できるように）
		this.mode = this.parsed.kind === "flowchart" && this.parsed.model.layout === "manual" ? "custom" : "standard";
	}

	onload() {
		this.containerEl.addClass("fd-block");
		this.toolbarEl = this.containerEl.createDiv({ cls: "fd-block-toolbar" });
		this.bodyEl = this.containerEl.createDiv({ cls: "fd-block-body" });
		this.render();
	}

	onunload() {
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
			this.bodyEl.empty();
			void this.renderStandard();
		} else {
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
		let guiTip = "GUI編集";
		let guiDisabled = false;
		if (!flow) {
			guiTip = "GUI編集（flowchart のみ対応）";
			guiDisabled = true;
		} else if (!flow.editable) {
			guiTip = `GUI編集できません: ${flow.issues.join(" / ")}`;
			guiDisabled = true;
		}
		this.button("pencil", guiTip, () => this.enterGui(), { disabled: guiDisabled });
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
	}

	private async renderStandard() {
		const target = this.bodyEl.createDiv({ cls: "fd-standard mermaid" });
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
			}),
		);
	}

	private enterGui() {
		if (!this.flow?.editable) return;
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
				const file = this.plugin.app.vault.getAbstractFileByPath(this.ctx.sourcePath);
				if (file instanceof TFile) text = await this.plugin.app.vault.cachedRead(file);
			}
			if (text !== null) this.identicalCount = countIdenticalBlocks(text, this.source);
		} catch (e) {
			console.error("[flow-diagram] failed to read note", e);
		}
	}

	private findMarkdownView(): MarkdownView | undefined {
		return this.plugin.app.workspace
			.getLeavesOfType("markdown")
			.map((l) => l.view)
			.find((v): v is MarkdownView => v instanceof MarkdownView && v.file?.path === this.ctx.sourcePath);
	}

	private exitGui() {
		this.mode = this.flow?.model.layout === "manual" ? "custom" : "standard";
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
			const mermaid = (await loadMermaid()) as MermaidApi;
			if (mermaid.parse) await mermaid.parse(code);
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
			this.exitGui();
		}
		return ok;
	}

	private async writeBack(code: string): Promise<boolean> {
		const app = this.plugin.app;
		const file = app.vault.getAbstractFileByPath(this.ctx.sourcePath);
		if (!(file instanceof TFile)) {
			new Notice("Flow Diagram: 対象のファイルが見つかりません");
			return false;
		}
		const info = this.ctx.getSectionInfo(this.containerEl);
		const hint = info ? info.lineStart : null;
		const fail = (reason: string) => {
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
			const r = replaceMermaidBlock(editor.getValue(), hint, this.source, code, this.identicalCount);
			if (!r.ok) return fail(r.reason);
			const lines = code.replace(/\r\n/g, "\n").split("\n").map((l) => (l === "" ? r.block.prefix.trimEnd() : r.block.prefix + l));
			editor.replaceRange(lines.join("\n") + "\n", { line: r.block.start + 1, ch: 0 }, { line: r.block.end, ch: 0 });
			return true;
		}

		let failure: string | null = null;
		await app.vault.process(file, (text) => {
			const r = replaceMermaidBlock(text, hint, this.source, code, this.identicalCount);
			if (!r.ok) {
				failure = r.reason;
				return text;
			}
			return r.text;
		});
		if (failure) return fail(failure);
		return true;
	}

	/** コード編集: 該当ブロックの中にカーソルを置く */
	private async openCodeEditor() {
		const app = this.plugin.app;
		const info = this.ctx.getSectionInfo(this.containerEl);
		const view = app.workspace
			.getLeavesOfType("markdown")
			.map((l) => l.view)
			.find((v): v is MarkdownView => v instanceof MarkdownView && v.file?.path === this.ctx.sourcePath);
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
