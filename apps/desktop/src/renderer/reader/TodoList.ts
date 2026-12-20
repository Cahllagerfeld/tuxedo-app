import type { TodoItem } from "@tuxedo/contracts/todo";
import type { Html } from "effect/ui/html";
import { VirtualList } from "effect/ui/kit";
import { FileText } from "lucide";
import { isDeferred } from "#lib/modules/todo/domain/todo-threshold.ts";
import { Icon } from "../shell/icon";
import type { ReaderProjection } from "./projection";
import { TodoRow } from "./TodoRow";

const ROW_HEIGHT = 40;

const Empty = <M>(h: Html.H<M>, title: string, description: string) =>
	h.section
		.class(
			"flex min-h-0 w-full min-w-0 flex-1 flex-col items-center justify-center gap-4 p-12 text-center text-balance"
		)
		.attr("aria-label", title)
		.children(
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

/**
 * Keys a row by its raw line, so lines inserted or removed elsewhere move the
 * row without rebuilding it and the focus stays with the same Todo item. Any
 * change to the line itself, including our own completion, rebuilds the row,
 * so a pointer press begun on it cannot end on another item's checkbox.
 * VirtualList then moves the focus to the row now at its index, or to the
 * List when none is left. Identical lines also carry their line number, since
 * their text cannot tell them apart.
 */
function rowKeys(items: readonly { readonly raw: string }[], visible: readonly TodoItem[]) {
	const counts = new Map<string, number>();
	for (const { raw } of items) counts.set(raw, (counts.get(raw) ?? 0) + 1);
	return visible.map((item) =>
		counts.get(item.raw)! > 1 ? `${item.line_number}:${item.raw}` : `=${item.raw}`
	);
}

/**
 * The dense List. `toggle` is `null` while writes are blocked. It stays
 * mounted when no row is left, so a focused row that leaves it hands the
 * focus to the List and its empty state instead of the page.
 */
export const TodoList = <M>(
	h: Html.H<M>,
	reader: ReaderProjection,
	today: string,
	toggle: ((item: TodoItem) => M) | null
) => {
	const items = reader.visible;
	const empty =
		items.length > 0
			? null
			: reader.summary.counts.total === 0
				? Empty(h, "No valid Todo items", "This Todo file did not contain any parsed Todo items.")
				: Empty(
						h,
						"No Todo items to show",
						`${reader.hiddenDeferred} deferred Todo ${reader.hiddenDeferred === 1 ? "item is" : "items are"} hidden by this Workspace's Show deferred preference.`
					);
	const keys = rowKeys(reader.summary.items, items);
	return VirtualList(h, {
		props: {
			keys,
			itemSize: ROW_HEIGHT,
			measure: false,
			initialCount: 40,
			dataset: `${reader.workspace.id}:${reader.path}`,
		},
		view: (list) =>
			list
				.viewport(
					h.div.class(
						"min-h-0 min-w-0 flex-1 overflow-y-auto outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset",
						empty !== null && "flex flex-col"
					)
				)
				.attr("aria-label", "Todo items")
				.children(
					list.list(h.ul.class("w-full")).children(
						list.items.map((index) => {
							const todo = items[index]!;
							return list
								.item({ element: h.li.key(keys[index]!), index })
								.class(
									"flex w-full items-center border-b border-border/50 transition-colors hover:bg-muted/50 has-[:focus-visible]:bg-muted/50",
									isDeferred(todo, today) &&
										"bg-amber-500/5 inset-shadow-[3px_0_0_var(--color-amber-500)]"
								)
								.children(TodoRow(h, todo, today, toggle && toggle(todo)));
						})
					),
					empty
				),
	});
};
