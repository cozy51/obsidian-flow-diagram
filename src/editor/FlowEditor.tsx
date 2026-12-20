import "@xyflow/react/dist/style.css";
import {
	applyEdgeChanges,
	applyNodeChanges,
	Background,
	Connection,
	ConnectionMode,
	Edge,
	EdgeChange,
	MarkerType,
	Node,
	NodeChange,
	Position,
	ReactFlow,
	ReactFlowProvider,
	useReactFlow,
} from "@xyflow/react";
import { KeyboardEvent, MouseEvent, ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CATEGORY_BY_CLASS } from "../flowchart/categories";
import * as ops from "../flowchart/ops";
import { AddSide, Clipboard } from "../flowchart/ops";
import { Direction, EdgeRouting, FlowEdge, FlowModel, isThemeId, LaneMode, Point, THEMES, ThemeId } from "../flowchart/types";
import { THEME_LABELS } from "./themes";
import { EditorContext, EditorContextValue } from "./context";
import { edgeLook, hiddenNodes, hierarchyNumbers, lookOf, nodeProps } from "./display";
import { EdgeView, FlowRFEdge } from "./EdgeView";
import { autoLayout, Box, DEFAULT_FONT, laneCuts, laneDropTarget, laneLayout, LaneBand, laneOf, sizeOf, snapToLane, subgraphBoxes } from "./layout";
import { FlowRFNode, NodeView } from "./NodeView";
import { PropertiesPanel, Selection } from "./PropertiesPanel";

export type IconFn = (el: HTMLElement, name: string) => void;

export interface FlowEditorProps {
	initial: FlowModel;
	readOnly: boolean;
	colorMode: "light" | "dark";
	/** アイコン描画（Obsidian では setIcon を渡す） */
	icon?: IconFn;
	/** 保存。true を返すと成功 */
	onSave?: (m: FlowModel) => Promise<boolean>;
	onCancel?: () => void;
	onToggleFullscreen?: () => void;
	/** 値が変わるたびに全体表示を行う */
	fitSignal?: number;
	/** 図にテーマの指定がないときのテーマ（設定の既定テーマ） */
	defaultTheme?: ThemeId;
	/** ラベル内のリンクを開く */
	onOpenLink?: (target: string, external: boolean) => void;
	/** ![[画像]] の表示用 URL */
	resolveImage?: (target: string) => string | null;
	/** 新しいノードの既定の文字 */
	newNodeLabel?: string;
}

const nodeTypes = { flow: NodeView, groupbox: GroupBox, lane: LaneView, laneinsert: LaneInsert };
const edgeTypes = { flow: EdgeView };
const GROUP_PREFIX = "__sg__";
const LANE_PREFIX = "__lane__";
const LANE_INSERT_ID = "__laneinsert__";

/**
 * React Flow のインスタンス ID。既定値は全インスタンスで共通のため、
 * 同じ画面に複数の図（閲覧表示とエディタなど）があると矢印マーカーの ID が衝突し、
 * 非表示側の定義が参照されて矢印が消える。図ごとに一意にする。
 */
let flowSeq = 0;
const FLOW_ID_BASE = Math.random().toString(36).slice(2, 8);

/** エディタ間で共有するクリップボード（同じノート内の別の図にも貼り付けられる） */
let clipboard: Clipboard | null = null;

type BoxData = {
	title: string;
	w: number;
	h: number;
	fill?: string;
	stroke?: string;
	horizontal?: boolean;
	alt?: boolean;
	drop?: boolean;
	movable?: boolean;
	dragging?: boolean;
};
type GroupBoxNode = Node<BoxData, "groupbox">;

function GroupBox({ data, selected }: { data: BoxData; selected?: boolean }) {
	return (
		<div className={`fd-group${selected ? " is-selected" : ""}`} style={{ width: data.w, height: data.h, background: data.fill, borderColor: data.stroke }}>
			<div className="fd-group-title">{data.title}</div>
		</div>
	);
}

function LaneView({ data, selected }: { data: BoxData; selected?: boolean }) {
	return (
		<div
			className={`fd-lane${data.horizontal ? " is-horizontal" : " is-vertical"}${data.alt ? " is-alt" : ""}${data.drop ? " is-drop-target" : ""}${data.dragging ? " is-dragging" : ""}${selected ? " is-selected" : ""}`}
			style={{ width: data.w, height: data.h, background: data.fill, borderColor: data.stroke }}
		>
			<div className={`fd-lane-title${data.movable ? " is-movable" : ""}`} title={data.movable ? "ドラッグでレーンの順序を変更" : undefined}>
				{data.title}
			</div>
			{data.drop ? <div className="fd-lane-drop-hint">ここへ移動</div> : null}
		</div>
	);
}

/** レーンの並べ替え中に挿入位置を示す線 */
function LaneInsert({ data }: { data: { w: number; h: number } }) {
	return <div className="fd-lane-insert" style={{ width: data.w, height: data.h }} />;
}

interface History {
	past: FlowModel[];
	present: FlowModel;
	future: FlowModel[];
}

