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

// Its literals are in the order of the sidebar and ⌘1 to ⌘4.
export const ReaderStatus = SavedViewStatus;
export type ReaderStatus = typeof ReaderStatus.Type;
export const statusLabels: Record<ReaderStatus, string> = {
	today: "Today",
	all: "All",
	open: "Open",
	completed: "Completed",
};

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

export const FilterSection = Schema.Literals([
	"views",
	"due",
	"projects",
	"contexts",
	"priorities",
]);
export type FilterSection = typeof FilterSection.Type;

export const FacetKind = Schema.Literals(["projects", "contexts"]);
export type FacetKind = typeof FacetKind.Type;

export const ItemTarget = Schema.Struct({ line: Schema.Number, raw: Schema.String });
export type ItemTarget = typeof ItemTarget.Type;

export const DeleteRequest = Schema.Union([ItemTarget, Schema.Literal("selection")]);
export type DeleteRequest = typeof DeleteRequest.Type;

export const ScheduleField = Schema.Literals(["due", "t"]);
export type ScheduleField = typeof ScheduleField.Type;

const ScheduleRequest = Schema.Struct({ target: ItemTarget, field: ScheduleField });

const ClearableFilter = Schema.Literals(["search", "due", "project", "context", "priority"]);

export const ReaderState = Schema.Struct({
	filters: ReaderFilters,
	retainAbsent: Schema.Boolean,
	facetSearch: Schema.String,
	collapsed: Schema.Array(FilterSection),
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
	ChoseStatus: { status: ReaderStatus },
	UpdatedSearch: { search: Schema.String },
	ToggledDue: { due: DueFilter },
	ToggledProject: { project: Schema.String },
	ToggledContext: { context: Schema.String },
	ToggledPriority: { priority: Schema.String },
	ClearedFilter: { filter: ClearableFilter },
	ClearedFilters: {},
	AppliedView: { filters: ReaderFilters },
	UpdatedFacetSearch: { search: Schema.String },
	ToggledSection: { section: FilterSection, open: Schema.Boolean },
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

export const initialReader: ReaderState = {
	filters: { status: "all", search: "", project: null, context: null, priority: null, due: null },
	retainAbsent: false,
	facetSearch: "",
	collapsed: [],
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

export const sameTarget = (left: ItemTarget, right: ItemTarget) =>
	left.line === right.line && left.raw === right.raw;

const toggled = <A>(values: readonly A[], value: A, present: boolean) =>
	present
		? values.includes(value)
			? values
			: [...values, value]
		: values.filter((v) => v !== value);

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
		ChoseStatus: ({ status }) =>
			filtered(state, filtersDue(status) ? { status } : { status, due: null }),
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
		ClearedFilter: ({ filter }) =>
			filter === "priority" && completed
				? state
				: filtered(state, filter === "search" ? { search: "" } : { [filter]: null }),
		ClearedFilters: () => ({
			...filtered(state, { ...initialReader.filters, status: filters.status }),
			retainAbsent: false,
		}),
		AppliedView: ({ filters }) => ({ ...state, filters, retainAbsent: true, selected: [] }),
		UpdatedFacetSearch: ({ search }) => ({ ...state, facetSearch: search }),
		ToggledSection: ({ section, open }) => ({
			...state,
			collapsed: toggled(state.collapsed, section, !open),
		}),
		ToggledMore: ({ facet }) => ({
			...state,
			expanded: toggled(state.expanded, facet, !state.expanded.includes(facet)),
		}),
		OpenedViewForm: () => ({ ...state, viewForm: { name: "", error: null } }),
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
