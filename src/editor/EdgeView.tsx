import { BaseEdge, Edge, EdgeLabelRenderer, EdgeProps, getBezierPath, getSmoothStepPath, getStraightPath } from "@xyflow/react";
import { useContext, useEffect, useRef, useState } from "react";
import { EdgeRouting, LineType } from "../flowchart/types";
import { EditorContext } from "./context";
import { avoidLaneCuts } from "./layout";

export type FlowEdgeData = {
	label: string;
	line: LineType;
	routing: EdgeRouting;
	/** スイムレーンの区切り線の位置と向き（折れ位置が重ならないようにする） */
	laneCuts?: number[];
	laneAxis?: "x" | "y";
};
export type FlowRFEdge = Edge<FlowEdgeData, "flow">;

/** 直角の接続線の折れ位置を、レーンの区切り線からずらす */
function laneCenter(data: FlowEdgeData | undefined, sx: number, sy: number, tx: number, ty: number): { centerX?: number; centerY?: number } {
	if (!data?.laneCuts?.length) return {};
	if (data.laneAxis === "x") {
		const c = (sx + tx) / 2;
		const v = avoidLaneCuts(c, data.laneCuts, tx);
		return v === c ? {} : { centerX: v };
	}
	const c = (sy + ty) / 2;
	const v = avoidLaneCuts(c, data.laneCuts, ty);
	return v === c ? {} : { centerY: v };
}

export function EdgeView(props: EdgeProps<FlowRFEdge>) {
	const { id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, markerEnd, markerStart, style, selected, data } = props;
	const ctx = useContext(EditorContext);
	const routing = data?.routing ?? "bezier";
	const [path, lx, ly] =
		routing === "step"
			? getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, borderRadius: 6, ...laneCenter(data, sourceX, sourceY, targetX, targetY) })
			: routing === "straight"
				? getStraightPath({ sourceX, sourceY, targetX, targetY })
				: getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });
	const editing = ctx.editingEdge === id;
	const label = data?.label ?? "";
	const [draft, setDraft] = useState(label);
	const inRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		if (editing) {
			setDraft(label);
			requestAnimationFrame(() => {
				inRef.current?.focus();
				inRef.current?.select();
			});
		}
	}, [editing]);

	return (
		<>
			{data?.laneCuts?.length ? <path d={path} className="fd-edge-halo" /> : null}
			<BaseEdge id={id} path={path} markerEnd={markerEnd} markerStart={markerStart} style={style} interactionWidth={16} />
			<EdgeLabelRenderer>
				<div
					className={`fd-edge-label-wrap nodrag nopan${selected ? " is-selected" : ""}`}
					style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)` }}
					onDoubleClick={(e) => {
						if (ctx.readOnly) return;
						e.stopPropagation();
						ctx.startEdgeEdit(id);
					}}
				>
					{editing ? (
						<input
							ref={inRef}
							className="fd-edge-input"
							value={draft}
							placeholder="ラベル"
							onChange={(e) => setDraft(e.target.value)}
							onBlur={() => ctx.commitEdgeLabel(id, draft)}
							onKeyDown={(e) => {
								e.stopPropagation();
								if (e.nativeEvent.isComposing || e.keyCode === 229) return;
								if (e.key === "Enter") ctx.commitEdgeLabel(id, draft);
								else if (e.key === "Escape") ctx.cancelEdit();
							}}
						/>
					) : label ? (
						<span className="fd-edge-label">{label}</span>
					) : null}
					{selected && !editing && !ctx.readOnly ? (
						<span className="fd-edge-tools">
							<button title="ラベルを編集" aria-label="ラベルを編集" onClick={() => ctx.startEdgeEdit(id)}>
								✎
							</button>
							<button title="線の途中にノードを挿入" aria-label="線の途中にノードを挿入" onClick={() => ctx.insertOnEdge(id)}>
								+
							</button>
						</span>
					) : null}
				</div>
			</EdgeLabelRenderer>
		</>
	);
}
