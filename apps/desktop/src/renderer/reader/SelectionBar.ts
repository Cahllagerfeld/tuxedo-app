import type { Html } from "effect/ui/html";
import { CircleCheck, RotateCcw, Trash } from "lucide";
import { EditorAction } from "../editor/state";
import { Icon } from "../shell/icon";
import type { ReaderProjection } from "./projection";
import { ReaderAction, targetOf, type ReaderOptions } from "./state";
import { outlineButton, smallButton } from "./styles";

const plural = (count: number) => (count === 1 ? "Todo item" : "Todo items");

export const SelectionBar = <M>(
	h: Html.H<M>,
	reader: ReaderProjection,
	options: ReaderOptions<M>
) => {
	if (!options.state.selecting) return null;
	const { editor } = options;
	const selected = reader.selected;
	const completed = selected.filter((item) => item.completed).length;
	const open = selected.length - completed;
	const blocked = !options.canWrite || editor.saving;
	const action = (
		key: string,
		icon: Parameters<typeof Icon>[1],
		label: string,
		count: number,
		message: M,
		className = ""
	) =>
		h.button
			.key(key)
			.class(outlineButton, className)
			.attrs({ type: "button", "aria-label": `${label} ${count} selected ${plural(count)}` })
			.disabled(blocked || count === 0)
			.on("click", message)
			.children(Icon(h, icon, "size-3.5"), `${label} ${count}`);
	return h.div
		.class("flex min-w-0 shrink-0 flex-wrap items-center gap-2 border-b border-border px-4 py-1.5")
		.attrs({ role: "toolbar", "aria-label": "Selected Todo items" })
		.children(
			action(
				"complete",
				CircleCheck,
				"Complete",
				open,
				editor.send(EditorAction.SetSelectionCompletion({ completed: true }))
			),
			action(
				"reopen",
				RotateCcw,
				"Reopen",
				completed,
				editor.send(EditorAction.SetSelectionCompletion({ completed: false }))
			),
			action(
				"delete",
				Trash,
				"Delete",
				selected.length,
				options.change(ReaderAction.RequestedDelete({ request: "selection" })),
				"text-destructive hover:text-destructive"
			),
			h.div.class("ml-auto flex items-center gap-1").children(
				h.button
					.class(smallButton)
					.attr("type", "button")
					.disabled(reader.visible.length === 0)
					.on(
						"click",
						options.change(ReaderAction.SelectedAll({ targets: reader.visible.map(targetOf) }))
					)
					.children("Select all"),
				h.button
					.class(smallButton)
					.attr("type", "button")
					.disabled(selected.length === 0)
					.on("click", options.change(ReaderAction.ClearedSelection()))
					.children("Clear")
			)
		);
};