function edgeVisual(e: FlowEdge): Pick<Edge, "style" | "markerEnd" | "markerStart"> {
	const look = edgeLook(e);
	const style: Record<string, string | number> = {};
	if (look.stroke) style.stroke = look.stroke;
	if (e.line === "dotted") style.strokeDasharray = "5 4";
	if (e.line === "thick") style.strokeWidth = 3;
	if (look.strokeWidth) style.strokeWidth = look.strokeWidth;
	if (e.line === "invisible") {
		style.strokeDasharray = "2 5";
		style.opacity = 0.35;
	}
	const color = look.stroke ?? "var(--fd-edge-color)";
	const marker = { type: MarkerType.ArrowClosed, width: 16, height: 16, color };
	return {
		style,
		markerEnd: e.end === "arrow" && e.line !== "invisible" ? marker : undefined,
		markerStart: e.start === "arrow" && e.line !== "invisible" ? { ...marker, orient: "auto-start-reverse" } : undefined,
	};
}

function isTextInput(t: EventTarget | null): boolean {
	return t instanceof HTMLElement && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
}

function ToolButton(props: { icon: string; label: string; onClick: () => void; disabled?: boolean; iconFn?: IconFn; text?: string; cta?: boolean; active?: boolean }) {
	const ref = useRef<HTMLSpanElement>(null);
	useEffect(() => {
		if (props.iconFn && ref.current && !props.text) {
			ref.current.textContent = "";
			props.iconFn(ref.current, props.icon);
		}
	}, [props.icon, props.iconFn, props.text]);
	return (
		<button
			className={`fd-tool${props.cta ? " mod-cta" : ""}${props.active ? " is-active" : ""}`}
			title={props.label}
			aria-label={props.label}
			aria-pressed={props.active}
			disabled={props.disabled}
			onClick={props.onClick}
		>
			{props.text ? props.text : <span ref={ref} className="fd-tool-icon">{props.iconFn ? null : props.label}</span>}
		</button>
	);
}

function center(p: Point, w: number, h: number): Point {
	return { x: p.x + w / 2, y: p.y + h / 2 };
}

function inside(pt: Point, b: Box): boolean {
	return pt.x >= b.x && pt.x <= b.x + b.w && pt.y >= b.y && pt.y <= b.y + b.h;
}

