import { App, PluginSettingTab, Setting } from "obsidian";
import type FlowDiagramPlugin from "./main";

export interface FlowDiagramSettings {
	/** 既定の表示モード */
	defaultView: "auto" | "standard" | "custom";
	/** 新しいノードの既定の文字 */
	newNodeLabel: string;
	/** エディタ・カスタム表示の高さ(px) */
	editorHeight: number;
	/** ユーザーテンプレートのフォルダ */
	templateFolder: string;
}

export const DEFAULT_SETTINGS: FlowDiagramSettings = {
	defaultView: "auto",
	newNodeLabel: "ノード",
	editorHeight: 440,
	templateFolder: "Flow Diagram Templates",
};

export class FlowDiagramSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private plugin: FlowDiagramPlugin,
	) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		const save = () => this.plugin.saveSettings();

		new Setting(containerEl)
			.setName("既定の表示")
			.setDesc("mermaid ブロックを開いたときの表示。「自動」は手動配置やスイムレーンなどの表示設定、FTA のゲート記号がある図だけカスタム表示にします。")
			.addDropdown((d) =>
				d
					.addOption("auto", "自動")
					.addOption("standard", "標準表示（Mermaid）")
					.addOption("custom", "カスタム表示")
					.setValue(this.plugin.settings.defaultView)
					.onChange(async (v) => {
						this.plugin.settings.defaultView = v as FlowDiagramSettings["defaultView"];
						await save();
					}),
			);

		new Setting(containerEl)
			.setName("新しいノードの文字")
			.setDesc("GUI 編集で追加したノードの初期の文字")
			.addText((t) =>
				t.setValue(this.plugin.settings.newNodeLabel).onChange(async (v) => {
					this.plugin.settings.newNodeLabel = v || DEFAULT_SETTINGS.newNodeLabel;
					await save();
				}),
			);

		new Setting(containerEl)
			.setName("エディタの高さ")
			.setDesc("GUI 編集・カスタム表示の高さ（ピクセル）。エディタ右下をドラッグして一時的に変更することもできます。")
			.addText((t) =>
				t.setValue(String(this.plugin.settings.editorHeight)).onChange(async (v) => {
					const n = Number(v);
					if (Number.isFinite(n) && n >= 200) {
						this.plugin.settings.editorHeight = Math.round(n);
						await save();
					}
				}),
			);

		new Setting(containerEl)
			.setName("テンプレートフォルダ")
			.setDesc("このフォルダ内のノートにある最初の mermaid ブロックを、テンプレートとして使えます。")
			.addText((t) =>
				t.setValue(this.plugin.settings.templateFolder).onChange(async (v) => {
					this.plugin.settings.templateFolder = v.trim();
					await save();
				}),
			);
	}
}
