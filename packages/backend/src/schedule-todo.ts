import type { TodoItem } from "@tuxedo/contracts/todo";

import { parseTodoLine } from "./todo-file";

type ScheduleField = "due" | "t";

/** A token's metadata key under the parser's rules: not a `+`/`@` tag, colon-free key and value. */
const metadataKey = (token: string) =>
	(token[0] === "+" || token[0] === "@") && token.length > 1
		? null
		: (/^([^:\p{White_Space}]+):[^:\p{White_Space}]+$/u.exec(token)?.[1] ?? null);

/**
 * Sets or clears one field in place. Setting replaces the effective (last) token or appends one.
 * Clearing removes every token of the key so a shadowed date cannot resurface.
 */
function scheduledText(raw: string, field: ScheduleField, date: string | null): string {
	const tokens = [...raw.matchAll(/[^\p{White_Space}]+/gu)]
		.filter(([token]) => metadataKey(token) === field)
		.map(({ 0: token, index }) => ({ start: index, end: index + token.length }));
	if (date !== null) {
		const effective = tokens.at(-1);
		if (effective)
			return `${raw.slice(0, effective.start)}${field}:${date}${raw.slice(effective.end)}`;
		const end = raw.search(/\p{White_Space}*$/u);
		return `${raw.slice(0, end)} ${field}:${date}${raw.slice(end)}`;
	}
	let line = raw;
	for (const { start, end } of tokens.reverse()) {
		// Drop the token with its preceding whitespace, or its following whitespace at line start.
		const kept = line.slice(0, start).replace(/\p{White_Space}+$/u, "");
		const after = line.slice(end);
		line = kept ? kept + after : after.replace(/^\p{White_Space}+/u, "");
	}
	return line;
}

/**
 * The Raw line that sets or clears one open item's Due date (`due:`) or Show from date (`t:`),
 * keeping all other text, spacing, dates and metadata. Throws when the parsed result would
 * change anything but that field, such as exposing a leading `x` that completes the item.
 */
export function scheduledTodoLine(item: TodoItem, field: ScheduleField, date: string | null) {
	const name = field === "due" ? "Due date" : "Show from date";
	if (item.completed) throw Error(`Reopen this Todo item before changing its ${name}.`);
	const raw = scheduledText(item.raw, field, date);
	const edited = parseTodoLine(raw).items[0];
	if (
		!edited?.edit.description ||
		edited.completed ||
		edited.priority !== item.priority ||
		edited.creation_date !== item.creation_date ||
		(date === null ? Object.hasOwn(edited.metadata, field) : edited.metadata[field] !== date)
	)
		throw Error(`Edit this line to ${date === null ? "clear" : "set"} its ${name}.`);
	return raw;
}
