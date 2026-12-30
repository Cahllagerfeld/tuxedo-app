import { Schema } from "effect";
import { UiSchema } from "effect/ui";

import {
	SavedViewDue,
	SavedViewStatus,
	type SavedView,
	type SavedViewFilterValues,
	type TodoSortOrder,
} from "@tuxedo/contracts";
import type { TodoItem } from "@tuxedo/contracts/todo";

import type { EditorOptions } from "../editor/state";

export const ReaderStatus = SavedViewStatus;
export type ReaderStatus = typeof ReaderStatus.Type;

export const DueFilter = SavedViewDue;
export type DueFilter = typeof DueFilter.Type;

export const ReaderFilters = Schema.Struct({
	status: ReaderStatus,
	search: Schema.String,
	project: Schema.NullOr(Schema.String),
	context: Schema.NullOr(Schema.String),
	priority: Schema.NullOr(Schema.String),
	due: Schema.NullOr(DueFilter),
});
export type ReaderFilters = typeof ReaderFilters.Type;

// Its literals are in the order of the sidebar and ⌘1 to ⌘4.
export const BuiltInPlace = Schema.Literals(["today", "upcoming", "open", "completed"]);
export type BuiltInPlace = typeof BuiltInPlace.Type;
export const builtInLabels: Record<BuiltInPlace, string> = {
	today: "Today",
	upcoming: "Upcoming",
	open: "Open",
	completed: "Completed",
};

/** Where the List is. Filters narrow a place, and going to another one drops them. */
export const Place = UiSchema.TaggedEnum({
	BuiltIn: { name: BuiltInPlace },
	Project: { project: Schema.String },
	Context: { context: Schema.String },
	View: { viewId: Schema.String, filters: ReaderFilters },
});
export type Place = typeof Place.Type;

export const FacetKind = Schema.Literals(["projects", "contexts"]);
export type FacetKind = typeof FacetKind.Type;

export const ItemTarget = Schema.Struct({ line: Schema.Number, raw: Schema.String });
export type ItemTarget = typeof ItemTarget.Type;

export const DeleteRequest = Schema.Union([ItemTarget, Schema.Literal("selection")]);
export type DeleteRequest = typeof DeleteRequest.Type;

export const ScheduleField = Schema.Literals(["due", "t"]);
export type ScheduleField = typeof ScheduleField.Type;

const ScheduleRequest = Schema.Struct({ target: ItemTarget, field: ScheduleField });

const ClearableFilter = Schema.Literals([
	"search",
	"due",
	"project",
	"context",
	"priority",
	"completed",
]);

export const ReaderState = Schema.Struct({
	place: Place,
	filters: ReaderFilters,
	expanded: Schema.Array(FacetKind),
	viewForm: Schema.NullOr(
		Schema.Struct({ name: Schema.String, error: Schema.NullOr(Schema.String) })
	),
	selecting: Schema.Boolean,
	selected: Schema.Array(ItemTarget),
	details: Schema.NullOr(ItemTarget),
	deleting: Schema.NullOr(DeleteRequest),
	scheduling: Schema.NullOr(ScheduleRequest),
});
export type ReaderState = typeof ReaderState.Type;

export const ReaderAction = UiSchema.TaggedEnum({
	WentTo: { place: Place },
	UpdatedSearch: { search: Schema.String },
	ToggledDue: { due: DueFilter },
	ToggledProject: { project: Schema.String },
	ToggledContext: { context: Schema.String },
	ToggledPriority: { priority: Schema.String },
	ToggledCompleted: {},
	ClearedFilter: { filter: ClearableFilter },
	ClearedFilters: {},
	ToggledMore: { facet: FacetKind },
	OpenedViewForm: {},
	UpdatedViewName: { name: Schema.String },
	ClosedViewForm: {},
	RejectedViewName: { message: Schema.String },
	StartedSelecting: {},
	StoppedSelecting: {},
	ToggledSelected: { target: ItemTarget },
	SelectedAll: { targets: Schema.Array(ItemTarget) },
	ClearedSelection: {},
	OpenedDetails: { target: ItemTarget },
	ClosedDetails: {},
	RequestedDelete: { request: DeleteRequest },
	ClosedDelete: {},
	RequestedSchedule: { target: ItemTarget, field: ScheduleField },
	ClosedSchedule: {},
});
export type ReaderAction = typeof ReaderAction.Type;

export type ReaderOptions<M> = {
	readonly state: ReaderState;
	readonly external: number;
	readonly today: string;
	readonly canWrite: boolean;
	readonly canWriteViews: boolean;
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
	readonly editor: EditorOptions<M>;
};

const everyOpen: ReaderFilters = {
	status: "open",
	search: "",
	project: null,
	context: null,
	priority: null,
	due: null,
};

export const placeFilters = (place: Place): ReaderFilters =>
	Place.match(place, {
		BuiltIn: ({ name }): ReaderFilters =>
			name === "upcoming" ? { ...everyOpen, due: "upcoming" } : { ...everyOpen, status: name },
		Project: ({ project }) => ({ ...everyOpen, project }),
		Context: ({ context }) => ({ ...everyOpen, context }),
		View: ({ filters }) => filters,
	});

/** Null for a saved view, whose name is not part of the reader. */
export const placeLabel = (place: Place): string | null =>
	Place.match(place, {
		BuiltIn: ({ name }) => builtInLabels[name],
		Project: ({ project }) => project,
		Context: ({ context }) => `@${context}`,
		View: () => null,
	});

