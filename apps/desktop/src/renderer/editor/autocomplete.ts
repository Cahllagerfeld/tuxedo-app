import { todoDateSchema } from "@tuxedo/contracts";
import type { TodoItem } from "@tuxedo/contracts/todo";

import { dateSuggestions } from "./dateSuggestions";

type Key = "+" | "@" | "due:" | "t:";

/** A completion for the token at the caret. `value` replaces the token; date suggestions also carry a friendly label and their ISO date. */
export type Suggestion =
	| {
			readonly kind: "+" | "@";
			readonly value: string;
			readonly label?: undefined;
			readonly date?: undefined;
	  }
	| {
			readonly kind: "due:" | "t:";
			readonly value: string;
			readonly label: string;
			readonly date: string;
	  };

const keyOf = (token: string): Key | null =>
	token.startsWith("due:")
		? "due:"
		: token.startsWith("t:")
			? "t:"
			: token[0] === "+" || token[0] === "@"
				? token[0]
				: null;

/** The whitespace-delimited token around the caret, when the caret follows its `+`/`@` sigil or `due:`/`t:` key. */
function tokenAt(text: string, caret: number) {
	if (!Number.isInteger(caret) || caret < 0 || caret > text.length) return null;
	const start = text.slice(0, caret).search(/[^\p{White_Space}]*$/u);
	const end = caret + text.slice(caret).search(/\p{White_Space}|$/u);
	const key = keyOf(text.slice(start, end));
	if (key === null || caret < start + key.length || start === caret) return null;
	return { start, end, key, prefix: text.slice(start + key.length, caret) };
}

/** Where the completed token starts, for aligning its suggestions. */
export const tokenStart = (text: string, caret: number) => tokenAt(text, caret)?.start ?? null;

/** Whether the caret is in a `due:` or `t:` token whose value is not a full date yet. */
export function inUnfinishedDate(text: string, caret: number) {
	const token = tokenAt(text, caret);
	if (token === null || (token.key !== "due:" && token.key !== "t:")) return false;
	const value = text.slice(token.start + token.key.length, token.end);
	return !todoDateSchema.safeParse(value).success;
}

export function suggestions(
	items: readonly TodoItem[],
	today: string,
	text: string,
	caret: number
): Suggestion[] {
	const token = tokenAt(text, caret);
	if (!token) return [];
	const current = text.slice(token.start, token.end);
	const { key } = token;
	if (key === "due:" || key === "t:")
		return dateSuggestions(today, token.prefix)
			.map(({ label, date }) => ({ kind: key, value: key + date, label, date }))
			.filter(({ value }) => value !== current);
	const needle = token.prefix.toLowerCase();
	const matches = new Set<string>();
	for (const item of items)
		for (const value of key === "+" ? item.projects : item.contexts)
			if (value.toLowerCase().startsWith(needle)) matches.add(key + value);
	matches.delete(current);
	return [...matches]
		.toSorted((left, right) => left.localeCompare(right))
		.slice(0, 8)
		.map((value) => ({ kind: key, value }));
}

export function applySuggestion(
	text: string,
	caret: number,
	suggestion: string
): { text: string; caret: number } {
	const token = tokenAt(text, caret);
	if (!token || keyOf(suggestion) !== token.key) return { text, caret };
	return {
		text: text.slice(0, token.start) + suggestion + text.slice(token.end),
		caret: token.start + suggestion.length,
	};
}
