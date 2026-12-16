import { Handle, NodeProps, Position, Node } from "@xyflow/react";
import { CSSProperties, Fragment, MouseEvent, useContext, useEffect, useRef, useState } from "react";
import { Direction, Shape } from "../flowchart/types";
import { EditorContext } from "./context";
import { NodeLook, parseLabel } from "./display";

export type FlowNodeData = {
	label: string;
	shape: Shape;
	w: number;
	h: number;
	direction: Direction;
	look: NodeLook;
	fs: number;
	/** 階層番号 */
	number?: string;
	/** 折りたたみで隠れているノード数（折りたたみ中のみ） */
	collapsedCount?: number;
	/** 子を持つか（折りたたみボタンの表示用） */
	hasChildren: boolean;
	gate: "and" | "or" | null;
	/** 検索に一致 */
	match: boolean;
};

/** FTA ゲートの記号 */
function gatePath(gate: "and" | "or", w: number, h: number): string {
	if (gate === "and") return `M1,${h - 1} L1,${h / 2} A${w / 2 - 1},${h / 2 - 1} 0 0 1 ${w - 1},${h / 2} L${w - 1},${h - 1} Z`;
	return `M1,${h - 1} Q${w / 2},${h * 0.62} ${w - 1},${h - 1} Q${w * 0.9},${h * 0.25} ${w / 2},1 Q${w * 0.1},${h * 0.25} 1,${h - 1} Z`;
}

export type FlowRFNode = Node<FlowNodeData, "flow">;

/** 形状の輪郭（SVG パス） */
export function shapePath(shape: Shape, w: number, h: number): string {
	const s = 6; // 斜辺のずらし量
	switch (shape) {
		case "rhombus":
			return `M${w / 2},1 L${w - 1},${h / 2} L${w / 2},${h - 1} L1,${h / 2} Z`;
		case "hexagon":
			return `M${s * 2},1 L${w - s * 2},1 L${w - 1},${h / 2} L${w - s * 2},${h - 1} L${s * 2},${h - 1} L1,${h / 2} Z`;
		case "parallelogram":
			return `M${s * 2},1 L${w - 1},1 L${w - s * 2},${h - 1} L1,${h - 1} Z`;
		case "parallelogram-alt":
			return `M1,1 L${w - s * 2},1 L${w - 1},${h - 1} L${s * 2},${h - 1} Z`;
		case "trapezoid":
			return `M${s * 2},1 L${w - s * 2},1 L${w - 1},${h - 1} L1,${h - 1} Z`;
		case "trapezoid-alt":
			return `M1,1 L${w - 1},1 L${w - s * 2},${h - 1} L${s * 2},${h - 1} Z`;
		case "asymmetric":
			return `M1,1 L${w - 1},1 L${w - 1},${h - 1} L1,${h - 1} L${s * 2},${h / 2} Z`;
		case "cylinder": {
			const ry = 7;
			return `M1,${ry} A${w / 2 - 1},${ry} 0 0 1 ${w - 1},${ry} L${w - 1},${h - ry} A${w / 2 - 1},${ry} 0 0 1 1,${h - ry} Z M1,${ry} A${w / 2 - 1},${ry} 0 0 0 ${w - 1},${ry}`;
		}
		case "circle":
		case "doublecircle": {
			const r = Math.min(w, h) / 2 - 1;
			const c = `M${w / 2 - r},${h / 2} a${r},${r} 0 1 0 ${r * 2},0 a${r},${r} 0 1 0 ${-r * 2},0`;
			if (shape === "circle") return c;
			const r2 = r - 5;
			return `${c} M${w / 2 - r2},${h / 2} a${r2},${r2} 0 1 0 ${r2 * 2},0 a${r2},${r2} 0 1 0 ${-r2 * 2},0`;
		}
		case "round":
			return roundRect(w, h, 10);
		case "stadium":
			return roundRect(w, h, h / 2);
		case "subroutine":
			return `${roundRect(w, h, 0)} M8,1 L8,${h - 1} M${w - 8},1 L${w - 8},${h - 1}`;
		default:
			return roundRect(w, h, 3);
	}
}

function roundRect(w: number, h: number, r: number): string {
	const x = 1;
	const y = 1;
	const W = w - 2;
	const H = h - 2;
	r = Math.min(r, H / 2, W / 2);
	return `M${x + r},${y} H${x + W - r} A${r},${r} 0 0 1 ${x + W},${y + r} V${y + H - r} A${r},${r} 0 0 1 ${x + W - r},${y + H} H${x + r} A${r},${r} 0 0 1 ${x},${y + H - r} V${y + r} A${r},${r} 0 0 1 ${x + r},${y} Z`;
}

export function handlePositions(d: Direction): { source: Position; target: Position } {
	switch (d) {
		case "LR":
			return { source: Position.Right, target: Position.Left };
		case "RL":
			return { source: Position.Left, target: Position.Right };
		case "BT":
			return { source: Position.Top, target: Position.Bottom };
		default:
			return { source: Position.Bottom, target: Position.Top };
	}
}

