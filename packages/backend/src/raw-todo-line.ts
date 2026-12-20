import type { TodoItem } from "@tuxedo/contracts/todo";
import { completedTodoLine, localTodoDate, reopenedTodoLine } from "./complete-todo";
import { generationMarker, recurringCompletion } from "./recurrence";
import { replaceTodoLines } from "./replace-todo-lines";
import { parseTodoLine } from "./todo-file";

function parseRawTodoLine(raw: string): TodoItem {
	if (raw.startsWith("\uFEFF"))
		throw Error("Remove the byte order mark from the start of the line.");
	const { items, skipped } = parseTodoLine(raw);
	if (skipped[0]) throw Error(`Invalid Todo item: ${skipped[0].reason}.`);
	if (!items[0]) throw Error("Enter a Todo item.");
	if (!items[0].edit.description) throw Error("Add a Description to the Todo item.");
	return items[0];
}

const markerLength = (item: TodoItem) =>
	(item.completed ? 2 : 0) + (item.completion_date ? 11 : 0) + (item.priority ? 4 : 0);

/** Validate a Quick add line, inserting today's Creation date where the parser expects it. */
export function newTodoLine(raw: string, today: Date): string {
	const item = parseRawTodoLine(raw);
	if (item.completed && !item.completion_date)
		throw Error(`Add a Completion date after x, for example x ${localTodoDate(today)}.`);
	if (item.creation_date) return raw;
	const at = markerLength(item);
	return `${raw.slice(0, at)}${localTodoDate(today)} ${raw.slice(at)}`;
}

/**
 * Replace one item's line with `raw`. Completing an open item follows the same rules as the
 * completion command, including one successor; editing completed history never generates one.
 */
export function replaceRawTodoLine(
	contents: string,
	item: TodoItem,
	raw: string,
	today: Date
): string | { contents: string; notice?: string } {
	if (raw === item.raw) return contents;
	const edited = parseRawTodoLine(raw);
	const marker = item.edit.metadata.find((token) => token.startsWith(`${generationMarker}:`));
	if (marker && !Object.hasOwn(edited.metadata, generationMarker))
		throw Error(`Keep ${marker}; it records that the next occurrence already exists.`);
	const replace = (line: string) =>
		replaceTodoLines(contents, [{ lineNumber: item.line_number, raw: line }]);
	if (edited.completed === item.completed) return replace(raw);
	if (!edited.completed) return replace(reopenedTodoLine(edited, raw));
	const open = parseRawTodoLine(raw.slice(edited.completion_date ? 13 : 2));
	const completed = completedTodoLine(open, edited.completion_date ?? localTodoDate(today));
	return Object.hasOwn(edited.metadata, generationMarker)
		? replace(completed)
		: recurringCompletion(contents, item, completed, today, open.priority);
}
