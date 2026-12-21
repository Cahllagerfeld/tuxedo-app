import type { TodoItem } from "@tuxedo/contracts/todo";

/**
 * Whether a whitespace-delimited token is a metadata token, mirroring the backend parser:
 * `+`/`@` tags are not metadata, and a key and value are colon- and whitespace-free.
 * Prefix tokens (`x`, dates, Priority) contain no colon, so they never match.
 */
const metadataKey = (token: string) =>
	(token[0] === "+" || token[0] === "@") && token.length > 1
		? null
		: (/^([^:\p{White_Space}]+):[^:\p{White_Space}]+$/u.exec(token)?.[1] ?? null);

/**
 * The Raw line that sets or clears one Todo item's Due date (`due:`) or Show from date (`t:`).
 * Setting replaces the effective (last) token of that key in place, or appends one after the
 * last token. Clearing removes every token of that key so a shadowed value cannot resurface.
 * All other text, spacing, dates and metadata stay unchanged.
 */
export function scheduledLine(
	item: Pick<TodoItem, "raw">,
	field: "due" | "t",
	date: string | null
): string {
	const { raw } = item;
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
		const before = line.slice(0, start);
		const after = line.slice(end);
		const kept = before.replace(/\p{White_Space}+$/u, "");
		line = kept ? kept + after : after.replace(/^\p{White_Space}+/u, "");
	}
	return line;
}
