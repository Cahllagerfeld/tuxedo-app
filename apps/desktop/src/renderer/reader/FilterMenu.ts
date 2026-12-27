import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Menu } from "effect/ui/kit";
import { Check, ChevronLeft, ChevronRight, ListFilter } from "lucide";

import { Icon } from "../shell/icon";
import { Scrollable } from "../shell/scroll";
import { menuItem, menuPositioner, scrollingMenuPopup } from "../shell/ui";
import { dueLabels } from "../todoMetadata";
import type { ReaderProjection } from "./projection";
import { DueFilter, filtersDue, ReaderAction, type ReaderOptions } from "./state";
import { smallButton } from "./styles";

const Choice = Schema.Struct({
	value: Schema.String,
	label: Schema.String,
	checked: Schema.Boolean,
	action: ReaderAction,
});
type Choice = typeof Choice.Type;
const Group = Schema.Struct({ label: Schema.String, choices: Schema.Array(Choice) });
type Group = typeof Group.Type;

const FilterMenuMessage = UiSchema.TaggedEnum({
	RequestedOpen: {},
	RequestedClose: {},
	RequestedQuery: { query: Schema.String },
	Picked: { value: Schema.String },
});
const FilterMenuEvents = UiSchema.TaggedEnum({ Chose: { action: ReaderAction } });

const BACK = "back";
const groupValue = (label: string) => `group:${label}`;

// Opens on one row per kind of filter, and a kind's values replace those rows. Typing at the top searches
// the values of every kind.
const FilterMenu = Html.component({
	name: "FilterMenu",
	props: Schema.Struct({ groups: Schema.Array(Group), completed: Schema.NullOr(Choice) }),
	model: Schema.Struct({
		open: Schema.Boolean,
		query: Schema.String,
		group: Schema.NullOr(Schema.String),
	}),
	message: FilterMenuMessage,
	events: FilterMenuEvents,
	restore: false,
}).make({
	init: () => ({ open: false, query: "", group: null }),
	update: {
		RequestedOpen: ($) => $.evolve({ open: true, group: null }),
		RequestedClose: ($) => $.evolve({ open: false }),
		RequestedQuery: ($, { query }) => $.evolve({ query }),
		Picked: ($, { value }) => {
			const { groups, completed } = $.props;
			if (value === BACK) return $.evolve({ group: null, query: "" });
			const group = groups.find(({ label }) => groupValue(label) === value);
			if (group !== undefined) return $.evolve({ group: group.label, query: "" });
			const choice = [
				...groups.flatMap(({ choices }) => choices),
				...(completed === null ? [] : [completed]),
			].find((candidate) => candidate.value === value);
			const closed = $.evolve({ open: false });
			return choice === undefined
				? closed
				: closed.emit(FilterMenuEvents.Chose({ action: choice.action }));
		},
	},
	view: (h, model) => {
		const { groups, completed } = h.props;
		const inside = groups.find(({ label }) => label === model.group);
		const listed = inside === undefined ? groups : [];
		const choices = [
			...(inside !== undefined
				? inside.choices
				: model.query.trim() === ""
					? []
					: groups.flatMap((group) => group.choices)),
			...(inside === undefined && completed !== null ? [completed] : []),
		];
		return Menu(h, {
			props: {
				open: model.open,
				query: model.query,
				autoHighlight: true,
				align: "end",
				items: [
					...(inside === undefined ? [] : [{ value: BACK, label: inside.label }]),
					...listed.map(({ label }) => ({ value: groupValue(label), label })),
					...choices.map(({ value, label, checked }) => ({ value, label, checked })),
				],
			},
			onEmit: {
				RequestedOpen: () => FilterMenuMessage.RequestedOpen(),
				RequestedClose: () => FilterMenuMessage.RequestedClose(),
				RequestedQuery: ({ query }) => FilterMenuMessage.RequestedQuery({ query }),
				Picked: ({ value }) => FilterMenuMessage.Picked({ value }),
				Highlighted: () => undefined,
				Settled: () => undefined,
			},
			view: (menu) =>
				h.div.class("contents").children(
					menu
						.trigger({ element: h.button.class(smallButton, "h-8 data-popup-open:bg-muted") })
						.attr("title", "Filter this view")
						.children(Icon(h, ListFilter), "Filter"),
					menu.positioner(h.div.class(menuPositioner)).children(
						menu.popup(h.div.class(scrollingMenuPopup, "w-56")).children(
							menu
								.input(
									h.input.class(
										"h-9 w-full shrink-0 border-b border-border bg-transparent px-3 text-sm outline-none placeholder:text-muted-foreground"
									)
								)
								.attrs({ "aria-label": "Find a filter", placeholder: "Filter by…" }),
							menu.list(h.div.class("flex min-h-0 flex-col")).children(
								Scrollable(
									h,
									{
										root: "flex min-h-0 min-w-0 flex-col",
										viewport: "max-h-64 min-w-0",
										content: "p-1",
										tabStop: false,
									},
									[
										inside !== undefined &&
											menu
												.item({
													element: h.div.class(menuItem, "text-muted-foreground"),
													value: BACK,
													closeOnClick: false,
												})
												.attr("aria-label", `Back from ${inside.label}`)
												.children(Icon(h, ChevronLeft), inside.label),
										...listed.map((group) =>
											menu
												.item({
													element: h.div.class(menuItem),
													value: groupValue(group.label),
													closeOnClick: false,
												})
												.children(
													h.span.class("flex-1").children(group.label),
													h.span
														.class("min-w-0 truncate text-xs text-muted-foreground")
														.children(group.choices.find(({ checked }) => checked)?.label ?? ""),
													Icon(h, ChevronRight, "size-3.5 text-muted-foreground")
												)
										),
										...choices.map((choice) =>
											menu
												.checkboxItem({
													element: h.div.class(menuItem),
													value: choice.value,
													closeOnClick: true,
												})
												.children(
													h.span.class("min-w-0 flex-1 truncate").children(choice.label),
													menu
														.checkboxItemIndicator({ element: h.span, value: choice.value })
														?.children(Icon(h, Check))
												)
										),
									]
								)
							),
							menu
								.empty(h.div.class("px-3 py-2 text-xs text-muted-foreground"))
								?.children("No matching filter.")
						)
					)
				),
		});
	},
});

