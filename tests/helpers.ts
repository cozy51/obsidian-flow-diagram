import { parseFlowchart } from "../src/flowchart/parser";
import { serializeFlowchart } from "../src/flowchart/serializer";
import { FlowModel } from "../src/flowchart/types";

export function parseOk(code: string) {
	const r = parseFlowchart(code);
	if (r.kind !== "flowchart") throw new Error("not flowchart");
	return r;
}

/** code を解析し、edit を適用して書き戻す */
export function edit(code: string, fn: (m: FlowModel) => FlowModel): string {
	const r = parseOk(code);
	if (!r.editable) throw new Error("not editable: " + r.issues.join(","));
	return serializeFlowchart(r.source, r.model, fn(r.model));
}
