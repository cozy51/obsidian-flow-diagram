import { ReactNode, useEffect, useState } from "react";
import { CATEGORY_GROUPS } from "../flowchart/categories";
import * as ops from "../flowchart/ops";
import { getProp } from "../flowchart/style";
import { laneOf } from "./layout";
import { FlowEdge, FlowModel, Head, LineType, SHAPE_LABELS, SHAPES, Shape } from "../flowchart/types";

export interface Selection {
	nodes: string[];
	edges: string[];
	groups: string[];
}

interface Props {
	model: FlowModel;
	sel: Selection;
	commit(m: FlowModel): void;
	/** ノードを別のレーンへ移す（手動配置ではレーンの中央へ寄せる） */
	onMoveToLane?(ids: string[], lane: string | null): void;
	onClose(): void;
}

const FILL_PALETTE = ["#ffffff", "#fde2e2", "#fff4d6", "#dff3e3", "#e3eefc", "#ece3fc", "#f8d0e6", "#eeeeee"];
const INK_PALETTE = ["#222222", "#d9534f", "#e0a800", "#3c9a52", "#2b6cb0", "#7b4fd0", "#b0306f", "#888888"];

/** #rgb を #rrggbb にする（color input 用） */
function toHex(v: string | undefined): string {
	if (!v) return "#000000";
	const m3 = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(v.trim());
	if (m3) return `#${m3[1]}${m3[1]}${m3[2]}${m3[2]}${m3[3]}${m3[3]}`;
	if (/^#[0-9a-f]{6}$/i.test(v.trim())) return v.trim();
	return "#000000";
}

function Field(props: { label: string; children: ReactNode }) {
	return (
		<label className="fd-field">
			<span className="fd-field-label">{props.label}</span>
			<span className="fd-field-body">{props.children}</span>
		</label>
	);
}

function ColorField(props: { label: string; value: string | undefined; palette: string[]; onChange(v: string | undefined): void }) {
	return (
		<div className="fd-field">
			<span className="fd-field-label">{props.label}</span>
			<span className="fd-field-body fd-colors">
				{props.palette.map((c) => (
					<button
						key={c}
						className={`fd-swatch${props.value?.toLowerCase() === c ? " is-active" : ""}`}
						style={{ background: c }}
						title={c}
						aria-label={`${props.label} ${c}`}
						onClick={() => props.onChange(c)}
					/>
				))}
				<input type="color" className="fd-color-input" value={toHex(props.value)} title="任意の色" aria-label={`${props.label}（任意の色）`} onChange={(e) => props.onChange(e.target.value)} />
				<button className="fd-mini" title="指定を解除" aria-label={`${props.label}を解除`} onClick={() => props.onChange(undefined)} disabled={!props.value}>
					×
				</button>
			</span>
		</div>
	);
}

/** 入力確定時に反映する数値欄（空欄で自動） */
function NumberField(props: { label: string; value: number | undefined; placeholder: string; onCommit(v: number | undefined): void }) {
	const [v, setV] = useState(props.value?.toString() ?? "");
	useEffect(() => setV(props.value?.toString() ?? ""), [props.value]);
	const commit = () => {
		const n = Number(v);
		props.onCommit(v.trim() === "" || !Number.isFinite(n) || n <= 0 ? undefined : n);
	};
	return (
		<Field label={props.label}>
			<input
				type="number"
				className="fd-num"
				value={v}
				placeholder={props.placeholder}
				onChange={(e) => setV(e.target.value)}
				onBlur={commit}
				onKeyDown={(e) => {
					e.stopPropagation();
					if (e.key === "Enter") commit();
				}}
			/>
		</Field>
	);
}

function TextField(props: { label: string; value: string; multiline?: boolean; onCommit(v: string): void }) {
	const [v, setV] = useState(props.value);
	useEffect(() => setV(props.value), [props.value]);
	const common = {
		value: v,
		onChange: (e: { target: { value: string } }) => setV(e.target.value),
		onBlur: () => v !== props.value && props.onCommit(v),
	};
	return (
		<Field label={props.label}>
			{props.multiline ? (
				<textarea className="fd-text" rows={2} {...common} onKeyDown={(e) => e.stopPropagation()} />
			) : (
				<input
					className="fd-text"
					{...common}
					onKeyDown={(e) => {
						e.stopPropagation();
						if (e.key === "Enter" && !e.nativeEvent.isComposing) props.onCommit(v);
					}}
				/>
			)}
		</Field>
	);
}

function groupOptions(model: FlowModel, exclude?: string) {
	const depth = (id: string | null, guard = 0): number => {
		const s = model.subgraphs.find((x) => x.id === id);
		return s && s.parent && guard < 20 ? 1 + depth(s.parent, guard + 1) : 0;
	};
	return model.subgraphs
		.filter((s) => s.id !== exclude)
		.map((s) => (
			<option key={s.id} value={s.id}>
				{"　".repeat(depth(s.id)) + s.title}
			</option>
		));
}

function NodeSection({
	model,
	ids,
	commit,
	onMoveToLane,
}: {
	model: FlowModel;
	ids: string[];
	commit(m: FlowModel): void;
	onMoveToLane?(ids: string[], lane: string | null): void;
}) {
	const first = model.nodes.find((n) => n.id === ids[0]);
	if (!first) return null;
	const style = model.styles[first.id] ?? "";
	const nv = model.view.nodeView[first.id] ?? {};
	const hasChildren = model.edges.some((e) => ids.includes(e.from));
	const parent = model.nodeParent[first.id] ?? "";
	return (
		<div className="fd-section">
			<div className="fd-section-title">{ids.length > 1 ? `ノード（${ids.length} 件）` : `ノード ${first.id}`}</div>
			{ids.length === 1 ? <TextField label="文字" value={first.label} multiline onCommit={(v) => commit(ops.setNodeLabel(model, first.id, v || first.id))} /> : null}
			<Field label="形状">
				<select className="dropdown" value={first.shape} onChange={(e) => commit(ops.setNodeShape(model, ids, e.target.value as Shape))}>
					{SHAPES.map((s) => (
						<option key={s} value={s}>
							{SHAPE_LABELS[s]}
						</option>
					))}
				</select>
			</Field>
			<ColorField label="背景色" value={getProp(style, "fill")} palette={FILL_PALETTE} onChange={(v) => commit(ops.setStyleProp(model, ids, "fill", v))} />
			<ColorField label="文字色" value={getProp(style, "color")} palette={INK_PALETTE} onChange={(v) => commit(ops.setStyleProp(model, ids, "color", v))} />
			<ColorField label="枠線" value={getProp(style, "stroke")} palette={INK_PALETTE} onChange={(v) => commit(ops.setStyleProp(model, ids, "stroke", v))} />
			<Field label="枠線の太さ">
				<select className="dropdown" value={getProp(style, "stroke-width") ?? ""} onChange={(e) => commit(ops.setStyleProp(model, ids, "stroke-width", e.target.value || undefined))}>
					<option value="">標準</option>
					<option value="1px">細い</option>
					<option value="2px">やや太い</option>
					<option value="4px">太い</option>
				</select>
			</Field>
			<Field label="枠線の種類">
				<select className="dropdown" value={getProp(style, "stroke-dasharray") ?? ""} onChange={(e) => commit(ops.setStyleProp(model, ids, "stroke-dasharray", e.target.value || undefined))}>
					<option value="">実線</option>
					<option value="5 5">破線</option>
					<option value="2 3">点線</option>
				</select>
			</Field>
			<NumberField label="文字サイズ" value={nv.fs} placeholder="自動" onCommit={(v) => commit(ops.setNodeView(model, ids, { fs: v }))} />
			<NumberField label="幅" value={nv.w} placeholder="自動" onCommit={(v) => commit(ops.setNodeView(model, ids, { w: v }))} />
			<NumberField label="高さ" value={nv.h} placeholder="自動" onCommit={(v) => commit(ops.setNodeView(model, ids, { h: v }))} />
			{model.view.lanes !== "none" ? (
				<Field label="レーン">
					<select
						className="dropdown"
						value={ids.every((id) => laneOf(model, id) === laneOf(model, first.id)) ? (laneOf(model, first.id) ?? "") : "__mixed__"}
						title="ノードを置くレーン（部門）"
						onChange={(e) => {
							const lane = e.target.value || null;
							if (onMoveToLane) onMoveToLane(ids, lane);
							else commit(ops.moveNodesToGroup(model, ids, lane));
						}}
					>
						{ids.length > 1 ? (
							<option value="__mixed__" disabled hidden>
								（複数）
							</option>
						) : null}
						{model.subgraphs
							.filter((sg) => !sg.parent)
							.map((sg) => (
								<option key={sg.id} value={sg.id}>
									{sg.title}
								</option>
							))}
						<option value="">（レーン外）</option>
					</select>
				</Field>
			) : (
				<Field label="グループ">
					<select className="dropdown" value={parent} onChange={(e) => commit(ops.moveNodesToGroup(model, ids, e.target.value || null))}>
						<option value="">（なし）</option>
						{groupOptions(model)}
					</select>
				</Field>
			)}
			{CATEGORY_GROUPS.map((g) => {
				const cur = first.classes.find((c) => g.items.some((i) => i.cls === c)) ?? "";
				return (
					<Field key={g.key} label={g.label}>
						<select className="dropdown" value={cur} onChange={(e) => commit(ops.setCategory(model, ids, g.key, e.target.value || null))}>
							<option value="">（なし）</option>
							{g.items.map((i) => (
								<option key={i.cls} value={i.cls}>
									{i.label}
								</option>
							))}
						</select>
					</Field>
				);
			})}
			{hasChildren && ids.length === 1 ? (
				<button className="fd-wide" onClick={() => commit(ops.toggleCollapse(model, first.id))}>
					{model.view.collapsed.includes(first.id) ? "この先を展開" : "この先を折りたたむ"}
				</button>
			) : null}
		</div>
	);
}

function arrowValue(e: FlowEdge): string {
	if (e.start === "arrow" && e.end === "arrow") return "both";
	if (e.start === "arrow") return "start";
	if (e.end === "arrow") return "end";
	if (e.end === "circle") return "circle";
	if (e.end === "cross") return "cross";
	return "none";
}

const ARROWS: Record<string, { start: Head; end: Head; label: string }> = {
	end: { start: "none", end: "arrow", label: "終点に矢印" },
	none: { start: "none", end: "none", label: "矢印なし" },
	both: { start: "arrow", end: "arrow", label: "両方向" },
	start: { start: "arrow", end: "none", label: "始点に矢印" },
	circle: { start: "none", end: "circle", label: "終点に○" },
	cross: { start: "none", end: "cross", label: "終点に×" },
};

function EdgeSection({ model, keys, commit }: { model: FlowModel; keys: string[]; commit(m: FlowModel): void }) {
	const first = model.edges.find((e) => e.key === keys[0]);
	if (!first) return null;
	return (
		<div className="fd-section">
			<div className="fd-section-title">{keys.length > 1 ? `接続線（${keys.length} 件）` : `接続線 ${first.from} → ${first.to}`}</div>
			{keys.length === 1 ? <TextField label="文字" value={first.label} onCommit={(v) => commit(ops.setEdgeLabel(model, first.key, v.trim()))} /> : null}
			<Field label="線の種類">
				<select className="dropdown" value={first.line} onChange={(e) => commit(ops.setEdgeProps(model, keys, { line: e.target.value as LineType }))}>
					<option value="solid">実線</option>
					<option value="dotted">点線</option>
					<option value="thick">太線</option>
					<option value="invisible">非表示（配置のみ）</option>
				</select>
			</Field>
			<Field label="矢印">
				<select
					className="dropdown"
					value={arrowValue(first)}
					disabled={first.line === "invisible"}
					onChange={(e) => {
						const a = ARROWS[e.target.value];
						commit(ops.setEdgeProps(model, keys, { start: a.start, end: a.end }));
					}}
				>
					{Object.entries(ARROWS).map(([k, a]) => (
						<option key={k} value={k}>
							{a.label}
						</option>
					))}
				</select>
			</Field>
			<Field label="長さ">
				<select className="dropdown" value={String(first.length)} onChange={(e) => commit(ops.setEdgeProps(model, keys, { length: Number(e.target.value) }))}>
					<option value="1">標準</option>
					<option value="2">長い</option>
					<option value="3">とても長い</option>
				</select>
			</Field>
			<ColorField label="色" value={getProp(first.style, "stroke")} palette={INK_PALETTE} onChange={(v) => commit(ops.setEdgeStyleProp(model, keys, "stroke", v))} />
			<Field label="太さ">
				<select className="dropdown" value={getProp(first.style, "stroke-width") ?? ""} onChange={(e) => commit(ops.setEdgeStyleProp(model, keys, "stroke-width", e.target.value || undefined))}>
					<option value="">標準</option>
					<option value="1px">細い</option>
					<option value="2px">やや太い</option>
					<option value="4px">太い</option>
				</select>
			</Field>
			<button className="fd-wide" onClick={() => commit(ops.reverseEdges(model, keys))}>
				向きを反転
			</button>
		</div>
	);
}

function GroupSection({ model, id, commit }: { model: FlowModel; id: string; commit(m: FlowModel): void }) {
	const sg = model.subgraphs.find((s) => s.id === id);
	if (!sg) return null;
	const style = model.styles[id] ?? "";
	const siblings = model.subgraphs.filter((s) => s.parent === sg.parent);
	const idx = siblings.findIndex((s) => s.id === id);
	const isLane = model.view.lanes !== "none" && !sg.parent;
	return (
		<div className="fd-section">
			<div className="fd-section-title">{isLane ? `レーン ${sg.id}` : `グループ ${sg.id}`}</div>
			<TextField label="名前" value={sg.title} onCommit={(v) => commit(ops.renameGroup(model, id, v.trim()))} />
			<ColorField label="背景色" value={getProp(style, "fill")} palette={FILL_PALETTE} onChange={(v) => commit(ops.setStyleProp(model, [id], "fill", v))} />
			<ColorField label="枠線" value={getProp(style, "stroke")} palette={INK_PALETTE} onChange={(v) => commit(ops.setStyleProp(model, [id], "stroke", v))} />
			<Field label="親グループ">
				<select className="dropdown" value={sg.parent ?? ""} onChange={(e) => commit(ops.moveGroupToGroup(model, id, e.target.value || null))}>
					<option value="">（なし）</option>
					{groupOptions(model, id)}
				</select>
			</Field>
			<Field label="順序">
				<span className="fd-row">
					<button className="fd-mini" disabled={idx <= 0} onClick={() => commit(ops.reorderGroup(model, id, -1))} title="前へ" aria-label="前へ">
						↑
					</button>
					<button className="fd-mini" disabled={idx >= siblings.length - 1} onClick={() => commit(ops.reorderGroup(model, id, 1))} title="後ろへ" aria-label="後ろへ">
						↓
					</button>
				</span>
			</Field>
			{isLane ? <NumberField label="レーン幅" value={model.view.laneSize[id]} placeholder="自動" onCommit={(v) => commit(ops.setLaneSize(model, id, v))} /> : null}
			<button className="fd-wide mod-warning" onClick={() => commit(ops.deleteGroup(model, id))}>
				{isLane ? "レーンを削除（ノードは残す）" : "グループを解除（ノードは残す）"}
			</button>
		</div>
	);
}

export function PropertiesPanel(props: Props) {
	const { model, sel, commit } = props;
	return (
		<div
			className="fd-panel nodrag nopan nowheel"
			onKeyDown={(e) => e.stopPropagation()}
			onDoubleClick={(e) => e.stopPropagation()}
			onWheel={(e) => e.stopPropagation()}
		>
			<div className="fd-panel-header">
				<span>プロパティ</span>
				<button className="fd-mini" onClick={props.onClose} title="閉じる" aria-label="プロパティを閉じる">
					×
				</button>
			</div>
			{sel.nodes.length ? <NodeSection model={model} ids={sel.nodes} commit={commit} onMoveToLane={props.onMoveToLane} /> : null}
			{sel.edges.length ? <EdgeSection model={model} keys={sel.edges} commit={commit} /> : null}
			{sel.groups.map((g) => (
				<GroupSection key={g} model={model} id={g} commit={commit} />
			))}
		</div>
	);
}
