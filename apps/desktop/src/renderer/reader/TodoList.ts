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
 * Keys a row by its description and how many earlier items in the file share
 * it, not by line number or raw text. Completing, reopening and Undo change
 * the raw line but keep the row, so its checkbox keeps the focus. Lines
 * inserted or removed elsewhere move the row without rebuilding it, so the
 * focus stays with the same Todo item instead of whatever line now sits at
 * its position. When the focused item itself changes or leaves the List,
 * VirtualList moves the focus to the row now at its index or to the List.
 */
type RowIdentity = Pick<TodoItem, "line_number" | "description">;

function rowKeys(items: readonly RowIdentity[], visible: readonly RowIdentity[]) {
	const seen = new Map<string, number>();
	const byLine = new Map<number, string>();
	for (const item of items) {
		const occurrence = seen.get(item.description) ?? 0;
		seen.set(item.description, occurrence + 1);
		byLine.set(item.line_number, `${occurrence}:${item.description}`);
	}
	return visible.map((item) => byLine.get(item.line_number)!);
}

/** The dense List. `toggle` is `null` while writes are blocked. */
export const TodoList = <M>(
	h: Html.H<M>,
	reader: ReaderProjection,
	today: string,
	toggle: ((item: TodoItem) => M) | null
) => {
	const items = reader.visible;
	if (items.length === 0)
		return reader.summary.counts.total === 0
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
				.viewport(h.div.class("min-h-0 min-w-0 flex-1 overflow-y-auto outline-none"))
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
					)
				),
	});
};