// A place's own Project, Context or date is not a filter there: leaving it means going elsewhere.
function filtersFor<M>(reader: ReaderProjection, { state }: ReaderOptions<M>) {
	const { filters, facets } = reader;
	const { place } = state;
	const upcoming = place._tag === "BuiltIn" && place.name === "upcoming";
	const dated = filtersDue(filters.status) && !upcoming;
	const groups: readonly Group[] = [
		{
			label: "Due date",
			choices: !dated
				? []
				: DueFilter.literals
						.filter((due) => due !== "invalid" || reader.invalidDueCount > 0)
						.map((due) => ({
							value: `due:${due}`,
							label: dueLabels[due],
							checked: filters.due === due,
							action: ReaderAction.ToggledDue({ due }),
						})),
		},
		{
			label: "Priority",
			choices: facets.priorities.map((priority) => ({
				value: `priority:${priority}`,
				label: `Priority ${priority}`,
				checked: filters.priority === priority,
				action: ReaderAction.ToggledPriority({ priority }),
			})),
		},
		{
			label: "Project",
			choices:
				place._tag === "Project"
					? []
					: facets.projects.map((project) => ({
							value: `project:${project}`,
							label: `+${project}`,
							checked: filters.project === project,
							action: ReaderAction.ToggledProject({ project }),
						})),
		},
		{
			label: "Context",
			choices:
				place._tag === "Context"
					? []
					: facets.contexts.map((context) => ({
							value: `context:${context}`,
							label: `@${context}`,
							checked: filters.context === context,
							action: ReaderAction.ToggledContext({ context }),
						})),
		},
	];
	const completed: Choice | null = dated
		? {
				value: "completed",
				label: "Include completed",
				checked: filters.status === "all",
				action: ReaderAction.ToggledCompleted(),
			}
		: null;
	return { groups: groups.filter(({ choices }) => choices.length > 0), completed };
}

export const ReaderFilterMenu = <M>(
	h: Html.H<M>,
	reader: ReaderProjection,
	options: ReaderOptions<M>
) =>
	FilterMenu(h, {
		props: filtersFor(reader, options),
		onEmit: { Chose: ({ action }) => options.change(action) },
	});
