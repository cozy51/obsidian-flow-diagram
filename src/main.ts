import { Plugin } from "obsidian";
import { MermaidBlockView } from "./obsidian/MermaidBlockView";

export default class FlowDiagramPlugin extends Plugin {
	async onload() {
		// 標準の mermaid コードブロックの描画を引き継ぐ。
		// flowchart 以外の図も標準表示は Obsidian 同梱の Mermaid で描画する。
		this.registerMarkdownCodeBlockProcessor("mermaid", (source, el, ctx) => {
			ctx.addChild(new MermaidBlockView(this, el, source, ctx));
		});
	}
}
