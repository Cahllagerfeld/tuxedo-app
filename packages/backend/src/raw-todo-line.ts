import type { TodoItem } from "@tuxedo/contracts/todo";

import { completedTodoLine, localTodoDate, openText, restoredPriorityLine } from "./complete-todo";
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

export function newTodoLine(raw: string, today: Date): string {
	const item = parseRawTodoLine(raw);
	if (item.completed && !item.completion_date)
		throw Error(`Add a Completion date after x, for example x ${localTodoDate(today)}.`);
	if (item.creation_date) return raw;
	const at = raw.length - openText(item).replace(/^\([A-Z]\) /, "").length;
	return `${raw.slice(0, at)}${localTodoDate(today)} ${raw.slice(at)}`;
}

/** Append one physical line while retaining every existing byte and line-ending convention. */
export function appendTodoLine(contents: string, line: string): string {
	if (!contents) return line;
	const newline = contents.match(/\r\n|\n/u)?.[0] ?? "\n";
	return contents.endsWith("\n") ? `${contents}${line}${newline}` : `${contents}${newline}${line}`;
}

// Editing completed history never generates a successor.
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
	if (!edited.completed) return replace(restoredPriorityLine(edited, raw));
	const prepended = raw === `x ${item.raw}`;
	if (
		!prepended &&
		item.creation_date !== null &&
		edited.completion_date === item.creation_date &&
		edited.creation_date === null
	)
		throw Error(
			`Write the Completion date before the Creation date, for example x ${localTodoDate(today)} ${item.creation_date}.`
		);
	const open = prepended ? item : parseRawTodoLine(openText(edited));
	const completed = completedTodoLine(
		open,
		(!prepended && edited.completion_date) || localTodoDate(today)
	);
	return Object.hasOwn(edited.metadata, generationMarker)
		? replace(completed)
		: recurringCompletion(contents, item, completed, today, open.priority);
}
