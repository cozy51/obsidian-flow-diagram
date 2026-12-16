import { MarkdownView } from "obsidian";
import type { EditorView } from "@codemirror/view";
import { parseFlowchart } from "../flowchart/parser";
import type FlowDiagramPlugin from "../main";
import { findMermaidBlocks } from "./blockWriter";
import { BlockHost, MermaidBlockView } from "./MermaidBlockView";
import type { PeleApi, PeleMounted, PeleMountOptions } from "./pele";

/** el を含むノートの表示 */
function viewOf(plugin: FlowDiagramPlugin, el: HTMLElement): MarkdownView | null {
	for (const leaf of plugin.app.workspace.getLeavesOfType("markdown")) {
		const v = leaf.view;
		if (v instanceof MarkdownView && v.containerEl.contains(el)) return v;
	}
	return null;
}

/** 他のノートの埋め込み表示の中にある図か */
function isEmbedded(el: HTMLElement): boolean {
	return !!el.closest(".markdown-embed, .internal-embed, .hover-popover");
}

function peleHost(plugin: FlowDiagramPlugin, el: HTMLElement, original: PeleApi, opts: PeleMountOptions | undefined): BlockHost {
	return {
		sourcePath: () => {
			if (isEmbedded(el)) return null;
			return viewOf(plugin, el)?.file?.path ?? null;
		},
		sectionInfo: (target) => {
			// Live Preview ではエディタ上の位置から行を求める。閲覧モードでは分からない（内容の一致で保存先を探す）
			const view = viewOf(plugin, target);
			if (!view || view.getMode() !== "source") return null;
			const cm = (view.editor as unknown as { cm?: EditorView }).cm;
			if (!cm) return null;
			try {
				const line = cm.state.doc.lineAt(cm.posAtDOM(target)).number - 1;
				const b = findMermaidBlocks(view.editor.getValue()).find((x) => x.start <= line && line <= x.end);
				return b ? { lineStart: b.start, lineEnd: b.end } : null;
			} catch {
				return null;
			}
		},
		renderStandard: (target, source) => {
			const m = original.mount(target, source, opts);
			return () => m.destroy();
		},
	};
}

/**
 * pele.mount の代わり。flowchart のブロックだけ本プラグインの表示にする。
 * それ以外の図は null を返し、Pele の標準描画に任せる。
 */
export function mountOnPele(
	plugin: FlowDiagramPlugin,
	el: HTMLElement,
	source: string,
	opts: PeleMountOptions | undefined,
	original: PeleApi,
): PeleMounted | null {
	if (parseFlowchart(source).kind !== "flowchart") return null;

	let current = source;
	let view: MermaidBlockView | null = null;
	const start = () => {
		el.empty();
		view = new MermaidBlockView(plugin, el, current, peleHost(plugin, el, original, opts));
		view.load();
	};
	const stop = () => {
		view?.unload();
		view = null;
	};
	start();

	return {
		get result() {
			return undefined;
		},
		get source() {
			return current;
		},
		error: null,
		zoom: undefined,
		update(text: string) {
			if (text === current) return;
			current = text;
			stop();
			start();
		},
		refresh() {
			stop();
			start();
		},
		destroy() {
			stop();
		},
	};
}
