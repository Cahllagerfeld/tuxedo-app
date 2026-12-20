import type { SavedView } from "@tuxedo/contracts";
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Collapsible, Input } from "effect/ui/kit";
import { Check, ChevronDown, Circle, CircleCheck, List, Plus, Search, Trash2, X } from "lucide";
import { dueLabels } from "#lib/modules/todo/domain/todo-due.ts";
import { Icon } from "../shell/icon";
import type { ReaderProjection } from "./projection";
import type { ReaderOptions } from "./Reader";
import {
	ReaderAction,
	type DueFilter,
	type FacetKind,
	type FilterSection,
	type ReaderFilters,
} from "./state";
import { iconButton, input, outlineButton, sidebarItem, smallButton } from "./styles";

const statuses = [
	{ status: "all", label: "All", icon: List, count: "total" },
	{ status: "open", label: "Open", icon: Circle, count: "open" },
	{ status: "completed", label: "Completed", icon: CircleCheck, count: "completed" },
] as const;

const dueCategories: readonly DueFilter[] = ["overdue", "today", "upcoming", "none", "invalid"];
const FACET_PREVIEW = 5;

const matches = (label: string, search: string) =>
	label.toLocaleLowerCase().includes(search.toLocaleLowerCase());

const sameFilters = (left: ReaderFilters, right: ReaderFilters) =>
	left.status === right.status &&
	left.search === right.search &&
	left.project === right.project &&
	left.context === right.context &&
	left.priority === right.priority &&
	left.due === right.due;

const Count = <M>(h: Html.H<M>, count: number) =>
	h.span
		.class("ml-auto shrink-0 text-xs text-muted-foreground tabular-nums")
		.children(String(count));

const Note = <M>(h: Html.H<M>, text: string) =>
	h.p.class("px-2 py-1.5 text-xs text-muted-foreground").children(text);

const Section = <M>(
	h: Html.H<M>,
	options: ReaderOptions<M>,
	section: FilterSection,
	label: string,
	children: () => View.Children<M>,
	forcedOpen = false
) => {
	const open = forcedOpen || !options.state.collapsed.includes(section);
	return Collapsible(h, {
		key: section,
		props: { open },
		onEmit: {
			Toggled: ({ open }) => options.change(ReaderAction.ToggledSection({ section, open })),
			Settled: () => undefined,
		},
		view: (collapsible) =>
			collapsible
				.root(h.section.class("flex min-w-0 flex-col p-2").attr("aria-label", label))
				.children(
					collapsible
						.trigger(
							h.button.class(
								smallButton,
								"mb-1 w-full justify-between font-medium text-sidebar-foreground/70"
							)
						)
						.children(label, Icon(h, ChevronDown, open ? "size-3.5" : "size-3.5 -rotate-90")),
					collapsible.panel(h.div.class("min-w-0"))?.children(children())
				),
	});
};

const Overview = <M>(h: Html.H<M>, reader: ReaderProjection, options: ReaderOptions<M>) =>
	h.section
		.class("flex min-w-0 flex-col p-2")
		.attr("aria-label", "Overview")
		.children(
			h.h2
				.class("flex h-8 items-center px-2 text-xs font-medium text-sidebar-foreground/70")
				.children("Overview"),
			h.ul.class("space-y-0.5").children(
				statuses.map((view) =>
					h.li.key(view.status).children(
						h.button
							.class(sidebarItem)
							.attrs({
								type: "button",
								"aria-pressed": `${reader.filters.status === view.status}`,
							})
							.on("click", options.change(ReaderAction.ChoseStatus({ status: view.status })))
							.children(
								h.span.class("text-muted-foreground").children(Icon(h, view.icon)),
								h.span.children(view.label),
								Count(h, reader.summary.counts[view.count])
							)
					)
				)
			)
		);

