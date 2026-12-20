import { MarkdownView, TFile } from "obsidian";
import type { EditorView } from "@codemirror/view";
import { parseFlowchart } from "../flowchart/parser";
import type FlowDiagramPlugin from "../main";
import { findMermaidBlocks, normalizeCode as normalize } from "./blockWriter";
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

/** 他のノートの埋め込み表示（またはホバー表示）の中にある図なら、その要素 */
function embedOf(el: HTMLElement): HTMLElement | null {
	return el.closest<HTMLElement>(".internal-embed, .markdown-embed, .hover-popover");
}

function peleHost(
	plugin: FlowDiagramPlugin,
	el: HTMLElement,
	original: PeleApi,
	opts: PeleMountOptions | undefined,
	source: () => string,
	setSource: (code: string) => void,
): BlockHost {
	const hostPath = () => viewOf(plugin, el)?.file?.path ?? null;
	return {
		sourcePath: () => {
			const host = hostPath();
			const embed = embedOf(el);
			if (!embed) return host;
			// 埋め込み表示では、リンク・画像を埋め込まれたノートを基準に解決する
			const src = embed.getAttribute("src")?.split("#")[0];
			if (src && host) {
				const f = plugin.app.metadataCache.getFirstLinkpathDest(src, host);
				if (f instanceof TFile) return f.path;
			}
			return host;
		},
		editBlocker: () => (embedOf(el) ? "埋め込み表示された図です。元のノートで編集してください" : null),
		sectionInfo: (target) => {
			const view = viewOf(plugin, target);
			if (!view || embedOf(target)) return null;
			const text = view.editor.getValue();
			const blocks = findMermaidBlocks(text);
			// Live Preview ではエディタ上の位置から求める
			const cm = (view.editor as unknown as { cm?: EditorView }).cm;
			if (view.getMode() === "source" && cm) {
				try {
					const line = cm.state.doc.lineAt(cm.posAtDOM(target)).number - 1;
					const b = blocks.find((x) => x.start <= line && line <= x.end);
					if (b) return { lineStart: b.start, lineEnd: b.end };
				} catch {
					/* 位置が取れない場合は内容で探す */
				}
			}
			// 閲覧モードでは、同じ内容のブロックが 1 つだけならそれとみなす
			const want = normalize(source());
			const same = blocks.filter((b) => normalize(b.content) === want);
			return same.length === 1 ? { lineStart: same[0].start, lineEnd: same[0].end } : null;
		},
		sourceChanged: setSource,
		renderStandard: (target, text) => {
			const m = original.mount(target, text, opts);
			return () => m.destroy();
		},
	};
}

/**
 * pele.mount の代わり。flowchart のブロックだけ本プラグインの表示にする。
 * それ以外の図は null を返し、Pele の標準描画に任せる。
 * プラグインを無効にしたときは、表示を片付けて Pele の標準描画に戻す。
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
	/** プラグイン無効化後に引き継いだ Pele の標準描画 */
	let native: PeleMounted | null = null;
	const start = () => {
		el.empty();
		view = new MermaidBlockView(plugin, el, current, peleHost(
				plugin,
				el,
				original,
				opts,
				() => current,
				(code) => (current = code),
			));
		view.load();
	};
	const stop = () => {
		view?.unload();
		view = null;
	};
	const release = () => {
		plugin.peleReleasers.delete(release);
		stop();
		if (el.isConnected) {
			el.empty();
			el.removeClass("fd-block", "fd-mode-gui", "fd-mode-custom", "fd-fullscreen");
			native = original.mount(el, current, opts);
		}
	};
	plugin.peleReleasers.add(release);
	start();

	return {
		get result() {
			return native?.result;
		},
		get source() {
			return current;
		},
		get error() {
			return native?.error ?? null;
		},
		get zoom() {
			return native?.zoom;
		},
		update(text: string, options?: unknown) {
			if (native) return native.update(text, options);
			if (text === current) return;
			current = text;
			stop();
			start();
		},
		refresh() {
			if (native) return native.refresh();
			stop();
			start();
		},
		destroy() {
			if (native) return native.destroy();
			plugin.peleReleasers.delete(release);
			stop();
		},
	};
}
