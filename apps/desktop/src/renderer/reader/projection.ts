import type { ConfirmedSession, TodoSortOrder } from "@tuxedo/contracts";
import type { TodoItem } from "@tuxedo/contracts/todo";
import { dueCategory, validDueDate } from "#lib/modules/todo/domain/todo-due.ts";
import {
	summarizeTodoFile,
	type TodoFileSummary,
} from "#lib/modules/todo/domain/todo-file-summary.ts";
import { summarizeTodoFilterFacets } from "#lib/modules/todo/domain/todo-filter-facets.ts";
import { isDeferred } from "#lib/modules/todo/domain/todo-threshold.ts";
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

type ReadySession = Extract<ConfirmedSession["session"], { status: "ready" }>;
export type Workspace = ReadySession["catalogue"]["workspaces"][number];
export type Facets = ReturnType<typeof summarizeTodoFilterFacets>;

export type ReaderProjection = {
	readonly workspace: Workspace;
	readonly path: string;
	readonly fileName: string;
	readonly summary: TodoFileSummary;
	readonly visible: readonly TodoItem[];
	readonly hiddenDeferred: number;
	readonly sortOrder: TodoSortOrder;
	readonly showDeferred: boolean;
	readonly filters: ReaderFilters;
	readonly hasFilters: boolean;
	readonly facets: Facets;
	readonly invalidDueCount: number;
	readonly deferredCount: number;
	readonly selected: readonly TodoItem[];
	readonly details: TodoItem | null;
};

function byDueDate(left: TodoItem, right: TodoItem) {
	const a = validDueDate(left.metadata.due);
	const b = validDueDate(right.metadata.due);
	if (a === b) return left.line_number - right.line_number;
	if (!a) return 1;
	if (!b) return -1;
	return a < b ? -1 : 1;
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

const facetsFor = (items: readonly TodoItem[], status: ReaderStatus) =>
	summarizeTodoFilterFacets(items, status === "all" ? null : status === "completed");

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
	const facets = facetsFor(items, filters.status);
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
		(filters.status === "all" || (filters.status === "completed") === item.completed) &&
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
	const sortOrder: TodoSortOrder = workspace.sort_order ?? "file";
	const showDeferred = workspace.show_deferred ?? false;
	const items = session.todo_file.items;
	const { details } = state;
	const filters =
		state.filters.status === "completed" ? { ...state.filters, priority: null } : state.filters;
	const matching = items.filter(matcher(filters, today));
	const deferredCount = matching.filter((item) => isDeferred(item, today)).length;
	const visible = showDeferred ? matching : matching.filter((item) => !isDeferred(item, today));
	if (sortOrder === "due") visible.sort(byDueDate);
	return {
		workspace,
		path: session.todo_file.path,
		fileName: session.todo_file.path.split(/[\\/]/).at(-1) ?? session.todo_file.path,
		summary: summarizeTodoFile(session.todo_file),
		visible,
		hiddenDeferred: showDeferred ? 0 : deferredCount,
		sortOrder,
		showDeferred,
		filters,
		hasFilters:
			filters.search.trim() !== "" ||
			filters.project !== null ||
			filters.context !== null ||
			filters.priority !== null ||
			filters.due !== null,
		facets: facetsFor(items, filters.status),
		invalidDueCount: invalidDueCount(items, today),
		deferredCount,
		selected: state.selecting ? selectedIn(visible, state.selected) : [],
		details:
			details === null ? null : (items.find((item) => sameTarget(details, targetOf(item))) ?? null),
	};
}