const SavedViewRow = <M>(
	h: Html.H<M>,
	view: SavedView,
	reader: ReaderProjection,
	options: ReaderOptions<M>
) =>
	h.li
		.key(view.id)
		.class("group/view flex min-w-0 items-center gap-0.5")
		.children(
			h.button
				.class(sidebarItem, "flex-1")
				.attrs({
					type: "button",
					title: view.name,
					"aria-pressed": `${options.state.retainAbsent && sameFilters(reader.filters, view.filters)}`,
				})
				.on("click", options.change(ReaderAction.AppliedView({ filters: view.filters })))
				.children(h.span.class("min-w-0 truncate").children(view.name)),
			h.button
				.class(
					iconButton,
					"size-7 text-muted-foreground opacity-0 group-hover/view:opacity-100 focus-visible:opacity-100"
				)
				.attrs({ type: "button", "aria-label": `Delete saved view ${view.name}` })
				.disabled(!options.canWrite)
				.on("click", options.deleteView(view.id))
				.children(Icon(h, Trash2, "size-3.5"))
		);

const SavedViews = <M>(h: Html.H<M>, reader: ReaderProjection, options: ReaderOptions<M>) =>
	Section(h, options, "views", "Saved views", () => [
		options.viewsError !== null &&
			h.div
				.class("flex flex-col items-start gap-2 px-2 py-1.5")
				.children(
					h.p.class("text-xs text-destructive").attr("role", "alert").children(options.viewsError),
					h.button
						.class(outlineButton)
						.attr("type", "button")
						.disabled(options.viewsLoading)
						.on("click", options.retryViews)
						.children("Retry saved views")
				),
		options.viewsLoading && options.views.length === 0
			? Note(h, "Loading saved views…")
			: options.views.length === 0 && options.viewsError === null
				? Note(h, "No saved views yet.")
				: h.ul
						.class("space-y-0.5")
						.children(options.views.map((view) => SavedViewRow(h, view, reader, options))),
		h.button
			.class(sidebarItem, "text-muted-foreground")
			.attr("type", "button")
			.disabled(!options.canWrite)
			.on("click", options.change(ReaderAction.OpenedViewForm()))
			.children(Icon(h, Plus), "Save current view"),
	]);

const FilterSearch = <M>(h: Html.H<M>, options: ReaderOptions<M>) => {
	const search = options.state.facetSearch;
	return h.div.class("relative mx-2 mt-1 mb-1 min-w-0 shrink-0").children(
		h.span
			.class("pointer-events-none absolute top-2.5 left-2.5 text-muted-foreground")
			.children(Icon(h, Search, "size-3.5")),
		Input(h, {
			props: { value: search },
			onUpdate: ({ value }) => options.change(ReaderAction.UpdatedFacetSearch({ search: value })),
		})
			.class(input, "pr-8 pl-8 text-xs")
			.attrs({ type: "search", "aria-label": "Find a filter", placeholder: "Find a filter…" }),
		search !== "" &&
			h.button
				.class(iconButton, "absolute top-1 right-1 size-6")
				.attrs({ type: "button", "aria-label": "Clear filter search" })
				.on("click", options.change(ReaderAction.UpdatedFacetSearch({ search: "" })))
				.children(Icon(h, X, "size-3"))
	);
};

const DueSection = <M>(h: Html.H<M>, reader: ReaderProjection, options: ReaderOptions<M>) => {
	const search = options.state.facetSearch;
	const completed = reader.filters.status === "completed";
	const shown = dueCategories.filter(
		(category) =>
			(category !== "invalid" || (reader.invalidDueCount > 0 && !completed)) &&
			matches(dueLabels[category], search)
	);
	return Section(
		h,
		options,
		"due",
		"Due date",
		() => [
			h.ul.class("space-y-0.5").children(
				shown.map((category) =>
					h.li.key(category).children(
						h.button
							.class(sidebarItem)
							.attrs({ type: "button", "aria-pressed": `${reader.filters.due === category}` })
							.disabled(completed)
							.on("click", options.change(ReaderAction.ToggledDue({ due: category })))
							.children(
								dueLabels[category],
								category === "invalid" && Count(h, reader.invalidDueCount)
							)
					)
				)
			),
			shown.length === 0 && Note(h, "No due dates found."),
			completed && Note(h, "Due dates apply to Open items."),
		],
		search !== ""
	);
};

