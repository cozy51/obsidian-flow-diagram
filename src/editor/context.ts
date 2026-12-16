import { Position } from "@xyflow/react";
import { createContext } from "react";
import { AddSide } from "../flowchart/ops";

export interface EditorContextValue {
	readOnly: boolean;
	editingId: string | null;
	editingEdge: string | null;
	singleSelected: boolean;
	startEdit(id: string): void;
	cancelEdit(): void;
	commitLabel(id: string, label: string): void;
	addFrom(id: string, side: AddSide, pos: Position): void;
	startEdgeEdit(key: string): void;
	commitEdgeLabel(key: string, label: string): void;
	insertOnEdge(key: string): void;
	toggleCollapse(id: string): void;
	openLink(target: string, external: boolean): void;
	resolveImage(target: string): string | null;
}

const noop = () => undefined;

export const EditorContext = createContext<EditorContextValue>({
	readOnly: true,
	editingId: null,
	editingEdge: null,
	singleSelected: false,
	startEdit: noop,
	cancelEdit: noop,
	commitLabel: noop,
	addFrom: noop,
	startEdgeEdit: noop,
	commitEdgeLabel: noop,
	insertOnEdge: noop,
	toggleCollapse: noop,
	openLink: noop,
	resolveImage: () => null,
});
