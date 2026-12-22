import { todoDateSchema, todoRepeatRuleSchema } from "@tuxedo/contracts";
import type { TodoItem } from "@tuxedo/contracts/todo";

export type TodoDueCategory = "overdue" | "today" | "upcoming" | "none" | "invalid";
export const dueLabels: Record<TodoDueCategory, string> = {
	overdue: "Overdue",
	today: "Due today",
	upcoming: "Upcoming",
	none: "No due date",
	invalid: "Invalid due date",
};

export const validDueDate = (value: string | undefined): string | null =>
	value && todoDateSchema.safeParse(value).success ? value : null;

export function dueCategory(value: string | undefined, today: string): TodoDueCategory {
	const due = validDueDate(value);
	if (!due) return value === undefined ? "none" : "invalid";
	return due < today ? "overdue" : due === today ? "today" : "upcoming";
}

export const showFromDate = (item: TodoItem): string | null => validDueDate(item.metadata.t);

export function isDeferred(item: TodoItem, today: string): boolean {
	const date = showFromDate(item);
	return !item.completed && date !== null && date > today;
}

/** Open, not deferred, and either due by today or past its Show from date. */
export function isInToday(item: TodoItem, today: string): boolean {
	if (item.completed) return false;
	const from = showFromDate(item);
	if (from !== null) return from <= today;
	const due = validDueDate(item.metadata.due);
	return due !== null && due <= today;
}

export function recurrenceLabel(value: string | undefined): string | null {
	if (!value || !todoRepeatRuleSchema.safeParse(value).success) return null;
	const interval = value.slice(0, -1);
	const units: Record<string, string> = { d: "day", w: "week", m: "month", y: "year" };
	return `${interval} ${units[value.slice(-1)]}${interval === "1" ? "" : "s"}`;
}
