import type { ConfirmedSession, TodoSortOrder } from "@tuxedo/contracts";
import type { TodoItem } from "@tuxedo/contracts/todo";

import { dueCategory, validDueDate, isDeferred, isInToday } from "../todoMetadata";
import {
	openPlace,
	placeFilters,
	ReaderAction,
	sameFilters,
	sameTarget,
	targetOf,
	updateReader,
	type ItemTarget,
	type ReaderFilters,
	type ReaderState,
	type ReaderStatus,
} from "./state";
import { countTodoFile, summarizeTodoFilterFacets } from "./summary";

type ReadySession = Extract<ConfirmedSession["session"], { status: "ready" }>;
export type Workspace = ReadySession["catalogue"]["workspaces"][number];
/** The applied order. Today and Upcoming have their own, whatever the Workspace prefers. */
type ListOrder = TodoSortOrder | "today" | "upcoming";
export type Facets = ReturnType<typeof summarizeTodoFilterFacets>;

/** A Project or Context to go to. Its count matches the List it leads to. */
export type Destination = { readonly value: string; readonly count: number };

export type ReaderProjection = {
	readonly workspace: Workspace;
	readonly path: string;
	readonly fileName: string;
	readonly counts: ReturnType<typeof countTodoFile>;
	readonly visible: readonly TodoItem[];
	readonly hiddenDeferred: number;
	readonly order: ListOrder;
	readonly showDeferred: boolean;
	readonly filters: ReaderFilters;
	/** The filters go beyond what the place itself selects. */
	readonly narrowed: boolean;
	/** The values that can narrow the place. */
	readonly facets: Facets;
	readonly projects: readonly Destination[];
	readonly contexts: readonly Destination[];
	readonly countFor: (filters: ReaderFilters) => number;
	readonly invalidDueCount: number;
	readonly deferredCount: number;
	readonly selected: readonly TodoItem[];
	readonly details: TodoItem | null;
};

export const fileName = (path: string) => path.split(/[\\/]/).at(-1) ?? path;

function nullsLast(a: string | null, b: string | null) {
	if (a === b) return 0;
	if (a === null) return 1;
	if (b === null) return -1;
	return a < b ? -1 : 1;
}

const byDueDate = (left: TodoItem, right: TodoItem) =>
	nullsLast(validDueDate(left.metadata.due), validDueDate(right.metadata.due)) ||
	left.line_number - right.line_number;

const todayGroup = (item: TodoItem, today: string) => {
	const category = dueCategory(item.metadata.due, today);
	return category === "overdue" ? 0 : category === "today" ? 1 : 2;
};

function inTodayOrder(items: readonly TodoItem[], today: string) {
	const groups = new Map(items.map((item) => [item, todayGroup(item, today)]));
	return items.toSorted(
		(left, right) =>
			groups.get(left)! - groups.get(right)! ||
			nullsLast(left.priority, right.priority) ||
			left.line_number - right.line_number
	);
}

const trimmed = (filters: ReaderFilters) => ({ ...filters, search: filters.search.trim() });

const searchText = (item: TodoItem) =>
	[
		item.description,
		...item.projects.map((project) => `+${project}`),
		...item.contexts.map((context) => `@${context}`),
		...Object.entries(item.metadata).map(([key, value]) => `${key}:${value}`),
	]
		.join(" ")
		.toLowerCase();

function hasStatus(item: TodoItem, status: ReaderStatus, today: string) {
	if (status === "today") return isInToday(item, today);
	return status === "all" || (status === "completed") === item.completed;
}

const withStatus = (items: readonly TodoItem[], status: ReaderStatus, today: string) =>
	items.filter((item) => hasStatus(item, status, today));

const invalidDueCount = (items: readonly TodoItem[], today: string) =>
	items.filter((item) => !item.completed && dueCategory(item.metadata.due, today) === "invalid")
		.length;

const present = (value: string | null, values: readonly string[]) =>
	value !== null && values.includes(value) ? value : null;

/** A place outlives its last open item, but not the last mention of its Project or Context. */
function placeExists({ place }: ReaderState, items: readonly TodoItem[]) {
	if (place._tag === "Project") return items.some((item) => item.projects.includes(place.project));
	return place._tag !== "Context" || items.some((item) => item.contexts.includes(place.context));
}

export function reconcileReader(
	state: ReaderState,
	items: readonly TodoItem[],
	today: string
): ReaderState {
	const { filters, place } = state;
	if (place._tag === "View") return state;
	if (!placeExists(state, items))
		return updateReader(state, ReaderAction.WentTo({ place: openPlace }));
	const facets = summarizeTodoFilterFacets(withStatus(items, filters.status, today));
	const next: ReaderFilters = {
		...filters,
		project: place._tag === "Project" ? filters.project : present(filters.project, facets.projects),
		context: place._tag === "Context" ? filters.context : present(filters.context, facets.contexts),
		priority: present(filters.priority, facets.priorities),
		due: filters.due === "invalid" && invalidDueCount(items, today) === 0 ? null : filters.due,
	};
	return sameFilters(next, filters) ? state : { ...state, filters: next };
}

