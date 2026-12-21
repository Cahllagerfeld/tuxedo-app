import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html, HtmlKeyboard } from "effect/ui/html";
import { Input, Menu } from "effect/ui/kit";
import { ArrowDownUp, Check, Clock, ListChecks, Search, X } from "lucide";

import type { TodoSortOrder } from "@tuxedo/contracts";

import { Icon } from "../shell/icon";
import { dueLabels } from "../todoMetadata";
import type { ReaderProjection } from "./projection";
import { statuses } from "./Sidebar";
import { ReaderAction, type ReaderOptions } from "./state";
import { chip, iconButton, input, pressed, smallButton } from "./styles";

export const searchRef = Html.ref("TodoSearch", "input");

const SortOrder = Schema.Literals(["file", "due"]);
const sortLabels: Record<TodoSortOrder, string> = { file: "File order", due: "Due date" };

// `today` is a calendar day: as midnight UTC it keeps its day in every time zone.
const longDay = new Intl.DateTimeFormat("en-GB", {
	weekday: "short",
	day: "numeric",
	month: "long",
	timeZone: "UTC",
});

// Lets a disabled button still show the title that says why.
const explained = "disabled:pointer-events-auto! disabled:bg-transparent!";

const SortMenuMessage = UiSchema.TaggedEnum({
	RequestedOpen: {},
	RequestedClose: {},
	Picked: { value: Schema.String },
});
const SortMenuEvents = UiSchema.TaggedEnum({ Chose: { order: SortOrder } });

const SortMenu = Html.component({
	name: "SortMenu",
	props: Schema.Struct({ order: SortOrder, fixed: Schema.Boolean, disabled: Schema.Boolean }),
	model: Schema.Struct({ open: Schema.Boolean }),
	message: SortMenuMessage,
	events: SortMenuEvents,
	restore: false,
}).make({
	init: () => ({ open: false }),
	update: {
		RequestedOpen: ($) => $.evolve({ open: true }),
		RequestedClose: ($) => $.evolve({ open: false }),
		Picked: ($, { value }) => {
			const closed = $.evolve({ open: false });
			return (value === "file" || value === "due") && value !== $.props.order
				? closed.emit(SortMenuEvents.Chose({ order: value }))
				: closed;
		},
	},
	view: (h, model) =>
		Menu(h, {
			props: {
				open: model.open,
				disabled: h.props.disabled || h.props.fixed,
				align: "end",
				items: SortOrder.literals.map((order) => ({
					value: order,
					label: sortLabels[order],
					checked: order === h.props.order,
				})),
			},
			onEmit: {
				RequestedOpen: () => SortMenuMessage.RequestedOpen(),
				RequestedClose: () => SortMenuMessage.RequestedClose(),
				Picked: ({ value }) => SortMenuMessage.Picked({ value }),
				Highlighted: () => undefined,
				RequestedQuery: () => undefined,
				Settled: () => undefined,
			},
			view: (menu) =>
				h.div.class("contents").children(
					menu
						.trigger({ element: h.button.class(iconButton, h.props.fixed && explained) })
						.attrs({
							"aria-label": "Sort Todo items",
							title: h.props.fixed
								? "Today has a fixed order: overdue, due today, then the rest"
								: `Sort: ${sortLabels[h.props.order]}`,
						})
						.children(Icon(h, ArrowDownUp)),
					menu.positioner(h.div.class("z-50 m-0 border-0 bg-transparent p-0")).children(
						menu
							.popup(
								h.div.class(
									"min-w-36 rounded-lg border border-border bg-card p-1 text-sm text-card-foreground shadow-md outline-none"
								)
							)
							.children(
								menu.radioGroup(h.div.attr("aria-label", "Sort Todo items")).children(
									SortOrder.literals.map((order) =>
										menu
											.radioItem({
												element: h.div.class(
													"flex h-8 cursor-default items-center gap-2 rounded-md px-2 outline-none data-highlighted:bg-muted"
												),
												value: order,
											})
											.children(
												h.span
													.class("flex size-4 items-center justify-center")
													.children(
														menu
															.radioItemIndicator({ element: h.span, value: order })
															?.children(Icon(h, Check, "size-3.5"))
													),
												sortLabels[order]
											)
									)
								)
							)
					)
				),
		}),
});

const SearchField = <M>(h: Html.H<M>, reader: ReaderProjection, options: ReaderOptions<M>) => {
	const search = options.state.filters.search;
	return h.div.class("relative w-56 min-w-24 shrink").children(
		h.span
			.class("pointer-events-none absolute top-2 left-2.5 text-muted-foreground")
			.children(Icon(h, Search, "size-4")),
		Input(h, {
			element: h.input.ref(searchRef),
			props: { value: search },
			onUpdate: ({ value }) => options.change(ReaderAction.UpdatedSearch({ search: value })),
		})
			.class(input, "pr-8 pl-8")
			.attrs({
				type: "search",
				"aria-label": "Search Todo items",
				placeholder: "Search…",
			})
			.on(
				"keydown",
				HtmlKeyboard.shortcuts([
					{
						key: "Escape",
						whileTyping: true,
						message: options.change(ReaderAction.ClearedFilter({ filter: "search" })),
					},
				])
			),
		reader.filters.search !== "" &&
			h.button
				.class(iconButton, "absolute top-1 right-1 size-6")
				.attrs({ type: "button", "aria-label": "Clear search" })
				.on("click", options.change(ReaderAction.ClearedFilter({ filter: "search" })))
				.children(Icon(h, X, "size-3"))
	);
};