export const openPlace = Place.BuiltIn({ name: "open" });

export const initialReader: ReaderState = {
	place: openPlace,
	filters: placeFilters(openPlace),
	expanded: [],
	viewForm: null,
	selecting: false,
	selected: [],
	details: null,
	deleting: null,
	scheduling: null,
};

export const targetOf = (item: { readonly line_number: number; readonly raw: string }) => ({
	line: item.line_number,
	raw: item.raw,
});

export const sameFilters = (left: ReaderFilters, right: ReaderFilters) =>
	left.status === right.status &&
	left.search === right.search &&
	left.project === right.project &&
	left.context === right.context &&
	left.priority === right.priority &&
	left.due === right.due;

/**
 * The Project, Context and, in Today, Due date a new line still needs to belong to the List it is
 * added from. A line with its own `due:` or `t:` already says when it belongs to Today.
 */
export const missingTokens = (
	{ status, project, context }: ReaderFilters,
	text: string,
	today: string
): readonly string[] => {
	if (status === "completed") return [];
	const written = text.split(/\s+/);
	const dated = written.some((token) => token.startsWith("due:") || token.startsWith("t:"));
	return [
		project && `+${project}`,
		context && `@${context}`,
		status === "today" && !dated && `due:${today}`,
	].filter(
		(token): token is string =>
			typeof token === "string" && token !== "" && !written.includes(token)
	);
};

export const sameTarget = (left: ItemTarget, right: ItemTarget) =>
	left.line === right.line && left.raw === right.raw;

const filtered = (state: ReaderState, filters: Partial<ReaderFilters>): ReaderState => ({
	...state,
	filters: { ...state.filters, ...filters },
	selected: [],
});

export const filtersDue = (status: ReaderStatus) => status === "all" || status === "open";

export const updateReader = (state: ReaderState, action: ReaderAction): ReaderState => {
	const { filters } = state;
	const completed = filters.status === "completed";
	return ReaderAction.match(action, {
		WentTo: ({ place }) => ({ ...state, place, filters: placeFilters(place), selected: [] }),
		UpdatedSearch: ({ search }) => filtered(state, { search }),
		ToggledDue: ({ due }) =>
			filtersDue(filters.status)
				? filtered(state, { due: filters.due === due ? null : due })
				: state,
		ToggledProject: ({ project }) =>
			filtered(state, { project: filters.project === project ? null : project }),
		ToggledContext: ({ context }) =>
			filtered(state, { context: filters.context === context ? null : context }),
		ToggledPriority: ({ priority }) =>
			completed
				? state
				: filtered(state, { priority: filters.priority === priority ? null : priority }),
		ToggledCompleted: () =>
			filtersDue(filters.status)
				? filtered(state, { status: filters.status === "all" ? "open" : "all" })
				: state,
		ClearedFilter: ({ filter }) => {
			if (filter === "search") return filtered(state, { search: "" });
			if (filter === "completed")
				return filters.status === "all" ? filtered(state, { status: "open" }) : state;
			return filter === "priority" && completed ? state : filtered(state, { [filter]: null });
		},
		ClearedFilters: () => filtered(state, placeFilters(state.place)),
		ToggledMore: ({ facet }) => ({
			...state,
			expanded: state.expanded.includes(facet)
				? state.expanded.filter((kind) => kind !== facet)
				: [...state.expanded, facet],
		}),
		OpenedViewForm: () => ({
			...state,
			viewForm: {
				// Only a whole Project or Context is worth its own name.
				name:
					state.place._tag !== "BuiltIn" && sameFilters(filters, placeFilters(state.place))
						? (placeLabel(state.place) ?? "")
						: "",
				error: null,
			},
		}),
		UpdatedViewName: ({ name }) =>
			state.viewForm === null ? state : { ...state, viewForm: { name, error: null } },
		ClosedViewForm: () => ({ ...state, viewForm: null }),
		RejectedViewName: ({ message }) =>
			state.viewForm === null
				? state
				: { ...state, viewForm: { ...state.viewForm, error: message } },
		StartedSelecting: () => ({ ...state, selecting: true, selected: [], details: null }),
		StoppedSelecting: () => ({ ...state, selecting: false, selected: [] }),
		ToggledSelected: ({ target }) =>
			!state.selecting
				? state
				: {
						...state,
						selected: state.selected.some((item) => sameTarget(item, target))
							? state.selected.filter((item) => !sameTarget(item, target))
							: [...state.selected, target],
					},
		SelectedAll: ({ targets }) => (state.selecting ? { ...state, selected: targets } : state),
		ClearedSelection: () => ({ ...state, selected: [] }),
		OpenedDetails: ({ target }) => ({ ...state, details: target }),
		ClosedDetails: () => ({ ...state, details: null }),
		RequestedDelete: ({ request }) => ({ ...state, deleting: request }),
		ClosedDelete: () => ({ ...state, deleting: null }),
		RequestedSchedule: (scheduling) => ({ ...state, scheduling }),
		ClosedSchedule: () => ({ ...state, scheduling: null }),
	});
};

export const clearTargets = (state: ReaderState): ReaderState =>
	state.selected.length === 0 &&
	state.details === null &&
	state.deleting === null &&
	state.scheduling === null
		? state
		: { ...state, selected: [], details: null, deleting: null, scheduling: null };
