import { HtmlKeyboard, type Html } from "effect/ui/html";
import { Details } from "./Details";
import type { ReaderProjection } from "./projection";
import { SaveViewDialog } from "./SaveViewDialog";
import { ReaderAction, targetOf, type ReaderOptions } from "./state";
import { TodoList } from "./TodoList";
import { ActiveFilters, Toolbar } from "./Toolbar";

export { ReaderSidebar } from "./Sidebar";
export type { ReaderOptions } from "./state";
export { searchRef } from "./Toolbar";

export const ReaderContent = <M>(
	h: Html.H<M>,
	reader: ReaderProjection,
	options: ReaderOptions<M>
) => {
	const { state } = options;
	const selected = new Set(reader.selected);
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
			h.div.class("flex min-h-0 min-w-0 flex-1 overflow-hidden").children(
				TodoList(h, reader, options.today, (item) => {
					const target = targetOf(item);
					return {
						toggle: options.canWrite ? options.toggleCompletion(item) : null,
						details: options.change(ReaderAction.OpenedDetails({ target })),
						detailsOpen: reader.details === item,
						selection: state.selecting
							? {
									selected: selected.has(item),
									toggle: options.change(ReaderAction.ToggledSelected({ target })),
								}
							: null,
					};
				}),
				Details(h, reader, options)
			),
			SaveViewDialog(h, reader, options)
		);
};
