import { Schema } from "effect";
import type { SavedView, SavedViewFilterValues, TodoSortOrder } from "@tuxedo/contracts";
import type { TodoItem } from "@tuxedo/contracts/todo";
import { UiSchema } from "effect/ui";
import { Html, HtmlKeyboard } from "effect/ui/html";
import { Dialog, Field, Form, Input, Menu } from "effect/ui/kit";
import { ArrowDownUp, Check, Clock, ListChecks, Search, X } from "lucide";
import { dueLabels } from "#lib/modules/todo/domain/todo-due.ts";
import { Icon } from "../shell/icon";
import { DetailsBody, DetailsPane } from "./Details";
import type { ReaderProjection } from "./projection";
import { SidebarFilters } from "./Sidebar";
import { ReaderAction, sameTarget, type ReaderState } from "./state";
import { chip, ghost, iconButton, input, outlineButton, pressed, smallButton } from "./styles";
import { TodoList } from "./TodoList";

export type ReaderOptions<M> = {
	readonly state: ReaderState;
	readonly today: string;
	readonly canWrite: boolean;
	readonly toggleCompletion: (item: TodoItem) => M;
	readonly change: (action: ReaderAction) => M;
	readonly sort: (order: TodoSortOrder) => M;
	readonly showDeferred: (show: boolean) => M;
	readonly views: readonly SavedView[];
	readonly viewsLoading: boolean;
	readonly viewsError: string | null;
	readonly retryViews: M;
	readonly saveView: (name: string, filters: SavedViewFilterValues) => M;
	readonly deleteView: (viewId: string) => M;
	readonly dismissSidebarSheet: M;
};

export const searchRef = Html.ref("TodoSearch", "input");

const target = (item: TodoItem) => ({ line: item.line_number, raw: item.raw });
const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

const SortOrder = Schema.Literals(["file", "due"]);
const sortLabels: Record<TodoSortOrder, string> = { file: "File order", due: "Due date" };

const SortMenuMessage = UiSchema.TaggedEnum({
	RequestedOpen: {},
	RequestedClose: {},
	Picked: { value: Schema.String },
});
const SortMenuEvents = UiSchema.TaggedEnum({ Chose: { order: SortOrder } });

