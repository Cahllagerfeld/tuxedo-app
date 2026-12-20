import type { TodoItem } from "@tuxedo/contracts/todo";

/** The whitespace-delimited `+`/`@` token around the caret, when the caret follows its sigil. */
function tokenAt(text: string, caret: number) {
	if (!Number.isInteger(caret) || caret < 0 || caret > text.length) return null;
	const start = text.slice(0, caret).search(/[^\p{White_Space}]*$/u);
	const end = caret + text.slice(caret).search(/\p{White_Space}|$/u);
	const sigil = text[start];
	if (start === caret || (sigil !== "+" && sigil !== "@")) return null;
	return { start, end, sigil, prefix: text.slice(start + 1, caret) };
}

export function suggestions(items: readonly TodoItem[], text: string, caret: number): string[] {
	const token = tokenAt(text, caret);
	if (!token) return [];
	const needle = token.prefix.toLowerCase();
	const matches = new Set<string>();
	for (const item of items)
		for (const value of token.sigil === "+" ? item.projects : item.contexts)
			if (value.toLowerCase().startsWith(needle)) matches.add(token.sigil + value);
	matches.delete(text.slice(token.start, token.end));
	return [...matches].sort((left, right) => left.localeCompare(right)).slice(0, 8);
}

export function applySuggestion(
	text: string,
	caret: number,
	suggestion: string
): { text: string; caret: number } {
	const token = tokenAt(text, caret);
	if (!token || suggestion[0] !== token.sigil) return { text, caret };
	return {
		text: text.slice(0, token.start) + suggestion + text.slice(token.end),
		caret: token.start + suggestion.length,
	};
}
