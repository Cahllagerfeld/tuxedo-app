import type { Html } from "effect/ui/html";
import { ScrollArea, VirtualList } from "effect/ui/kit";
import { FileText } from "lucide";

import type { TodoItem } from "@tuxedo/contracts/todo";

import { InlineEditor } from "../editor/Editor";
import { Icon } from "../shell/icon";
import { scrollbarThumb, scrollbarTrack, scrollContent } from "../shell/scroll";
import { isDeferred } from "../todoMetadata";
import type { ReaderProjection } from "./projection";
import {
	EDITOR_SLOT,
	LIST_EXTERNAL,
	LIST_ROWS,
	LIST_VIEWPORT,
	ReturnRowFocus,
	ROW_HEIGHT,
	RowNavigation,
} from "./rowNavigation";
import { placeLabel, type ReaderOptions, type ReaderState } from "./state";
import { TodoRow, type RowActions } from "./TodoRow";

const EDITOR_HEIGHT = 64;

let editedSizes: { count: number; editing: number; sizes: readonly number[] } | null = null;

function sizesWith(count: number, editing: number) {
	if (editedSizes?.count !== count || editedSizes.editing !== editing) {
		const sizes = Array<number>(count).fill(ROW_HEIGHT);
		sizes[editing] = EDITOR_HEIGHT;
		editedSizes = { count, editing, sizes };
	}
	return editedSizes.sizes;
}

const Empty = <M>(h: Html.H<M>, title: string, description: string, icon = true) =>
	h.section
		.class(
			"flex min-h-0 w-full min-w-0 flex-1 flex-col items-center justify-center gap-4 p-12 text-center text-balance"
		)
		.attr("aria-label", title)
		.children(
			icon &&
				h.div
					.class(
						"flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground"
					)
					.children(Icon(h, FileText, "size-6")),
			h.div
				.class("flex max-w-sm flex-col items-center gap-2")
				.children(
					h.h2.class("text-lg font-medium tracking-tight").children(title),
					h.p.class("text-sm/relaxed text-muted-foreground").children(description)
				)
		);

// Keyed by raw line, so a changed line rebuilds its row and ends any press begun on it.
function rowKeys(visible: readonly TodoItem[]) {
	const counts = new Map<string, number>();
	for (const { raw } of visible) counts.set(raw, (counts.get(raw) ?? 0) + 1);
	return visible.map((item) =>
		counts.get(item.raw)! > 1 ? `${item.line_number}:${item.raw}` : `=${item.raw}`
	);
}

const emptyState = <M>(h: Html.H<M>, reader: ReaderProjection, state: ReaderState) => {
	if (reader.counts.total === 0)
		return Empty(h, "No valid Todo items", "This Todo file did not contain any parsed Todo items.");
	const { place } = state;
	if (!reader.narrowed && place._tag !== "View") {
		const name = place._tag === "BuiltIn" ? place.name : null;
		if (name === "today")
			return Empty(
				h,
				"Nothing left for today",
				"Items appear here when they are due or their Show from date arrives.",
				false
			);
		if (name === "completed")
			return Empty(h, "Nothing completed yet", "Completed Todo items appear here.", false);
		const { hiddenDeferred } = reader;
		return Empty(
			h,
			name === "upcoming"
				? "Nothing upcoming"
				: name === "open"
					? "Nothing open"
					: `Nothing open in ${placeLabel(place)}`,
			hiddenDeferred > 0
				? `${hiddenDeferred} deferred Todo ${hiddenDeferred === 1 ? "item is" : "items are"} hidden by this Workspace's Show deferred preference.`
				: name === "upcoming"
					? "Open items with a Due date after today appear here."
					: "Finished items are in Completed.",
			false
		);
	}
	return Empty(
		h,
		"No matching Todo items",
		reader.hiddenDeferred > 0
			? `${reader.hiddenDeferred} deferred Todo ${reader.hiddenDeferred === 1 ? "item matches" : "items match"} but ${reader.hiddenDeferred === 1 ? "is" : "are"} hidden. Change the search, filters or Show deferred.`
			: "No Todo items match the current search and filters."
	);
};

// Stays mounted when empty, so focus leaving with the last row lands on the List, not the page.
export const TodoList = <M>(
	h: Html.H<M>,
	reader: ReaderProjection,
	{ state, today, external, editor }: ReaderOptions<M>,
	actions: (item: TodoItem, index: number) => RowActions<M>,
	editing: number
) => {
	const items = reader.visible;
	const empty = items.length === 0 && emptyState(h, reader, state);
	const keys = rowKeys(items);
	const rows = items.map((todo) => `${todo.line_number} ${todo.raw}`).join("\n");
	const dataset = `${reader.workspace.id}:${reader.path}`;
	return VirtualList(h, {
		props: {
			// By count, not keys: with keys the List follows its top row to a new index, and when it cannot
			// scroll that far, VirtualList never corrects its rendered range and leaves blank rows.
			count: items.length,
			itemSize: ROW_HEIGHT,
			measure: false,
			initialCount: 40,
			dataset,
			scrollContainer: "nearest",
			...(editing < 0 ? {} : { sizes: sizesWith(items.length, editing) }),
		},
		// The ScrollArea's viewport scrolls the List, and draws the scrollbar in place of the native one.
		view: (list) =>
			ScrollArea(h, {
				view: (area) =>
					area.root(h.div.key(dataset).class("flex min-h-0 min-w-0 flex-1 flex-col")).children(
						area
							.viewport(
								h.div
									.class(
										"min-h-0 min-w-0 flex-1 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
									)
									.attrs({
										"aria-label": "Todo items",
										[LIST_VIEWPORT]: "",
										[LIST_ROWS]: rows,
										[LIST_EXTERNAL]: `${external}`,
									})
									.onMount(RowNavigation({}))
							)
							.children(
								area
									.content(
										h.div.class(scrollContent, "relative", empty && "flex min-h-full flex-col")
									)
									.children(
										list.list(h.ul.class("w-full")).children(
											list.items.map((index) => {
												const todo = items[index];
												const item = list.item({
													element: h.li
														.key(keys[index])
														.attrs({ "data-line": `${todo.line_number}`, "data-raw": todo.raw }),
													index,
												});
												if (index === editing)
													return item
														.class("border-b border-border/50 bg-muted/40")
														.attrs({ [EDITOR_SLOT]: "", "aria-hidden": "true" });
												const row = actions(todo, index);
												return item
													.class(
														"flex w-full items-center border-b border-border/50 transition-colors hover:bg-muted/50 has-[:focus-visible]:bg-muted/50",
														isDeferred(todo, today) &&
															"bg-amber-500/5 inset-shadow-[3px_0_0_var(--color-amber-500)]",
														(row.detailsOpen || row.selection?.selected) && "bg-muted/60"
													)
													.children(TodoRow(h, `${dataset}\n${keys[index]}`, todo, today, row));
											})
										),
										// Outside the virtual rows, so scrolling never unmounts or duplicates the draft's field.
										editing >= 0 &&
											h.div
												.key("inline-editor")
												.class("absolute inset-x-0 flex")
												.style({ top: `${editing * ROW_HEIGHT}px`, height: `${EDITOR_HEIGHT}px` })
												.onMount(
													ReturnRowFocus({
														line: items[editing].line_number,
														raw: items[editing].raw,
													})
												)
												.children(InlineEditor(h, editor, items[editing].line_number)),
										empty
									)
							),
						area.scrollbar({
							element: h.div.class(scrollbarTrack),
							thumb: h.div.class(scrollbarThumb),
						})
					),
			}),
	});
};