export function changeReader(
	state: ReaderState,
	action: ReaderAction,
	items: readonly TodoItem[],
	today: string
): ReaderState {
	const next = updateReader(state, action);
	return next.filters.status === state.filters.status ? next : reconcileReader(next, items, today);
}

/** Keeps a place whose last open item is gone, so the sidebar still shows where the List is. */
const destinations = (
	open: ReadonlyMap<string, number>,
	listed: ReadonlyMap<string, number>,
	current: string | null
): readonly Destination[] =>
	[...new Set([...open.keys(), ...(current === null ? [] : [current])])]
		.toSorted((left, right) => left.localeCompare(right))
		.map((value) => ({ value, count: listed.get(value) ?? 0 }));

function matcher(filters: ReaderFilters, today: string) {
	const terms = filters.search.toLowerCase().split(/\s+/).filter(Boolean);
	const found = (text: string) => terms.every((term) => text.includes(term));
	return (item: TodoItem) =>
		(filters.due === null ||
			(!item.completed && dueCategory(item.metadata.due, today) === filters.due)) &&
		(filters.project === null || item.projects.includes(filters.project)) &&
		(filters.context === null || item.contexts.includes(filters.context)) &&
		(filters.priority === null || item.priority === filters.priority) &&
		(terms.length === 0 || found(searchText(item)));
}

const targetKey = (target: ItemTarget) => `${target.line}\0${target.raw}`;

function selectedIn(visible: readonly TodoItem[], selected: readonly ItemTarget[]) {
	if (selected.length === 0) return [];
	const keys = new Set(selected.map(targetKey));
	return visible.filter((item) => keys.has(targetKey(targetOf(item))));
}

export function projectReader(
	session: ReadySession,
	today: string,
	state: ReaderState
): ReaderProjection {
	const workspace = session.catalogue.workspaces.find(
		(candidate) => candidate.id === session.catalogue.active_workspace_id
	);
	if (!workspace) throw new Error("Ready session has no Active workspace");
	const { place } = state;
	const inToday = state.filters.status === "today";
	const inUpcoming = place._tag === "BuiltIn" && place.name === "upcoming";
	const order: ListOrder = inToday
		? "today"
		: inUpcoming
			? "upcoming"
			: (workspace.sort_order ?? "file");
	const showsDeferred = workspace.show_deferred ?? false;
	const showDeferred = !inToday && showsDeferred;
	const items = session.todo_file.items;
	const { details } = state;
	const filters =
		state.filters.status === "completed" ? { ...state.filters, priority: null } : state.filters;
	const inStatus = withStatus(items, filters.status, today);
	const matching = inStatus.filter(matcher(filters, today));
	const deferredCount = matching.filter((item) => isDeferred(item, today)).length;
	const shown = showDeferred ? matching : matching.filter((item) => !isDeferred(item, today));
	const visible =
		order === "today"
			? inTodayOrder(shown, today)
			: order === "due" || order === "upcoming"
				? shown.toSorted(byDueDate)
				: shown;
	const base = placeFilters(place);
	const open = items.filter((item) => !item.completed);
	const openFacets = summarizeTodoFilterFacets(open).counts;
	const listedFacets = showsDeferred
		? openFacets
		: summarizeTodoFilterFacets(open.filter((item) => !isDeferred(item, today))).counts;
	return {
		workspace,
		path: session.todo_file.path,
		fileName: fileName(session.todo_file.path),
		counts: countTodoFile(session.todo_file, today),
		visible,
		hiddenDeferred: showDeferred ? 0 : deferredCount,
		order,
		showDeferred,
		filters,
		narrowed: !sameFilters(trimmed(filters), trimmed(base)),
		facets: summarizeTodoFilterFacets(
			place._tag === "View" ? inStatus : inStatus.filter(matcher(base, today))
		),
		projects: destinations(
			openFacets.projects,
			listedFacets.projects,
			place._tag === "Project" ? place.project : null
		),
		contexts: destinations(
			openFacets.contexts,
			listedFacets.contexts,
			place._tag === "Context" ? place.context : null
		),
		countFor: (wanted) => {
			const matches = matcher(wanted, today);
			return items.filter(
				(item) =>
					hasStatus(item, wanted.status, today) &&
					matches(item) &&
					(showsDeferred || !isDeferred(item, today))
			).length;
		},
		invalidDueCount: invalidDueCount(items, today),
		deferredCount,
		selected: state.selecting ? selectedIn(visible, state.selected) : [],
		details:
			details === null ? null : (items.find((item) => sameTarget(details, targetOf(item))) ?? null),
	};
}