function Inner(props: FlowEditorProps) {
	const { readOnly } = props;
	const newLabel = props.newNodeLabel || "ノード";
	const rf = useReactFlow();
	const [flowId] = useState(() => `fd-${FLOW_ID_BASE}-${++flowSeq}`);
	const [hist, setHist] = useState<History>({ past: [], present: props.initial, future: [] });
	const model = hist.present;
	const [nodes, setNodes] = useState<Node[]>([]);
	const [edges, setEdges] = useState<Edge[]>([]);
	const [editingId, setEditingId] = useState<string | null>(null);
	const [editingEdge, setEditingEdge] = useState<string | null>(null);
	const [sel, setSel] = useState<Selection>({ nodes: [], edges: [], groups: [] });
	const [saving, setSaving] = useState(false);
	const [panelOpen, setPanelOpen] = useState(true);
	const [query, setQuery] = useState("");
	const [matchIdx, setMatchIdx] = useState(0);
	const pendingSelect = useRef<string[] | null>(null);
	const nodesRef = useRef<Node[]>(nodes);
	nodesRef.current = nodes;
	const wrapRef = useRef<HTMLDivElement>(null);
	const groupDrag = useRef<{ id: string; start: Point; members: Map<string, Point> } | null>(null);
	/** レーンの並べ替え（ドラッグ中のレーンと、一緒に動かすノード） */
	const laneDrag = useRef<{ id: string; lane: string; start: Point; members: Map<string, Point> } | null>(null);
	/** ドラッグを取り消して表示を元に戻すためのカウンター */
	const [resetTick, setResetTick] = useState(0);

	const commit = useCallback((next: FlowModel) => {
		setHist((h) => (next === h.present ? h : { past: [...h.past, h.present].slice(-200), present: next, future: [] }));
	}, []);
	const undo = useCallback(() => {
		setHist((h) => (h.past.length ? { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] } : h));
	}, []);
	const redo = useCallback(() => {
		setHist((h) => (h.future.length ? { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) } : h));
	}, []);
	const fit = useCallback(() => window.setTimeout(() => rf.fitView({ padding: 0.15, duration: 150 }), 50), [rf]);

	const dirty = model !== props.initial;
	const lanesOn = model.view.lanes !== "none";

	/** 表示用の配置情報（自動配置・手動座標・レーン・グループ枠・番号・折りたたみ） */
	const info = useMemo(() => {
		const { hidden, hiddenCount } = hiddenNodes(model);
		const visibleIds = model.nodes.filter((n) => !hidden.has(n.id)).map((n) => n.id);
		const auto = autoLayout(model, hidden, !lanesOn);
		let positions: Record<string, Point> = model.layout === "manual" ? { ...auto, ...model.positions } : auto;
		let bands: LaneBand[] = [];
		if (lanesOn) {
			const r = laneLayout(model, positions, visibleIds);
			positions = r.positions;
			bands = r.bands;
		}
		const visiblePos = Object.fromEntries(visibleIds.map((id) => [id, positions[id]]));
		const boxes = lanesOn ? {} : subgraphBoxes(model, visiblePos);
		const numbers = model.view.numbering ? hierarchyNumbers(model) : {};
		return { hidden, hiddenCount, positions, bands, boxes, numbers, visibleIds };
	}, [model, lanesOn]);

	const matches = useMemo(() => {
		const q = query.trim().toLowerCase();
		if (!q) return [] as string[];
		return model.nodes.filter((n) => !info.hidden.has(n.id) && (n.label.toLowerCase().includes(q) || n.id.toLowerCase() === q)).map((n) => n.id);
	}, [query, model, info]);
	const matchSet = useMemo(() => new Set(matches), [matches]);

	// モデル → React Flow のノード・接続線
	useEffect(() => {
		setNodes((prev) => {
			const selected = new Set(prev.filter((n) => n.selected).map((n) => n.id));
			if (pendingSelect.current) {
				selected.clear();
				for (const id of pendingSelect.current) selected.add(id);
				pendingSelect.current = null;
			}
			const out: Node[] = [];
			for (const [i, b] of info.bands.entries()) {
				const fill = b.id ? lookOf(model.styles[b.id] ?? "").fill : undefined;
				const stroke = b.id ? lookOf(model.styles[b.id] ?? "").stroke : undefined;
				const id = `${LANE_PREFIX}${b.id ?? ""}`;
				out.push({
					id,
					type: "lane",
					position: { x: b.x, y: b.y },
					data: { title: b.title, w: b.w, h: b.h, fill, stroke, horizontal: model.view.lanes !== "vertical", alt: i % 2 === 1, movable: !readOnly && !!b.id },
					selectable: !readOnly && !!b.id,
					// 部門名の部分をドラッグしてレーンの順序を変える
					draggable: !readOnly && !!b.id,
					dragHandle: ".fd-lane-title",
					connectable: false,
					focusable: false,
					zIndex: -2,
					selected: selected.has(id),
				});
			}
			for (const s of model.subgraphs) {
				const b = info.boxes[s.id];
				if (!b) continue;
				const look = lookOf(model.styles[s.id] ?? "");
				const id = `${GROUP_PREFIX}${s.id}`;
				const g: GroupBoxNode = {
					id,
					type: "groupbox",
					position: { x: b.x, y: b.y },
					data: { title: s.title, w: b.w, h: b.h, fill: look.fill, stroke: look.stroke },
					selectable: !readOnly,
					draggable: !readOnly,
					connectable: false,
					focusable: false,
					zIndex: -1,
					selected: selected.has(id),
				};
				out.push(g);
			}
			for (const n of model.nodes) {
				if (info.hidden.has(n.id)) continue;
				const s = sizeOf(model, n);
				const look = lookOf(nodeProps(model, n));
				const gate = n.classes.includes("fdAndGate") ? "and" : n.classes.includes("fdOrGate") ? "or" : null;
				const fn: FlowRFNode = {
					id: n.id,
					type: "flow",
					position: info.positions[n.id] ?? { x: 0, y: 0 },
					data: {
						label: n.label,
						shape: n.shape,
						w: s.w,
						h: s.h,
						direction: model.direction,
						look,
						fs: model.view.nodeView[n.id]?.fs ?? DEFAULT_FONT,
						number: info.numbers[n.id],
						collapsedCount: model.view.collapsed.includes(n.id) ? (info.hiddenCount[n.id] ?? 0) : undefined,
						hasChildren: model.edges.some((e) => e.from === n.id && e.to !== n.id),
						gate,
						match: matchSet.has(n.id),
					},
					width: s.w,
					height: s.h,
					selected: selected.has(n.id),
				};
				out.push(fn);
			}
			return out;
		});
		const cuts = lanesOn ? laneCuts(model, info.bands) : undefined;
		const laneAxis: "x" | "y" = model.view.lanes === "vertical" ? "x" : "y";
		setEdges((prev) => {
			const selected = new Set(prev.filter((e) => e.selected).map((e) => e.id));
			return model.edges
				.filter((e) => !info.hidden.has(e.from) && !info.hidden.has(e.to))
				.map(
					(e): FlowRFEdge => ({
						id: e.key,
						source: e.from,
						target: e.to,
						type: "flow",
						data: { label: e.label, line: e.line, routing: model.view.edgeRouting, laneCuts: cuts, laneAxis },
						selected: selected.has(e.key),
						...edgeVisual(e),
					}),
				);
		});
	}, [model, info, matchSet, readOnly, resetTick]);

	// 初回・外部要求時の全体表示
	useEffect(() => {
		const t = window.setTimeout(() => rf.fitView({ padding: 0.15, duration: 150 }), 30);
		return () => window.clearTimeout(t);
	}, [props.fitSignal]);

	const onNodesChange = useCallback((changes: NodeChange[]) => {
		const ld = laneDrag.current;
		const list = changes
			.filter((c) => c.type !== "remove")
			.map((c) => {
				// レーンはレーンの並ぶ方向にだけ動かす
				if (!ld || c.type !== "position" || c.id !== ld.id || !c.position) return c;
				const horizontal = model.view.lanes !== "vertical";
				return { ...c, position: horizontal ? { x: ld.start.x, y: c.position.y } : { x: c.position.x, y: ld.start.y } };
			});
		setNodes((ns) => applyNodeChanges(list, ns));
	}, [model]);
	const onEdgesChange = useCallback((changes: EdgeChange[]) => {
		setEdges((es) => applyEdgeChanges(changes.filter((c) => c.type !== "remove"), es));
	}, []);
	const onSelectionChange = useCallback(({ nodes: n, edges: e }: { nodes: Node[]; edges: Edge[] }) => {
		const next: Selection = {
			nodes: n.filter((x) => x.type === "flow").map((x) => x.id),
			edges: e.map((x) => x.id),
			groups: n
				.filter((x) => x.type === "groupbox" || x.type === "lane")
				.map((x) => x.id.slice(x.type === "lane" ? LANE_PREFIX.length : GROUP_PREFIX.length))
				.filter((x) => x),
		};
		const key = (s: Selection) => `${s.nodes.join("\0")}|${s.edges.join("\0")}|${s.groups.join("\0")}`;
		setSel((prev) => (key(prev) === key(next) ? prev : next));
	}, []);

	const currentPositions = (): Record<string, Point> => {
		const out: Record<string, Point> = { ...info.positions };
		for (const n of nodesRef.current) if (n.type === "flow") out[n.id] = { ...n.position };
		return out;
	};

	/** 子孫グループを含むメンバーノード */
	const groupMembers = (gid: string): string[] => {
		const groups = new Set([gid]);
		let grew = true;
		while (grew) {
			grew = false;
			for (const s of model.subgraphs) if (s.parent && groups.has(s.parent) && !groups.has(s.id)) (groups.add(s.id), (grew = true));
		}
		return model.nodes.filter((n) => groups.has(model.nodeParent[n.id] ?? "")).map((n) => n.id);
	};

	const onNodeDragStart = useCallback(
		(_: unknown, node: Node) => {
			if (node.type === "lane") {
				const lane = node.id.slice(LANE_PREFIX.length);
				const members = new Map<string, Point>();
				for (const n of nodesRef.current) if (n.type === "flow" && laneOf(model, n.id) === lane) members.set(n.id, { ...n.position });
				laneDrag.current = { id: node.id, lane, start: { ...node.position }, members };
				setNodes((ns) => ns.map((n) => (n.id === node.id ? { ...n, zIndex: -1, data: { ...n.data, dragging: true } } : n)));
				return;
			}
			if (node.type !== "groupbox") return;
			const gid = node.id.slice(GROUP_PREFIX.length);
			const members = new Map<string, Point>();
			const ids = new Set(groupMembers(gid));
			for (const n of nodesRef.current) if (ids.has(n.id)) members.set(n.id, { ...n.position });
			groupDrag.current = { id: node.id, start: { ...node.position }, members };
		},
		[model],
	);

	/** ドラッグ中、移動先になるレーンを強調する */
	const dropLane = useRef<string | null | undefined>(undefined);
	const showDropLane = (target: string | null | undefined) => {
		if (dropLane.current === target) return;
		dropLane.current = target;
		const id = target === undefined ? null : `${LANE_PREFIX}${target ?? ""}`;
		setNodes((ns) => ns.map((n) => (n.type === "lane" && !!(n.data as BoxData).drop !== (n.id === id) ? { ...n, data: { ...n.data, drop: n.id === id } } : n)));
	};

	const onNodeDrag = useCallback((_: unknown, node: Node) => {
		const ld = laneDrag.current;
		if (ld && node.id === ld.id) {
			const horizontal = model.view.lanes !== "vertical";
			const d = horizontal ? node.position.y - ld.start.y : node.position.x - ld.start.x;
			const band = info.bands.find((b) => b.id === ld.lane);
			const t = band ? laneDropTarget(model, info.bands, ld.lane, horizontal ? band.y + band.h / 2 + d : band.x + band.w / 2 + d) : null;
			const first = info.bands[0];
			const insert: Node | null =
				t && first
					? {
							id: LANE_INSERT_ID,
							type: "laneinsert",
							position: horizontal ? { x: first.x, y: t.at - 2 } : { x: t.at - 2, y: first.y },
							data: horizontal ? { w: first.w, h: 4 } : { w: 4, h: first.h },
							selectable: false,
							draggable: false,
							connectable: false,
							focusable: false,
							zIndex: 5,
						}
					: null;
			setNodes((ns) => {
				const moved = ns
					.filter((n) => n.id !== LANE_INSERT_ID)
					.map((n) => {
						const p = ld.members.get(n.id);
						return p ? { ...n, position: horizontal ? { x: p.x, y: p.y + d } : { x: p.x + d, y: p.y } } : n;
					});
				return insert ? [...moved, insert] : moved;
			});
			return;
		}
		if (lanesOn && node.type === "flow" && !readOnly) {
			const n = model.nodes.find((x) => x.id === node.id);
			if (n) {
				const s = sizeOf(model, n);
				const target = containerAt(center(node.position, s.w, s.h));
				showDropLane(target !== undefined && target !== laneOf(model, n.id) ? target : undefined);
			}
		}
		const g = groupDrag.current;
		if (!g || node.id !== g.id) return;
		const dx = node.position.x - g.start.x;
		const dy = node.position.y - g.start.y;
		setNodes((ns) => ns.map((n) => (g.members.has(n.id) ? { ...n, position: { x: (g.members.get(n.id) as Point).x + dx, y: (g.members.get(n.id) as Point).y + dy } } : n)));
	}, [model, info, lanesOn, readOnly]);

	/**
	 * ノードを別のレーンへ移す。手動配置では移動先レーンの中央へ寄せ、
	 * レーンの幅が不自然に広がったり、ノードがレーンの境目に残ったりしないようにする。
	 */
	const moveToLane = (base: FlowModel, ids: string[], lane: string | null, pos: Record<string, Point> = info.positions): FlowModel => {
		const next = ops.moveNodesToGroup(base, ids, lane);
		if (next === base || base.layout !== "manual") return next;
		return ops.setManualPositions(next, { ...pos, ...snapToLane(base, pos, info.bands, ids, lane) });
	};

	/** ドロップ位置からノードの所属先を決める（undefined は変更なし） */
	const containerAt = (pt: Point): string | null | undefined => {
		if (lanesOn) {
			const horizontal = model.view.lanes !== "vertical";
			const band = info.bands.find((b) => (horizontal ? pt.y >= b.y && pt.y <= b.y + b.h : pt.x >= b.x && pt.x <= b.x + b.w));
			return band ? band.id : undefined;
		}
		let best: { id: string; area: number } | null = null;
		for (const [id, b] of Object.entries(info.boxes)) {
			if (inside(pt, b) && (!best || b.w * b.h < best.area)) best = { id, area: b.w * b.h };
		}
		return best ? best.id : null;
	};

	const onNodeDragStop = useCallback(
		(_: unknown, node: Node, dragged: Node[]) => {
			const ld = laneDrag.current;
			if (ld) {
				laneDrag.current = null;
				const horizontal = model.view.lanes !== "vertical";
				const band = info.bands.find((b) => b.id === ld.lane);
				let next = model;
				if (band) {
					const d = horizontal ? node.position.y - ld.start.y : node.position.x - ld.start.x;
					const t = laneDropTarget(model, info.bands, ld.lane, horizontal ? band.y + band.h / 2 + d : band.x + band.w / 2 + d);
					// レーン＝最上位のグループ。並びが変わらなければ同じモデルが返る
					next = ops.moveGroupTo(model, ld.lane, t.index);
				}
				if (next === model) setResetTick((x) => x + 1);
				else commit(next);
				return;
			}
			const wasGroup = groupDrag.current;
			groupDrag.current = null;
			showDropLane(undefined);
			const cur = currentPositions();
			const moved = model.nodes.some((n) => {
				const a = cur[n.id];
				const b = info.positions[n.id];
				return a && b && (Math.round(a.x) !== Math.round(b.x) || Math.round(a.y) !== Math.round(b.y));
			});
			let next = moved ? ops.setManualPositions(model, cur) : model;
			if (!wasGroup && !readOnly) {
				for (const d of dragged.length ? dragged : [node]) {
					if (d.type !== "flow") continue;
					const n = model.nodes.find((x) => x.id === d.id);
					if (!n) continue;
					const s = sizeOf(model, n);
					const target = containerAt(center(d.position, s.w, s.h));
					if (target === undefined) continue;
					const current = lanesOn ? laneOf(model, d.id) : (model.nodeParent[d.id] ?? null);
					if (target === current) continue;
					next = lanesOn ? moveToLane(next, [d.id], target, cur) : ops.moveNodesToGroup(next, [d.id], target);
				}
			}
			commit(next);
		},
		[model, info, commit, readOnly, lanesOn],
	);

	const startEditing = (id: string) => {
		pendingSelect.current = [id];
		setEditingEdge(null);
		setEditingId(id);
	};

	/** 指定方向に重ならない位置を探す */
	const placeNear = (baseId: string, pos: Position, label: string): Point => {
		const base = nodesRef.current.find((n) => n.id === baseId);
		const bs = base?.data as { w: number; h: number } | undefined;
		const ns = sizeOf(model, { id: "", label, shape: "rect", markdown: false, classes: [] });
		const bx = base?.position.x ?? 0;
		const by = base?.position.y ?? 0;
		const bw = bs?.w ?? 100;
		const bh = bs?.h ?? 40;
		let p: Point;
		switch (pos) {
			case Position.Right:
				p = { x: bx + bw + 80, y: by + (bh - ns.h) / 2 };
				break;
			case Position.Left:
				p = { x: bx - ns.w - 80, y: by + (bh - ns.h) / 2 };
				break;
			case Position.Top:
				p = { x: bx + (bw - ns.w) / 2, y: by - ns.h - 60 };
				break;
			default:
				p = { x: bx + (bw - ns.w) / 2, y: by + bh + 60 };
		}
		const horizontalMove = pos === Position.Left || pos === Position.Right;
		const overlaps = (q: Point) =>
			nodesRef.current.some((n) => {
				if (n.type !== "flow") return false;
				const d = n.data as { w: number; h: number };
				return q.x < n.position.x + d.w + 10 && q.x + ns.w + 10 > n.position.x && q.y < n.position.y + d.h + 10 && q.y + ns.h + 10 > n.position.y;
			});
		for (let i = 0; i < 30 && overlaps(p); i++) {
			p = horizontalMove ? { x: p.x, y: p.y + ns.h + 30 } : { x: p.x + ns.w + 30, y: p.y };
		}
		return { x: Math.round(p.x), y: Math.round(p.y) };
	};

	const manual = model.layout === "manual";

	const ctx: EditorContextValue = {
		readOnly,
		editingId,
		editingEdge,
		singleSelected: sel.nodes.length === 1 && sel.edges.length === 0,
		startEdit: (id) => startEditing(id),
		cancelEdit: () => {
			setEditingId(null);
			setEditingEdge(null);
			wrapRef.current?.focus();
		},
		commitLabel: (id, label) => {
			setEditingId(null);
			const trimmed = label.replace(/\s+$/, "");
			commit(ops.setNodeLabel(model, id, trimmed === "" ? id : trimmed));
			wrapRef.current?.focus();
		},
		addFrom: (id: string, side: AddSide, pos: Position) => {
			const p = manual ? placeNear(id, pos, newLabel) : undefined;
			const r = ops.addConnectedNode(model, id, side, newLabel, p);
			commit(r.model);
			startEditing(r.id);
		},
		startEdgeEdit: (key) => {
			setEditingId(null);
			setEditingEdge(key);
		},
		commitEdgeLabel: (key, label) => {
			setEditingEdge(null);
			commit(ops.setEdgeLabel(model, key, label.trim()));
			wrapRef.current?.focus();
		},
		insertOnEdge: (key) => {
			const e = model.edges.find((x) => x.key === key);
			let p: Point | undefined;
			const pos = info.positions;
			if (manual && e && pos[e.from] && pos[e.to]) {
				p = { x: Math.round((pos[e.from].x + pos[e.to].x) / 2), y: Math.round((pos[e.from].y + pos[e.to].y) / 2) };
			}
			const r = ops.insertNodeOnEdge(model, key, newLabel, p);
			if (!r.id) return;
			commit(r.model);
			startEditing(r.id);
		},
		toggleCollapse: (id) => commit(ops.toggleCollapse(model, id)),
		openLink: (target, external) => props.onOpenLink?.(target, external),
		resolveImage: (target) => props.resolveImage?.(target) ?? null,
	};

	const viewCenter = (): Point => {
		const rect = wrapRef.current?.getBoundingClientRect();
		const s = rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : { x: 0, y: 0 };
		const fp = rf.screenToFlowPosition(s);
		return { x: Math.round(fp.x), y: Math.round(fp.y) };
	};

	const addStandalone = (screen?: { x: number; y: number }) => {
		let p: Point | undefined;
		if (manual) {
			const fp = screen ? rf.screenToFlowPosition(screen) : viewCenter();
			p = { x: Math.round(fp.x), y: Math.round(fp.y) };
		}
		const group = sel.groups.length === 1 ? sel.groups[0] : null;
		const r = ops.addNode(model, newLabel, p, group);
		commit(r.model);
		startEditing(r.id);
	};

	const deleteSelected = () => {
		if (sel.nodes.length === 0 && sel.edges.length === 0 && sel.groups.length === 0) return;
		let next = ops.deleteElements(model, sel.nodes, sel.edges);
		for (const g of sel.groups) next = ops.deleteGroup(next, g);
		commit(next);
	};

	const copySelected = () => {
		if (sel.nodes.length === 0) return false;
		clipboard = ops.copyElements(model, sel.nodes, currentPositions());
		return true;
	};

	const paste = (offset: Point = { x: 40, y: 40 }) => {
		if (!clipboard) return;
		let next = model;
		// 手動配置でない図に貼り付けた場合は自動配置のまま
		const r = ops.pasteElements(next, clipboard, offset);
		next = r.model;
		pendingSelect.current = r.ids;
		commit(next);
		// 連続貼り付けで重ならないよう、クリップボード内の座標をずらす
		clipboard = {
			...clipboard,
			positions: Object.fromEntries(Object.entries(clipboard.positions).map(([k, p]) => [k, { x: p.x + offset.x, y: p.y + offset.y }])),
		};
	};

	const duplicate = () => {
		if (!copySelected()) return;
		paste();
	};

	const groupSelected = () => {
		if (sel.nodes.length === 0) return;
		const r = ops.addGroup(model, lanesOn ? "新しいレーン" : "グループ", sel.nodes);
		pendingSelect.current = [`${GROUP_PREFIX}${r.id}`];
		commit(r.model);
	};

	const addLane = () => {
		const r = ops.addGroup(model, "新しいレーン", []);
		commit(r.model);
	};

	const gotoMatch = (delta: number) => {
		if (matches.length === 0) return;
		const i = (matchIdx + delta + matches.length) % matches.length;
		setMatchIdx(i);
		const id = matches[i];
		const n = model.nodes.find((x) => x.id === id);
		const p = info.positions[id];
		if (!n || !p) return;
		const s = sizeOf(model, n);
		rf.setCenter(p.x + s.w / 2, p.y + s.h / 2, { zoom: Math.max(rf.getZoom(), 1), duration: 200 });
		rf.setNodes((ns) => ns.map((x) => ({ ...x, selected: x.id === id })));
	};

	const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
		if (readOnly || isTextInput(e.target)) return;
		// 修飾キー単体は React Flow（document で監視）の複数選択・範囲選択に必要なので通す
		if (e.key === "Control" || e.key === "Meta" || e.key === "Shift" || e.key === "Alt") return;
		// ノートのエディタへキー入力を伝えない（意図しないノート編集の防止）
		e.stopPropagation();
		const mod = e.ctrlKey || e.metaKey;
		const k = e.key.toLowerCase();
		if (mod && k === "z") {
			e.preventDefault();
			if (e.shiftKey) redo();
			else undo();
		} else if (mod && k === "y") {
			e.preventDefault();
			redo();
		} else if (mod && k === "c") {
			if (copySelected()) e.preventDefault();
		} else if (mod && k === "x") {
			if (copySelected()) {
				e.preventDefault();
				deleteSelected();
			}
		} else if (mod && k === "v") {
			e.preventDefault();
			paste();
		} else if (mod && k === "d") {
			e.preventDefault();
			duplicate();
		} else if (mod && k === "a") {
			e.preventDefault();
			rf.setNodes((ns) => ns.map((n) => ({ ...n, selected: n.type === "flow" })));
		} else if (mod && k === "f") {
			e.preventDefault();
			wrapRef.current?.querySelector<HTMLInputElement>(".fd-search")?.focus();
		} else if (mod && k === "g") {
			e.preventDefault();
			groupSelected();
		} else if (e.key === "Delete" || e.key === "Backspace") {
			e.preventDefault();
			deleteSelected();
		} else if ((e.key === "F2" || e.key === "Enter") && ctx.singleSelected) {
			e.preventDefault();
			startEditing(sel.nodes[0]);
		} else if (e.key === "Escape") {
			rf.setNodes((ns) => ns.map((n) => ({ ...n, selected: false })));
			rf.setEdges((es) => es.map((x) => ({ ...x, selected: false })));
		}
	};

	const onDoubleClick = (e: MouseEvent<HTMLDivElement>) => {
		if (readOnly) return;
		const t = e.target as HTMLElement;
		if (t.classList.contains("react-flow__pane")) addStandalone({ x: e.clientX, y: e.clientY });
	};

	const save = async () => {
		if (!props.onSave) return;
		setSaving(true);
		try {
			await props.onSave(model);
		} finally {
			setSaving(false);
		}
	};

	const hasSelection = sel.nodes.length + sel.edges.length + sel.groups.length > 0;
	const ic = props.icon;

	let toolbar: ReactNode = null;
	if (!readOnly) {
		toolbar = (
			<div className="fd-toolbar nodrag nopan" onDoubleClick={(e) => e.stopPropagation()}>
				<ToolButton icon="save" label="保存" text="保存" cta onClick={save} disabled={saving} iconFn={ic} />
				<ToolButton icon="x" label="キャンセル（変更を破棄）" text="キャンセル" onClick={() => props.onCancel?.()} iconFn={ic} />
				<span className="fd-sep" />
				<ToolButton icon="undo-2" label="元に戻す (Ctrl+Z)" onClick={undo} disabled={hist.past.length === 0} iconFn={ic} />
				<ToolButton icon="redo-2" label="やり直す (Ctrl+Shift+Z)" onClick={redo} disabled={hist.future.length === 0} iconFn={ic} />
				<span className="fd-sep" />
				<ToolButton icon="square-plus" label="ノードを追加" onClick={() => addStandalone()} iconFn={ic} />
				<ToolButton icon="copy" label="複製 (Ctrl+D)" onClick={duplicate} disabled={sel.nodes.length === 0} iconFn={ic} />
				<ToolButton icon="group" label={lanesOn ? "選択ノードで新しいレーンを作成 (Ctrl+G)" : "グループ化 (Ctrl+G)"} onClick={groupSelected} disabled={sel.nodes.length === 0} iconFn={ic} />
				{lanesOn ? <ToolButton icon="rows-3" label="空のレーンを追加" onClick={addLane} iconFn={ic} /> : null}
				<ToolButton icon="trash-2" label="選択を削除 (Delete)" onClick={deleteSelected} disabled={!hasSelection} iconFn={ic} />
				<span className="fd-sep" />
				<ToolButton
					icon="layout-grid"
					label="自動整列（手動配置を破棄）"
					onClick={() => {
						commit(ops.setAutoLayout(model));
						fit();
					}}
					iconFn={ic}
				/>
				<select
					className="fd-select dropdown"
					title="方向"
					aria-label="方向"
					value={model.direction}
					onChange={(e) => {
						commit(ops.setDirection(model, e.target.value as Direction));
						fit();
					}}
				>
					<option value="LR">左→右</option>
					<option value="RL">右→左</option>
					<option value="TB">上→下</option>
					<option value="BT">下→上</option>
				</select>
				<select
					className="fd-select dropdown"
					title="接続線の経路（カスタム表示）"
					aria-label="接続線の経路"
					value={model.view.edgeRouting}
					onChange={(e) => commit(ops.setEdgeRouting(model, e.target.value as EdgeRouting))}
				>
					<option value="bezier">曲線</option>
					<option value="step">直角</option>
					<option value="straight">直線</option>
				</select>
				<select
					className="fd-select dropdown"
					title="スイムレーン（最上位のグループをレーンとして表示）。ノードのレーンは、ノードを別のレーンへドラッグするか、プロパティの「レーン」で変更できます"
					aria-label="スイムレーン"
					value={model.view.lanes}
					onChange={(e) => {
						commit(ops.setLanes(model, e.target.value as LaneMode));
						fit();
					}}
				>
					<option value="none">レーンなし</option>
					<option value="vertical">縦レーン</option>
					<option value="horizontal">横レーン</option>
				</select>
				<ToolButton icon="list-ordered" label="階層番号を表示" active={model.view.numbering} onClick={() => commit(ops.setNumbering(model, !model.view.numbering))} iconFn={ic} />
				<select
					className="fd-select dropdown"
					title="テーマ（カスタム表示・GUI 編集での図の配色）"
					aria-label="テーマ"
					value={model.view.theme ?? ""}
					onChange={(e) => commit(ops.setTheme(model, isThemeId(e.target.value) ? e.target.value : null))}
				>
					<option value="">{`テーマ: 既定（${THEME_LABELS[props.defaultTheme ?? "default"].label}）`}</option>
					{THEMES.map((t) => (
						<option key={t} value={t} title={THEME_LABELS[t].description}>
							{`テーマ: ${THEME_LABELS[t].label}`}
						</option>
					))}
				</select>
				<span className="fd-sep" />
				<input
					className="fd-search"
					type="search"
					placeholder="検索"
					aria-label="ノードを検索 (Ctrl+F)"
					title="ノードを検索 (Ctrl+F)。Enter で次へ"
					value={query}
					onChange={(e) => {
						setQuery(e.target.value);
						setMatchIdx(-1);
					}}
					onKeyDown={(e) => {
						e.stopPropagation();
						if (e.key === "Enter" && !e.nativeEvent.isComposing) gotoMatch(e.shiftKey ? -1 : 1);
						if (e.key === "Escape") setQuery("");
					}}
				/>
				{query ? <span className="fd-status">{matches.length ? `${Math.max(matchIdx, 0) + 1}/${matches.length}` : "0 件"}</span> : null}
				<span className="fd-sep" />
				<ToolButton icon="scan" label="全体表示" onClick={() => rf.fitView({ padding: 0.15, duration: 150 })} iconFn={ic} />
				<ToolButton icon="panel-right" label="プロパティを表示" active={panelOpen} onClick={() => setPanelOpen(!panelOpen)} iconFn={ic} />
				{props.onToggleFullscreen ? <ToolButton icon="maximize-2" label="全画面表示の切り替え" onClick={props.onToggleFullscreen} iconFn={ic} /> : null}
				<span className="fd-status fd-dirty">{dirty ? "未保存の変更あり" : ""}</span>
			</div>
		);
	}

	const categoriesUsed = useMemo(() => {
		const used = new Set(model.nodes.flatMap((n) => n.classes).filter((c) => CATEGORY_BY_CLASS[c]));
		return [...used].map((c) => CATEGORY_BY_CLASS[c]);
	}, [model]);

	return (
		<EditorContext.Provider value={ctx}>
			<div
				ref={wrapRef}
				className={`fd-editor fd-theme-${model.view.theme ?? props.defaultTheme ?? "default"}${readOnly ? " is-readonly" : " is-editing"}`}
				tabIndex={readOnly ? -1 : 0}
				onKeyDown={onKeyDown}
				onDoubleClick={onDoubleClick}
			>
				{toolbar}
				<div className="fd-canvas">
					<ReactFlow
						id={flowId}
						nodes={nodes}
						edges={edges}
						nodeTypes={nodeTypes}
						edgeTypes={edgeTypes}
						onNodesChange={onNodesChange}
						onEdgesChange={onEdgesChange}
						onNodeDragStart={onNodeDragStart}
						onNodeDrag={onNodeDrag}
						onNodeDragStop={onNodeDragStop}
						onConnect={(c: Connection) => c.source && c.target && commit(ops.addEdge(model, c.source, c.target))}
						onReconnect={(old: Edge, c: Connection) => c.source && c.target && commit(ops.reconnectEdge(model, old.id, c.source, c.target))}
						onSelectionChange={onSelectionChange}
						colorMode={props.colorMode}
						connectionMode={ConnectionMode.Loose}
						nodesDraggable={!readOnly}
						nodesConnectable={!readOnly}
						elementsSelectable={!readOnly}
						edgesReconnectable={!readOnly}
						deleteKeyCode={null}
						selectionKeyCode="Shift"
						multiSelectionKeyCode={["Meta", "Control"]}
						zoomOnDoubleClick={false}
						zoomOnScroll={!readOnly}
						preventScrolling={!readOnly}
						minZoom={0.1}
						maxZoom={3}
						proOptions={{ hideAttribution: true }}
						// 選択したレーン・グループ枠が前面に出てノードや接続線を隠さないようにする
						elevateNodesOnSelect={false}
						fitView
					>
						{readOnly ? null : <Background gap={20} size={1} />}
					</ReactFlow>
					{!readOnly && panelOpen && hasSelection ? <PropertiesPanel model={model} sel={sel} commit={commit} onMoveToLane={(ids, lane) => commit(moveToLane(model, ids, lane))} onClose={() => setPanelOpen(false)} /> : null}
					{categoriesUsed.length ? (
						<div className="fd-legend" aria-label="凡例">
							{categoriesUsed.map((c) => (
								<span key={c.cls} className="fd-legend-item">
									<span className="fd-legend-swatch" style={{ background: lookOf(model.classDefs[c.cls] ?? c.def).fill ?? "transparent", borderColor: lookOf(model.classDefs[c.cls] ?? c.def).stroke }} />
									{c.label}
								</span>
							))}
						</div>
					) : null}
				</div>
			</div>
		</EditorContext.Provider>
	);
}

export function FlowEditor(props: FlowEditorProps) {
	return (
		<ReactFlowProvider>
			<Inner {...props} />
		</ReactFlowProvider>
	);
}
