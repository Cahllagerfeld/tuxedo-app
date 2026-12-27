import type { TodoFile, TodoItem } from "@tuxedo/contracts/todo";

import { isInToday } from "../todoMetadata";

export function countTodoFile({ items, skipped }: TodoFile, today: string) {
	const completed = items.filter((item) => item.completed).length;
	return {
		total: items.length,
		today: items.filter((item) => isInToday(item, today)).length,
		open: items.length - completed,
		completed,
		skipped: skipped.length,
	};
}

/** Counts each exact facet once per item. */
export function summarizeTodoFilterFacets(items: readonly TodoItem[]) {
	const projects = new Map<string, number>();
	const contexts = new Map<string, number>();
	const priorities = new Map<string, number>();
	for (const item of items) {
		for (const value of new Set(item.projects)) increment(projects, value);
		for (const value of new Set(item.contexts)) increment(contexts, value);
		if (!item.completed && item.priority !== null) increment(priorities, item.priority);
	}
	return {
		projects: sorted(projects),
		contexts: sorted(contexts),
		priorities: sorted(priorities),
		counts: { projects, contexts, priorities },
	};
}

function increment(counts: Map<string, number>, value: string) {
	counts.set(value, (counts.get(value) ?? 0) + 1);
}

function sorted(counts: ReadonlyMap<string, number>) {
	return [...counts.keys()].toSorted((left, right) => left.localeCompare(right));
}