export const Toolbar = <M>(h: Html.H<M>, reader: ReaderProjection, options: ReaderOptions<M>) => {
	const { selecting } = options.state;
	const count = reader.visible.length;
	const items = count === 1 ? "item" : "items";
	const { status } = reader.filters;
	const today = status === "today";
	return h.div
		.class("flex h-(--list-header-height) shrink-0 items-center gap-3 border-b border-border px-4")
		.children(
			h.div.class("min-w-0 shrink-[2]").children(
				h.p
					.class("truncate text-sm font-medium")
					.attr("aria-live", "polite")
					.children(
						selecting
							? `${reader.selected.length} selected`
							: statuses.find((view) => view.status === status)?.label
					),
				h.p
					.class("truncate text-xs text-muted-foreground")
					.attr("aria-label", "Filtered result count")
					.children(
						today
							? `${longDay.format(new Date(`${options.today}T00:00:00Z`))} · ${count} ${items}`
							: `${count} matching ${items}`,
						reader.hiddenDeferred > 0 && ` · ${reader.hiddenDeferred} deferred hidden`
					)
			),
			h.div.class("ml-auto flex min-w-0 items-center justify-end gap-1").children(
				SearchField(h, reader, options),
				selecting
					? h.button
							.key("stop-selecting")
							.class(iconButton)
							.attrs({
								type: "button",
								"aria-label": "Exit selection mode",
								title: "Exit selection mode (Esc)",
							})
							.on("click", options.change(ReaderAction.StoppedSelecting()))
							.children(Icon(h, X))
					: h.button
							.key("start-selecting")
							.class(iconButton)
							.attrs({ type: "button", "aria-label": "Select items", title: "Select items" })
							.on("click", options.change(ReaderAction.StartedSelecting()))
							.children(Icon(h, ListChecks)),
				h.button
					.class(iconButton, pressed, "relative", today && explained)
					.attrs({
						type: "button",
						"aria-label": "Show deferred",
						"aria-pressed": `${reader.showDeferred}`,
						title: today
							? "Today never shows deferred items"
							: `${reader.showDeferred ? "Hide" : "Show"} deferred (${reader.deferredCount})`,
					})
					.disabled(!options.canWrite || today || status === "completed")
					.on("click", options.showDeferred(!reader.showDeferred))
					.children(
						Icon(h, Clock),
						!today &&
							reader.deferredCount > 0 &&
							h.span
								.class(
									"absolute -top-1 -right-1 rounded-full bg-muted px-1 text-[10px] leading-4 text-muted-foreground tabular-nums"
								)
								.attr("aria-hidden", "true")
								.children(String(reader.deferredCount))
					),
				SortMenu(h, {
					props: { order: reader.sortOrder, fixed: today, disabled: !options.canWrite },
					onEmit: { Chose: ({ order }) => options.sort(order) },
				})
			)
		);
};

export const ActiveFilters = <M>(
	h: Html.H<M>,
	reader: ReaderProjection,
	options: ReaderOptions<M>
) => {
	const { filters } = reader;
	const chips = [
		{ filter: "due", label: "Due", text: filters.due === null ? null : dueLabels[filters.due] },
		{ filter: "project", label: "Project", text: filters.project && `+${filters.project}` },
		{ filter: "context", label: "Context", text: filters.context && `@${filters.context}` },
		{ filter: "priority", label: "Priority", text: filters.priority && `(${filters.priority})` },
	] as const;
	const active = chips.filter((item) => item.text !== null);
	if (active.length === 0) return null;
	return h.div
		.class("flex min-w-0 shrink-0 flex-wrap items-center gap-2 border-b border-border px-4 py-2")
		.attr("aria-label", "Active filters")
		.children(
			h.span.class("text-xs text-muted-foreground").children("Matching all"),
			active.map((item) =>
				h.button
					.key(item.filter)
					.class(chip)
					.attrs({
						type: "button",
						"aria-label": `Clear ${item.label} ${item.text}`,
						title: item.text!,
					})
					.on("click", options.change(ReaderAction.ClearedFilter({ filter: item.filter })))
					.children(h.span.class("min-w-0 truncate").children(item.text), Icon(h, X, "size-3"))
			),
			h.button
				.class(smallButton, "ml-auto text-muted-foreground")
				.attr("type", "button")
				.on("click", options.change(ReaderAction.ClearedFilters()))
				.children("Clear filters")
		);
};
