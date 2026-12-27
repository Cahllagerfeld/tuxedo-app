import type { ConfirmedSession, TodoSortOrder } from "@tuxedo/contracts";
import type { TodoItem } from "@tuxedo/contracts/todo";

import { dueCategory, validDueDate, isDeferred, isInToday } from "../todoMetadata";
import {
	sameFilters,
	sameTarget,
	targetOf,
	updateReader,
	type ItemTarget,
	type ReaderAction,
	type ReaderFilters,
	type ReaderState,
	type ReaderStatus,
} from "./state";
import { countTodoFile, summarizeTodoFilterFacets } from "./summary";

type ReadySession = Extract<ConfirmedSession["session"], { status: "ready" }>;
export type Workspace = ReadySession["catalogue"]["workspaces"][number];
/** The applied order. Today has its own, whatever the Workspace prefers. */
type ListOrder = TodoSortOrder | "today";
export type Facets = ReturnType<typeof summarizeTodoFilterFacets>;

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
	readonly hasFilters: boolean;
	readonly facets: Facets;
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

export function reconcileReader(
	state: ReaderState,
	items: readonly TodoItem[],
	today: string
): ReaderState {
	if (state.retainAbsent) return state;
	const { filters } = state;
	const facets = summarizeTodoFilterFacets(withStatus(items, filters.status, today));
	const next: ReaderFilters = {
		...filters,
		project: present(filters.project, facets.projects),
		context: present(filters.context, facets.contexts),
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
	const inToday = state.filters.status === "today";
	const order: ListOrder = inToday ? "today" : (workspace.sort_order ?? "file");
	const showDeferred = !inToday && (workspace.show_deferred ?? false);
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
			: order === "due"
				? shown.toSorted(byDueDate)
				: shown;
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
		hasFilters:
			filters.search.trim() !== "" ||
			filters.project !== null ||
			filters.context !== null ||
			filters.priority !== null ||
			filters.due !== null,
		facets: summarizeTodoFilterFacets(inStatus),
		invalidDueCount: invalidDueCount(items, today),
		deferredCount,
		selected: state.selecting ? selectedIn(visible, state.selected) : [],
		details:
			details === null ? null : (items.find((item) => sameTarget(details, targetOf(item))) ?? null),
	};
}
