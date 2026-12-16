/**
 * Obsidian を使わずに GUI エディタ単体をブラウザで動かす検証用ハーネス。
 * window.__save に保存されたコードが入る。
 */
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { FlowEditor } from "../src/editor/FlowEditor";
import { parseFlowchart } from "../src/flowchart/parser";
import { serializeFlowchart } from "../src/flowchart/serializer";
import { FlowModel } from "../src/flowchart/types";

declare global {
	interface Window {
		__save?: string;
		__code: string;
	}
}

const code = window.__code;
const r = parseFlowchart(code);
if (r.kind !== "flowchart") throw new Error("not flowchart");
const root = createRoot(document.getElementById("app") as HTMLElement);
root.render(
	createElement(FlowEditor, {
		initial: r.model,
		readOnly: new URLSearchParams(location.search).has("readonly"),
		colorMode: document.body.classList.contains("theme-dark") ? "dark" : "light",
		onSave: async (m: FlowModel) => {
			window.__save = serializeFlowchart(r.source, r.model, m);
			return true;
		},
		onCancel: () => undefined,
	}),
);
