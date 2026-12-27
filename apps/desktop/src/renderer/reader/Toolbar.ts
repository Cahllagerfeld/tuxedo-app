import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html, HtmlKeyboard } from "effect/ui/html";
import { Input, Menu } from "effect/ui/kit";
import { ArrowDownUp, Check, Clock, ListChecks, Pin, Search, X } from "lucide";

import type { TodoSortOrder } from "@tuxedo/contracts";

import { Icon } from "../shell/icon";
import { dueLabels } from "../todoMetadata";
import { ReaderFilterMenu } from "./FilterMenu";
import type { ReaderProjection } from "./projection";
import { longDayOf } from "./ScheduleCalendar";
import { builtInLabels, placeFilters, placeLabel, ReaderAction, type ReaderOptions } from "./state";
import { chip, iconButton, input, pressed, smallButton } from "./styles";

export const searchRef = Html.ref("TodoSearch", "input");

const SortOrder = Schema.Literals(["file", "due"]);
const sortLabels: Record<TodoSortOrder, string> = { file: "File order", due: "Due date" };

// Lets a disabled button still show the title that says why.
const explained = "disabled:pointer-events-auto! disabled:bg-transparent!";

const fixedOrders = {
	today: "Today has a fixed order: overdue, due today, then the rest",
	upcoming: "Upcoming is always sorted by Due date",
};

const SortMenuMessage = UiSchema.TaggedEnum({
	RequestedOpen: {},
	RequestedClose: {},
	Picked: { value: Schema.String },
});
const SortMenuEvents = UiSchema.TaggedEnum({ Chose: { order: SortOrder } });

const SortMenu = Html.component({
	name: "SortMenu",
	props: Schema.Struct({
		order: Schema.Literals([...SortOrder.literals, "today", "upcoming"]),
		disabled: Schema.Boolean,
	}),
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
	view: (h, model) => {
		const { order } = h.props;
		const fixed = order === "today" || order === "upcoming" ? fixedOrders[order] : null;
		return Menu(h, {
			props: {
				open: model.open,
				disabled: h.props.disabled || fixed !== null,
				align: "end",
				items: SortOrder.literals.map((value) => ({
					value,
					label: sortLabels[value],
					checked: value === order,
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
						.trigger({
							element: h.button.class(iconButton, fixed !== null && explained),
						})
						.attrs({
							"aria-label": "Sort Todo items",
							title:
								order === "today" || order === "upcoming"
									? fixedOrders[order]
									: `Sort: ${sortLabels[order]}`,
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
									SortOrder.literals.map((value) =>
										menu
											.radioItem({
												element: h.div.class(
													"flex h-8 cursor-default items-center gap-2 rounded-md px-2 outline-none data-highlighted:bg-muted"
												),
												value,
											})
											.children(
												h.span
													.class("flex size-4 items-center justify-center")
													.children(
														menu
															.radioItemIndicator({ element: h.span, value })
															?.children(Icon(h, Check, "size-3.5"))
													),
												sortLabels[value]
											)
									)
								)
							)
					)
				),
		});
	},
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

const placeTitle = <M>({ state, views }: ReaderOptions<M>) => {
	const { place } = state;
	return place._tag === "View"
		? (views.find((view) => view.id === place.viewId)?.name ?? "Unpinned view")
		: placeLabel(place);
};

function placeSummary<M>(reader: ReaderProjection, { state, today }: ReaderOptions<M>) {
	const count = reader.visible.length;
	const { status } = reader.filters;
	const view = state.place._tag === "View";
	return [
		status === "today" && longDayOf(today),
		view && (status === "today" || status === "completed") && builtInLabels[status],
		`${count} ${reader.narrowed ? "matching " : ""}${count === 1 ? "item" : "items"}`,
		view && reader.narrowed && "edited",
		reader.hiddenDeferred > 0 && `${reader.hiddenDeferred} deferred hidden`,
	]
		.filter((part) => part !== false)
		.join(" · ");
}

/** Built-in places are in the sidebar already, and so is an unchanged saved view. */
const canPin = <M>(reader: ReaderProjection, { state }: ReaderOptions<M>) =>
	reader.narrowed || state.place._tag === "Project" || state.place._tag === "Context";

export const Toolbar = <M>(h: Html.H<M>, reader: ReaderProjection, options: ReaderOptions<M>) => {
	const { selecting } = options.state;
	const { status } = reader.filters;
	const today = status === "today";
	return h.div
		.class("flex h-(--list-header-height) shrink-0 items-center gap-3 border-b border-border px-4")
		.children(
			h.div.class("min-w-0 shrink-[2]").children(
				h.h1
					.class("truncate text-base font-semibold")
					.attr("aria-live", "polite")
					.children(selecting ? `${reader.selected.length} selected` : placeTitle(options)),
				h.p
					.class("truncate text-xs text-muted-foreground")
					.attr("aria-label", "Result count")
					.children(placeSummary(reader, options))
			),
			h.div.class("ml-auto flex min-w-0 items-center justify-end gap-1").children(
				SearchField(h, reader, options),
				ReaderFilterMenu(h, reader, options),
				canPin(reader, options) &&
					h.button
						.key("pin")
						.class(iconButton)
						.attrs({ type: "button", "aria-label": "Pin this view", title: "Pin this view (⇧⌘S)" })
						.disabled(!options.canWriteViews)
						.on("click", options.change(ReaderAction.OpenedViewForm()))
						.children(Icon(h, Pin)),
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
						reader.deferredCount > 0 &&
							h.span
								.class(
									"absolute -top-1 -right-1 rounded-full bg-muted px-1 text-[10px] leading-4 text-muted-foreground tabular-nums"
								)
								.attr("aria-hidden", "true")
								.children(String(reader.deferredCount))
					),
				SortMenu(h, {
					props: { order: reader.order, disabled: !options.canWrite },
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
	const { place } = options.state;
	// A saved view lists everything it selects, and another place only what narrows it.
	const base = place._tag === "View" ? null : placeFilters(place);
	const added = <K extends "due" | "project" | "context" | "priority">(filter: K) =>
		filters[filter] === base?.[filter] ? null : filters[filter];
	const due = added("due");
	const project = added("project");
	const context = added("context");
	const priority = added("priority");
	const chips = [
		{ filter: "due", label: "Due", text: due && dueLabels[due] },
		{ filter: "project", label: "Project", text: project && `+${project}` },
		{ filter: "context", label: "Context", text: context && `@${context}` },
		{ filter: "priority", label: "Priority", text: priority && `(${priority})` },
		{
			filter: "completed",
			label: "filter",
			text: filters.status === "all" ? "Including completed" : null,
		},
	] as const;
	const active = chips.filter((item) => item.text !== null);
	if (active.length === 0) return null;
	return h.div
		.class("flex min-w-0 shrink-0 flex-wrap items-center gap-2 border-b border-border px-4 py-2")
		.attr("aria-label", "Active filters")
		.children(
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
			reader.narrowed &&
				h.button
					.class(smallButton, "ml-auto text-muted-foreground")
					.attr("type", "button")
					.on("click", options.change(ReaderAction.ClearedFilters()))
					.children(base === null ? "Reset view" : "Clear filters")
		);
};