/** ＋ボタンの配置（方向に応じて 次/前/分岐 を割り当てる） */
function plusButtons(d: Direction): { side: "next" | "prev" | "branch"; pos: Position; title: string }[] {
	const hp = handlePositions(d);
	const perp = d === "LR" || d === "RL" ? [Position.Top, Position.Bottom] : [Position.Left, Position.Right];
	return [
		{ side: "next", pos: hp.source, title: "次のノードを追加" },
		{ side: "prev", pos: hp.target, title: "前のノードを追加" },
		{ side: "branch", pos: perp[0], title: "分岐ノードを追加" },
		{ side: "branch", pos: perp[1], title: "分岐ノードを追加" },
	];
}

export function NodeView({ id, data, selected }: NodeProps<FlowRFNode>) {
	const ctx = useContext(EditorContext);
	const editing = ctx.editingId === id;
	const hp = handlePositions(data.direction);
	const [draft, setDraft] = useState(data.label);
	const taRef = useRef<HTMLTextAreaElement>(null);

	useEffect(() => {
		if (editing) {
			setDraft(data.label);
			requestAnimationFrame(() => {
				taRef.current?.focus();
				taRef.current?.select();
			});
		}
	}, [editing]);

	const commit = () => ctx.commitLabel(id, draft);
	const look = data.look;
	const pathStyle: CSSProperties = {
		fill: look.fill,
		stroke: look.stroke,
		strokeWidth: look.strokeWidth,
		strokeDasharray: look.strokeDasharray,
	};
	const textStyle: CSSProperties = { color: look.color, fontWeight: look.fontWeight as CSSProperties["fontWeight"], fontSize: data.fs, lineHeight: `${Math.round(data.fs * 1.55)}px` };

	const renderLabel = () =>
		parseLabel(data.label).map((p, i) => {
			if (p.type === "text") return <Fragment key={i}>{p.text}</Fragment>;
			if (p.type === "image") {
				const src = ctx.resolveImage(p.target);
				return src ? <img key={i} className="fd-node-image" src={src} alt={p.target} draggable={false} /> : <Fragment key={i}>{`🖼 ${p.target}`}</Fragment>;
			}
			const open = (e: MouseEvent) => {
				// 編集中はノード選択を優先し、Ctrl/⌘+クリックでリンクを開く
				if (!ctx.readOnly && !(e.ctrlKey || e.metaKey)) return;
				e.preventDefault();
				e.stopPropagation();
				ctx.openLink(p.target, p.external);
			};
			return (
				<a key={i} className="fd-link" title={ctx.readOnly ? p.target : `${p.target}（Ctrl/⌘+クリックで開く）`} onClick={open}>
					{p.text}
				</a>
			);
		});

	return (
		<div
			className={`fd-node fd-shape-${data.shape}${selected ? " is-selected" : ""}${data.match ? " is-match" : ""}${data.gate ? " is-gate" : ""}`}
			style={{ width: data.w, height: data.h }}
			onDoubleClick={(e) => {
				if (ctx.readOnly) return;
				e.stopPropagation();
				ctx.startEdit(id);
			}}
		>
			<svg className="fd-node-shape" width={data.w} height={data.h}>
				<path d={data.gate ? gatePath(data.gate, data.w, data.h) : shapePath(data.shape, data.w, data.h)} style={pathStyle} />
			</svg>
			{data.number ? <span className="fd-node-number">{data.number}</span> : null}
			{data.hasChildren && (data.collapsedCount !== undefined || !ctx.readOnly) ? (
				<button
					className={`fd-collapse nodrag nopan${data.collapsedCount !== undefined ? " is-collapsed" : ""}`}
					title={data.collapsedCount !== undefined ? `展開する（${data.collapsedCount} 件を表示）` : "この先を折りたたむ"}
					aria-label={data.collapsedCount !== undefined ? "展開する" : "折りたたむ"}
					onClick={(e) => {
						e.stopPropagation();
						ctx.toggleCollapse(id);
					}}
				>
					{data.collapsedCount !== undefined ? `+${data.collapsedCount}` : "−"}
				</button>
			) : null}
			{editing ? (
				<textarea
					ref={taRef}
					className="fd-node-input nodrag nopan nowheel"
					value={draft}
					onChange={(e) => setDraft(e.target.value)}
					onBlur={commit}
					onKeyDown={(e) => {
						e.stopPropagation();
						// IME 変換中の Enter は確定扱いにしない
						if (e.nativeEvent.isComposing || e.keyCode === 229) return;
						if (e.key === "Enter" && !e.shiftKey) {
							e.preventDefault();
							commit();
						} else if (e.key === "Escape") {
							e.preventDefault();
							ctx.cancelEdit();
						}
					}}
				/>
			) : (
				<div className={`fd-node-label${data.gate ? " fd-gate-label" : ""}`} style={textStyle}>
					{renderLabel()}
				</div>
			)}
			<Handle type="target" position={hp.target} isConnectable={!ctx.readOnly} />
			<Handle type="source" position={hp.source} isConnectable={!ctx.readOnly} />
			{selected && !editing && !ctx.readOnly && ctx.singleSelected
				? plusButtons(data.direction).map((b, i) => (
						<button
							key={i}
							className={`fd-plus fd-plus-${b.pos} nodrag nopan`}
							title={b.title}
							aria-label={b.title}
							onClick={(e) => {
								e.stopPropagation();
								ctx.addFrom(id, b.side, b.pos);
							}}
						>
							+
						</button>
					))
				: null}
		</div>
	);
}