const SortMenu = Html.component({
	name: "SortMenu",
	props: Schema.Struct({ order: SortOrder, disabled: Schema.Boolean }),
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
				disabled: h.props.disabled,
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
						.trigger({ element: h.button.class(iconButton) })
						.attrs({
							"aria-label": "Sort Todo items",
							title: `Sort: ${sortLabels[h.props.order]}`,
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

const Toolbar = <M>(h: Html.H<M>, reader: ReaderProjection, options: ReaderOptions<M>) => {
	const { selecting } = options.state;
	const count = reader.visible.length;
	return h.div
		.class("flex h-(--list-header-height) shrink-0 items-center gap-3 border-b border-border px-4")
		.children(
			h.div.class("min-w-0 shrink-[2]").children(
				h.p
					.class("truncate text-sm font-medium")
					.attr("aria-live", "polite")
					.children(selecting ? `${reader.selected.length} selected` : "Todo items"),
				h.p
					.class("truncate text-xs text-muted-foreground")
					.attr("aria-label", "Filtered result count")
					.children(
						`${count} matching ${count === 1 ? "item" : "items"}`,
						reader.hiddenDeferred > 0 && ` · ${reader.hiddenDeferred} deferred hidden`
					)
			),
			h.div.class("ml-auto flex min-w-0 items-center justify-end gap-1").children(
				SearchField(h, reader, options),
				selecting
					? [
							h.button
								.key("select-all")
								.class(outlineButton)
								.attr("type", "button")
								.disabled(count === 0)
								.on(
									"click",
									options.change(ReaderAction.SelectedAll({ targets: reader.visible.map(target) }))
								)
								.children("Select all"),
							h.button
								.key("clear-selection")
								.class(outlineButton)
								.attr("type", "button")
								.disabled(reader.selected.length === 0)
								.on("click", options.change(ReaderAction.ClearedSelection()))
								.children("Clear"),
							h.button
								.key("stop-selecting")
								.class(iconButton)
								.attrs({
									type: "button",
									"aria-label": "Exit selection mode",
									title: "Exit selection mode (Esc)",
								})
								.on("click", options.change(ReaderAction.StoppedSelecting()))
								.children(Icon(h, X)),
						]
					: h.button
							.key("start-selecting")
							.class(iconButton)
							.attrs({ type: "button", "aria-label": "Select items", title: "Select items" })
							.on("click", options.change(ReaderAction.StartedSelecting()))
							.children(Icon(h, ListChecks)),
				h.button
					.class(iconButton, pressed, "relative")
					.attrs({
						type: "button",
						"aria-label": "Show deferred",
						"aria-pressed": `${reader.showDeferred}`,
						title: `${reader.showDeferred ? "Hide" : "Show"} deferred (${reader.deferredCount})`,
					})
					.disabled(!options.canWrite || reader.filters.status === "completed")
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
					props: { order: reader.sortOrder, disabled: !options.canWrite },
					onEmit: { Chose: ({ order }) => options.sort(order) },
				})
			)
		);
};

const ActiveFilters = <M>(h: Html.H<M>, reader: ReaderProjection, options: ReaderOptions<M>) => {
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

const SaveViewDialog = <M>(h: Html.H<M>, reader: ReaderProjection, options: ReaderOptions<M>) => {
	const form = options.state.viewForm;
	const close = options.change(ReaderAction.ClosedViewForm());
	const submit = () => {
		const name = form?.name.trim() ?? "";
		if (name === "")
			return options.change(ReaderAction.RejectedViewName({ message: "Enter a view name." }));
		if (options.views.some((view) => view.name.toLowerCase() === name.toLowerCase()))
			return options.change(
				ReaderAction.RejectedViewName({ message: "A saved view with this name already exists." })
			);
		const { filters } = reader;
		return options.saveView(name, {
			...filters,
			priority: filters.status === "completed" ? null : filters.priority,
			due: filters.status === "completed" ? null : filters.due,
		});
	};
	return Dialog(h, {
		props: { open: form !== null },
		onEmit: {
			RequestedOpen: () => undefined,
			RequestedClose: () => close,
			Settled: () => undefined,
		},
		view: (dialog) =>
			h.div.class("contents").children(
				dialog.portal(h.div)?.children(
					dialog.backdrop(
						h.div.class("fixed inset-0 z-50 bg-black/10 supports-backdrop-filter:backdrop-blur-xs")
					),
					dialog.viewport(h.div.class("fixed inset-0 z-50 grid place-items-center p-4")).children(
						dialog
							.popup(
								h.div.class(
									"grid w-full max-w-sm gap-4 rounded-xl border border-border bg-background p-5 text-sm shadow-lg outline-none"
								)
							)
							.children(
								h.div.children(
									dialog.title(h.h2.class("text-base font-medium")).children("Save current view"),
									dialog
										.description(h.p.class("mt-1 text-muted-foreground"))
										.children(
											"Save the current search, completion status and filters for this Workspace. Date categories stay relative to today."
										)
								),
								Form(h, {
									onEmit: { Submitted: submit },
									view: (formParts) =>
										formParts.root(h.form.class("grid gap-4")).children(
											Field(h, {
												props: { invalid: form?.error != null },
												view: (field) =>
													field.root(h.div.class("grid gap-1.5")).children(
														field.label(h.label.class("font-medium")).children("View name"),
														Input(h, {
															element: field.control(h.input),
															props: { value: form?.name ?? "", disabled: !options.canWrite },
															onUpdate: ({ value }) =>
																options.change(ReaderAction.UpdatedViewName({ name: value })),
														})
															.class(input)
															.attr("autocomplete", "off"),
														field
															.error(h.p.class("text-xs text-destructive"))
															?.children(form?.error ?? "")
													),
											}),
											h.div
												.class("flex justify-end gap-2")
												.children(
													dialog.close(h.button.class(outlineButton, "h-8")).children("Cancel"),
													h.button
														.class(
															ghost,
															"h-8 bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground"
														)
														.attr("type", "submit")
														.disabled(!options.canWrite)
														.children("Save view")
												)
										),
								})
							)
					)
				)
			),
	});
};

const Details = <M>(h: Html.H<M>, reader: ReaderProjection, options: ReaderOptions<M>) => {
	const item = reader.details;
	const close = options.change(ReaderAction.ClosedDetails());
	return DetailsPane(h, {
		view: (pane) =>
			h.div.class("contents").children(
				item !== null &&
					pane.wide && [
						pane.resizer(
							h.div
								.key("details-resizer")
								.class(
									"relative w-px shrink-0 cursor-col-resize touch-none bg-border outline-none after:absolute after:inset-y-0 after:-left-1 after:w-2 hover:bg-ring focus-visible:bg-ring data-dragging:bg-ring"
								)
						),
						pane
							.pane(
								h.aside
									.key("details-pane")
									.class("flex min-h-0 max-w-[50%] shrink-0 flex-col bg-background")
									.attr("aria-label", "Todo item details")
									.on("keydown", HtmlKeyboard.shortcuts([{ key: "Escape", message: close }]))
							)
							.children(
								DetailsBody(h, item, {
									today: options.today,
									fileName: reader.fileName,
									title: h.h2,
									close: h.button.on("click", close),
								})
							),
					],
				Dialog(h, {
					props: { open: item !== null && !pane.wide },
					onEmit: {
						RequestedOpen: () => undefined,
						RequestedClose: () => close,
						Settled: () => undefined,
					},
					view: (dialog) =>
						h.div.class("contents").children(
							item !== null &&
								dialog.portal(h.div)?.children(
									dialog.backdrop(
										h.div.class(
											"fixed inset-0 z-50 bg-black/10 supports-backdrop-filter:backdrop-blur-xs"
										)
									),
									dialog
										.viewport(h.div.class("fixed inset-y-0 right-0 z-50 flex w-full max-w-sm"))
										.children(
											dialog
												.popup(
													h.div.class(
														"flex min-h-0 w-full flex-col border-l border-border bg-background shadow-lg outline-none"
													)
												)
												.children(
													DetailsBody(h, item, {
														today: options.today,
														fileName: reader.fileName,
														title: dialog.title(h.h2),
														close: dialog.close(h.button),
													})
												)
										)
								)
						),
				})
			),
	});
};

export const ReaderSidebar = <M>(
	h: Html.H<M>,
	reader: ReaderProjection,
	options: ReaderOptions<M>
) => SidebarFilters(h, reader, options);

export const ReaderContent = <M>(
	h: Html.H<M>,
	reader: ReaderProjection,
	options: ReaderOptions<M>
) => {
	const { state } = options;
	const selected = new Set(reader.selected);
	const detailsTarget = state.details;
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
				TodoList(h, reader, options.today, (item) => ({
					toggle: options.canWrite ? options.toggleCompletion(item) : null,
					details: options.change(ReaderAction.OpenedDetails({ target: target(item) })),
					detailsOpen: detailsTarget !== null && sameTarget(detailsTarget, target(item)),
					selection: state.selecting
						? {
								selected: selected.has(item),
								toggle: options.change(ReaderAction.ToggledSelected({ target: target(item) })),
							}
						: null,
				})),
				Details(h, reader, options)
			),
			SaveViewDialog(h, reader, options)
		);
};
