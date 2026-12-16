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
import {
	addConnectedNode,
	addEdge,
	addNode,
	AddSide,
	deleteElements,
	insertNodeOnEdge,
	reconnectEdge,
	setAutoLayout,
	setDirection,
	setEdgeLabel,
	setManualPositions,
	setNodeLabel,
} from "../flowchart/ops";
import { Direction, FlowEdge, FlowModel, Point } from "../flowchart/types";
import { EditorContext, EditorContextValue } from "./context";
import { EdgeView, FlowRFEdge } from "./EdgeView";
import { autoLayout, nodeSize, subgraphBoxes } from "./layout";
import { FlowRFNode, NodeView } from "./NodeView";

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
	/** 編集状態（未保存の変更有無）の通知 */
	onDirtyChange?: (dirty: boolean) => void;
}

const nodeTypes = { flow: NodeView, groupbox: GroupBox };
const edgeTypes = { flow: EdgeView };
const NEW_LABEL = "ノード";

type GroupBoxNode = Node<{ title: string; w: number; h: number }, "groupbox">;

function GroupBox({ data }: { data: GroupBoxNode["data"] }) {
	return (
		<div className="fd-group" style={{ width: data.w, height: data.h }}>
			<div className="fd-group-title">{data.title}</div>
		</div>
	);
}

interface History {
	past: FlowModel[];
	present: FlowModel;
	future: FlowModel[];
}

function edgeStyle(e: FlowEdge): Pick<Edge, "style" | "markerEnd" | "markerStart"> {
	const style: Record<string, string | number> = {};
	if (e.line === "dotted") style.strokeDasharray = "5 4";
	if (e.line === "thick") style.strokeWidth = 3;
	if (e.line === "invisible") {
		style.strokeDasharray = "2 5";
		style.opacity = 0.35;
	}
	const marker = { type: MarkerType.ArrowClosed, width: 16, height: 16, color: "var(--fd-edge-color)" };
	return {
		style,
		markerEnd: e.end === "arrow" ? marker : undefined,
		markerStart: e.start === "arrow" ? { ...marker, orient: "auto-start-reverse" } : undefined,
	};
}

function isTextInput(t: EventTarget | null): boolean {
	return t instanceof HTMLElement && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
}

function ToolButton(props: { icon: string; label: string; onClick: () => void; disabled?: boolean; iconFn?: IconFn; text?: string; cta?: boolean }) {
	const ref = useRef<HTMLSpanElement>(null);
	useEffect(() => {
		if (props.iconFn && ref.current && !props.text) {
			ref.current.textContent = "";
			props.iconFn(ref.current, props.icon);
		}
	}, [props.icon, props.iconFn, props.text]);
	return (
		<button
			className={`fd-tool${props.cta ? " mod-cta" : ""}`}
			title={props.label}
			aria-label={props.label}
			disabled={props.disabled}
			onClick={props.onClick}
		>
			{props.text ? props.text : <span ref={ref} className="fd-tool-icon">{props.iconFn ? null : props.label}</span>}
		</button>
	);
}

