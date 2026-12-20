import type { TodoFile, TodoItem } from "@tuxedo/contracts/todo";

export type TodoFileSummary = {
	readonly items: readonly TodoItem[];
	readonly skipped: readonly TodoFile["skipped"][number][];
	readonly counts: {
		readonly total: number;
		readonly open: number;
		readonly completed: number;
		readonly skipped: number;
	};
};

export function summarizeTodoFile(todoFile: TodoFile | null): TodoFileSummary {
	const items = todoFile?.items ?? [];
	const skipped = todoFile?.skipped ?? [];
	const completed = items.filter((item) => item.completed).length;
	return {
		items,
		skipped,
		counts: {
			total: items.length,
			open: items.length - completed,
			completed,
			skipped: skipped.length,
		},
	};
}

/** Counts each exact facet once per item in the selected completion view. */
export function summarizeTodoFilterFacets(items: readonly TodoItem[], completed: boolean | null) {
	const projects = new Map<string, number>();
	const contexts = new Map<string, number>();
	const priorities = new Map<string, number>();
	for (const item of items) {
		if (completed !== null && item.completed !== completed) continue;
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
	return [...counts.keys()].sort((left, right) => left.localeCompare(right));
}
