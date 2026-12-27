import type { Html } from "effect/ui/html";
import { CalendarDays, Circle, CircleCheck, PinOff, Sun } from "lucide";

import type { SavedView } from "@tuxedo/contracts";

import { Icon } from "../shell/icon";
import { Scrollable } from "../shell/scroll";
import type { Destination, ReaderProjection } from "./projection";
import { ViewsError } from "./SaveViewDialog";
import {
	BuiltInPlace,
	builtInLabels,
	type FacetKind,
	Place,
	placeFilters,
	placeLabel,
	ReaderAction,
	type ReaderOptions,
} from "./state";
import { iconButton, sidebarHeading, sidebarItem } from "./styles";

const builtInIcons = { today: Sun, upcoming: CalendarDays, open: Circle, completed: CircleCheck };

// How many Projects and Contexts show before "more": the busiest, in alphabetical order.
const PREVIEW = 6;

const Count = <M>(h: Html.H<M>, count: number) =>
	count > 0 &&
	h.span
		.class("ml-auto shrink-0 pl-2 text-xs text-sidebar-foreground/60 tabular-nums")
		.children(String(count));

const placeLink = <M>(
	h: Html.H<M>,
	options: ReaderOptions<M>,
	place: Place,
	current: boolean,
	name: string
) =>
	h.button
		.class(sidebarItem)
		.attrs({
			type: "button",
			title: name,
			"aria-label": name,
			"aria-current": current ? "page" : "false",
		})
		.on("click", options.change(ReaderAction.WentTo({ place })));

const BuiltIns = <M>(h: Html.H<M>, reader: ReaderProjection, options: ReaderOptions<M>) => {
	const { place } = options.state;
	return h.ul.class("space-y-0.5").children(
		BuiltInPlace.literals.map((name, index) => {
			const target = Place.BuiltIn({ name });
			const current = place._tag === "BuiltIn" && place.name === name;
			return h.li.key(name).children(
				placeLink(h, options, target, current, builtInLabels[name])
					.attr("aria-keyshortcuts", `Meta+${index + 1} Control+${index + 1}`)
					.children(
						h.span.class("text-sidebar-foreground/60").children(Icon(h, builtInIcons[name])),
						builtInLabels[name],
						name !== "completed" && Count(h, reader.countFor(placeFilters(target)))
					)
			);
		})
	);
};

const PinnedView = <M>(
	h: Html.H<M>,
	view: SavedView,
	reader: ReaderProjection,
	options: ReaderOptions<M>
) => {
	const { place } = options.state;
	const current = place._tag === "View" && place.viewId === view.id;
	const target = Place.View({ viewId: view.id, filters: view.filters });
	return h.li
		.key(view.id)
		.class("group/view relative min-w-0")
		.children(
			placeLink(h, options, target, current, view.name).children(
				h.span.class("min-w-0 truncate").children(view.name),
				h.span
					.class("ml-auto group-focus-within/view:invisible group-hover/view:invisible")
					.children(Count(h, reader.countFor(view.filters)))
			),
			h.button
				.class(
					iconButton,
					"absolute top-0.5 right-0.5 size-7 text-muted-foreground opacity-0 group-hover/view:opacity-100 focus-visible:opacity-100"
				)
				.attrs({ type: "button", title: "Unpin", "aria-label": `Unpin ${view.name}` })
				.disabled(!options.canWriteViews)
				.on("click", options.deleteView(view.id))
				.children(Icon(h, PinOff, "size-3.5"))
		);
};

const Pinned = <M>(h: Html.H<M>, reader: ReaderProjection, options: ReaderOptions<M>) =>
	(options.views.length > 0 || options.viewsError !== null) &&
	h.section
		.key("pinned")
		.class("min-w-0 shrink-0")
		.attr("aria-label", "Pinned")
		.children(
			h.h2.class(sidebarHeading).children("Pinned"),
			ViewsError(h, options, "px-2 py-1.5"),
			h.ul
				.class("space-y-0.5")
				.children(options.views.map((view) => PinnedView(h, view, reader, options)))
		);

const Destinations = <M>(
	h: Html.H<M>,
	options: ReaderOptions<M>,
	facet: FacetKind,
	label: string,
	values: readonly Destination[],
	placeOf: (value: string) => Place,
	current: string | null
) => {
	if (values.length === 0) return null;
	const expanded = options.state.expanded.includes(facet);
	const busiest = values.toSorted((left, right) => right.count - left.count).slice(0, PREVIEW);
	const shown = expanded
		? values
		: values.filter((entry) => entry.value === current || busiest.includes(entry));
	const hidden = values.length - shown.length;
	return h.section
		.key(facet)
		.class("min-w-0 shrink-0")
		.attr("aria-label", label)
		.children(
			h.h2.class(sidebarHeading).children(label),
			h.ul.class("space-y-0.5").children(
				shown.map(({ value, count }) => {
					const place = placeOf(value);
					const name = placeLabel(place) ?? value;
					return h.li
						.key(value)
						.class("min-w-0")
						.children(
							placeLink(h, options, place, value === current, name).children(
								h.span.class("min-w-0 truncate").children(name),
								Count(h, count)
							)
						);
				})
			),
			(hidden > 0 || (expanded && values.length > PREVIEW)) &&
				h.button
					.class(sidebarItem, "text-sidebar-foreground/60")
					.attrs({ type: "button", "aria-expanded": `${expanded}` })
					.on("click", options.change(ReaderAction.ToggledMore({ facet })))
					.children(expanded ? "Show less" : `${hidden} more`)
		);
};

export const ReaderSidebar = <M>(
	h: Html.H<M>,
	reader: ReaderProjection,
	options: ReaderOptions<M>
) => {
	const { place } = options.state;
	return Scrollable(h, { content: "flex flex-col gap-4 px-2 pt-1 pb-3", tabStop: false }, [
		BuiltIns(h, reader, options),
		Pinned(h, reader, options),
		Destinations(
			h,
			options,
			"projects",
			"Projects",
			reader.projects,
			(project) => Place.Project({ project }),
			place._tag === "Project" ? place.project : null
		),
		Destinations(
			h,
			options,
			"contexts",
			"Contexts",
			reader.contexts,
			(context) => Place.Context({ context }),
			place._tag === "Context" ? place.context : null
		),
	]);
};