function Inner(props: FlowEditorProps) {
	const { readOnly } = props;
	const rf = useReactFlow();
	const [hist, setHist] = useState<History>({ past: [], present: props.initial, future: [] });
	const model = hist.present;
	const [nodes, setNodes] = useState<Node[]>([]);
	const [edges, setEdges] = useState<Edge[]>([]);
	const [editingId, setEditingId] = useState<string | null>(null);
	const [editingEdge, setEditingEdge] = useState<string | null>(null);
	const [sel, setSel] = useState<{ nodes: string[]; edges: string[] }>({ nodes: [], edges: [] });
	const [saving, setSaving] = useState(false);
	const pendingSelect = useRef<string | null>(null);
	const nodesRef = useRef<Node[]>(nodes);
	nodesRef.current = nodes;
	const wrapRef = useRef<HTMLDivElement>(null);

	const commit = useCallback((next: FlowModel) => {
		setHist((h) => (next === h.present ? h : { past: [...h.past, h.present].slice(-200), present: next, future: [] }));
	}, []);
	const undo = useCallback(() => {
		setHist((h) => (h.past.length ? { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] } : h));
	}, []);
	const redo = useCallback(() => {
		setHist((h) => (h.future.length ? { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) } : h));
	}, []);

	const dirty = model !== props.initial;
	useEffect(() => props.onDirtyChange?.(dirty), [dirty]);

	/** 表示座標: 自動レイアウト、または保存済みの手動座標 */
	const positions = useMemo<Record<string, Point>>(() => {
		const auto = autoLayout(model);
		if (model.layout !== "manual") return auto;
		return { ...auto, ...model.positions };
	}, [model]);

	// モデル → React Flow のノード・接続線
	useEffect(() => {
		setNodes((prev) => {
			const selected = new Set(prev.filter((n) => n.selected).map((n) => n.id));
			if (pendingSelect.current) {
				selected.clear();
				selected.add(pendingSelect.current);
				pendingSelect.current = null;
			}
			const boxes = subgraphBoxes(model, positions);
			const groups: GroupBoxNode[] = model.subgraphs
				.filter((s) => boxes[s.id])
				.map((s) => ({
					id: `__sg__${s.id}`,
					type: "groupbox",
					position: { x: boxes[s.id].x, y: boxes[s.id].y },
					data: { title: s.title, w: boxes[s.id].w, h: boxes[s.id].h },
					selectable: false,
					draggable: false,
					connectable: false,
					focusable: false,
					zIndex: -1,
				}));
			const flows: FlowRFNode[] = model.nodes.map((n) => {
				const s = nodeSize(n);
				return {
					id: n.id,
					type: "flow",
					position: positions[n.id] ?? { x: 0, y: 0 },
					data: { label: n.label, shape: n.shape, w: s.w, h: s.h, direction: model.direction },
					width: s.w,
					height: s.h,
					selected: selected.has(n.id),
				};
			});
			return [...groups, ...flows];
		});
		setEdges((prev) => {
			const selected = new Set(prev.filter((e) => e.selected).map((e) => e.id));
			return model.edges.map(
				(e): FlowRFEdge => ({
					id: e.key,
					source: e.from,
					target: e.to,
					type: "flow",
					data: { label: e.label, line: e.line },
					selected: selected.has(e.key),
					...edgeStyle(e),
				}),
			);
		});
	}, [model, positions]);

	// 初回・外部要求時の全体表示
	useEffect(() => {
		const t = window.setTimeout(() => rf.fitView({ padding: 0.15, duration: 150 }), 30);
		return () => window.clearTimeout(t);
	}, [props.fitSignal]);

	const onNodesChange = useCallback((changes: NodeChange[]) => {
		setNodes((ns) => applyNodeChanges(changes.filter((c) => c.type !== "remove"), ns));
	}, []);
	const onEdgesChange = useCallback((changes: EdgeChange[]) => {
		setEdges((es) => applyEdgeChanges(changes.filter((c) => c.type !== "remove"), es));
	}, []);

	const onSelectionChange = useCallback(({ nodes: n, edges: e }: { nodes: Node[]; edges: Edge[] }) => {
		const next = { nodes: n.filter((x) => x.type === "flow").map((x) => x.id), edges: e.map((x) => x.id) };
		setSel((prev) =>
			prev.nodes.join("\0") === next.nodes.join("\0") && prev.edges.join("\0") === next.edges.join("\0") ? prev : next,
		);
	}, []);

	const currentPositions = (): Record<string, Point> => {
		const out: Record<string, Point> = {};
		for (const n of nodesRef.current) if (n.type === "flow") out[n.id] = { ...n.position };
		return out;
	};

	const onNodeDragStop = useCallback(() => {
		const cur = currentPositions();
		const moved = model.nodes.some((n) => {
			const a = cur[n.id];
			const b = positions[n.id];
			return a && b && (Math.round(a.x) !== Math.round(b.x) || Math.round(a.y) !== Math.round(b.y));
		});
		if (moved) commit(setManualPositions(model, cur));
	}, [model, positions, commit]);

	const startEditing = (id: string) => {
		pendingSelect.current = id;
		setEditingEdge(null);
		setEditingId(id);
	};

	/** 指定方向に重ならない位置を探す */
	const placeNear = (baseId: string, pos: Position, label: string): Point => {
		const base = nodesRef.current.find((n) => n.id === baseId);
		const bs = base?.data as { w: number; h: number } | undefined;
		const ns = nodeSize({ label, shape: "rect" });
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
			commit(setNodeLabel(model, id, trimmed === "" ? id : trimmed));
			wrapRef.current?.focus();
		},
		addFrom: (id: string, side: AddSide, pos: Position) => {
			const p = manual ? placeNear(id, pos, NEW_LABEL) : undefined;
			const r = addConnectedNode(model, id, side, NEW_LABEL, p);
			commit(r.model);
			startEditing(r.id);
		},
		startEdgeEdit: (key) => {
			setEditingId(null);
			setEditingEdge(key);
		},
		commitEdgeLabel: (key, label) => {
			setEditingEdge(null);
			commit(setEdgeLabel(model, key, label.trim()));
			wrapRef.current?.focus();
		},
		insertOnEdge: (key) => {
			const e = model.edges.find((x) => x.key === key);
			let p: Point | undefined;
			if (manual && e && positions[e.from] && positions[e.to]) {
				p = { x: Math.round((positions[e.from].x + positions[e.to].x) / 2), y: Math.round((positions[e.from].y + positions[e.to].y) / 2) };
			}
			const r = insertNodeOnEdge(model, key, NEW_LABEL, p);
			if (!r.id) return;
			commit(r.model);
			startEditing(r.id);
		},
	};

	const addStandalone = (screen?: { x: number; y: number }) => {
		let p: Point | undefined;
		if (manual) {
			const rect = wrapRef.current?.getBoundingClientRect();
			const s = screen ?? (rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : { x: 0, y: 0 });
			const fp = rf.screenToFlowPosition(s);
			p = { x: Math.round(fp.x), y: Math.round(fp.y) };
		}
		const r = addNode(model, NEW_LABEL, p);
		commit(r.model);
		startEditing(r.id);
	};

	const deleteSelected = () => {
		if (sel.nodes.length === 0 && sel.edges.length === 0) return;
		commit(deleteElements(model, sel.nodes, sel.edges));
	};

	const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
		if (readOnly || isTextInput(e.target)) return;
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

	let toolbar: ReactNode = null;
	if (!readOnly) {
		const ic = props.icon;
		toolbar = (
			<div className="fd-toolbar nodrag nopan" onDoubleClick={(e) => e.stopPropagation()}>
				<ToolButton icon="save" label="保存" text="保存" cta onClick={save} disabled={saving} iconFn={ic} />
				<ToolButton icon="x" label="キャンセル（変更を破棄）" text="キャンセル" onClick={() => props.onCancel?.()} iconFn={ic} />
				<span className="fd-sep" />
				<ToolButton icon="undo-2" label="元に戻す (Ctrl+Z)" onClick={undo} disabled={hist.past.length === 0} iconFn={ic} />
				<ToolButton icon="redo-2" label="やり直す (Ctrl+Shift+Z)" onClick={redo} disabled={hist.future.length === 0} iconFn={ic} />
				<span className="fd-sep" />
				<ToolButton icon="square-plus" label="ノードを追加" onClick={() => addStandalone()} iconFn={ic} />
				<ToolButton icon="trash-2" label="選択を削除 (Delete)" onClick={deleteSelected} disabled={sel.nodes.length + sel.edges.length === 0} iconFn={ic} />
				<span className="fd-sep" />
				<ToolButton
					icon="layout-grid"
					label="自動整列（手動配置を破棄）"
					onClick={() => {
						commit(setAutoLayout(model));
						window.setTimeout(() => rf.fitView({ padding: 0.15, duration: 150 }), 50);
					}}
					iconFn={ic}
				/>
				<select
					className="fd-direction dropdown"
					title="方向"
					aria-label="方向"
					value={model.direction}
					onChange={(e) => {
						commit(setDirection(model, e.target.value as Direction));
						window.setTimeout(() => rf.fitView({ padding: 0.15, duration: 150 }), 50);
					}}
				>
					<option value="LR">左→右</option>
					<option value="RL">右→左</option>
					<option value="TB">上→下</option>
					<option value="BT">下→上</option>
				</select>
				<span className="fd-sep" />
				<ToolButton icon="scan" label="全体表示" onClick={() => rf.fitView({ padding: 0.15, duration: 150 })} iconFn={ic} />
				{props.onToggleFullscreen ? <ToolButton icon="maximize-2" label="全画面表示の切り替え" onClick={props.onToggleFullscreen} iconFn={ic} /> : null}
				<span className="fd-status">{dirty ? "未保存の変更あり" : ""}</span>
			</div>
		);
	}

	return (
		<EditorContext.Provider value={ctx}>
			<div
				ref={wrapRef}
				className={`fd-editor${readOnly ? " is-readonly" : " is-editing"}`}
				tabIndex={readOnly ? -1 : 0}
				onKeyDown={onKeyDown}
				onDoubleClick={onDoubleClick}
			>
				{toolbar}
				<div className="fd-canvas">
					<ReactFlow
						nodes={nodes}
						edges={edges}
						nodeTypes={nodeTypes}
						edgeTypes={edgeTypes}
						onNodesChange={onNodesChange}
						onEdgesChange={onEdgesChange}
						onNodeDragStop={onNodeDragStop}
						onConnect={(c: Connection) => c.source && c.target && commit(addEdge(model, c.source, c.target))}
						onReconnect={(old: Edge, c: Connection) => c.source && c.target && commit(reconnectEdge(model, old.id, c.source, c.target))}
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
						minZoom={0.2}
						maxZoom={3}
						proOptions={{ hideAttribution: true }}
						fitView
					>
						{readOnly ? null : <Background gap={20} size={1} />}
					</ReactFlow>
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
