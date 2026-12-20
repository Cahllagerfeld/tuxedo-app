import type { TodoItem } from "@tuxedo/contracts/todo";
import { boardDoneKey } from "@tuxedo/contracts/board";
import { removeMetadataToken } from "./board-order";

export function localTodoDate(date: Date): string {
	return `${String(date.getFullYear()).padStart(4, "0")}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

const priorityTokens = (raw: string) =>
	[...raw.matchAll(/(?:^|\p{White_Space})pri:([^:\p{White_Space}]+)(?=\p{White_Space}|$)/gu)].map(
		(match) => match[1]
	);

// Consumes the completion marker and Completion date exactly as the parser does.
export function openText(item: TodoItem): string {
	const rest = item.raw.replace(/^x /, "");
	return item.completion_date
		? rest.slice(item.completion_date.length).replace(/^\p{White_Space}/u, "")
		: rest;
}

export function completedTodoLine(open: TodoItem, completionDate: string): string {
	let rest = open.raw;
	if (open.priority) {
		const priorities = priorityTokens(open.raw);
		if (priorities.some((priority) => priority !== open.priority))
			throw Error("Conflicting priority metadata; edit the Todo file before completing this item.");
		rest = rest.replace(/^\([A-Z]\) /, "");
		if (!priorities.length) {
			const trailing = /\p{White_Space}*$/u.exec(rest)![0];
			rest = `${rest.slice(0, rest.length - trailing.length)} pri:${open.priority}${trailing}`;
		}
	}
	return `x ${completionDate} ${rest}`;
}

export function restoredPriorityLine(item: TodoItem, open: string): string {
	let line = open;
	if (!item.priority && /^[A-Z]$/.test(item.metadata.pri ?? "")) {
		if (priorityTokens(item.raw).some((priority) => priority !== item.metadata.pri))
			throw Error(
				"Conflicting priority metadata; edit the Todo file before uncompleting this item."
			);
		line = line.replace(/(^|\p{White_Space})pri:[A-Z](?=\p{White_Space}|$)/gu, "");
		line = `(${item.metadata.pri}) ${line.replace(/^\p{White_Space}+/u, "")}`;
	}
	if (/^\p{White_Space}*$/u.test(line))
		throw Error(
			"Cannot uncomplete a Todo item without remaining content. Edit the Todo file first."
		);
	return line;
}

export function setTodoCompletionLine(item: TodoItem, completed: boolean, date: Date): string {
	if (item.completed === completed)
		throw Error("Todo item already has the requested completion state.");
	// A Done position is meaningless once open; the Board assignment keeps the open position.
	return completed
		? completedTodoLine(item, localTodoDate(date))
		: restoredPriorityLine(item, removeMetadataToken(openText(item), boardDoneKey));
}