const FacetSection = <M>(
	h: Html.H<M>,
	reader: ReaderProjection,
	options: ReaderOptions<M>,
	facet: FacetKind
) => {
	const projects = facet === "projects";
	const label = projects ? "Projects" : "Contexts";
	const prefix = projects ? "+" : "@";
	const values = projects ? reader.facets.projects : reader.facets.contexts;
	const counts = projects ? reader.facets.counts.projects : reader.facets.counts.contexts;
	const selected = projects ? reader.filters.project : reader.filters.context;
	const search = options.state.facetSearch;
	if (values.length === 0) return null;
	const found = values.filter((value) => matches(`${prefix}${value}`, search));
	const expanded = options.state.expanded.includes(facet);
	const shown =
		expanded || search !== ""
			? found
			: found.filter((value, index) => index < FACET_PREVIEW || value === selected);
	const hidden = found.length - shown.length;
	const toggle = (value: string) =>
		options.change(
			projects
				? ReaderAction.ToggledProject({ project: value })
				: ReaderAction.ToggledContext({ context: value })
		);
	return Section(
		h,
		options,
		facet,
		label,
		() => [
			h.ul.class("space-y-0.5").children(
				shown.map((value) =>
					h.li
						.key(value)
						.class("min-w-0")
						.children(
							h.button
								.class(sidebarItem)
								.attrs({
									type: "button",
									title: `${prefix}${value}`,
									"aria-pressed": `${selected === value}`,
								})
								.on("click", toggle(value))
								.children(
									h.span.class("min-w-0 flex-1 truncate").children(`${prefix}${value}`),
									selected === value
										? Icon(h, Check, "size-4 shrink-0")
										: Count(h, counts.get(value) ?? 0)
								)
						)
				)
			),
			found.length === 0 && Note(h, `No ${label.toLocaleLowerCase()} found.`),
			search === "" &&
				(hidden > 0 || expanded) &&
				h.button
					.class(smallButton, "mt-1 font-normal text-muted-foreground")
					.attrs({ type: "button", "aria-expanded": `${expanded}` })
					.on("click", options.change(ReaderAction.ToggledMore({ facet })))
					.children(expanded ? "Show less" : `Show ${hidden} more`),
		],
		search !== ""
	);
};

const PrioritySection = <M>(h: Html.H<M>, reader: ReaderProjection, options: ReaderOptions<M>) => {
	const values = reader.facets.priorities;
	if (values.length === 0) return null;
	const search = options.state.facetSearch;
	const found = values.filter((value) => matches(value, search));
	return Section(
		h,
		options,
		"priorities",
		"Priorities",
		() => [
			h.div.class("flex min-w-0 flex-wrap gap-1.5 px-2").children(
				found.map((priority) =>
					h.button
						.key(priority)
						.class(
							outlineButton,
							"min-w-9 font-mono aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground"
						)
						.attrs({
							type: "button",
							"aria-label": `Priority ${priority}`,
							"aria-pressed": `${reader.filters.priority === priority}`,
						})
						.on("click", options.change(ReaderAction.ToggledPriority({ priority })))
						.children(priority)
				)
			),
			found.length === 0 && Note(h, "No priorities found."),
		],
		search !== ""
	);
};

export const SidebarFilters = <M>(
	h: Html.H<M>,
	reader: ReaderProjection,
	options: ReaderOptions<M>
) =>
	h.div
		.class("flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto px-2 pt-1 pb-3")
		.children(
			Overview(h, reader, options),
			h.div.class("mx-2 my-1 shrink-0 border-t border-sidebar-border"),
			SavedViews(h, reader, options),
			h.div.class("mx-2 my-1 shrink-0 border-t border-sidebar-border"),
			FilterSearch(h, options),
			DueSection(h, reader, options),
			FacetSection(h, reader, options, "projects"),
			FacetSection(h, reader, options, "contexts"),
			PrioritySection(h, reader, options)
		);
