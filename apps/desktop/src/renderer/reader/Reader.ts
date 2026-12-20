import type { TodoItem } from "@tuxedo/contracts/todo";
import { HtmlKeyboard, type Html } from "effect/ui/html";
import { DetachedDraft, PinnedEditor, QuickAdd } from "../editor/Editor";
import { EditorAction } from "../editor/state";
import { DeleteDialog } from "./DeleteDialog";
import { Details } from "./Details";
import type { ReaderProjection } from "./projection";
import { SaveViewDialog } from "./SaveViewDialog";
import { SelectionBar } from "./SelectionBar";
import { ReaderAction, sameTarget, targetOf, type ReaderOptions } from "./state";
import type { RowActions } from "./TodoRow";
import { TodoList } from "./TodoList";
import { ActiveFilters, Toolbar } from "./Toolbar";

export { ReaderSidebar } from "./Sidebar";
export type { ReaderOptions } from "./state";
export { searchRef } from "./Toolbar";

const rowActions = <M>(reader: ReaderProjection, options: ReaderOptions<M>) => {
	const { state, editor, canWrite } = options;
	const selected = new Set(reader.selected);
	const last = reader.visible.length - 1;
	const movable = canWrite && reader.sortOrder === "file";
	return (item: TodoItem, index: number): RowActions<M> => {
		const target = targetOf(item);
		const move = (direction: "up" | "down") =>
			editor.send(EditorAction.Moved({ target, direction }));
		return {
			toggle: canWrite ? options.toggleCompletion(item) : null,
			edit:
				state.selecting || editor.saving ? null : editor.send(EditorAction.StartedEdit({ target })),
			remove: canWrite ? options.change(ReaderAction.RequestedDelete({ request: target })) : null,
			moveUp: movable && index > 0 ? move("up") : null,
			moveDown: movable && index < last ? move("down") : null,
			details: options.change(ReaderAction.OpenedDetails({ target })),
			detailsOpen: reader.details === item,
			selection: state.selecting
				? {
						selected: selected.has(item),
						toggle: options.change(ReaderAction.ToggledSelected({ target })),
					}
				: null,
		};
	};
};

const editingIndex = (reader: ReaderProjection, options: ReaderOptions<unknown>) => {
	const target = options.editor.draft?.target;
	return target == null || options.editor.draft?.detached
		? -1
		: reader.visible.findIndex((item) => sameTarget(target, targetOf(item)));
};

const Composer = <M>(h: Html.H<M>, options: ReaderOptions<M>, editing: number) => {
	const { editor } = options;
	const draft = editor.draft;
	if (draft?.detached) return DetachedDraft(h, editor);
	if (draft?.target == null) return QuickAdd(h, editor);
	return editing < 0 && PinnedEditor(h, editor, draft.target.line);
};

export const ReaderContent = <M>(
	h: Html.H<M>,
	reader: ReaderProjection,
	options: ReaderOptions<M>
) => {
	const { state } = options;
	const editing = editingIndex(reader, options);
	return h.div
		.class("flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden")
		.on(
			"keydown",
			HtmlKeyboard.shortcuts(
				state.selecting
					? [{ key: "Escape", message: options.change(ReaderAction.StoppedSelecting()) }]
					: []
			)
		)
		.children(
			Toolbar(h, reader, options),
			ActiveFilters(h, reader, options),
			SelectionBar(h, reader, options),
			h.div
				.class("flex min-h-0 min-w-0 flex-1 overflow-hidden")
				.children(
					h.div
						.class("flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden")
						.children(
							Composer(h, options, editing),
							TodoList(
								h,
								reader,
								options.today,
								rowActions(reader, options),
								options.editor,
								editing
							)
						),
					Details(h, reader, options)
				),
			SaveViewDialog(h, reader, options),
			DeleteDialog(h, reader, options)
		);
};
